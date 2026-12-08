import database from '../../utils/database';
import { CodedError } from '../../utils/errors';

/**
 * States and districts of India, from the official Local Government Directory (migration 090). One list for every
 * place a farm, a listing or an outbreak notice names, so "same district" really is the same district. Admins keep it
 * up to date in Master Data > Places (owner decision 2026-12-08).
 */
export interface Place {
  code: number; name: string; labelHi: string | null; labelKn: string | null; labelMl: string | null;
  labelTa: string | null; labelTe: string | null; isActive: boolean;
}
export interface StatePlace extends Place { isUnionTerritory: boolean }
export interface DistrictPlace extends Place { stateCode: number }

const LABELS = ['labelHi', 'labelKn', 'labelMl', 'labelTa', 'labelTe'] as const;
const LABEL_COL: Record<typeof LABELS[number], string> = { labelHi: 'label_hi', labelKn: 'label_kn', labelMl: 'label_ml', labelTa: 'label_ta', labelTe: 'label_te' };

const mapPlace = (r: any) => ({
  code: Number(r.code), name: r.name, labelHi: r.label_hi, labelKn: r.label_kn, labelMl: r.label_ml,
  labelTa: r.label_ta, labelTe: r.label_te, isActive: r.is_active !== false,
});

class PlacesService {
  async states(activeOnly = true): Promise<StatePlace[]> {
    const r = await database.query(`SELECT * FROM master_states ${activeOnly ? 'WHERE is_active' : ''} ORDER BY name`);
    return r.rows.map((x: any) => ({ ...mapPlace(x), isUnionTerritory: !!x.is_union_territory }));
  }

  async districts(stateCode: number, activeOnly = true): Promise<DistrictPlace[]> {
    if (!Number.isInteger(stateCode)) throw new CodedError(400, 'PLACE_STATE_FIRST', 'Choose the state first.');
    const r = await database.query(
      `SELECT * FROM master_districts WHERE state_code = $1 ${activeOnly ? 'AND is_active' : ''} ORDER BY name`, [stateCode]);
    return r.rows.map((x: any) => ({ ...mapPlace(x), stateCode: Number(x.state_code) }));
  }

  /**
   * The names that go with a chosen state and district, after checking the district is in that state. Either may be
   * null (not chosen); a district without a state is refused.
   */
  async resolve(stateCode: number | null | undefined, districtCode: number | null | undefined): Promise<{ stateCode: number | null; state: string | null; districtCode: number | null; district: string | null }> {
    const sc = stateCode === null || stateCode === undefined ? null : Number(stateCode);
    const dc = districtCode === null || districtCode === undefined ? null : Number(districtCode);
    if (dc !== null && sc === null) throw new CodedError(400, 'PLACE_STATE_FIRST', 'Choose the state first.');
    let state: string | null = null;
    let district: string | null = null;
    if (sc !== null) {
      const s = await database.query(`SELECT name FROM master_states WHERE code = $1 AND is_active`, [sc]);
      if (!s.rows[0]) throw new CodedError(400, 'PLACE_STATE_FROM_LIST', 'Choose the state from the list.');
      state = s.rows[0].name;
    }
    if (dc !== null) {
      const d = await database.query(`SELECT name FROM master_districts WHERE code = $1 AND state_code = $2 AND is_active`, [dc, sc]);
      if (!d.rows[0]) throw new CodedError(400, 'PLACE_DISTRICT_FROM_LIST', 'Choose the district from the list for this state.');
      district = d.rows[0].name;
    }
    return { stateCode: sc, state, districtCode: dc, district };
  }

  // ── Admin: keep the list up to date ──
  async addDistrict(input: { code: number; stateCode: number; name: string } & Partial<Record<typeof LABELS[number], string | null>>): Promise<DistrictPlace> {
    const s = await database.query(`SELECT 1 FROM master_states WHERE code = $1`, [input.stateCode]);
    if (!s.rows[0]) throw new CodedError(400, 'PLACE_STATE_FROM_LIST', 'Choose the state from the list.');
    const dup = await database.query(`SELECT 1 FROM master_districts WHERE code = $1`, [input.code]);
    if (dup.rows[0]) throw new CodedError(409, 'PLACE_CODE_TAKEN', 'A district already has that LGD code. Check the code on lgdirectory.gov.in.');
    const r = await database.query(
      `INSERT INTO master_districts (code, state_code, name, label_hi, label_kn, label_ml, label_ta, label_te)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [input.code, input.stateCode, input.name.trim(), ...LABELS.map(k => input[k] || null)]);
    return { ...mapPlace(r.rows[0]), stateCode: Number(r.rows[0].state_code) };
  }

  async updatePlace(kind: 'state' | 'district', code: number, input: { name?: string } & Partial<Record<typeof LABELS[number], string | null>>): Promise<void> {
    const table = kind === 'state' ? 'master_states' : 'master_districts';
    const sets: string[] = [];
    const params: any[] = [];
    if (input.name !== undefined) { params.push(input.name.trim()); sets.push(`name = $${params.length}`); }
    for (const k of LABELS) if (input[k] !== undefined) { params.push(input[k] || null); sets.push(`${LABEL_COL[k]} = $${params.length}`); }
    if (!sets.length) return;
    params.push(code);
    const r = await database.query(`UPDATE ${table} SET ${sets.join(', ')}, updated_at = NOW() WHERE code = $${params.length}`, params);
    if (!r.rowCount) throw new CodedError(404, 'PLACE_NOT_FOUND', 'That place is not in the list any more. Refresh the page.');
    // Farms and listings keep the name they show; renaming a place renames it everywhere it is chosen.
    if (input.name !== undefined) {
      const col = kind === 'state' ? 'state' : 'district';
      await database.query(`UPDATE enterprises SET ${col} = $1, updated_at = NOW() WHERE ${col}_code = $2`, [input.name.trim(), code]);
    }
  }

  async setActive(kind: 'state' | 'district', code: number, active: boolean): Promise<void> {
    const table = kind === 'state' ? 'master_states' : 'master_districts';
    const r = await database.query(`UPDATE ${table} SET is_active = $1, updated_at = NOW() WHERE code = $2`, [active, code]);
    if (!r.rowCount) throw new CodedError(404, 'PLACE_NOT_FOUND', 'That place is not in the list any more. Refresh the page.');
  }
}

export default new PlacesService();
