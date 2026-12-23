import crypto from 'crypto';
import database from '../utils/database';
import logger from '../utils/logger';
import { CodedError } from '../utils/errors';
import NotificationService from './NotificationService';
import { newCode, normaliseCode, showCode } from './AnimalHandoverService';
import { practiceRule } from './PracticeRules';
import { CLINIC_STANDALONE_SQL } from './ClinicRoleMatrix';

/**
 * A clinic changes hands (VPR-118; owner 2026-12-23 "use the defaults", docs/modules/practice-defaults-2026-12-23.md).
 * The clinic keeps everything it wrote (owner decision IV-D1: the practice keeps its history), its plan and credit, its team, its receipts
 * and its public page; only the owner changes. Money already earned stays with whoever earned it. The seller leaves the clinic: their
 * upcoming appointments there go to the new owner and the families are told (the same hand-over as a vet who leaves). One practice per vet:
 * a buyer whose own practice is still empty has it retired; a buyer who already runs a clinic with patients is refused.
 * Clinics in a hospital network are never sold here (they have their own rules).
 */
const CODE_DAYS = 7;
const TRIES_PER_HOUR = 10;
const FAMILY_YEARS = 2;
const hash = (code: string) => crypto.createHash('sha256').update(code).digest('hex');
const isId = (v: unknown) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));
const INVALID = 'That code does not open a clinic handover. Check it with the clinic\'s owner: a code works once, for 7 days.';
/** Anything a practice holds: patients, appointments, visits, or another person on its team. */
const HAS_WORK = (h: string) => `(EXISTS (SELECT 1 FROM hospital_patients x WHERE x.hospital_id = ${h})
  OR EXISTS (SELECT 1 FROM bookings x WHERE x.hospital_id = ${h})
  OR EXISTS (SELECT 1 FROM clinic_visits x WHERE x.hospital_id = ${h})
  OR EXISTS (SELECT 1 FROM appointment_queue x WHERE x.hospital_id = ${h})
  OR EXISTS (SELECT 1 FROM staff_positions x WHERE x.hospital_id = ${h} AND x.is_active = true)
  OR EXISTS (SELECT 1 FROM hospital_doctors x JOIN vet_hospitals o ON o.id = x.hospital_id WHERE x.hospital_id = ${h} AND x.is_active = true AND x.doctor_id <> o.owner_id))`;

/** The translated notice for each step, written out whole so the message guard can find every one. */
const CODES: Record<string, [string, string]> = {
  WAITING: ['NOTIF_CLINIC_SALE_WAITING_TITLE', 'NOTIF_CLINIC_SALE_WAITING_BODY'],
  REFUSED: ['NOTIF_CLINIC_SALE_REFUSED_TITLE', 'NOTIF_CLINIC_SALE_REFUSED_BODY'],
  CANCELLED: ['NOTIF_CLINIC_SALE_CANCELLED_TITLE', 'NOTIF_CLINIC_SALE_CANCELLED_BODY'],
  SOLD: ['NOTIF_CLINIC_SALE_SOLD_TITLE', 'NOTIF_CLINIC_SALE_SOLD_BODY'],
  BOUGHT: ['NOTIF_CLINIC_SALE_BOUGHT_TITLE', 'NOTIF_CLINIC_SALE_BOUGHT_BODY'],
  NEW_OWNER: ['NOTIF_CLINIC_SALE_NEW_OWNER_TITLE', 'NOTIF_CLINIC_SALE_NEW_OWNER_BODY'],
  FAMILY: ['NOTIF_CLINIC_SALE_FAMILY_TITLE', 'NOTIF_CLINIC_SALE_FAMILY_BODY'],
};

type Db = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };

class ClinicSaleService {
  private async ownClinic(hospitalId: string, ownerId: string) {
    const h = isId(hospitalId) ? (await database.query(
      `SELECT h.id, h.name, h.closed_at FROM vet_hospitals h WHERE h.id = $1 AND h.owner_id = $2 AND ${CLINIC_STANDALONE_SQL('h')} AND h.is_network_branch IS NOT TRUE`,
      [hospitalId, ownerId])).rows[0] : null;
    if (!h) throw new CodedError(403, 'DESK_OWNER_ONLY', "Only the clinic's owner can do this. Ask the owner.");
    return h;
  }

  /** What the seller's screen shows: a sale under way (never its code, which is shown once) and what happens. */
  async status(hospitalId: string, ownerId: string) {
    await this.ownClinic(hospitalId, ownerId);
    const open = (await database.query(
      `SELECT t.id, t.status, t.expires_at AS "expiresAt", t.accepted_at AS "acceptedAt", concat_ws(' ', b.first_name, b.last_name) AS buyer
         FROM clinic_transfers t LEFT JOIN users b ON b.id = t.to_user_id
        WHERE t.hospital_id = $1 AND (t.status = 'waiting_admin' OR (t.status = 'open' AND t.expires_at > NOW()))`, [hospitalId])).rows[0] || null;
    return { open, adminApproval: await practiceRule.bool('clinic.transfer.adminApproval'), tellFamilies: await practiceRule.bool('clinic.transfer.tellFamilies') };
  }

  async start(hospitalId: string, ownerId: string) {
    const h = await this.ownClinic(hospitalId, ownerId);
    if (h.closed_at) throw new CodedError(409, 'DESK_SALE_CLOSED', 'This clinic is closed. Open it again first (Settings), then hand it to the new owner.');
    await database.query(`UPDATE clinic_transfers SET status = 'cancelled' WHERE hospital_id = $1 AND status = 'open' AND expires_at <= NOW()`, [hospitalId]);
    const code = newCode();
    const r = await database.query(
      `INSERT INTO clinic_transfers (hospital_id, from_user_id, code_hash, expires_at) VALUES ($1, $2, $3, NOW() + ($4::int * INTERVAL '1 day'))
       ON CONFLICT DO NOTHING RETURNING id, expires_at AS "expiresAt"`, [hospitalId, ownerId, hash(code), CODE_DAYS]);
    if (!r.rows.length) throw new CodedError(409, 'DESK_SALE_OPEN', 'A handover of this clinic is already under way. Share that code, or cancel it and make a new one.');
    await database.query(`INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, 'clinic_sale_started', 'vet_hospitals', 'hospital', $2, '{}')`, [ownerId, hospitalId]);
    return { ...r.rows[0], code: showCode(code) };
  }

  async cancel(hospitalId: string, ownerId: string) {
    await this.ownClinic(hospitalId, ownerId);
    const r = await database.query(`UPDATE clinic_transfers SET status = 'cancelled', decided_at = NOW(), decided_by = $2 WHERE hospital_id = $1 AND status IN ('open', 'waiting_admin') RETURNING id, to_user_id`, [hospitalId, ownerId]);
    if (!r.rows.length) throw new CodedError(404, 'DESK_SALE_NONE', 'This clinic handover is not under way any more, so nothing was changed. Reload the page to see where it stands.');
    if (r.rows[0].to_user_id) await this.tell(r.rows[0].to_user_id, 'CANCELLED', hospitalId);
    return { cancelled: true };
  }

  /** The buyer checks the code: only the clinic's name and town, and the seller's first name. */
  async preview(rawCode: unknown, userId: string, roles: string[]) {
    await this.countTry(userId);
    const t = await this.findOpen(database, normaliseCode(rawCode));
    await this.assertBuyer(database, t, userId, roles);
    return { clinic: t.name, city: t.city || '', fromName: t.from_first_name || '', expiresAt: t.expires_at, adminApproval: await practiceRule.bool('clinic.transfer.adminApproval') };
  }

  /** The buyer accepts. With admin approval on (the default) it waits for an admin; otherwise the clinic is theirs now. */
  async accept(rawCode: unknown, userId: string, roles: string[]) {
    await this.countTry(userId);
    const code = normaliseCode(rawCode);
    const approval = await practiceRule.bool('clinic.transfer.adminApproval');
    const t = await database.transaction(async (c: any) => {
      const row = await this.findOpen(c, code, true);
      await this.assertBuyer(c, row, userId, roles);
      await c.query(`UPDATE clinic_transfers SET to_user_id = $2, accepted_at = NOW(), status = $3 WHERE id = $1`, [row.id, userId, approval ? 'waiting_admin' : 'open']);
      return row;
    });
    if (approval) {
      await this.tell(t.from_user_id, 'WAITING', t.hospital_id);
      await this.tell(userId, 'WAITING', t.hospital_id);
      const admins = await database.query(`SELECT id FROM users WHERE role = 'admin' AND is_active = true`);
      for (const a of admins.rows) {
        await NotificationService.createNotification(a.id, 'system', 'A clinic sale waits for you', `${t.name} is being handed to a new owner. Open Admin > Clinic sales to approve or refuse it.`,
          'in_app', { type: 'clinic_sale', hospitalId: t.hospital_id }).catch((e) => logger.warn('clinic sale admin notice failed', { e: String(e) }));
      }
      return { waiting: true, clinic: t.name };
    }
    await this.complete(t.id, userId);
    return { waiting: false, clinic: t.name, hospitalId: t.hospital_id };
  }

  // ── Admin ──
  async adminList() {
    const r = await database.query(
      `SELECT t.id, t.status, t.created_at AS "createdAt", t.accepted_at AS "acceptedAt", t.decided_at AS "decidedAt", t.decided_note AS note,
              h.id AS "hospitalId", h.name AS clinic, h.city, concat_ws(' ', s.first_name, s.last_name) AS seller,
              concat_ws(' ', b.first_name, b.last_name) AS buyer, b.email AS "buyerEmail", bp.license_number AS "buyerRegistration", bp.license_council AS "buyerCouncil", bp.is_verified AS "buyerVerified",
              (SELECT COUNT(*)::int FROM hospital_patients p WHERE p.hospital_id = h.id) AS patients
         FROM clinic_transfers t JOIN vet_hospitals h ON h.id = t.hospital_id LEFT JOIN users s ON s.id = t.from_user_id LEFT JOIN users b ON b.id = t.to_user_id
         LEFT JOIN vet_profiles bp ON bp.user_id = t.to_user_id
        WHERE t.status IN ('waiting_admin', 'done', 'refused') ORDER BY (t.status = 'waiting_admin') DESC, COALESCE(t.decided_at, t.accepted_at) DESC NULLS LAST LIMIT 200`);
    return r.rows;
  }

  async adminDecide(transferId: string, adminId: string, approve: boolean, note: unknown) {
    const why = String(note ?? '').trim();
    if (!approve && why.length < 5) throw new CodedError(400, 'ADM_REASON_SHORT', 'Write a reason of at least 5 characters. It is kept in the person\'s history.');
    const t = isId(transferId) ? (await database.query(`SELECT * FROM clinic_transfers WHERE id = $1`, [transferId])).rows[0] : null;
    if (!t || t.status !== 'waiting_admin') throw new CodedError(404, 'DESK_SALE_NONE', 'This clinic sale is not waiting for a decision any more. Reload the list.');
    if (approve) {
      await this.complete(t.id, adminId, why || null);
      return { done: true };
    }
    await database.query(`UPDATE clinic_transfers SET status = 'refused', decided_by = $2, decided_at = NOW(), decided_note = $3 WHERE id = $1 AND status = 'waiting_admin'`, [t.id, adminId, why.slice(0, 1000)]);
    await database.query(`INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, 'clinic_sale_refused', 'vet_hospitals', 'hospital', $2, $3)`, [adminId, t.hospital_id, JSON.stringify({ reason: why })]);
    await this.tell(t.from_user_id, 'REFUSED', t.hospital_id, { reason: why });
    if (t.to_user_id) await this.tell(t.to_user_id, 'REFUSED', t.hospital_id, { reason: why });
    return { done: false };
  }

  /**
   * The change itself, once. Checked again inside the lock: the clinic still open and the seller's, the buyer still free to take it.
   */
  private async complete(transferId: string, actorId: string, note: string | null = null) {
    const moved = await database.transaction(async (c: any) => {
      const t = (await c.query(`SELECT * FROM clinic_transfers WHERE id = $1 FOR UPDATE`, [transferId])).rows[0];
      if (!t || !['open', 'waiting_admin'].includes(t.status) || !t.to_user_id) throw new CodedError(404, 'DESK_SALE_NONE', 'This clinic handover is not under way any more, so nothing was changed. Reload the page to see where it stands.');
      const h = (await c.query(`SELECT h.id, h.name, h.owner_id, h.closed_at FROM vet_hospitals h WHERE h.id = $1 AND ${CLINIC_STANDALONE_SQL('h')} AND h.is_network_branch IS NOT TRUE FOR UPDATE`, [t.hospital_id])).rows[0];
      if (!h || h.owner_id !== t.from_user_id) throw new CodedError(409, 'DESK_SALE_CHANGED', 'This clinic changed since the code was made (another owner, or it joined a network), so it was not handed over. The owner can make a new code.');
      if (h.closed_at) throw new CodedError(409, 'DESK_SALE_CLOSED', 'This clinic is closed. Open it again first (Settings), then hand it to the new owner.');
      const buyer = (await c.query(`SELECT id, role FROM users WHERE id = $1`, [t.to_user_id])).rows[0];
      await this.assertBuyer(c, { ...t, from_user_id: t.from_user_id }, t.to_user_id, buyer ? [buyer.role] : []);
      // one practice per vet: the buyer's own practice, still empty, is retired first (the unique own-practice rule is then free)
      const retired = await c.query(
        `UPDATE vet_hospitals h SET is_active = false, closed_at = NOW(), closed_reason = 'Replaced by the clinic the vet took over', closed_by = $1,
                metadata = COALESCE(h.metadata, '{}'::jsonb) - 'ownPractice', updated_at = NOW()
          WHERE h.owner_id = $1 AND h.id <> $2 AND h.is_active = true AND ${CLINIC_STANDALONE_SQL('h')} AND NOT ${HAS_WORK('h.id')} RETURNING h.id`, [t.to_user_id, h.id]);
      // a clinic the buyer closed earlier stops being their "own practice" too, so the one they take over can be
      await c.query(`UPDATE vet_hospitals SET metadata = metadata - 'ownPractice' WHERE owner_id = $1 AND id <> $2 AND (metadata->>'ownPractice') = 'true'`, [t.to_user_id, h.id]);
      await c.query(`UPDATE vet_hospitals SET owner_id = $2, updated_at = NOW() WHERE id = $1`, [h.id, t.to_user_id]);
      // the seller leaves the team; the buyer is its owner-vet
      await c.query(`UPDATE hospital_doctors SET is_active = false, ends_at = NOW(), hospital_role = 'staff', updated_at = NOW() WHERE hospital_id = $1 AND doctor_id = $2`, [h.id, t.from_user_id]);
      await c.query(`UPDATE staff_positions SET is_active = false, updated_at = NOW() WHERE hospital_id = $1 AND user_id = $2 AND is_active = true`, [h.id, t.from_user_id]);
      await c.query(
        `INSERT INTO hospital_doctors (hospital_id, doctor_id, hospital_role, is_primary_hospital, is_active) VALUES ($1, $2, 'owner', true, true)
         ON CONFLICT (hospital_id, doctor_id) DO UPDATE SET hospital_role = 'owner', is_active = true, ends_at = NULL, updated_at = NOW()`, [h.id, t.to_user_id]);
      await c.query(`UPDATE users SET working_practice_id = NULL, updated_at = NOW() WHERE id = $1 AND working_practice_id = $2`, [t.from_user_id, h.id]);
      await c.query(`UPDATE users SET working_practice_id = $2, updated_at = NOW() WHERE id = $1`, [t.to_user_id, h.id]);
      await c.query(`UPDATE clinic_transfers SET status = 'done', decided_by = $2, decided_at = NOW(), decided_note = $3 WHERE id = $1`, [t.id, actorId, note]);
      await c.query(
        `INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details, old_values, new_values) VALUES ($1, 'clinic_owner_changed', 'vet_hospitals', 'hospital', $2, $3, $4, $5)`,
        [actorId, h.id, JSON.stringify({ transfer: t.id, retired: retired.rows.map((r: any) => r.id) }), JSON.stringify({ ownerId: t.from_user_id }), JSON.stringify({ ownerId: t.to_user_id })]);
      return { hospitalId: h.id, clinic: h.name, seller: t.from_user_id, buyer: t.to_user_id };
    });
    await this.afterChange(moved);
  }

  /** After the change: the seller's open work at the clinic goes to the new owner, and everyone who should know is told. */
  private async afterChange(m: { hospitalId: string; clinic: string; seller: string; buyer: string }) {
    const PracticeLifecycleService = (await import('./PracticeLifecycleService')).default;
    const ClinicTeamService = (await import('./ClinicTeamService')).default;
    await PracticeLifecycleService.handOver(m.hospitalId, m.seller).catch((e: any) => logger.warn('clinic sale hand-over failed', { e: String(e) }));
    for (const u of [m.seller, m.buyer]) await ClinicTeamService.syncRole(u).catch((e: any) => logger.warn('clinic sale role sync failed', { e: String(e) }));
    await this.tell(m.seller, 'SOLD', m.hospitalId);
    await this.tell(m.buyer, 'BOUGHT', m.hospitalId);
    const team = await database.query(
      `SELECT DISTINCT x.u FROM (SELECT d.doctor_id AS u FROM hospital_doctors d WHERE d.hospital_id = $1 AND d.is_active = true
                                 UNION SELECT s.user_id FROM staff_positions s WHERE s.hospital_id = $1 AND s.is_active = true) x WHERE x.u NOT IN ($2, $3)`,
      [m.hospitalId, m.seller, m.buyer]);
    for (const r of team.rows) await this.tell(r.u, 'NEW_OWNER', m.hospitalId);
    if (await practiceRule.bool('clinic.transfer.tellFamilies')) {
      const fams = await database.query(
        `SELECT DISTINCT f.u FROM (
           SELECT a.owner_id AS u FROM hospital_patients p JOIN animals a ON a.id = p.animal_id WHERE p.hospital_id = $1 AND p.created_at > NOW() - INTERVAL '${FAMILY_YEARS} years'
           UNION SELECT b.pet_owner_id FROM bookings b WHERE b.hospital_id = $1 AND b.created_at > NOW() - INTERVAL '${FAMILY_YEARS} years'
           UNION SELECT v.owner_id FROM clinic_visits v WHERE v.hospital_id = $1 AND v.created_at > NOW() - INTERVAL '${FAMILY_YEARS} years') f
          JOIN users fu ON fu.id = f.u AND fu.is_active = true WHERE f.u NOT IN ($2, $3) LIMIT 20000`, [m.hospitalId, m.seller, m.buyer]);
      for (const r of fams.rows) await this.tell(r.u, 'FAMILY', m.hospitalId);
    }
  }

  private async tell(userId: string, what: 'WAITING' | 'REFUSED' | 'CANCELLED' | 'SOLD' | 'BOUGHT' | 'NEW_OWNER' | 'FAMILY', hospitalId: string, extra: Record<string, string> = {}) {
    if (!userId) return;
    const h = (await database.query(`SELECT h.name, concat_ws(' ', o.first_name, o.last_name) AS owner FROM vet_hospitals h JOIN users o ON o.id = h.owner_id WHERE h.id = $1`, [hospitalId])).rows[0];
    if (!h) return;
    const params = { clinic: h.name, owner: h.owner, reason: extra.reason || '' };
    const words: Record<string, [string, string]> = {
      WAITING: [`${h.name}: the handover waits for the platform team`, `The handover of ${h.name} was accepted and waits for the platform team to check it. You are told when it is decided; nothing has changed yet.`],
      REFUSED: [`${h.name}: the handover was not approved`, `The platform team did not approve the handover of ${h.name}: ${params.reason} Nothing was changed; the owner can make a new code.`],
      CANCELLED: [`${h.name}: the handover was cancelled`, `The owner of ${h.name} cancelled the handover, so nothing was changed.`],
      SOLD: [`${h.name} has a new owner`, `${h.name} now belongs to Dr ${h.owner}, with its records, plan and team. Your earnings and payouts stay with you. Your upcoming appointments there are now with the new owner, and those families were told.`],
      BOUGHT: [`${h.name} is now yours`, `You are the owner of ${h.name}, with its records, plan, team and public page. Open the desk to see today's work.`],
      NEW_OWNER: [`${h.name} has a new owner`, `${h.name} now belongs to Dr ${h.owner}. Your place on the team and everything you wrote stay as they are.`],
      FAMILY: [`${h.name} has a new owner`, `${h.name} now belongs to Dr ${h.owner}. Your animals' records at the clinic stay with the clinic, and your own records do not change.`],
    };
    await NotificationService.createNotification(userId, 'system', words[what][0], words[what][1], 'in_app', {
      type: 'clinic_sale', hospitalId, i18n: { title: { code: CODES[what][0], params }, body: { code: CODES[what][1], params } },
    }).catch((e) => logger.warn('clinic sale notice failed', { what, e: String(e) }));
  }

  private async countTry(userId: string) {
    await database.query(`INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, 'clinic_sale_try', 'clinic_transfers', 'user', $1, '{}')`, [userId]);
    const n = (await database.query(`SELECT COUNT(*)::int AS n FROM audit_logs WHERE user_id = $1 AND action = 'clinic_sale_try' AND timestamp > NOW() - INTERVAL '1 hour'`, [userId])).rows[0]?.n ?? 0;
    if (n > TRIES_PER_HOUR) throw new CodedError(429, 'AN_CODE_TOO_MANY', 'Too many tries in one hour. Wait an hour and try again.');
  }

  private async findOpen(db: Db, code: string, lock = false) {
    if (code.length !== 8) throw new CodedError(400, 'DESK_SALE_CODE_INVALID', INVALID);
    const t = (await db.query(
      `SELECT t.*, h.name, h.city, u.first_name AS from_first_name FROM clinic_transfers t JOIN vet_hospitals h ON h.id = t.hospital_id LEFT JOIN users u ON u.id = t.from_user_id
        WHERE t.code_hash = $1 AND t.status = 'open' AND t.expires_at > NOW() AND t.to_user_id IS NULL${lock ? ' FOR UPDATE OF t' : ''}`, [hash(code)])).rows[0];
    if (!t) throw new CodedError(400, 'DESK_SALE_CODE_INVALID', INVALID);
    return t;
  }

  /** Who may take a clinic: a verified vet outside any network, not the seller, with no other practice that holds work. */
  private async assertBuyer(db: Db, t: any, userId: string, roles: string[]) {
    if (t.from_user_id === userId) throw new CodedError(409, 'DESK_SALE_SELF', 'This clinic is already yours. Give the code to the vet who is taking it over, to type on their own account.');
    if (!roles.includes('veterinarian')) throw new CodedError(403, 'DESK_SALE_BUYER_ROLE', 'Only a veterinarian can take over a clinic. Sign in with your vet account, or ask the platform team to add vet access to your account.');
    const b = (await db.query(
      `SELECT vp.is_verified AS verified, EXISTS (SELECT 1 FROM hospital_network_members m WHERE m.user_id = $1 AND m.is_active = true) AS networked,
              EXISTS (SELECT 1 FROM vet_hospitals h WHERE h.owner_id = $1 AND h.id <> $2 AND h.is_active = true AND ${CLINIC_STANDALONE_SQL('h')} AND ${HAS_WORK('h.id')}) AS busy
         FROM users u LEFT JOIN vet_profiles vp ON vp.user_id = u.id WHERE u.id = $1`, [userId, t.hospital_id])).rows[0] || {};
    if (!b.verified) throw new CodedError(403, 'DESK_SALE_BUYER_UNVERIFIED', 'A clinic can only go to a vet whose registration the platform has checked. Add your registration number on your profile; the platform team checks it, then try the code again.');
    if (b.networked) throw new CodedError(409, 'DESK_SALE_BUYER_NETWORK', 'You work inside a hospital network, so you cannot take over a separate clinic here. Ask the platform team.');
    if (b.busy) throw new CodedError(409, 'DESK_SALE_BUYER_HAS_CLINIC', 'You already run a clinic with patients, and a vet runs one practice here. Close that clinic first (Settings), or ask the platform team.');
  }
}

export default new ClinicSaleService();
