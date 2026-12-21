import database from '../utils/database';
import { CodedError, NotFoundError } from '../utils/errors';
import { matchesUnsafe } from './nutrition/engine/rules';

/**
 * Medicines that must not be used in animals (VPR-070): the one list an admin keeps, read wherever a medicine is prescribed, billed or put
 * in stock. 'food' rules apply only to animals kept for milk, meat or eggs. Names match whole words, so "Diclofenac 75 mg" is caught and
 * "Diclofen-free balm" typed as one word is not.
 */
export interface MedicineRule { id: string; name: string; otherNames: string[]; appliesTo: 'all' | 'food'; basis: string | null; isActive: boolean }
const COLUMNS = `id, name, other_names AS "otherNames", applies_to AS "appliesTo", basis, is_active AS "isActive"`;

export function findBanned(medicine: string, food: boolean, rules: MedicineRule[]): MedicineRule | undefined {
  return rules.find(r => r.isActive && (r.appliesTo === 'all' || food) && matchesUnsafe(medicine, [r.name, ...r.otherNames]));
}

class MedicineRuleService {
  async list(): Promise<MedicineRule[]> {
    return (await database.query(`SELECT ${COLUMNS} FROM medicine_rules ORDER BY is_active DESC, name`)).rows;
  }

  /** Refuses, in plain words, when one of these medicines is banned for the animal. */
  async assertAllowed(medicines: string[], food: boolean): Promise<void> {
    const named = medicines.filter(m => m && m.trim());
    if (!named.length) return;
    const rules = await this.list();
    for (const label of named) {
      const hit = findBanned(label, food, rules);
      if (!hit) continue;
      const params = { label: label.trim().slice(0, 120), name: hit.name };
      if (hit.appliesTo === 'all') {
        throw new CodedError(400, 'RX_BANNED_ALL', `${params.label}: ${hit.name} is banned for animals in India. Choose another medicine. Nothing was saved.`, params);
      }
      throw new CodedError(400, 'RX_BANNED_FOOD', `${params.label}: ${hit.name} is banned for animals kept for milk, meat or eggs. Choose another medicine. Nothing was saved.`, params);
    }
  }

  async create(data: { name: string; otherNames?: string[]; appliesTo: string; basis?: string | null }, adminId: string): Promise<MedicineRule> {
    const r = await database.query(
      `INSERT INTO medicine_rules (name, other_names, applies_to, basis, updated_by) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING ${COLUMNS}`,
      [data.name.trim(), data.otherNames || [], data.appliesTo, data.basis || null, adminId]);
    if (!r.rows[0]) throw new CodedError(409, 'RX_RULE_EXISTS', 'This medicine is already on the list. Open it there and change it.');
    return r.rows[0];
  }

  /** The name stays as it is: it is what the starting list is matched on, so a renamed row would come back on the next start. */
  async update(id: string, data: { otherNames?: string[]; appliesTo: string; basis?: string | null; isActive: boolean }, adminId: string): Promise<MedicineRule> {
    const r = /^[0-9a-f-]{36}$/i.test(id) ? await database.query(
      `UPDATE medicine_rules SET other_names = $2, applies_to = $3, basis = $4, is_active = $5, updated_by = $6, updated_at = NOW() WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, data.otherNames || [], data.appliesTo, data.basis || null, data.isActive, adminId]) : { rows: [] as any[] };
    if (!r.rows[0]) throw new NotFoundError('Medicine rule', id, 'GEN_MISSING');
    return r.rows[0];
  }
}

export default new MedicineRuleService();
