import database from '../../utils/database';
import logger from '../../utils/logger';
import { CodedError } from '../../utils/errors';
import { matchesUnsafe } from './engine/rules';
import NutritionNotifier from './NutritionNotifier';

/**
 * Pet food recalls (NUT-089, J2.5). There is no recall feed for India yet, so an admin types the recall (owner decision
 * 2026-12-08). Only the people whose animal was fed that product are told: what, which batch, and to stop feeding and
 * contact the shop or vet. A match is the product name (or another name the admin adds) appearing in a feeding entry of
 * the last 90 days, by the same word rule as the unsafe-food check.
 */
const LOOKBACK_DAYS = 90;

export interface Recall { id: string; product: string; matchTerms: string[]; batches: string | null; reason: string; createdAt: string; withdrawnAt: string | null }

const shape = (x: any): Recall => ({
  id: x.id, product: x.product, matchTerms: x.match_terms || [], batches: x.batches || null, reason: x.reason,
  createdAt: x.created_at, withdrawnAt: x.withdrawn_at || null,
});
const termsOf = (r: Recall) => [r.product, ...r.matchTerms].filter(t => t && t.trim().length >= 2);

class RecallService {
  private async active(): Promise<Recall[]> {
    const r = await database.query(`SELECT * FROM nutrition_recalls WHERE withdrawn_at IS NULL ORDER BY created_at DESC`);
    return r.rows.map(shape);
  }

  /** Feeding entries of the look-back window, one row per animal and label. */
  private async recentLabels(animalId?: string): Promise<Array<{ animalId: string; label: string; lastFedOn: string }>> {
    const r = await database.query(
      `SELECT l.animal_id, l.label, MAX(l.fed_on)::text AS last_fed_on
         FROM nutrition_feeding_logs l JOIN animals a ON a.id = l.animal_id AND a.is_active = true
        WHERE l.fed_on > app_today() - $1::int ${animalId ? 'AND l.animal_id = $2' : ''}
        GROUP BY l.animal_id, l.label`,
      animalId ? [LOOKBACK_DAYS, animalId] : [LOOKBACK_DAYS]);
    return r.rows.map((x: any) => ({ animalId: x.animal_id, label: x.label, lastFedOn: x.last_fed_on }));
  }

  /** Admin list: every recall, newest first, with how many animals it reached. */
  async list(): Promise<Array<Recall & { animals: number }>> {
    const r = await database.query(`SELECT * FROM nutrition_recalls ORDER BY withdrawn_at IS NOT NULL, created_at DESC LIMIT 200`);
    const recalls: Recall[] = r.rows.map(shape);
    const labels = await this.recentLabels();
    return recalls.map(rc => ({ ...rc, animals: new Set(labels.filter(l => matchesUnsafe(l.label, termsOf(rc))).map(l => l.animalId)).size }));
  }

  async create(input: { product: string; matchTerms?: string[]; batches?: string | null; reason: string }, adminId: string): Promise<Recall & { told: number }> {
    const product = String(input.product || '').trim();
    if (product.length < 2) throw new CodedError(400, 'NUT_RECALL_PRODUCT', 'Write the product name as it appears on the pack.');
    const reason = String(input.reason || '').trim();
    if (!reason) throw new CodedError(400, 'NUT_RECALL_REASON', 'Say why the product is recalled, so owners know how serious it is.');
    const terms = (input.matchTerms || []).map(t => String(t).trim()).filter(t => t.length >= 2).slice(0, 10);
    const r = await database.query(
      `INSERT INTO nutrition_recalls (product, match_terms, batches, reason, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [product.slice(0, 200), terms, input.batches ? String(input.batches).trim().slice(0, 500) : null, reason, adminId]);
    const recall = shape(r.rows[0]);
    let told = 0;
    for (const l of await this.recentLabels()) {
      if (matchesUnsafe(l.label, termsOf(recall))) told += await NutritionNotifier.recallFound(l.animalId, recall);
    }
    return { ...recall, told };
  }

  async withdraw(id: string, adminId: string): Promise<void> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new CodedError(404, 'NUT_RECALL_NOT_FOUND', 'That recall is no longer listed. Refresh the page.');
    const r = await database.query(
      `UPDATE nutrition_recalls SET withdrawn_at = NOW(), withdrawn_by = $2 WHERE id = $1 AND withdrawn_at IS NULL RETURNING id`, [id, adminId]);
    if (!r.rows[0]) throw new CodedError(404, 'NUT_RECALL_NOT_FOUND', 'That recall is no longer listed. Refresh the page.');
  }

  /** The active recalls this animal was fed in the look-back window (shown on its Nutrition panel). */
  async forAnimal(animalId: string): Promise<Array<{ id: string; product: string; batches: string | null; reason: string; lastFedOn: string }>> {
    const recalls = await this.active();
    if (!recalls.length) return [];
    const labels = await this.recentLabels(animalId);
    return recalls.flatMap(rc => {
      const hit = labels.filter(l => matchesUnsafe(l.label, termsOf(rc)));
      if (!hit.length) return [];
      return [{ id: rc.id, product: rc.product, batches: rc.batches, reason: rc.reason, lastFedOn: hit.map(h => h.lastFedOn).sort().pop()! }];
    });
  }

  /** A new feeding entry names a recalled product: the owner is told once. Never blocks the save. */
  async onFeedingLogged(animalId: string, label: string): Promise<void> {
    try {
      for (const rc of await this.active()) {
        if (matchesUnsafe(label, termsOf(rc))) await NutritionNotifier.recallFound(animalId, rc);
      }
    } catch (err: any) { logger.warn('Recall check after a feeding entry failed', { animalId, error: err.message }); }
  }
}

export default new RecallService();
