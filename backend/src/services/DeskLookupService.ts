/**
 * Finding an animal already on the platform from the clinic desk (VPR-040..044; owner 2026-12-16: no code at the desk,
 * the family is told afterwards and can say "not me").
 *
 * Only ONE exact identifier finds anything - a family mobile number, the animal ID, an ear tag, a microchip, or the
 * owner's name together with the village - never a name alone, so nobody can browse. A match card shows no records. Checking in needs the signed ticket that came with the
 * match, so an animal cannot be linked by knowing its internal id. Every search is logged and limited per person.
 * Animals under a hospital network are never returned: the network's own consent rules decide there.
 */
import crypto from 'crypto';
import database from '../utils/database';
import { visibleUserSql } from './accountVisibility';
import config from '../config';
import { normalizePhone } from './sms/phone';
import { animalIdTerm } from '../utils/animalId';
import { recordClinicVisit, notifyOwnerOfClinicVisit, refusedThisClinic } from './hospitalPatients';
import NotificationService from './NotificationService';
import { CodedError, ForbiddenError, ValidationError } from '../utils/errors';

export const SEARCHES_PER_HOUR = 40;
const TICKET_MINUTES = 15;

// The ticket is encrypted, not only signed: the desk never learns the animal's internal id before checking in.
const ticketKey = () => crypto.createHash('sha256').update(`desk:${config.jwt.secret}`).digest();

export function deskTicket(hospitalId: string, userId: string, animalId: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', ticketKey(), iv);
  const body = Buffer.concat([c.update(JSON.stringify([hospitalId, userId, animalId, Date.now() + TICKET_MINUTES * 60000])), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url');
}

export function readTicket(ticket: string, hospitalId: string, userId: string): string {
  let data: any = null;
  try {
    const raw = Buffer.from(String(ticket || ''), 'base64url');
    const d = crypto.createDecipheriv('aes-256-gcm', ticketKey(), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    data = JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString());
  } catch { /* a changed or made-up ticket */ }
  if (!data || data[0] !== hospitalId || data[1] !== userId || data[3] < Date.now()) {
    throw new ValidationError('This search has expired. Search again, then check the animal in.', undefined, 'DESK_SEARCH_AGAIN');
  }
  return data[2];
}

/** Which column an exact identifier names, or a refusal saying what to type. */
export function exactIdentifier(typed: string): { where: string; values: string[] } {
  // "Name, village": both written exactly, so nobody can browse by a part of either.
  const [name, village, ...rest] = String(typed || '').split(',').map(x => x.trim().toLowerCase().replace(/\s+/g, ' '));
  if (name && village && !rest.length && /\p{L}/u.test(name)) {
    return {
      where: `(lower(u.first_name) = $1 OR lower(trim(u.first_name || ' ' || COALESCE(u.last_name, ''))) = $1) AND lower(trim(u.village)) = $2`,
      values: [name, village],
    };
  }
  const term = animalIdTerm(String(typed || '').trim());
  if (/^\d{4}-\d{4}$/.test(term) || /^VC-[A-Z]{3}-\d{2}-\d{5,6}$/i.test(term)) return { where: 'a.unique_id = $1', values: [term.toUpperCase()] };
  const digits = term.replace(/[\s-]/g, '');
  if (/^\d{15}$/.test(digits)) return { where: `regexp_replace(COALESCE(a.microchip_id, ''), '\\D', '', 'g') = $1`, values: [digits] };
  const tag = `regexp_replace(COALESCE(a.ear_tag_id, ''), '\\D', '', 'g')`;
  // Twelve digits are an ear tag, and can also read as a number with its country code: look for both.
  if (/^\d{12}$/.test(digits)) {
    const e164 = normalizePhone(digits);
    return { where: `(${tag} = $1 OR u.phone_e164 = '+' || $1 OR EXISTS (SELECT 1 FROM user_contact_phones cp WHERE cp.user_id = u.id AND cp.phone_e164 = '+' || $1))`, values: [e164 ? e164.slice(1) : digits] };
  }
  const phone = /^\+?\d{10,13}$/.test(digits) ? normalizePhone(digits) : null;
  // VPR-045: the family's other numbers find the same family; they never sign in
  if (phone) return { where: '(u.phone_e164 = $1 OR EXISTS (SELECT 1 FROM user_contact_phones cp WHERE cp.user_id = u.id AND cp.phone_e164 = $1))', values: [phone] };
  throw new ValidationError('Type a full mobile number, animal ID, ear tag or microchip number, or the owner\'s name and village with a comma between them. A name alone does not search.', undefined, 'DESK_EXACT');
}

class DeskLookupService {
  async lookup(hospitalId: string, userId: string, typed: string) {
    // Written down first and counted after, so searches sent together cannot all slip under the limit. The limit holds
    // for the clinic and for the person, and a refused input counts too.
    await this.log(userId, 'desk_lookup', hospitalId, {});
    const used = await database.query(
      `SELECT COUNT(*)::int AS n FROM audit_logs WHERE (entity_id = $1 OR user_id = $2) AND action = 'desk_lookup' AND timestamp > NOW() - INTERVAL '1 hour'`,
      [hospitalId, userId]);
    if ((used.rows[0]?.n ?? 0) > SEARCHES_PER_HOUR) {
      throw new CodedError(429, 'DESK_TOO_MANY', 'Your clinic has searched many times in the last hour. Wait a while, or register the animal as new.');
    }
    const id = exactIdentifier(typed);
    // A family a desk registered and that has not claimed the account can be told nothing and cannot say "not me":
    // only the clinic that registered them finds their animals.
    const found = await database.query(
      `SELECT a.id, a.name, a.species, a.color, a.ear_tag_id AS "earTagId", a.unique_id AS "uniqueId", a.avatar_url AS "avatarUrl",
              u.first_name AS "ownerFirstName", u.village AS "ownerVillage", a.date_of_birth AS "dateOfBirth"
         FROM animals a JOIN users u ON u.id = a.owner_id
        WHERE (${id.where}) AND a.is_active = true AND ${visibleUserSql('u')}
          AND (u.desk_unclaimed = false OR u.desk_hospital_id = $${id.values.length + 1})
          AND NOT EXISTS (SELECT 1 FROM animal_care_contexts c WHERE c.animal_id = a.id AND c.enrollment_status IN ('active', 'pending_consent'))
        ORDER BY a.name LIMIT 10`, [...id.values, hospitalId]);
    // which animals a search found is written down too, so each owner sees the clinic searched for them (VPR-031)
    if (found.rows.length) await this.log(userId, 'desk_lookup_match', hospitalId, { animalIds: found.rows.map((r: any) => r.id) });
    return found.rows.map((r: any) => ({ ...r, id: undefined, ticket: deskTicket(hospitalId, userId, r.id) }));
  }

  async checkIn(hospitalId: string, userId: string, ticket: string) {
    const animalId = readTicket(ticket, hospitalId, userId);
    if (await refusedThisClinic(hospitalId, animalId)) {
      throw new ForbiddenError('The owner said they did not visit this clinic. Ask them to book an appointment or share the animal in the app.', 'DESK_OWNER_REFUSED');
    }
    // an owner whose account is paused or closed cannot be checked in; the clinic keeps its own records of past visits (VPR-220)
    const ownerOk = await database.query(
      `SELECT 1 FROM animals a JOIN users u ON u.id = a.owner_id WHERE a.id = $1 AND ${visibleUserSql('u')}`, [animalId]);
    if (ownerOk.rows.length === 0) throw new ForbiddenError('This owner\'s account is closed or paused, so the animal cannot be checked in. Ask the owner to contact support, or register the animal as new.', 'DESK_OWNER_CLOSED');
    await recordClinicVisit(hospitalId, animalId, userId);
    await notifyOwnerOfClinicVisit(hospitalId, animalId);
    await this.log(userId, 'desk_check_in', hospitalId, { animalId });
    const r = await database.query(
      `SELECT a.id, a.name, a.species, a.breed, a.unique_id, a.owner_id, a.avatar_url, u.first_name AS owner_first_name
         FROM animals a JOIN users u ON u.id = a.owner_id WHERE a.id = $1`, [animalId]);
    return r.rows[0];
  }

  /** The owner's "not me": the clinic stops seeing the animal's records, and the platform admins are told. */
  async refuseVisit(animalId: string, hospitalId: string, userId: string) {
    const done = await database.query(
      `UPDATE hospital_patients hp SET source = 'owner_refused'
         FROM animals a WHERE a.id = hp.animal_id AND a.owner_id = $3 AND hp.animal_id = $1 AND hp.hospital_id IN (SELECT h.id FROM vet_hospitals h WHERE h.owner_id = (SELECT owner_id FROM vet_hospitals WHERE id = $2)) AND hp.source = 'walk_in'
       RETURNING a.name`, [animalId, hospitalId, userId]);
    if (!done.rows.length) throw new ForbiddenError('There is no clinic visit of yours to turn down here. It may already be closed.', 'DESK_NO_VISIT');
    await this.log(userId, 'desk_visit_refused', hospitalId, { animalId });
    // VPR-043/157: "not me" opens a case in the admin's disputes queue, so it is followed up and closed, not only read
    const clinic = (await database.query(`SELECT name FROM vet_hospitals WHERE id = $1`, [hospitalId])).rows[0]?.name || '';
    await database.query(
      `INSERT INTO disputes (reported_by, subject, description, dispute_type) VALUES ($1, $2, $3, 'data_privacy')`,
      [userId, `Clinic check-in not recognised: ${done.rows[0].name}`.slice(0, 255),
       `The owner of ${done.rows[0].name} says they did not visit ${clinic}. The clinic's access to the animal was stopped at once. Check the clinic's desk activity (Admin -> Compliance) and contact the clinic if this repeats. Animal ${animalId}, clinic ${hospitalId}.`]);
    const admins = await database.query(`SELECT id FROM users WHERE role = 'admin' AND is_active = true`);
    for (const a of admins.rows) {
      await NotificationService.createNotification(a.id, 'system', 'A family says a clinic check-in was not theirs',
        `The owner of ${done.rows[0].name} turned down a clinic desk check-in. See the audit log (desk_visit_refused).`, 'in_app', { type: 'desk_visit_refused', hospitalId, animalId });
    }
  }

  /** What admin watches for misuse (VPR-044): per clinic, the last 7 days of desk searches, check-ins and "not me". */
  async activity() {
    const r = await database.query(
      `SELECT h.id AS "hospitalId", h.name AS clinic,
              COUNT(*) FILTER (WHERE l.action = 'desk_lookup')::int AS searches,
              COUNT(*) FILTER (WHERE l.action = 'desk_check_in')::int AS "checkIns",
              COUNT(*) FILTER (WHERE l.action = 'desk_visit_refused')::int AS refused,
              COALESCE((SELECT MAX(n) FROM (SELECT COUNT(*)::int AS n FROM audit_logs p
                  WHERE p.entity_id = h.id AND p.action = 'desk_lookup' AND p.timestamp > NOW() - INTERVAL '7 days'
                  GROUP BY date_trunc('hour', p.timestamp)) hours), 0) AS "busiestHour"
         FROM audit_logs l JOIN vet_hospitals h ON h.id = l.entity_id
        WHERE l.resource = 'desk' AND l.timestamp > NOW() - INTERVAL '7 days'
        GROUP BY h.id, h.name ORDER BY refused DESC, searches DESC LIMIT 100`);
    // Unusual: a family said "not me", an hour that reached half the limit, or many searches that rarely end in a visit.
    return r.rows.map((x: any) => ({
      ...x,
      unusual: x.refused > 0 || x.busiestHour >= SEARCHES_PER_HOUR / 2 || (x.searches >= 30 && x.checkIns * 5 < x.searches),
    }));
  }

  private async log(userId: string, action: string, hospitalId: string, details: Record<string, unknown>) {
    await database.query(
      `INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, $2, 'desk', 'vet_hospital', $3, $4)`,
      [userId, action, hospitalId, JSON.stringify(details)]);
  }
}

export default new DeskLookupService();
