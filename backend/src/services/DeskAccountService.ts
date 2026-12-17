/**
 * An account a clinic desk created for a walk-in family is theirs to claim (VPR-002, VPR-048; owner 2026-12-17:
 * email first, SMS second once the admin switches it on). The proof is a set-password link sent ONLY to the email
 * or mobile number already on that account - never to anything typed at sign-up - so nobody can take another
 * family's records by knowing their number.
 */
import crypto from 'crypto';
import database from '../utils/database';
import logger from '../utils/logger';
import EmailService from './EmailService';
import SmsService from './SmsService';
import { normalizePhone, maskPhone } from './sms/phone';
import { getFrontendUrl } from '../config';
import { ConflictError } from '../utils/errors';

const LINK_DAYS = 7;
export const PLACEHOLDER_DOMAIN = '@placeholder.local';

export interface ClaimSent { channel: 'email' | 'sms' | 'none' | 'failed'; to: string }

const maskEmail = (email: string) => email.replace(/^(.)[^@]*(@.*)$/, '$1***$2');
const realEmail = (email?: string | null) => (email && !email.endsWith(PLACEHOLDER_DOMAIN) ? email : null);

class DeskAccountService {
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
    throw new ConflictError('A clinic already registered your animals with this mobile number. Contact support with this number; once we have confirmed it is you, we will send you a link to set your password.', undefined, 'AU_DESK_NO_CHANNEL');
  }

  /**
   * The family back at the SAME clinic: the account THIS clinic's own desk made for this number, if still unclaimed.
   * Nothing on the account is ever changed from the desk - an email typed later could be anyone's, and a set-password
   * link sent to it would hand over the family's records.
   */
  async findAtClinic(hospitalId: string, phone?: string | null): Promise<string | null> {
    const e164 = normalizePhone(phone || '');
    if (!e164) return null;
    const found = await database.query(
      `SELECT id FROM users WHERE desk_unclaimed = true AND desk_hospital_id = $1 AND phone_e164 = $2`, [hospitalId, e164]);
    return found?.rows?.[0]?.id ?? null;
  }

  /** The family account that signs in with this number, if there is one. */
  async familyByPhone(phone?: string | null): Promise<string | null> {
    const e164 = normalizePhone(phone || '');
    if (!e164) return null;
    const found = await database.query(
      `SELECT id FROM users WHERE phone_e164 = $1 AND desk_unclaimed = false AND is_active = true AND role IN ('pet_owner', 'farmer')`, [e164]);
    return found?.rows?.[0]?.id ?? null;
  }
}

export default new DeskAccountService();
