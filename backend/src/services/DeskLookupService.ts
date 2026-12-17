/**
 * Finding an animal already on the platform from the clinic desk (VPR-040..044; owner 2026-12-16: no code at the desk,
 * the family is told afterwards and can say "not me").
 *
 * Only ONE exact identifier finds anything - a family mobile number, the animal ID, an ear tag or a microchip - never a
 * name, so nobody can browse. A match card shows no records. Checking in needs the signed ticket that came with the
 * match, so an animal cannot be linked by knowing its internal id. Every search is logged and limited per person.
 * Animals under a hospital network are never returned: the network's own consent rules decide there.
 */
import crypto from 'crypto';
import database from '../utils/database';
import config from '../config';
import { normalizePhone } from './sms/phone';
import { animalIdTerm } from '../utils/animalId';
import { recordClinicVisit, notifyOwnerOfClinicVisit } from './hospitalPatients';
import NotificationService from './NotificationService';
import { CodedError, ForbiddenError, ValidationError } from '../utils/errors';

export const SEARCHES_PER_HOUR = 40;
const TICKET_MINUTES = 15;

const sign = (body: string) => crypto.createHmac('sha256', `desk:${config.jwt.secret}`).update(body).digest('base64url');

export function deskTicket(hospitalId: string, userId: string, animalId: string): string {
  const body = Buffer.from(JSON.stringify([hospitalId, userId, animalId, Date.now() + TICKET_MINUTES * 60000])).toString('base64url');
  return `${body}.${sign(body)}`;
}

export function readTicket(ticket: string, hospitalId: string, userId: string): string {
  const [body, mac] = String(ticket || '').split('.');
  const good = !!mac && mac.length === sign(body).length && crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(sign(body)));
  const data = good ? JSON.parse(Buffer.from(body, 'base64url').toString()) : null;
  if (!data || data[0] !== hospitalId || data[1] !== userId || data[3] < Date.now()) {
    throw new ValidationError('This search has expired. Search again, then check the animal in.', undefined, 'DESK_SEARCH_AGAIN');
  }
  return data[2];
}

/** Which column an exact identifier names, or a refusal saying what to type. */
export function exactIdentifier(typed: string): { where: string; value: string } {
  const term = animalIdTerm(String(typed || '').trim());
  if (/^\d{4}-\d{4}$/.test(term) || /^VC-[A-Z]{3}-\d{2}-\d{5,6}$/i.test(term)) return { where: 'a.unique_id = $1', value: term.toUpperCase() };
  const digits = term.replace(/[\s-]/g, '');
  if (/^\d{15}$/.test(digits)) return { where: `regexp_replace(COALESCE(a.microchip_id, ''), '\\D', '', 'g') = $1`, value: digits };
  const tag = `regexp_replace(COALESCE(a.ear_tag_id, ''), '\\D', '', 'g')`;
  // Twelve digits are an ear tag, and can also read as a number with its country code: look for both.
  if (/^\d{12}$/.test(digits)) {
    const e164 = normalizePhone(digits);
    return { where: `(${tag} = $1 OR u.phone_e164 = '+' || $1)`, value: e164 ? e164.slice(1) : digits };
  }
  const phone = /^\+?\d{10,13}$/.test(digits) ? normalizePhone(digits) : null;
  if (phone) return { where: 'u.phone_e164 = $1', value: phone };
  throw new ValidationError('Type a full mobile number, animal ID, ear tag or microchip number. A name alone does not search.', undefined, 'DESK_EXACT');
}

class DeskLookupService {
  async lookup(hospitalId: string, userId: string, typed: string) {
    const id = exactIdentifier(typed);
    const used = await database.query(
      `SELECT COUNT(*)::int AS n FROM audit_logs WHERE entity_id = $1 AND action = 'desk_lookup' AND timestamp > NOW() - INTERVAL '1 hour'`, [hospitalId]);
    if ((used.rows[0]?.n ?? 0) >= SEARCHES_PER_HOUR) {
      throw new CodedError(429, 'DESK_TOO_MANY', 'Your clinic has searched many times in the last hour. Wait a while, or register the animal as new.');
    }
    const found = await database.query(
      `SELECT a.id, a.name, a.species, a.color, a.ear_tag_id AS "earTagId", a.unique_id AS "uniqueId", a.avatar_url AS "avatarUrl",
              u.first_name AS "ownerFirstName"
         FROM animals a JOIN users u ON u.id = a.owner_id
        WHERE ${id.where} AND a.is_active = true
          AND NOT EXISTS (SELECT 1 FROM animal_care_contexts c WHERE c.animal_id = a.id AND c.enrollment_status = 'active')
        ORDER BY a.name LIMIT 10`, [id.value]);
    await this.log(userId, 'desk_lookup', hospitalId, { matches: found.rows.length });
    return found.rows.map((r: any) => ({ ...r, id: undefined, ticket: deskTicket(hospitalId, userId, r.id) }));
  }

  async checkIn(hospitalId: string, userId: string, ticket: string) {
    const animalId = readTicket(ticket, hospitalId, userId);
    const refused = await database.query(
      `SELECT 1 FROM hospital_patients WHERE hospital_id = $1 AND animal_id = $2 AND source = 'owner_refused'`, [hospitalId, animalId]);
    if (refused.rows.length) {
      throw new ForbiddenError('The owner said they did not visit this clinic. Ask them to book an appointment or share the animal in the app.', 'DESK_OWNER_REFUSED');
    }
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
         FROM animals a WHERE a.id = hp.animal_id AND a.owner_id = $3 AND hp.animal_id = $1 AND hp.hospital_id = $2 AND hp.source = 'walk_in'
       RETURNING a.name`, [animalId, hospitalId, userId]);
    if (!done.rows.length) throw new ForbiddenError('There is no clinic visit of yours to turn down here. It may already be closed.', 'DESK_NO_VISIT');
    await this.log(userId, 'desk_visit_refused', hospitalId, { animalId });
    const admins = await database.query(`SELECT id FROM users WHERE role = 'admin' AND is_active = true`);
    for (const a of admins.rows) {
      await NotificationService.createNotification(a.id, 'system', 'A family says a clinic check-in was not theirs',
        `The owner of ${done.rows[0].name} turned down a clinic desk check-in. See the audit log (desk_visit_refused).`, 'in_app', { type: 'desk_visit_refused', hospitalId, animalId });
    }
  }

  private async log(userId: string, action: string, hospitalId: string, details: Record<string, unknown>) {
    await database.query(
      `INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, $2, 'desk', 'vet_hospital', $3, $4)`,
      [userId, action, hospitalId, JSON.stringify(details)]);
  }
}

export default new DeskLookupService();
