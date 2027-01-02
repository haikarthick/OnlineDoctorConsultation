/**
 * An account a clinic desk created for a walk-in family is theirs to claim (VPR-002, VPR-048; owner 2026-12-17:
 * email first, SMS second once the admin switches it on). The proof is a set-password link sent ONLY to the email
 * or mobile number already on that account - never to anything typed at sign-up - so nobody can take another
 * family's records by knowing their number.
 */
import EnterpriseService from './EnterpriseService';
import crypto from 'crypto';
import database from '../utils/database';
import logger from '../utils/logger';
import EmailService from './EmailService';
import SmsService from './SmsService';
import { normalizePhone, maskPhone } from './sms/phone';
import { getFrontendUrl } from '../config';
import { CodedError, ConflictError } from '../utils/errors';
import UserService from './UserService';

const LINK_DAYS = 7;
export const PLACEHOLDER_DOMAIN = '@placeholder.local';

export interface ClaimSent { channel: 'email' | 'sms' | 'none' | 'failed'; to: string }

const maskEmail = (email: string) => email.replace(/^(.)[^@]*(@.*)$/, '$1***$2');
const realEmail = (email?: string | null) => (email && !email.endsWith(PLACEHOLDER_DOMAIN) ? email : null);

class DeskAccountService {
  /**
   * VPR-055: the desk names the owner of an emergency animal it registered without one. Only an owner THIS clinic created and marked
   * "not known yet" can be named here. A number or email that already belongs to an account is refused in words: records are never
   * attached to someone's account from a typed number; the clinic keeps its visit.
   */
  async nameUnknownOwner(hospitalId: string, ownerId: string, input: { name?: string; phone?: string; email?: string }): Promise<{ ownerId: string; claim: ClaimSent | null }> {
    const row = /^[0-9a-f-]{36}$/i.test(ownerId) ? (await database.query(
      `SELECT id FROM users WHERE id = $1 AND desk_unclaimed = true AND desk_hospital_id = $2 AND desk_owner_unknown = true`, [ownerId, hospitalId])).rows[0] : undefined;
    if (!row) throw new CodedError(404, 'DESK_EMERGENCY_NOT_FOUND', "This owner's details were already added, or this is not an emergency record of this clinic. Search for the animal again.");
    const parts = String(input.name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) throw new CodedError(400, 'DESK_EMERGENCY_NAME', "Type the owner's name.");
    const taken = "This number or email already belongs to a waytovet account, so it was not added to the emergency record. The clinic keeps the visit. Ask the owner to show the animal from their own app at the next visit, or type another number.";
    let e164: string | null = null;
    try { e164 = await UserService.phoneForStorage(input.phone, ownerId); } catch (err: any) {
      if (err?.errorCode === 'AU_PHONE_TAKEN' || err?.errorCode === 'AU_ACCOUNT_CLOSED_REUSE') throw new CodedError(409, 'DESK_EMERGENCY_TAKEN', taken);
      throw err;
    }
    const email = String(input.email || '').trim().toLowerCase() || null;
    if (email) {
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new CodedError(400, 'DESK_EMERGENCY_EMAIL', 'Type the email in full, like name@example.com, or leave it empty.');
      const other = await database.query(`SELECT 1 FROM users WHERE LOWER(email) = $1 AND id <> $2`, [email, ownerId]);
      if (other.rows.length) throw new CodedError(409, 'DESK_EMERGENCY_TAKEN', taken);
    }
    const u = (await database.query(
      `UPDATE users SET first_name = $2, last_name = $3, phone = COALESCE($4, phone), phone_e164 = COALESCE($5, phone_e164),
              email = COALESCE($6, email), desk_owner_unknown = false, updated_at = NOW()
        WHERE id = $1 RETURNING id, email, first_name, phone`,
      [ownerId, parts[0].slice(0, 100), parts.slice(1).join(' ').slice(0, 100), input.phone ? String(input.phone).trim().slice(0, 20) : null, e164, email])).rows[0];
    const claim = email || e164 ? await this.sendClaimLink({ id: u.id, email: u.email, firstName: u.first_name, phone: u.phone }) : null;
    return { ownerId, claim };
  }

  /** Send the set-password link to the address already on the account. A link sent in the last 5 minutes is not repeated. */
  async sendClaimLink(user: { id: string; email: string; firstName: string; phone?: string | null }): Promise<ClaimSent> {
    const email = realEmail(user.email);
    const phone = normalizePhone(user.phone || '');
    const sms = !email && phone ? await this.smsOn() : false;
    if (!email && !sms) return { channel: 'none', to: '' };
    const sent: ClaimSent = email ? { channel: 'email', to: maskEmail(email) } : { channel: 'sms', to: maskPhone(phone) };

    const recent = await database.query(
      `SELECT 1 FROM password_reset_tokens WHERE user_id = $1 AND used_at IS NULL AND created_at > NOW() - INTERVAL '5 minutes'`, [user.id]);
    if (recent.rows.length) return sent;

    const raw = crypto.randomBytes(32).toString('hex');
    await database.query(`DELETE FROM password_reset_tokens WHERE user_id = $1`, [user.id]);
    await database.query(`INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
      [user.id, crypto.createHash('sha256').update(raw).digest('hex'), new Date(Date.now() + LINK_DAYS * 86400000)]);
    const link = `${getFrontendUrl()}/reset-password?token=${raw}`;
    // Never say a link was sent when it was not: the family would wait for it.
    let delivered = false;
    try {
      if (email) delivered = (await EmailService.send({ to: email, subject: '', template: 'account_claim', data: { firstName: user.firstName, link } }))?.mode !== 'skipped';
      else delivered = (await SmsService.send({ to: phone!, template: 'account_claim', vars: { link } })).status === 'sent';
    } catch (err: any) {
      logger.warn('Account claim link could not be sent', { userId: user.id, error: err.message });
    }
    if (delivered) return sent;
    await database.query(`DELETE FROM password_reset_tokens WHERE user_id = $1`, [user.id]);
    return { channel: email ? 'failed' : 'none', to: '' };
  }

  private async smsOn(): Promise<boolean> {
    const { getSmsSettings } = await import('./sms/SmsConfig');
    return (await getSmsSettings()).enabled;
  }

  /** At sign-up: if a clinic already registered this email or number, send the link and say so instead of "already used". */
  async refuseSignUpIfDeskAccount(email: string, phone?: string | null): Promise<void> {
    const found = await database.query(
      `SELECT id, email, first_name AS "firstName", phone FROM users
        WHERE desk_unclaimed = true AND (LOWER(email) = LOWER($1) OR ($2::text IS NOT NULL AND phone_e164 = $2))
        LIMIT 1`,
      [email, normalizePhone(phone || '')]);
    const user = found?.rows?.[0];
    if (!user) return;
    const sent = await this.sendClaimLink(user);
    if (sent.channel === 'email') {
      throw new ConflictError(`A clinic already registered your animals. We have emailed a link to ${sent.to}. Open it to set your password, then sign in.`, undefined, 'AU_DESK_EMAIL', { to: sent.to });
    }
    if (sent.channel === 'sms') {
      throw new ConflictError(`A clinic already registered your animals. We have sent a text message to ${sent.to}. Open its link to set your password, then sign in.`, undefined, 'AU_DESK_SMS', { to: sent.to });
    }
    if (sent.channel === 'failed') {
      throw new ConflictError('A clinic already registered your animals. We could not send the email with your set-password link just now. Please try again in a few minutes.', undefined, 'AU_DESK_SEND_FAILED');
    }
    throw new ConflictError('A clinic already registered your animals with this mobile number. Contact support with this number; once we have confirmed it is you, we will give you a password to sign in.', undefined, 'AU_DESK_NO_CHANNEL');
  }

  /**
   * The family back at the SAME clinic: the account THIS clinic's own desk made for this number, if still unclaimed.
   * Matched on the number as written (last ten digits), because another account may hold the sign-in copy of it.
   * Nothing on the account is changed from the desk, and no other account is ever matched by a typed number: phone
   * numbers are not verified, so that could show a stranger's details to a clinic, or records to a stranger.
   */
  /**
   * A farm animal of an account the desk made goes on that family's farm, made now if they have none, so it appears in
   * their farm screens once they claim the account (VPR-005). The species' master data says whether it is a farm
   * animal and which kind of farm; a person who signed up themselves arranges their own farm and is left alone.
   */
  async placeOnFarm(ownerId: string, animalId: string, species: string): Promise<void> {
    const r = await database.query(
      `SELECT u.first_name AS "firstName", u.village, s.farm_segment AS segment, f.id AS "farmId", f.enterprise_type AS "farmType"
         FROM users u JOIN master_species s ON lower(s.code) = lower($2)
         LEFT JOIN LATERAL (SELECT e.id, e.enterprise_type FROM enterprises e
                             WHERE e.owner_id = u.id AND e.is_active = true ORDER BY e.created_at LIMIT 1) f ON true
        WHERE u.id = $1 AND u.desk_unclaimed = true`,
      [ownerId, species]);
    const row = r.rows[0];
    if (!row || ['pet', 'equine'].includes(row.segment)) return;
    const type = ({ dairy: 'dairy_farm', poultry: 'poultry_farm', aquaculture: 'aquaculture' } as Record<string, string>)[row.segment] ?? 'mixed_farm';
    await database.query(`UPDATE users SET role = 'farmer' WHERE id = $1 AND role = 'pet_owner' AND desk_unclaimed = true`, [ownerId]);
    if (row.farmId && row.farmType !== type) await database.query(`UPDATE enterprises SET enterprise_type = 'mixed_farm' WHERE id = $1`, [row.farmId]);
    const farmId = row.farmId ?? (await EnterpriseService.createEnterprise(ownerId, {
      name: [row.firstName, row.village].filter(Boolean).join(', '), enterpriseType: type,
    } as any)).id;
    await database.query(`UPDATE animals SET enterprise_id = $1 WHERE id = $2 AND owner_id = $3 AND enterprise_id IS NULL`, [farmId, animalId, ownerId]);
  }

  /**
   * The family back at the SAME clinic: an account THIS clinic's own desk made for this number or email, claimed since or
   * not. Matched on the number as written (last ten digits), because another account may hold the sign-in copy of it.
   * Nothing on the account is changed from the desk, and no other account is ever matched by what is typed: numbers and
   * emails are not verified at a desk, so that would show a stranger's details to a clinic.
   */
  async findAtClinic(hospitalId: string, phone?: string | null, email?: string | null): Promise<string | null> {
    const digits = String(phone || '').replace(/\D/g, '').slice(-10);
    if (digits.length < 10 && !email) return null;
    const found = await database.query(
      `SELECT id FROM users WHERE desk_hospital_id = $1
          AND (($2::text IS NOT NULL AND (right(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $2
                    OR EXISTS (SELECT 1 FROM user_contact_phones cp WHERE cp.user_id = users.id AND right(cp.phone_e164, 10) = $2)))
               OR ($3::text IS NOT NULL AND lower(email) = lower($3)))
        ORDER BY created_at LIMIT 1`, [hospitalId, digits.length === 10 ? digits : null, email || null]);
    return found?.rows?.[0]?.id ?? null;
  }

  /** An email typed at the desk that is not this clinic's own family's: it must be nobody's, and not the clinic's own. */
  async assertDeskEmail(hospitalId: string, staffId: string, email: string): Promise<void> {
    const r = await database.query(
      `SELECT EXISTS (SELECT 1 FROM users WHERE lower(email) = lower($1)) AS taken,
              EXISTS (SELECT 1 FROM users u WHERE u.id = $2 AND lower(u.email) = lower($1))
              OR EXISTS (SELECT 1 FROM vet_hospitals h WHERE h.id = $3 AND lower(h.email) = lower($1)) AS "ownEmail"`,
      [email, staffId || null, hospitalId]);
    if (r.rows[0]?.ownEmail) {
      throw new ConflictError("That is your own or your clinic's email. Enter the family's email, or leave it empty.", undefined, 'DESK_OWN_EMAIL');
    }
    if (r.rows[0]?.taken) {
      throw new ConflictError('This email already has a waytovet account. Find the family under "Already registered" with their mobile number, animal ID or ear tag, or register without the email.', undefined, 'DESK_EMAIL_IN_USE');
    }
  }
}

export default new DeskAccountService();
