import database from '../../utils/database';
import logger from '../../utils/logger';
import { CodedError } from '../../utils/errors';
import AiCopilotService from '../AiCopilotService';
import NutritionAccess, { type Caller } from './NutritionAccess';
import NutritionService from './NutritionService';
import { ageInMonths } from './engine/facts';
import { numbersIn, onlyKnownNumbers } from './engine/explainGuard';
import { EXPLAIN_LANGUAGES } from './NutritionExplainService';

/**
 * A short AI-written feeding summary for the vet (NUT-082, J2.4). Off unless an admin turns it on. It is written from
 * the records listed in the answer, which the screen shows beside it; it is never saved and never added to the medical
 * record. No names, owner, place or free-text notes are sent. A number that is not in the records discards the text.
 */
export async function isVetSummaryAvailable(): Promise<boolean> {
  if (!AiCopilotService.isConfigured()) return false;
  try {
    const r = await database.query(`SELECT value FROM system_settings WHERE key = 'nutrition.vet_summary.enabled'`);
    return ['true', '1'].includes(String(r.rows[0]?.value ?? '').trim().toLowerCase());
  } catch (err: any) {
    logger.warn('nutrition.vet_summary.enabled read failed - treating as off', { error: err.message });
    return false;
  }
}

const SYSTEM = (language: string) => `You summarise an animal's feeding records for a veterinarian, in plain ${language}.
Rules:
- Use ONLY the records given. Never invent, change or round a number or date. Where a record is missing, say it is not recorded.
- No diagnosis and no treatment advice.
- At most 4 lines, one per area, each starting with its tag: BODY: (weight and condition), PLAN:, FED: (last 7 days), ALERTS:.
- One or two short sentences per line. No other headings, no markdown.`;

export type SummaryArea = 'body' | 'plan' | 'fed' | 'alerts';
export interface SummaryLine { area: SummaryArea | null; text: string }

/** Each line with the records it came from. A line without a known tag is kept, with no link. */
export function summaryLines(text: string): SummaryLine[] {
  return text.split('\n').map(l => l.trim()).filter(Boolean).slice(0, 8).map(l => {
    const m = l.match(/^(BODY|PLAN|FED|ALERTS)\s*[:：-]\s*(.+)$/i);
    return m ? { area: m[1].toLowerCase() as SummaryArea, text: m[2] } : { area: null, text: l };
  });
}

class VetSummaryService {
  async summarise(animalId: string, language: string, caller: Caller): Promise<{ lines: SummaryLine[] }> {
    const access = await NutritionAccess.forAnimal(animalId, caller, 'read');
    if (!access.canReview) throw new CodedError(403, 'NUT_SUMMARY_VET_ONLY', 'The feeding summary is for the vet looking after this animal.');
    if (!(await isVetSummaryAvailable())) throw new CodedError(403, 'NUT_SUMMARY_OFF', 'The feeding summary is not switched on. The records are shown below.');

    const [{ facts, measurements }, plan, feeding, flags] = await Promise.all([
      NutritionService.loadFacts(animalId),
      NutritionService.activePlan(animalId),
      NutritionService.feedingSummary(animalId),
      NutritionService.openFlags(animalId),
    ]);
    const records = {
      animal: { species: facts.speciesCode, ageMonths: ageInMonths(facts.dateOfBirth), sex: facts.gender, weightKg: facts.weightKg, bodyConditionOutOf9: facts.bcs9 },
      earlierMeasurements: measurements.slice(0, 5).map((m: any) => ({ weightKg: m.weightKg, bodyConditionOutOf9: m.bcs9, on: String(m.measuredAt ?? m.createdAt ?? '').slice(0, 10) })),
      planInUse: plan ? { goal: plan.goal, checkedByVet: plan.validation === 'vet_reviewed', energyKcalPerDay: plan.effectiveKcal, allergies: plan.allergies, conditions: plan.conditions } : null,
      fedLast7Days: feeding.last7,
      openAlerts: flags.map((f: any) => ({ type: f.type, severity: f.severity })),
    };
    const lang = EXPLAIN_LANGUAGES[language] ? language : 'en';
    const text = await AiCopilotService.completeOnce(SYSTEM(EXPLAIN_LANGUAGES[lang]), JSON.stringify(records), { maxTokens: 400, temperature: 0.1 });
    if (!text) return { lines: [] };
    const check = onlyKnownNumbers(text, numbersIn(JSON.stringify(records)));
    if (!check.ok) {
      logger.warn('AI vet summary discarded: it contained numbers that are not in the records', { animalId, unknown: check.unknown.slice(0, 10) });
      return { lines: [] };
    }
    NutritionService.track(caller, 'vet_summary').catch(() => {});
    return { lines: summaryLines(text.replace(/[*#_`]/g, '').slice(0, 2000)) };
  }
}

export default new VetSummaryService();
