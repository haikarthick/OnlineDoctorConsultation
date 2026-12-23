import crypto from 'crypto';
import database from '../utils/database';
import logger from '../utils/logger';
import { CodedError } from '../utils/errors';
import NotificationService from './NotificationService';
import { endClinicRegistrationsSql } from './hospitalPatients';

/**
 * ONE way an animal changes owner (VPR-056, VPR-241). The owner of an animal that is not on a farm makes a one-time code;
 * the new owner types it on their own phone, sees the animal's name, species and breed, and accepts. A completed Buy & Sell
 * deal uses the same `changeOwner`. The animal's own history (records, vaccinations, weights, food plan) follows it by its
 * id; what a practice wrote stays the practice's, and receipts and money stay with the family that paid (VPR-193). Insurance
 * was the previous owner's contract, so it is cleared. Never by a typed phone number: the code is the proof.
 */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_DAYS = 7;
const TRIES_PER_HOUR = 5;
/** Roles that keep animals of their own; staff, pharmacy, groomer and admin accounts are a person's work identity. */
const OWNER_ROLES = ['pet_owner', 'farmer', 'veterinarian'];
const FINISHED_LISTING = `('sold', 'rehomed', 'expired', 'rejected', 'removed', 'withdrawn', 'closed', 'cancelled', 'deleted')`;
const FINISHED_GROOMING = `('draft', 'payment_expired', 'declined_by_provider', 'completed', 'cancelled_by_customer', 'cancelled_by_provider', 'no_show', 'closed')`;

const INVALID = 'That code does not open a handover. Check it with the person who gave it to you: a code works once, for 7 days.';
const hash = (code: string) => crypto.createHash('sha256').update(code).digest('hex');
export const normaliseCode = (raw: unknown): string => String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export const showCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;
const show = showCode;

/** A one-time code of 8 letters and digits that are never confused (no 0/O, 1/I/L). Shared with the clinic sale (VPR-118). */
export function newCode(): string {
  const bytes = crypto.randomBytes(8);
  let out = '';
  for (const b of bytes) out += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return out;
}

type Db = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };

/** The first reason this animal cannot change owner now, or null. One reader for the screen (shown before the tap) and the write. */
// forDeal: a Buy & Sell deal is completing. Its own listing is the deal (not a blocker) and a farm animal simply stays on the farm.
export async function handoverBlocker(db: Db, animalId: string, opts: { forDeal?: boolean } = {}): Promise<CodedError | null> {
  const a = (await db.query(`SELECT status, is_active, enterprise_id, group_id FROM animals WHERE id = $1`, [animalId])).rows[0];
  if (!a) return opts.forDeal ? null : new CodedError(404, 'AN_HANDOVER_NOT_FOUND', 'This animal was not found. Open your animals again.');
  if (a.enterprise_id || a.group_id) return opts.forDeal ? null : new CodedError(409, 'AN_TRANSFER_FARM', 'This animal is on a farm. Record its sale in the farm\'s Daily records instead; the farm keeps its records.');
  if (a.status === 'deceased') return new CodedError(409, 'AN_TRANSFER_DECEASED', 'This animal is recorded as died, so it cannot be handed over. If that was a mistake, correct it on the animal\'s page first.');
  if (a.is_active === false || (a.status && a.status !== 'active')) {
    return new CodedError(409, 'AN_TRANSFER_INACTIVE', 'This animal is no longer active here (removed, sold or joined with another record), so it cannot be handed over.');
  }
  const open = (await db.query(
    `SELECT
       EXISTS (SELECT 1 FROM bookings b WHERE b.animal_id = $1 AND b.status IN ('pending', 'confirmed', 'payment_pending')) OR
       EXISTS (SELECT 1 FROM consultations c WHERE c.animal_id = $1 AND c.status IN ('pending', 'confirmed', 'scheduled', 'in_progress')) AS booked,
       EXISTS (SELECT 1 FROM inpatient_admissions i WHERE i.animal_id = $1 AND i.status NOT IN ('discharged', 'transferred', 'deceased')) OR
       EXISTS (SELECT 1 FROM appointment_queue q WHERE q.animal_id = $1 AND q.status NOT IN ('discharged', 'no_show', 'referred')) OR
       EXISTS (SELECT 1 FROM workflow_cases w WHERE w.animal_id = $1 AND w.status = 'active') AS admitted,
       EXISTS (SELECT 1 FROM marketplace_listings l WHERE l.linked_animal_id = $1 AND COALESCE(l.status, 'active') NOT IN ${FINISHED_LISTING}) AS listed,
       EXISTS (SELECT 1 FROM grooming_orders g WHERE g.animal_id = $1 AND g.status NOT IN ${FINISHED_GROOMING}) AS grooming,
       EXISTS (SELECT 1 FROM animal_care_contexts n WHERE n.animal_id = $1 AND n.is_active = true AND n.enrollment_status = 'active') AS network`,
    [animalId])).rows[0];
  if (open.booked) return new CodedError(409, 'AN_TRANSFER_OPEN_BOOKING', 'This animal has an appointment or consultation that is not finished. Finish or cancel it first, then hand the animal over.');
  if (open.admitted) return new CodedError(409, 'AN_TRANSFER_ADMITTED', 'This animal is with a clinic or hospital right now (admitted, in the queue or an open case). Hand it over after it goes home.');
  if (open.listed && !opts.forDeal) return new CodedError(409, 'AN_TRANSFER_LISTED', 'This animal is on Buy & Sell. Complete the deal there, or close the listing first: a completed deal moves the animal by itself.');
  if (open.grooming) return new CodedError(409, 'AN_TRANSFER_GROOMING', 'This animal has a grooming booking that is not finished. Finish or cancel it first.');
  if (open.network) return new CodedError(409, 'AN_TRANSFER_NETWORK', 'This animal is enrolled with a hospital network. Ask the hospital to end the enrolment first; the new owner can enrol it again.');
  return null;
}

/**
 * Moves the animal to its new owner inside the caller's transaction. Returns false when the animal is no longer the
 * previous owner's (someone else moved it first). A farm animal is never moved here: the farm records its sale.
 */
export async function changeOwner(client: Db, p: { animalId: string; fromId: string; toId: string; via: 'handover' | 'marketplace'; actorId: string; refId?: string }): Promise<boolean> {
  const before = (await client.query(
    `SELECT insurance_provider, insurance_policy_number, insurance_expiry FROM animals WHERE id = $1 AND owner_id = $2 AND enterprise_id IS NULL AND group_id IS NULL FOR UPDATE`,
    [p.animalId, p.fromId])).rows[0];
  if (!before) return false;
  await client.query(
    `UPDATE animals SET owner_id = $2, owner_since = NOW(), insurance_provider = NULL, insurance_policy_number = NULL, insurance_expiry = NULL, updated_at = NOW() WHERE id = $1`,
    [p.animalId, p.toId]);
  await client.query(endClinicRegistrationsSql, [p.animalId]);
  // VPR-245: what the previous owner shared with a vet, hospital or network was their choice, not the new owner's. It ends
  // at the change; the new owner shares again if they want to. (An active network enrolment refuses the change itself.)
  await client.query(
    `UPDATE patient_data_consent SET is_active = false, revoked_at = NOW(), revoked_reason = 'animal changed owner', updated_at = NOW()
      WHERE animal_id = $1 AND owner_id = $2 AND is_active = true`,
    [p.animalId, p.fromId]);
  await client.query(`UPDATE animal_merge_proposals SET status = 'withdrawn' WHERE status = 'open' AND (first_id = $1 OR second_id = $1)`, [p.animalId]);
  await client.query(
    `INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details, old_values, new_values)
     VALUES ($1, 'animal_owner_changed', 'animals', 'animal', $2, $3, $4, $5)`,
    [p.actorId, p.animalId, JSON.stringify({ via: p.via, ref: p.refId || null }), JSON.stringify({ ownerId: p.fromId, insurance: before }), JSON.stringify({ ownerId: p.toId })]);
  return true;
}

class AnimalHandoverService {
  /** What the owner's screen shows: the handover waiting (without its code, which is shown once), or why one cannot start. */
  async status(animalId: string, ownerId: string) {
    await this.assertOwner(animalId, ownerId);
    const open = (await database.query(
      `SELECT id, expires_at AS "expiresAt", created_at AS "createdAt" FROM animal_handovers WHERE animal_id = $1 AND status = 'open' AND expires_at > NOW()`,
      [animalId])).rows[0] || null;
    const blocker = await handoverBlocker(database, animalId);
    return { open, blocked: blocker ? { code: blocker.errorCode, message: blocker.message } : null };
  }

  async start(animalId: string, ownerId: string) {
    await this.assertOwner(animalId, ownerId);
    const blocker = await handoverBlocker(database, animalId);
    if (blocker) throw blocker;
    // An expired code is closed so the animal can get a new one.
    await database.query(`UPDATE animal_handovers SET status = 'cancelled', cancelled_at = NOW() WHERE animal_id = $1 AND status = 'open' AND expires_at <= NOW()`, [animalId]);
    const code = newCode();
    // One open handover per animal (uq_animal_handovers_open). A second one is refused in words, never as a database error,
    // also when two taps race: the unique index decides and DO NOTHING returns no row.
    const r = await database.query(
      `INSERT INTO animal_handovers (animal_id, from_user_id, code_hash, expires_at) VALUES ($1, $2, $3, NOW() + ($4::int * INTERVAL '1 day'))
       ON CONFLICT DO NOTHING
       RETURNING id, expires_at AS "expiresAt"`, [animalId, ownerId, hash(code), CODE_DAYS]);
    if (!r.rows.length) throw new CodedError(409, 'AN_TRANSFER_OPEN', 'A handover for this animal is already waiting. Share that code, or cancel it and make a new one.');
    return { ...r.rows[0], code: show(code) };
  }

  async cancel(animalId: string, ownerId: string) {
    await this.assertOwner(animalId, ownerId);
    const r = await database.query(`UPDATE animal_handovers SET status = 'cancelled', cancelled_at = NOW() WHERE animal_id = $1 AND status = 'open' RETURNING id`, [animalId]);
    if (!r.rows.length) throw new CodedError(404, 'AN_HANDOVER_NOT_FOUND', 'There is no handover waiting for this animal. Nothing was changed.');
    return { cancelled: true };
  }

  /** The new owner checks the code: only the animal's name, species and breed, and the giver's first name. */
  async preview(rawCode: unknown, userId: string, roles: string[]) {
    await this.countTry(userId);
    const h = await this.findOpen(database, normaliseCode(rawCode));
    this.assertReceiver(h, userId, roles);
    return { name: h.name, species: h.species, breed: h.breed, fromName: h.from_first_name || '', expiresAt: h.expires_at };
  }

  async accept(rawCode: unknown, userId: string, roles: string[]) {
    await this.countTry(userId);
    const code = normaliseCode(rawCode);
    const moved = await database.transaction(async (client: any) => {
      const h = await this.findOpen(client, code, true);
      this.assertReceiver(h, userId, roles);
      const blocker = await handoverBlocker(client, h.animal_id);
      if (blocker) throw blocker;
      const ok = await changeOwner(client, { animalId: h.animal_id, fromId: h.from_user_id, toId: userId, via: 'handover', actorId: userId, refId: h.id });
      if (!ok) throw new CodedError(400, 'AN_CODE_INVALID', INVALID);
      await client.query(`UPDATE animal_handovers SET status = 'accepted', accepted_by = $2, accepted_at = NOW() WHERE id = $1`, [h.id, userId]);
      return h;
    });
    const params = { animal: moved.name };
    await NotificationService.createNotification(moved.from_user_id, 'system', `${moved.name} is with its new owner`,
      `${moved.name} now belongs to its new owner, with its health history. Your receipts and payments stay with you.`, 'in_app',
      { i18n: { title: { code: 'NOTIF_AN_HANDED_TITLE', params }, body: { code: 'NOTIF_AN_HANDED_BODY', params } } }).catch((e) => logger.warn('handover notice failed', { e: String(e) }));
    await NotificationService.createNotification(userId, 'system', `${moved.name} is now yours`,
      `${moved.name} is in your animals with its health history. Add your own insurance if it has any.`, 'in_app',
      { link: '/animals', i18n: { title: { code: 'NOTIF_AN_RECEIVED_TITLE', params }, body: { code: 'NOTIF_AN_RECEIVED_BODY', params } } }).catch((e) => logger.warn('handover notice failed', { e: String(e) }));
    return { animalId: moved.animal_id, name: moved.name };
  }

  private async assertOwner(animalId: string, userId: string) {
    const a = (await database.query(`SELECT owner_id FROM animals WHERE id = $1`, [animalId])).rows[0];
    if (!a || a.owner_id !== userId) throw new CodedError(403, 'AN_TRANSFER_NOT_OWNER', 'Only the animal\'s owner can hand it to someone else. Ask the owner to start the handover on their phone.');
  }

  private async countTry(userId: string) {
    await database.query(`INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, 'animal_handover_try', 'animal_handovers', 'user', $1, '{}')`, [userId]);
    const n = (await database.query(
      `SELECT COUNT(*)::int AS n FROM audit_logs WHERE user_id = $1 AND action = 'animal_handover_try' AND timestamp > NOW() - INTERVAL '1 hour'`, [userId])).rows[0]?.n ?? 0;
    if (n > TRIES_PER_HOUR * 2) throw new CodedError(429, 'AN_CODE_TOO_MANY', 'Too many tries in one hour. Wait an hour and try again.');
  }

  private async findOpen(db: Db, code: string, lock = false) {
    if (code.length !== 8) throw new CodedError(400, 'AN_CODE_INVALID', INVALID);
    const h = (await db.query(
      `SELECT h.id, h.animal_id, h.from_user_id, h.expires_at, a.name, a.species, a.breed, u.first_name AS from_first_name
         FROM animal_handovers h JOIN animals a ON a.id = h.animal_id LEFT JOIN users u ON u.id = h.from_user_id
        WHERE h.code_hash = $1 AND h.status = 'open' AND h.expires_at > NOW()${lock ? ' FOR UPDATE OF h' : ''}`, [hash(code)])).rows[0];
    if (!h) throw new CodedError(400, 'AN_CODE_INVALID', INVALID);
    return h;
  }

  private assertReceiver(h: any, userId: string, roles: string[]) {
    if (h.from_user_id === userId) throw new CodedError(409, 'AN_CODE_SELF', 'This animal is already yours. Give the code to the new owner to type on their own phone.');
    if (!roles.some((r) => OWNER_ROLES.includes(r))) {
      throw new CodedError(403, 'AN_CODE_ROLE', 'This account cannot keep animals. Sign in with your own pet owner or farmer account to receive the animal.');
    }
  }
}

export default new AnimalHandoverService();
