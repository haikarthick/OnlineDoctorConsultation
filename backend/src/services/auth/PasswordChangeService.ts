import database from '../../utils/database';
import logger from '../../utils/logger';
import SecurityUtils from '../../utils/security';
import { CodedError, ForbiddenError, ValidationError } from '../../utils/errors';
import RefreshTokenService from '../RefreshTokenService';
import { endAllSessions } from './endSessions';
import { isDemoAccountId } from '../../utils/fixDemoPasswords';

/**
 * Change password (CPW-001..029): the signed-in person changes their OWN password. The account is always the token's own, never an
 * id from the request. One check of "is this your password" with one lockout is shared by every screen that asks for it (CPW-029).
 */
export const LOCK_AFTER = 5;
export const LOCK_MINUTES = 15;
const CHECK_FAILED = 'user.password_check_failed';

export type PasswordPurpose = 'change_password' | 'close_account' | 'erasure' | 'admin_access' | 'clinic_join';

/** An address made for a person who signed up by phone only (farm team invite, a clinic desk): never mailed. */
export const isPlaceholderEmail = (email: unknown) => typeof email === 'string' && /\.invalid$/i.test(email.trim());

const audit = (userId: string, action: string, details: Record<string, unknown>, ip?: string, userAgent?: string) =>
  database.query(
    `INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details, ip_address, user_agent)
     VALUES ($1, $2, 'users', 'user', $1, $3, $4, $5)`,
    [userId, action, JSON.stringify(details), ip ? String(ip).slice(0, 45) : null, userAgent ? String(userAgent).slice(0, 500) : null]);

/** Shared demo accounts on a site that puts their passwords back at every start (SEED_ON_STARTUP): one visitor must not lock out the rest. */
export function isSharedDemoAccount(userId: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const reseeds = String(env.SEED_ON_STARTUP).toLowerCase() === 'true' || (env.NODE_ENV !== 'production' && env.DEMO_SEED_ENABLED === 'true');
  return reseeds && isDemoAccountId(userId);
}

class PasswordChangeService {
  /**
   * "Type your password to confirm", the same everywhere: five wrong tries in fifteen minutes lock every such screen for fifteen
   * minutes, each wrong try is in the audit log (never the password), and a wrong one is a refusal on the field - never a sign-out.
   */
  async checkOwnPassword(userId: string, password: unknown, purpose: PasswordPurpose, wrong: { message: string; code: string }, meta: { ip?: string; userAgent?: string } = {}, known?: { password_hash: string | null }) {
    const failures = Number((await database.query(
      `SELECT COUNT(*)::int AS n FROM audit_logs WHERE user_id = $1 AND action = $2 AND timestamp > NOW() - ($3::int * INTERVAL '1 minute')`,
      [userId, CHECK_FAILED, LOCK_MINUTES])).rows[0]?.n || 0);
    if (failures >= LOCK_AFTER) {
      throw new CodedError(429, 'AU_PW_LOCKED', `The password was wrong ${LOCK_AFTER} times, so this is locked for ${LOCK_MINUTES} minutes to keep your account safe. Nothing was changed. Wait ${LOCK_MINUTES} minutes and try again, or use "Forgot password" on the sign-in page.`, { minutes: LOCK_MINUTES });
    }
    // the caller may already hold the account row (a clinic invitation reads it to decide the path)
    const u = known ? { id: userId, ...known } as any : (await database.query(`SELECT id, role, email, phone, first_name, password_hash FROM users WHERE id = $1`, [userId])).rows[0];
    if (!u) throw new ForbiddenError('Your account was not found. Sign in again.', 'FORBIDDEN');
    const ok = typeof password === 'string' && password.length > 0 && !!u.password_hash && await SecurityUtils.comparePassword(password, u.password_hash);
    if (!ok) {
      await audit(userId, CHECK_FAILED, { purpose }, meta.ip, meta.userAgent);
      throw new ValidationError(wrong.message, undefined, wrong.code);
    }
    return u as { id: string; role: string; email: string; phone: string | null; first_name: string | null; password_hash: string };
  }

  async change(userId: string, currentPassword: string, newPassword: string, meta: { ip?: string; userAgent?: string } = {}): Promise<{ token: string; refreshToken: string }> {
    if (isSharedDemoAccount(userId)) {
      throw new CodedError(403, 'AU_PW_DEMO', 'This is a shared demo account, so its password cannot be changed here: everyone trying the demo signs in with it. Nothing was changed. Create your own account to choose your own password.');
    }
    const u = await this.checkOwnPassword(userId, currentPassword, 'change_password',
      { message: 'That is not your current password, so nothing was changed. Type the password you signed in with. If you just changed it, use the new one.', code: 'AU_PW_CURRENT_WRONG' }, meta);
    if (await SecurityUtils.comparePassword(newPassword, u.password_hash)) {
      throw new ValidationError('The new password is the same as your current one. Choose a different password.', undefined, 'AU_PW_SAME');
    }

    const hash = await SecurityUtils.hashPassword(newPassword);
    await database.query(`UPDATE users SET password_hash = $1, desk_unclaimed = false, updated_at = NOW() WHERE id = $2`, [hash, userId]);
    // Every other phone and browser is signed out; this one goes on with a fresh sign-in made after that moment.
    let revokedAt: Date | null = null;
    await endAllSessions(userId, { dropSockets: true, onRevokedAt: at => { revokedAt = at; } });
    // The sign-out moment is the database's clock and the token's issue time is this server's: on a second boundary the server's
    // clock can read a few milliseconds behind, which would stamp the fresh token a second before the sign-out and end it at once
    // (seen in runtime-verify, CPW-009). So the new token is stamped no earlier than the sign-out second - every earlier token is
    // still refused, exactly as before.
    const cutAt = revokedAt as Date | null;
    const iat = Math.max(Math.floor(Date.now() / 1000), cutAt ? Math.floor(cutAt.getTime() / 1000) : 0);
    const token = SecurityUtils.generateToken({ userId: u.id, email: u.email, role: u.role, iat });
    const { rawToken: refreshToken } = await RefreshTokenService.createToken(u.id, undefined, { userAgent: meta.userAgent, ipAddress: meta.ip });
    await audit(userId, 'user.password_changed', { by: 'self' }, meta.ip, meta.userAgent);
    logger.info('Password changed by the account holder', { userId });
    await this.tellPasswordChanged(u, 'self');
    return { token, refreshToken };
  }

  /**
   * The person is told after every change (CPW-013, CPW-014): in the app and by email in their language, whatever their email
   * preference; a phone-only account (no real email) by SMS when the admin has SMS on. It says what to do if it was not them.
   * Never blocks the change.
   */
  async tellPasswordChanged(u: { id: string; email: string; phone: string | null }, by: 'self' | 'admin'): Promise<void> {
    try {
      const NotificationService = (await import('../NotificationService')).default;
      const when = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      const phoneOnly = isPlaceholderEmail(u.email) || !u.email;
      const params = { when };
      const title = by === 'admin' ? 'Support reset your password' : 'Your password was changed';
      const notYou = by === 'admin' ? 'If you did not ask for this' : 'If you did not do this';
      const next = phoneOnly
        ? `${notYou}, contact support from the Help page straight away.`
        : `${notYou}, choose a new password now with "Forgot password" on the sign-in page.`;
      const body = by === 'admin'
        ? `The platform support team set a new password for your account on ${when}. You were signed out on every device. ${next}`
        : `The password of your account was changed on ${when}. You were signed out on every other device. ${next}`;
      const bodyCode = by === 'admin'
        ? (phoneOnly ? 'NOTIF_PASSWORD_RESET_BY_ADMIN_BODY_PHONE' : 'NOTIF_PASSWORD_RESET_BY_ADMIN_BODY')
        : (phoneOnly ? 'NOTIF_PASSWORD_CHANGED_BODY_PHONE' : 'NOTIF_PASSWORD_CHANGED_BODY');
      await NotificationService.createNotification(u.id, 'system', title, body, 'in_app', {
        email: true, security: true, link: '/settings#security',
        i18n: { title: { code: by === 'admin' ? 'NOTIF_PASSWORD_RESET_BY_ADMIN_TITLE' : 'NOTIF_PASSWORD_CHANGED_TITLE' }, body: { code: bodyCode, params } },
      });
      if (phoneOnly && u.phone) {
        const SmsService = (await import('../SmsService')).default;
        await SmsService.send({ to: u.phone, template: 'password_changed', vars: { when } });
      }
    } catch (err: any) {
      logger.warn('Could not tell the person about the password change', { userId: u.id, error: err?.message });
    }
  }
}

export default new PasswordChangeService();
