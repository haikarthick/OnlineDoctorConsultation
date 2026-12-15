import database from '../utils/database';
import logger from '../utils/logger';
import { CodedError } from '../utils/errors';
import AiCopilotService from './AiCopilotService';
import FeedInventoryService from './FeedInventoryService';

/**
 * "Scan label" and "Speak" for the daily feed entry (NUT-081, J2.2). They only SUGGEST which stock feed and how much;
 * the person checks and saves through the one ordinary entry. Nothing is written or stored here. Off unless an admin
 * turns it on. What is sent: the photo or voice note, and the names of the farm's feeds.
 */
export async function isFeedDraftAvailable(): Promise<boolean> {
  if (!AiCopilotService.isConfigured()) return false;
  try {
    const r = await database.query(`SELECT value FROM system_settings WHERE key = 'farm.feed_draft.enabled'`);
    return ['true', '1'].includes(String(r.rows[0]?.value ?? '').trim().toLowerCase());
  } catch (err: any) {
    logger.warn('farm.feed_draft.enabled read failed - treating as off', { error: err.message });
    return false;
  }
}

export interface FeedDraft { feedId: string | null; quantityKg: number | null; heard: string | null }

/** Accepts only a feed number from the list given and a sensible positive amount. Anything else stays empty. */
export function readDraft(text: string | null, feedIds: string[]): { feedId: string | null; quantityKg: number | null } {
  const empty = { feedId: null, quantityKg: null };
  const json = text?.match(/\{[^{}]*\}/)?.[0];
  if (!json) return empty;
  try {
    const v = JSON.parse(json);
    const feedId = Number.isInteger(v.feed) ? feedIds[v.feed - 1] ?? null : null;
    const q = v.quantityKg;
    return { feedId, quantityKg: typeof q === 'number' && q > 0 && q <= 100000 ? q : null };
  } catch { return empty; }
}

const ASK = (names: string[]) => `These are the feeds in a farm store, numbered:
${names.map((n, i) => `${i + 1}. ${n}`).join('\n') || '(none)'}
Reply with ONLY one JSON object with the keys "feed" and "quantityKg". "feed" is the number of the feed meant, or null when none clearly matches. "quantityKg" is the amount of feed given, in kilograms, only when it is clearly stated, else null. Never guess.`;

/** Accepts a short food name and a sensible number of grams. Anything else stays empty. */
export function readPetDraft(text: string | null): { label: string | null; grams: number | null } {
  const empty = { label: null, grams: null };
  const json = text?.match(/\{[^{}]*\}/)?.[0];
  if (!json) return empty;
  try {
    const v = JSON.parse(json);
    const label = typeof v.food === 'string' && v.food.trim() ? v.food.trim().slice(0, 200) : null;
    return { label, grams: typeof v.grams === 'number' && v.grams > 0 && v.grams <= 20000 ? v.grams : null };
  } catch { return empty; }
}

const ASK_PET = `Reply with ONLY one JSON object with the keys "food" (the name of the food given) and "grams" (the amount in grams, only when clearly stated). Use null for anything not stated. Never guess.`;

class FeedDraftService {
  /** The pet feeding entry: a food name and grams. Same switch as the farm entry; the caller checks the animal first. */
  async draftPet(input: { kind: 'label' | 'speech'; data: string; mimeType: string; language: string }): Promise<{ label: string | null; grams: number | null; heard: string | null }> {
    if (!(await isFeedDraftAvailable())) throw new CodedError(403, 'FEED_DRAFT_OFF', 'Scanning and speaking are not switched on. Fill in the entry yourself.');
    const failed = () => new CodedError(503, 'FEED_DRAFT_FAILED', 'That could not be read just now. Fill in the entry yourself, or try again.');
    if (input.kind === 'label') {
      const answer = await AiCopilotService.completeVision(ASK_PET, 'This is a photo of a pet food pack. A pack size printed on it is NOT the amount given: use "grams": null.', input.data, input.mimeType);
      if (answer === null) throw failed();
      return { label: readPetDraft(answer).label, grams: null, heard: null };
    }
    const heard = await AiCopilotService.transcribe(Buffer.from(input.data, 'base64'), input.mimeType, input.language);
    if (!heard) throw failed();
    const answer = await AiCopilotService.completeOnce(ASK_PET, heard, { maxTokens: 600, temperature: 0 });
    return { ...readPetDraft(answer), heard: heard.slice(0, 300) };
  }

  async draft(input: { enterpriseId: string; kind: 'label' | 'speech'; data: string; mimeType: string; language: string }): Promise<FeedDraft> {
    if (!(await isFeedDraftAvailable())) throw new CodedError(403, 'FEED_DRAFT_OFF', 'Scanning and speaking are not switched on. Fill in the entry yourself.');
    const failed = () => new CodedError(503, 'FEED_DRAFT_FAILED', 'That could not be read just now. Fill in the entry yourself, or try again.');
    const { items } = await FeedInventoryService.listFeeds(input.enterpriseId);
    const names: string[] = items.map((f: any) => f.feedName);
    const ids: string[] = items.map((f: any) => f.id);

    if (input.kind === 'label') {
      const answer = await AiCopilotService.completeVision(ASK(names), 'This is a photo of a feed bag label. A bag size printed on it is NOT the amount given: use "quantityKg": null.', input.data, input.mimeType);
      if (answer === null) throw failed();
      return { feedId: readDraft(answer, ids).feedId, quantityKg: null, heard: null };
    }
    const heard = await AiCopilotService.transcribe(Buffer.from(input.data, 'base64'), input.mimeType, input.language);
    if (!heard) throw failed();
    const answer = await AiCopilotService.completeOnce(ASK(names), heard, { maxTokens: 600, temperature: 0 });
    return { ...readDraft(answer, ids), heard: heard.slice(0, 300) };
  }
}

export default new FeedDraftService();
