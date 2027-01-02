import database from '../utils/database';
import { CodedError, NotFoundError } from '../utils/errors';

/** Diseases a vet must report to the Block or District Veterinary Officer (VPR-134): one list, kept by the admin, shown while a diagnosis is typed. */
const COLUMNS = `id, name, other_names AS "otherNames", spreads_to_people AS "spreadsToPeople", is_active AS "isActive"`;
interface DiseaseInput { otherNames?: string[]; spreadsToPeople: boolean }

class ReportableDiseaseService {
  async list(activeOnly: boolean): Promise<any[]> {
    return (await database.query(`SELECT ${COLUMNS} FROM reportable_diseases ${activeOnly ? 'WHERE is_active' : ''} ORDER BY is_active DESC, name`)).rows;
  }

  async create(data: DiseaseInput & { name: string }, adminId: string): Promise<any> {
    const r = await database.query(
      `INSERT INTO reportable_diseases (name, other_names, spreads_to_people, updated_by) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING ${COLUMNS}`,
      [data.name.trim(), data.otherNames || [], data.spreadsToPeople, adminId]);
    if (!r.rows[0]) throw new CodedError(409, 'MD_DISEASE_EXISTS', 'This disease is already on the list. Open it there and change it.');
    return r.rows[0];
  }

  /** The name is fixed: the starting list is matched on it, so a renamed row would come back on the next start. */
  async update(id: string, data: DiseaseInput & { isActive: boolean }, adminId: string): Promise<any> {
    const r = /^[0-9a-f-]{36}$/i.test(id) ? await database.query(
      `UPDATE reportable_diseases SET other_names = $2, spreads_to_people = $3, is_active = $4, updated_by = $5, updated_at = NOW() WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, data.otherNames || [], data.spreadsToPeople, data.isActive, adminId]) : { rows: [] as any[] };
    if (!r.rows[0]) throw new NotFoundError('Disease', id, 'GEN_MISSING');
    return r.rows[0];
  }
}

export default new ReportableDiseaseService();
