import type { PlanGoal } from './models';
import type { AnimalFacts } from './facts';
import { IDEAL_BCS9 } from './condition';
import { ageInMonths } from './facts';
import { growthEndMonths } from './companionEnergy';
export { IDEAL_BCS9 };

/**
 * Risk flags - rules first (docs/NUTRITION_PLAN.md §5.3 item 5). A flag is "something to look at", never a
 * diagnosis; every flag is stored with RULE_VERSION so it can be explained later.
 *
 * Thresholds and where they come from:
 *   - body condition outside 4-5 on the 9-point scale: AAHA nutritional screening (cited in the plan).
 *   - treats above 10% of the day's energy: the widely used WSAVA/AAHA treat guidance.
 *   - weight-change limits (2% per week loss, 5% drift while maintaining, 90 days without a weight):
 *     conservative platform defaults, pending the owner's vet validation - change them here only.
 *   - condition lost after giving birth (farm and pets): losing about half a point (5-point scale) in the first
 *     ~100 days of lactation is a warning, a full point or more is the classic sign of negative energy balance
 *     (ketosis / fertility risk) in dairy herd-health guidance. Expressed on the 9-point scale: 1 and 2 points.
 *   - herd feed vs need: feed recorded in Daily records below 80% or above 125% of the feeding table's amount over
 *     the last week (at least 4 days recorded) - a platform default, pending vet validation.
 */
export const RULE_LIMITS = {
  rapidLossPctPerWeek: 2,
  driftPct: 5,
  driftMinDays: 28,
  staleWeightDays: 90,
  treatSharePct: 10,
  transitionDays: 100,
  transitionDropWatch9: 1,
  transitionDropAct9: 2,
  groupFeedLowPct: 80,
  groupFeedHighPct: 125,
  groupFeedMinDays: 4,
  /** Milk tests (NUT-078): only a test this recent speaks for the animal now. */
  milkTestFreshDays: 30,
  /** Two high cell counts this close together = a lasting infection (the second test of a pair, monthly recording). */
  milkTestPairDays: 60,
  /** ...but at least this far apart: one slip copied onto the morning and evening entries is one test, not two. */
  milkTestPairMinDays: 14,
  /** Milk of the first days after giving birth (colostrum) has a high cell count by nature: not judged. */
  milkSccSkipDaysAfterBirth: 5,
  /** The fat-to-protein ratio is read only in early lactation (days 7-60), when an energy shortfall shows in the milk; the first
   *  week's transition milk is rich by nature. */
  milkFprFirstDay: 7,
  milkFprDaysAfterBirth: 60,
  /** A herd's pooled milk is often tested only every few months (society / private dairy): its test speaks for 90 days. */
  herdMilkTestFreshDays: 90,
  /** One pooled test this many times the herd limit (1,000 thousand at the default 400) is act now, without waiting for a second. */
  herdMilkActTimesLimit: 2.5,
} as const;

export type FlagType =
  | 'bcs_high' | 'bcs_low' | 'muscle_loss' | 'rapid_weight_loss' | 'weight_drift'
  | 'no_recent_weight' | 'treats_over_limit' | 'unsafe_food_logged'
  | 'transition_condition_loss' | 'feed_below_need' | 'feed_above_need' | 'growth_stalled'
  | 'milk_cell_count_high' | 'milk_fat_protein_high' | 'herd_milk_cells_high';

/** One milk test result from Daily records (any of the three may be missing). Cell count in thousand cells per mL. */
export interface MilkTest { date: string; fatPct: number | null; proteinPct: number | null; cellCountK: number | null }

/** The limits (master_species, or the breed's ratio limit when set; admin-set). Null = this check does not apply. */
export interface MilkTestLimits { sccLimitK: number | null; fprLimit: number | null }

/**
 * Milk test warnings (NUT-078). A flag is "something to look at", never a diagnosis.
 *  - Cell count above the species' limit on the latest test (last 30 days, not the first 5 days after giving birth): possible
 *    hidden udder infection (subclinical mastitis; the National Mastitis Council uses 200,000 cells/mL for a cow). 'act' when
 *    an earlier test 14-60 days before it was high too - a lasting infection.
 *  - Fat-to-protein ratio above the limit (the breed's when set, else the species') on the latest test with both values, taken
 *    7-60 days after giving birth: the animal may be short of energy (subclinical ketosis risk; test-day ratio above 1.5 in dairy cows).
 * The limits are data per species, so a goat's naturally higher cell count or a buffalo's rich milk raises nothing by default.
 */
export function evaluateMilkTests(input: { tests: MilkTest[]; limits: MilkTestLimits; lastBirthDate: string | null; now?: Date }): RiskFlag[] {
  const now = input.now ?? new Date();
  const out: RiskFlag[] = [];
  const dated = input.tests
    .map(x => ({ ...x, t: new Date(x.date).getTime() }))
    .filter(x => !Number.isNaN(x.t) && x.t <= now.getTime())
    .sort((a, b) => b.t - a.t);
  const fresh = (t: number) => now.getTime() - t <= RULE_LIMITS.milkTestFreshDays * DAY;

  const scc = input.limits.sccLimitK;
  const birth = input.lastBirthDate ? new Date(input.lastBirthDate).getTime() : NaN;
  const colostrum = (t: number) => !Number.isNaN(birth) && t >= birth && t - birth < (RULE_LIMITS.milkSccSkipDaysAfterBirth + 1) * DAY;
  if (scc !== null && scc > 0) {
    const withCount = dated.filter(x => x.cellCountK !== null && x.cellCountK > 0 && !colostrum(x.t));
    const latest = withCount[0];
    if (latest && fresh(latest.t) && (latest.cellCountK as number) > scc) {
      const before = withCount.find(x => latest.t - x.t >= RULE_LIMITS.milkTestPairMinDays * DAY);
      const lasting = !!before && latest.t - before.t <= RULE_LIMITS.milkTestPairDays * DAY && (before.cellCountK as number) > scc;
      out.push({ type: 'milk_cell_count_high', severity: lasting ? 'act' : 'watch',
        params: { cellCount: Math.round(latest.cellCountK as number), limit: scc, date: latest.date.slice(0, 10), times: lasting ? 2 : 1 } });
    }
  }

  const fpr = input.limits.fprLimit;
  if (fpr !== null && fpr > 0 && !Number.isNaN(birth)) {
    const latest = dated.find(x => x.fatPct !== null && x.proteinPct !== null && (x.proteinPct as number) > 0);
    if (latest && fresh(latest.t)) {
      const daysAfter = Math.floor((latest.t - birth) / DAY);
      const ratio = Math.round(((latest.fatPct as number) / (latest.proteinPct as number)) * 100) / 100;
      if (daysAfter >= RULE_LIMITS.milkFprFirstDay && daysAfter <= RULE_LIMITS.milkFprDaysAfterBirth && ratio > fpr) {
        out.push({ type: 'milk_fat_protein_high', severity: 'watch', params: { ratio, limit: fpr, days: daysAfter, date: latest.date.slice(0, 10) } });
      }
    }
  }
  return out;
}

/**
 * Herd / bulk-milk cell count (NUT-255). A cell count written on a herd's own milk entry is the herd's pooled milk: above the
 * species' bulk-milk limit (default 400 thousand per mL, the EU raw cows' milk limit) on the latest test of the last 90 days
 * (pooled milk is tested less often), some animals in the herd may have a hidden udder infection. 'act' when an earlier test
 * 14-60 days before it was high too, or when the one test is 2.5 times the limit or more.
 * No colostrum window: milk of the first days after giving birth is kept out of the pooled milk.
 */
export function evaluateHerdMilkTests(input: { tests: Array<{ date: string; cellCountK: number | null }>; bulkLimitK: number | null; now?: Date }): RiskFlag[] {
  const limit = input.bulkLimitK;
  if (limit === null || !(limit > 0)) return [];
  const now = input.now ?? new Date();
  const counted = input.tests
    .map(x => ({ ...x, t: new Date(x.date).getTime() }))
    .filter(x => !Number.isNaN(x.t) && x.t <= now.getTime() && x.cellCountK !== null && x.cellCountK > 0)
    .sort((a, b) => b.t - a.t);
  const latest = counted[0];
  if (!latest || now.getTime() - latest.t > RULE_LIMITS.herdMilkTestFreshDays * DAY || (latest.cellCountK as number) <= limit) return [];
  const before = counted.find(x => latest.t - x.t >= RULE_LIMITS.milkTestPairMinDays * DAY);
  const lasting = !!before && latest.t - before.t <= RULE_LIMITS.milkTestPairDays * DAY && (before.cellCountK as number) > limit;
  const veryHigh = (latest.cellCountK as number) >= limit * RULE_LIMITS.herdMilkActTimesLimit;
  return [{ type: 'herd_milk_cells_high', severity: lasting || veryHigh ? 'act' : 'watch',
    params: { cellCount: Math.round(latest.cellCountK as number), limit, date: latest.date.slice(0, 10) } }];
}

/**
 * Aflatoxin risk of stored feed (NUT-078, migration 152). A feed that moulds easily (the library's `aflatoxin_risk`: groundnut cake,
 * cottonseed cake, maize, compound feed by default) still in stock and held longer than 30 days - 14 days in the damp months
 * (June to December: the south-west monsoon, and the north-east monsoon in Tamil Nadu, Puducherry and south coastal Andhra) - gets a
 * storage caution. Held time is the OLDEST feed's: from when stock came into an empty store, kept across top-ups (feed_inventory.held_since).
 * One window for all of India for now; per-state months are a follow-up. Defaults pending the owner's vet.
 */
/** Defaults; the admin edits them in Admin > Farm advice & rules (farm.feed.* in FarmRules.ts) and per state (damp month). */
export const AFLATOXIN_LIMITS = { heldDays: 30, humidHeldDays: 14, humidMonths: [6, 7, 8, 9, 10, 11, 12] as readonly number[], checkPauseDays: 7 } as const;

export interface AflatoxinStorageInput {
  risky: boolean; inStock: boolean; heldSince: string | Date | null; now?: Date;
  heldDays?: number; humidHeldDays?: number;
  /** The damp months in the farm's state (master_states.damp_months, any of 1-12); missing = June to December. */
  humidMonths?: readonly number[] | null;
  /** The farmer's last "dry, no mould", which rests the caution for checkPauseDays (never more than the damp days when damp). */
  checkedAt?: string | Date | null; checkPauseDays?: number;
}

export function aflatoxinStorageRisk(input: AflatoxinStorageInput): { daysHeld: number; humid: boolean; checkedAt?: string; checkAgainOn?: string } | null {
  if (!input.risky || !input.inStock || !input.heldSince) return null;
  const now = input.now ?? new Date();
  const since = new Date(input.heldSince).getTime();
  if (Number.isNaN(since) || since > now.getTime()) return null;
  const daysHeld = Math.floor((now.getTime() - since) / DAY);
  // Month in India time (the farm's business day), not the server's UTC.
  const month = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', month: 'numeric' }).format(now));
  const months = Array.isArray(input.humidMonths) ? input.humidMonths.map(Number) : AFLATOXIN_LIMITS.humidMonths;
  const humid = months.includes(month);
  const heldDays = input.heldDays ?? AFLATOXIN_LIMITS.heldDays;
  const humidDays = Math.min(input.humidHeldDays ?? AFLATOXIN_LIMITS.humidHeldDays, heldDays);
  const limit = humid ? humidDays : heldDays;
  if (daysHeld <= limit) return null;
  // A "looks dry" check of these bags (made after they came in) rests the caution, then it asks again.
  if (input.checkedAt) {
    const checked = new Date(input.checkedAt).getTime();
    const pauseDays = input.checkPauseDays ?? AFLATOXIN_LIMITS.checkPauseDays;
    const pause = (humid ? Math.min(pauseDays, humidDays) : pauseDays) * DAY;
    if (!Number.isNaN(checked) && checked >= since && checked <= now.getTime() && now.getTime() - checked < pause) {
      return { daysHeld, humid, checkedAt: new Date(checked).toISOString(), checkAgainOn: new Date(checked + pause).toISOString() };
    }
  }
  return { daysHeld, humid };
}

export type FlagSeverity = 'info' | 'watch' | 'act';

export interface RiskFlag {
  type: FlagType;
  severity: FlagSeverity;
  params: Record<string, number | string>;
}

export interface WeightPoint { kg: number; at: string }

export interface RiskInput {
  facts: AnimalFacts;
  /** Newest first or any order - sorted here. */
  weights: WeightPoint[];
  goal: PlanGoal | null;
  feeding7d: { mealKcal: number; treatKcal: number } | null;
  /** False for an animal with no active plan (alerts that only make sense against a plan stay quiet). */
  hasPlan?: boolean;
  /** Body condition history on the 9-point scale, any order. */
  conditions?: Array<{ bcs9: number; at: string }>;
  now?: Date;
}

const DAY = 86400000;
const pct = (n: number) => Math.round(n * 10) / 10;

export function evaluateRisks(input: RiskInput): RiskFlag[] {
  const now = input.now ?? new Date();
  const flags: RiskFlag[] = [];
  const { facts } = input;

  const ideal = IDEAL_BCS9[facts.model] || IDEAL_BCS9.guidance_only;
  if (facts.bcs9 !== null) {
    if (facts.bcs9 > ideal.high) flags.push({ type: 'bcs_high', severity: facts.bcs9 >= ideal.high + 3 ? 'act' : 'watch', params: { bcs9: facts.bcs9 } });
    if (facts.bcs9 < ideal.low) flags.push({ type: 'bcs_low', severity: facts.bcs9 <= ideal.low - 2 ? 'act' : 'watch', params: { bcs9: facts.bcs9 } });
  }
  if (facts.muscleCondition && facts.muscleCondition !== 'normal') {
    flags.push({ type: 'muscle_loss', severity: facts.muscleCondition === 'mild' ? 'watch' : 'act', params: { level: facts.muscleCondition } });
  }

  const series = input.weights
    .filter(w => w.kg > 0 && !Number.isNaN(new Date(w.at).getTime()))
    .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  const latest = series[series.length - 1];

  // Only an animal that is being fed to a plan needs a recent weight; a farm animal that is never weighed is not nagged.
  if (input.hasPlan !== false && (!latest || now.getTime() - new Date(latest.at).getTime() > RULE_LIMITS.staleWeightDays * DAY)) {
    flags.push({ type: 'no_recent_weight', severity: 'info', params: { days: RULE_LIMITS.staleWeightDays } });
  }

  if (latest) {
    // Rapid loss: compare with the earliest weight in the last 6 weeks that is at least a week older.
    const windowStart = new Date(latest.at).getTime() - 42 * DAY;
    const base = series.find(w => {
      const t = new Date(w.at).getTime();
      return t >= windowStart && new Date(latest.at).getTime() - t >= 7 * DAY;
    });
    if (base) {
      const weeks = (new Date(latest.at).getTime() - new Date(base.at).getTime()) / (7 * DAY);
      const lossPctPerWeek = ((base.kg - latest.kg) / base.kg) * 100 / weeks;
      if (lossPctPerWeek > RULE_LIMITS.rapidLossPctPerWeek) {
        flags.push({ type: 'rapid_weight_loss', severity: 'act', params: { pctPerWeek: pct(lossPctPerWeek), weeks: pct(weeks) } });
      }
    }
    // NUT-077: a young pet (still in its growth age) that has not gained over two weeks or more is underfed or unwell.
    if (facts.model === 'companion_energy' && !flags.some(f => f.type === 'rapid_weight_loss')) {
      const age = ageInMonths(facts.dateOfBirth, now);
      if (age !== null && age < growthEndMonths(facts)) {
        const latestT = new Date(latest.at).getTime();
        const prior = [...series].reverse().find(w => { const d = (latestT - new Date(w.at).getTime()) / DAY; return d >= 14 && d <= 60; });
        if (prior && latest.kg <= prior.kg) flags.push({ type: 'growth_stalled', severity: 'watch', params: { days: Math.round((latestT - new Date(prior.at).getTime()) / DAY) } });
      }
    }
    // Drift while the goal is to hold weight steady - needs a plan that says so (a growing animal with no plan gains weight).
    if (input.goal === 'maintain') {
      const older = series.filter(w => new Date(latest.at).getTime() - new Date(w.at).getTime() >= RULE_LIMITS.driftMinDays * DAY
        && new Date(latest.at).getTime() - new Date(w.at).getTime() <= 120 * DAY);
      const ref = older[older.length - 1];
      if (ref) {
        const change = ((latest.kg - ref.kg) / ref.kg) * 100;
        if (Math.abs(change) > RULE_LIMITS.driftPct && !flags.some(f => f.type === 'rapid_weight_loss')) {
          flags.push({ type: 'weight_drift', severity: 'watch', params: { pct: pct(change) } });
        }
      }
    }
  }

  // Condition lost since giving birth (negative energy balance). Reference: the score nearest the birth (up to 30 days
  // before, or 14 days after); compared with the latest score taken after the birth.
  if (facts.lastBirthDate && input.conditions && input.conditions.length >= 2) {
    const birth = new Date(facts.lastBirthDate).getTime();
    const sinceBirth = (now.getTime() - birth) / DAY;
    if (!Number.isNaN(birth) && sinceBirth >= 0 && sinceBirth <= RULE_LIMITS.transitionDays) {
      const pts = input.conditions
        .filter(c => c.bcs9 > 0 && !Number.isNaN(new Date(c.at).getTime()))
        .map(c => ({ bcs9: c.bcs9, t: new Date(c.at).getTime() }))
        .sort((a, b) => a.t - b.t);
      const around = pts.filter(c => c.t >= birth - 30 * DAY && c.t <= birth + 14 * DAY);
      const ref = around.sort((a, b) => Math.abs(a.t - birth) - Math.abs(b.t - birth))[0];
      const after = pts.filter(c => c.t > birth && (!ref || c.t > ref.t));
      const last = after[after.length - 1];
      if (ref && last) {
        const drop = Math.round((ref.bcs9 - last.bcs9) * 10) / 10;
        if (drop >= RULE_LIMITS.transitionDropWatch9) {
          flags.push({
            type: 'transition_condition_loss', severity: drop >= RULE_LIMITS.transitionDropAct9 ? 'act' : 'watch',
            params: { drop5: Math.round(drop / 2 * 10) / 10, days: Math.round(sinceBirth) },
          });
        }
      }
    }
  }

  if (input.feeding7d) {
    const total = input.feeding7d.mealKcal + input.feeding7d.treatKcal;
    if (total > 0) {
      const share = (input.feeding7d.treatKcal / total) * 100;
      if (share > RULE_LIMITS.treatSharePct) flags.push({ type: 'treats_over_limit', severity: 'watch', params: { pct: pct(share) } });
    }
  }
  return flags;
}

/**
 * Whole-word matching for the unsafe-food check: "Dark chocolate cake" matches "chocolate", "grapes" matches
 * "grape", but "teaspoon" does not match "tea". A multi-word term ("cooked bone") must appear as a phrase.
 */
export function matchesUnsafe(text: string, terms: string[]): boolean {
  // \p{M}: vowel signs and other combining marks are part of a word in Hindi, Kannada, Malayalam, Tamil and Telugu.
  const words = text.toLowerCase().split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean);
  const phrase = ` ${words.join(' ')} `;
  return terms.some(term => {
    const n = term.toLowerCase().split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean).join(' ');
    if (n.length < 2) return false;
    if (n.includes(' ')) return phrase.includes(` ${n} `) || phrase.includes(` ${n}s `);
    return words.some(w => w === n || w === `${n}s` || w === `${n}es`);
  });
}

/**
 * A flock / pig batch / pond fed well below or above its feeding table over the last week. Only judged when enough
 * days are recorded - a farmer who records twice a week is not told the animals are starving.
 */
export function evaluateRationFeed(input: { plannedKgPerDay: number; recorded: Array<{ date: string; kg: number }>; now?: Date }): RiskFlag[] {
  // A ration is one amount every day: each recorded day is judged against that amount (NUT-179), by the same rule as a feeding table.
  const suggestedByDay = new Map<string, number>();
  for (const r of input.recorded) suggestedByDay.set(r.date.slice(0, 10), input.plannedKgPerDay);
  return evaluateGroupFeed({ suggestedByDay, recorded: input.recorded, now: input.now });
}

export function evaluateGroupFeed(input: {
  /** What the table said for each day (date -> kg): each recorded day is judged against ITS OWN day's table value. */
  suggestedByDay: Map<string, number>;
  recorded: Array<{ date: string; kg: number }>;
  now?: Date;
}): RiskFlag[] {
  const now = input.now ?? new Date();
  const since = now.getTime() - 7 * DAY;
  const byDay = new Map<string, number>();
  for (const r of input.recorded) {
    const t = new Date(r.date).getTime();
    if (Number.isNaN(t) || t < since || t > now.getTime() || !(r.kg >= 0)) continue;
    const key = r.date.slice(0, 10);
    byDay.set(key, (byDay.get(key) || 0) + r.kg);
  }
  if (byDay.size < RULE_LIMITS.groupFeedMinDays) return [];
  // Fed vs the table, summed over the recorded days only: a flock fed exactly to the table is 100% on every day, also on the
  // day it moves to the next age band (comparing with today's band for the whole week raised false alerts at band changes).
  let fed = 0;
  let needed = 0;
  for (const [day, kg] of byDay) {
    const table = input.suggestedByDay.get(day);
    if (table === undefined || table <= 0) continue;
    fed += kg;
    needed += table;
  }
  if (needed <= 0) return [];
  const ratio = (fed / needed) * 100;
  if (ratio < RULE_LIMITS.groupFeedLowPct) return [{ type: 'feed_below_need', severity: 'watch', params: { pct: Math.round(ratio), days: byDay.size } }];
  if (ratio > RULE_LIMITS.groupFeedHighPct) return [{ type: 'feed_above_need', severity: 'watch', params: { pct: Math.round(ratio), days: byDay.size } }];
  return [];
}
