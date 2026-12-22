import database from '../utils/database';
import { CodedError } from '../utils/errors';

const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const refuse = (status: number, code: string, message: string): never => { throw new CodedError(status, code, message); };

const SELECT = `r.id, r.kind, r.village, r.round_date::text AS "roundDate", r.visit_charge::float8 AS "visitCharge", r.notes,
  r.closed_at AS "closedAt", r.created_at AS "createdAt",
  (SELECT COUNT(DISTINCT v.owner_id)::int FROM clinic_visits v WHERE v.round_id = r.id AND v.cancelled_at IS NULL) AS households,
  (SELECT COUNT(*)::int FROM clinic_visits v WHERE v.round_id = r.id AND v.cancelled_at IS NULL) AS receipts,
  (SELECT COALESCE(SUM(v.total), 0)::float8 FROM clinic_visits v WHERE v.round_id = r.id AND v.cancelled_at IS NULL) AS billed,
  (SELECT COALESCE(SUM(p.amount), 0)::float8 FROM clinic_visit_payments p JOIN clinic_visits v ON v.id = p.visit_id
    WHERE v.round_id = r.id AND v.cancelled_at IS NULL) AS collected`;

/**
 * VPR-138: a clinic's village round or vaccination camp. It is only a label on the clinic's own receipts (one receipt
 * per household), so the money, the medicines and the animal's history stay where every other visit keeps them.
 */
class ClinicRoundService {
  async list(hospitalId: string): Promise<any[]> {
    const r = await database.query(`SELECT ${SELECT} FROM clinic_rounds r WHERE r.hospital_id = $1 ORDER BY r.round_date DESC, r.created_at DESC LIMIT 30`, [hospitalId]);
    return r.rows;
  }

  async start(hospitalId: string, userId: string, input: any): Promise<any> {
    const village = String(input?.village || '').trim().slice(0, 120);
    if (!village) refuse(400, 'DESK_ROUND_VILLAGE', 'Write the village or place of the round. Nothing was saved.');
    const kind = input?.kind === 'camp' ? 'camp' : 'round';
    const charge = input?.visitCharge === undefined || input?.visitCharge === null || input?.visitCharge === '' ? 0 : Number(input.visitCharge);
    if (!Number.isFinite(charge) || charge < 0 || charge > 100000) refuse(400, 'DESK_ROUND_CHARGE', 'The visit charge must be a number from 0 to 1,00,000. Nothing was saved.');
    const day = isDay(input?.roundDate) ? input.roundDate : null;
    const r = await database.query(
      `INSERT INTO clinic_rounds (hospital_id, kind, village, round_date, visit_charge, notes, created_by)
       VALUES ($1, $2, $3, COALESCE($4::date, app_today()), $5, $6, $7) RETURNING id`,
      [hospitalId, kind, village, day, charge, String(input?.notes || '').trim().slice(0, 500) || null, userId]);
    return this.one(hospitalId, r.rows[0].id);
  }

  async close(hospitalId: string, roundId: string): Promise<any> {
    const r = await database.query(`UPDATE clinic_rounds SET closed_at = COALESCE(closed_at, NOW()) WHERE id = $1 AND hospital_id = $2 RETURNING id`, [roundId, hospitalId]);
    if (!r.rows.length) refuse(404, 'DESK_ROUND_NOT_FOUND', 'We could not find that round at this clinic. Open the Money tab again to see the rounds.');
    return this.one(hospitalId, roundId);
  }

  /** The round a receipt is tagged to must be this clinic's and still open. */
  async assertOpen(hospitalId: string, roundId: string): Promise<void> {
    const r = await database.query(`SELECT closed_at FROM clinic_rounds WHERE id = $1 AND hospital_id = $2`, [roundId, hospitalId]);
    if (!r.rows.length) refuse(404, 'DESK_ROUND_NOT_FOUND', 'We could not find that round at this clinic. Open the Money tab again to see the rounds.');
    if (r.rows[0].closed_at) refuse(409, 'DESK_ROUND_CLOSED', 'This round is already ended, so the receipt was not added to it. Save it without the round, or start a new round.');
  }

  private async one(hospitalId: string, id: string): Promise<any> {
    return (await database.query(`SELECT ${SELECT} FROM clinic_rounds r WHERE r.id = $1 AND r.hospital_id = $2`, [id, hospitalId])).rows[0];
  }
}

export default new ClinicRoundService();
