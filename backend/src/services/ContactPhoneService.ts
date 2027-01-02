import database from '../utils/database';
import { CodedError } from '../utils/errors';
import { normalizePhone } from './sms/phone';

/**
 * VPR-045: the family's other numbers (migration 132). One number signs in (users.phone_e164); up to two more are kept here.
 * They find the same family at a clinic desk and on a printed card, but never sign in and never receive a sign-in link.
 * A number belongs to one person on the whole platform, as a login number or as a contact number, never both.
 */
export const MAX_CONTACT_PHONES = 2;

const masked = (e164: string) => e164.replace(/^(\+\d{2,3})\d+(\d{3})$/, '$1 ••••• $2');

class ContactPhoneService {
  async list(userId: string) {
    const r = await database.query(
      `SELECT id, phone_e164 AS phone, label, created_at AS "createdAt" FROM user_contact_phones WHERE user_id = $1 ORDER BY created_at`, [userId]);
    return r.rows;
  }

  /** Is this number anyone's (login or contact), other than this person's own contact row? Used for sign-up and number changes. */
  async takenAsContact(e164: string, exceptUserId?: string): Promise<boolean> {
    const r = await database.query(`SELECT user_id FROM user_contact_phones WHERE phone_e164 = $1`, [e164]);
    return !!r.rows.length && r.rows[0].user_id !== exceptUserId;
  }

  async add(userId: string, phone: string, label: string | null, addedBy: string, hospitalId: string | null = null) {
    const e164 = normalizePhone(phone || '');
    if (!e164) throw new CodedError(400, 'CP_PHONE_INVALID', 'Type the mobile number in full, for example 98765 43210.');
    const me = (await database.query(`SELECT phone_e164 FROM users WHERE id = $1`, [userId])).rows[0];
    if (me?.phone_e164 === e164) throw new CodedError(409, 'CP_SAME_AS_MAIN', 'This is already the family number this account signs in with. Add a different number.');
    const owner = await database.query(`SELECT 1 FROM users WHERE phone_e164 = $1 AND id <> $2`, [e164, userId]);
    const other = await database.query(`SELECT user_id FROM user_contact_phones WHERE phone_e164 = $1`, [e164]);
    if (other.rows[0]?.user_id === userId) throw new CodedError(409, 'CP_ALREADY_YOURS', 'This number is already one of this family\'s numbers.');
    if (owner.rows.length || other.rows.length) {
      throw new CodedError(409, 'CP_TAKEN', `${masked(e164)} already belongs to another waytovet account, so it cannot be added here. If it is the same family, ask the support team to join the two accounts.`, { phone: masked(e164) });
    }
    const n = (await database.query(`SELECT COUNT(*)::int AS n FROM user_contact_phones WHERE user_id = $1`, [userId])).rows[0].n;
    if (n >= MAX_CONTACT_PHONES) throw new CodedError(409, 'CP_LIMIT', `A family keeps up to ${MAX_CONTACT_PHONES} other numbers. Remove one first.`, { max: MAX_CONTACT_PHONES });
    try {
      const r = await database.query(
        `INSERT INTO user_contact_phones (user_id, phone_e164, label, added_by, added_at_hospital) VALUES ($1, $2, $3, $4, $5)
         RETURNING id, phone_e164 AS phone, label, created_at AS "createdAt"`,
        [userId, e164, label ? String(label).trim().slice(0, 40) || null : null, addedBy, hospitalId]);
      return r.rows[0];
    } catch (err: any) {
      if (err?.code === '23505') throw new CodedError(409, 'CP_TAKEN', `${masked(e164)} already belongs to another waytovet account, so it cannot be added here. If it is the same family, ask the support team to join the two accounts.`, { phone: masked(e164) });
      throw err;
    }
  }

  async remove(userId: string, id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new CodedError(404, 'CP_NOT_FOUND', 'This number is no longer on the account. Refresh the page.');
    const r = await database.query(`DELETE FROM user_contact_phones WHERE id = $1 AND user_id = $2 RETURNING id`, [id, userId]);
    if (!r.rows.length) throw new CodedError(404, 'CP_NOT_FOUND', 'This number is no longer on the account. Refresh the page.');
  }

  /** The desk adds a number only for a family THIS clinic registered and that has not set up its own account yet. */
  async deskAdd(hospitalId: string, ownerId: string, phone: string, label: string | null, staffId: string) {
    const ok = /^[0-9a-f-]{36}$/i.test(ownerId) && (await database.query(
      `SELECT 1 FROM users WHERE id = $1 AND desk_unclaimed = true AND desk_hospital_id = $2`, [ownerId, hospitalId])).rows.length;
    if (!ok) throw new CodedError(403, 'CP_DESK_NOT_YOURS', 'This family manages its own numbers in the waytovet app (Settings, Family numbers). Ask them to add it there.');
    return this.add(ownerId, phone, label, staffId, hospitalId);
  }

  /** VPR-047 at the desk: a family this clinic registered (not yet in the app) gets a new main number; history stays. */
  async deskSetMain(hospitalId: string, ownerId: string, phone: string) {
    const ok = /^[0-9a-f-]{36}$/i.test(ownerId) && (await database.query(
      `SELECT 1 FROM users WHERE id = $1 AND desk_unclaimed = true AND desk_hospital_id = $2`, [ownerId, hospitalId])).rows.length;
    if (!ok) throw new CodedError(403, 'CP_DESK_MAIN_NOT_YOURS', 'This family changes its number itself in the waytovet app (Settings, Profile). The records stay with the account when they do.');
    const UserService = (await import('./UserService')).default;
    try {
      await UserService.updateUser(ownerId, { phone: String(phone).trim().slice(0, 20) } as any);
    } catch (err: any) {
      if (err?.errorCode === 'AU_PHONE_TAKEN' || err?.errorCode === 'AU_ACCOUNT_CLOSED_REUSE') {
        throw new CodedError(409, 'CP_TAKEN_MAIN', 'This number already belongs to another waytovet account, so it cannot be this family\'s number. If it is the same family, ask the support team to join the two accounts.');
      }
      throw err;
    }
    // the new main number is no longer kept as a contact number as well
    await database.query(`DELETE FROM user_contact_phones WHERE user_id = $1 AND phone_e164 = (SELECT phone_e164 FROM users WHERE id = $1)`, [ownerId]);
    return { ok: true };
  }

  async deskList(hospitalId: string, ownerId: string) {
    const ok = /^[0-9a-f-]{36}$/i.test(ownerId) && (await database.query(
      `SELECT 1 FROM users WHERE id = $1 AND desk_unclaimed = true AND desk_hospital_id = $2`, [ownerId, hospitalId])).rows.length;
    if (!ok) throw new CodedError(403, 'CP_DESK_NOT_YOURS', 'This family manages its own numbers in the waytovet app (Settings, Family numbers). Ask them to add it there.');
    return this.list(ownerId);
  }
}

export default new ContactPhoneService();
