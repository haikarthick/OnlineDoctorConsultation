import database from '../utils/database';
import { CodedError } from '../utils/errors';

/**
 * A vet's check of a vaccine plan's values (VPR-135; owner 2026-12-23 "use the defaults", docs/modules/practice-defaults-2026-12-23.md).
 * The platform does not vouch for doses and intervals itself: an admin records which vet checked each plan and when. Nothing changes for
 * families or vets because of a check; it is the record that a vet looked. A plan edited after its latest check says so.
 */
const isId = (v: unknown) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));

class VaccinePlanCheckService {
  /** The latest check of every plan, with how many checks it has had and whether it changed since. */
  async list() {
    const r = await database.query(
      `SELECT DISTINCT ON (c.protocol_id) c.protocol_id AS "protocolId", c.vet_name AS "vetName", c.registration, to_char(c.checked_on, 'YYYY-MM-DD') AS "checkedOn",
              c.note, c.recorded_at AS "recordedAt", (p.updated_at > c.recorded_at) AS "changedSince",
              (SELECT COUNT(*)::int FROM vaccine_protocol_checks x WHERE x.protocol_id = c.protocol_id) AS checks
         FROM vaccine_protocol_checks c JOIN vaccine_protocols p ON p.id = c.protocol_id
        ORDER BY c.protocol_id, c.recorded_at DESC, c.id DESC`);
    return r.rows;
  }

  async record(protocolId: string, adminId: string, body: { vetName?: unknown; registration?: unknown; checkedOn?: unknown; note?: unknown }) {
    const name = String(body.vetName ?? '').trim();
    const reg = String(body.registration ?? '').trim();
    const on = String(body.checkedOn ?? '').trim();
    if (name.length < 3 || reg.length < 3) throw new CodedError(400, 'ADM_PLAN_CHECK_WHO', "Write the checking vet's name and registration number (at least 3 characters each). Both are kept with the plan.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(on) || Number.isNaN(Date.parse(on)) || on > new Date(Date.now() + 86400000).toISOString().slice(0, 10)) {
      throw new CodedError(400, 'ADM_PLAN_CHECK_DATE', 'Pick the day the vet checked the plan. It cannot be in the future.');
    }
    const p = isId(protocolId) ? (await database.query(`SELECT id, name FROM vaccine_protocols WHERE id = $1`, [protocolId])).rows[0] : null;
    if (!p) throw new CodedError(404, 'ADM_PLAN_GONE', 'This vaccine plan is no longer there. Reload the list.');
    const r = await database.query(
      `INSERT INTO vaccine_protocol_checks (protocol_id, vet_name, registration, checked_on, note, recorded_by) VALUES ($1, $2, $3, $4::date, $5, $6)
       RETURNING id, to_char(checked_on, 'YYYY-MM-DD') AS "checkedOn", recorded_at AS "recordedAt"`,
      [p.id, name.slice(0, 150), reg.slice(0, 80), on, String(body.note ?? '').trim().slice(0, 1000) || null, adminId]);
    await database.query(`INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, 'vaccine_plan_checked', 'vaccine_protocols', 'vaccine_protocol', $2, $3)`,
      [adminId, p.id, JSON.stringify({ plan: p.name, vet: name, registration: reg, checkedOn: on })]);
    return r.rows[0];
  }
}

export default new VaccinePlanCheckService();
