import database from '../utils/database';
import logger from '../utils/logger';

/**
 * Marks rows an admin entered while acting as the person (EN-16, VPR-201 / 225). One lookup in `act_as_writes` (filled by one trigger,
 * migration 114) for a whole list, so every screen shows the same "Entered by Platform support" line. Rows nobody acted on are untouched.
 * `enteredBy` is the admin's first name, shown as "Platform support (first name)" (owner decision Q4).
 */
export async function markEnteredByAdmin<T extends { id?: string }>(table: string, rows: T[]): Promise<T[]> {
  const ids = rows.map(r => r.id).filter(Boolean) as string[];
  if (ids.length === 0) return rows;
  try {
    const r = await database.query(
      `SELECT w.row_id, MIN(a.first_name) AS first_name, MIN(p.first_name) AS person
         FROM act_as_writes w JOIN users a ON a.id = w.admin_id JOIN users p ON p.id = w.person_id
        WHERE w.table_name = $1 AND w.row_id = ANY($2::uuid[]) AND w.op = 'I' GROUP BY w.row_id`,
      [table, ids]
    );
    if (r.rows.length === 0) return rows;
    const by = new Map<string, any>(r.rows.map((x: any) => [String(x.row_id), x]));
    for (const row of rows as any[]) {
      const hit = by.get(String(row.id));
      if (hit) { row.enteredByAdmin = true; row.enteredBy = hit.first_name; row.enteredFor = hit.person; }
    }
  } catch (err: any) {
    // The list itself is more important than this line, but a failure is logged: a silent one would hide that support wrote the record.
    logger.warn('Could not read who entered these rows', { table, error: err?.message });
  }
  return rows;
}
