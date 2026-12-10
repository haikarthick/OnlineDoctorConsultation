import database from '../../utils/database';
import logger from '../../utils/logger';
import { CodedError } from '../../utils/errors';
import AiCopilotService from '../AiCopilotService';
import NutritionAccess, { type Caller } from './NutritionAccess';
import NutritionService from './NutritionService';

/**
 * A body condition score SUGGESTED from a photo (NUT-079, J2.1). It writes nothing: the person accepts or changes the
 * score and saves it through the ordinary body entry. Off unless an admin turns it on (after testing accuracy) and an AI key is set.
 * What is sent: the photo and the kind of animal. No names, owner or place. The photo is not stored here.
 */
export async function isPhotoBcsAvailable(): Promise<boolean> {
  if (!AiCopilotService.isConfigured()) return false;
  try {
    const r = await database.query(`SELECT value FROM system_settings WHERE key = 'nutrition.photo_bcs.enabled'`);
    return ['true', '1'].includes(String(r.rows[0]?.value ?? '').trim().toLowerCase());
  } catch (err: any) {
    logger.warn('nutrition.photo_bcs.enabled read failed - treating as off', { error: err.message });
    return false;
  }
}

export type PhotoBcsResult = { score: number; scale: 5 | 9; confidence: 'low' | 'medium' | 'high' } | { score: null; scale: 5 | 9; confidence: null };

/** Accepts only the exact shape asked for, with a whole or half score inside the scale. Anything else is "not clear". */
export function readSuggestion(text: string | null, scale: 5 | 9): PhotoBcsResult {
  const none: PhotoBcsResult = { score: null, scale, confidence: null };
  const json = text?.match(/\{[^{}]*\}/)?.[0];
  if (!json) return none;
  try {
    const v = JSON.parse(json);
    const score = v.score;
    if (typeof score !== 'number' || score < 1 || score > scale || (score * (scale === 5 ? 2 : 1)) % 1 !== 0) return none;
    if (!['low', 'medium', 'high'].includes(v.confidence)) return none;
    return { score, scale, confidence: v.confidence };
  } catch { return none; }
}

class PhotoBcsService {
  async suggest(animalId: string, imageBase64: string, mimeType: string, caller: Caller): Promise<PhotoBcsResult> {
    await NutritionAccess.forAnimal(animalId, caller, 'write');
    if (!(await isPhotoBcsAvailable())) throw new CodedError(403, 'NUT_PHOTO_OFF', 'Scoring from a photo is not switched on. Choose the score yourself.');
    const { facts } = await NutritionService.loadFacts(animalId);
    // Dogs, cats and other pets are scored out of 9, farm animals out of 5 - horses out of 9.
    const scale: 5 | 9 = ['companion_energy', 'equine_dm', 'guidance_only'].includes(facts.model) ? 9 : 5;
    const answer = await AiCopilotService.completeVision(
      `You score the body condition of an animal from one photo on a scale of 1 to ${scale} (1 very thin, ${scale} very fat). Reply with ONLY JSON like {"score": 3, "confidence": "low"}. confidence is low, medium or high. If the whole animal is not clearly visible reply {"score": null}.`,
      `Kind of animal: ${facts.speciesCode}.`, imageBase64, mimeType);
    if (answer === null) throw new CodedError(503, 'NUT_PHOTO_FAILED', 'The photo could not be checked just now. Choose the score yourself, or try again later.');
    NutritionService.track(caller, 'photo_bcs').catch(() => {});
    return readSuggestion(answer, scale);
  }
}

export default new PhotoBcsService();
