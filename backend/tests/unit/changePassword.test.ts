/**
 * Change password (CPW-002..009, 013, 020, 029): the signed-in person's own account, the one password check with its lockout,
 * the one password rule, every other device signed out, and the person told. Email and SMS are mocked - nothing is sent.
 */
jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn() } }));
jest.mock('../../src/utils/socketIO', () => ({ dropUserSockets: jest.fn() }));
jest.mock('../../src/services/NotificationService', () => ({ __esModule: true, default: { createNotification: jest.fn().mockResolvedValue({}) } }));
jest.mock('../../src/services/SmsService', () => ({ __esModule: true, default: { send: jest.fn().mockResolvedValue({}) } }));
jest.mock('../../src/services/EmailService', () => ({ __esModule: true, default: { send: jest.fn().mockResolvedValue({}) } }));
jest.mock('../../src/services/RefreshTokenService', () => ({ __esModule: true, default: { createToken: jest.fn().mockResolvedValue({ rawToken: 'fresh-refresh', tokenId: 't' }) } }));

import bcrypt from 'bcryptjs';
import Joi from 'joi';
import database from '../../src/utils/database';
import NotificationService from '../../src/services/NotificationService';
import SmsService from '../../src/services/SmsService';
import PasswordChangeService, { isSharedDemoAccount, isPlaceholderEmail, LOCK_AFTER } from '../../src/services/auth/PasswordChangeService';
import { newPasswordRule, assertNewPassword, isBlockedStarterPassword } from '../../src/services/auth/passwordPolicy';
import { changePasswordSchema } from '../../src/middleware/validation';
import { formRefusal } from '../../src/utils/formRefusal';

const query = database.query as jest.Mock;
const codeOf = async (p: Promise<unknown>) => { try { await p; return 'none'; } catch (e: any) { return e.errorCode; } };
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LIVE = { NODE_ENV: 'production', SEED_ON_STARTUP: 'false' } as NodeJS.ProcessEnv;

let hash: string;
let failures = 0;
const writes: string[] = [];
function db(user: Record<string, unknown> = {}) {
  query.mockImplementation(async (sql: string) => {
    if (/COUNT\(\*\)::int AS n FROM audit_logs/.test(sql)) return { rows: [{ n: failures }] };
    if (/SELECT id, role, email, phone, first_name, password_hash FROM users/.test(sql)) {
      return { rows: [{ id: USER, role: 'farmer', email: 'ravi@example.in', phone: '+919876543210', first_name: 'Ravi', password_hash: hash, ...user }] };
    }
    writes.push(sql);
    return { rows: [], rowCount: 1 };
  });
}

beforeAll(async () => { hash = await bcrypt.hash('OldPass1', 4); });
beforeEach(() => { jest.clearAllMocks(); failures = 0; writes.length = 0; delete process.env.SEED_ON_STARTUP; delete process.env.DEMO_SEED_ENABLED; });

describe('the one password rule (CPW-005, CPW-007)', () => {
  const check = (pw: string) => newPasswordRule().validate(pw, { abortEarly: true }).error?.details[0].message;

  it('asks for 8+ characters with a small letter, a capital and a digit, said with the codes the screens translate', () => {
    expect(check('Short1a')).toBe('Password must be at least 8 characters');
    expect(check('alllower1')).toMatch(/uppercase letter/);
    expect(check('GoodPass1')).toBeUndefined();
    expect(formRefusal(newPasswordRule().validate('short').error!.details as any).code).toBe('VAL_PASSWORD_SHORT');
  });

  it('refuses a starter password only on a live site, everywhere the rule is used', () => {
    expect(isBlockedStarterPassword('Demo@123', LIVE)).toBe(true);
    expect(isBlockedStarterPassword('Demo@123', { NODE_ENV: 'production', SEED_ON_STARTUP: 'true' } as NodeJS.ProcessEnv)).toBe(false);
    expect(isBlockedStarterPassword('Demo@123', { NODE_ENV: 'development' } as NodeJS.ProcessEnv)).toBe(false);
    const prev = { ...process.env };
    process.env.NODE_ENV = 'production'; process.env.SEED_ON_STARTUP = 'false';
    try {
      const r = newPasswordRule().validate('Admin@123');
      expect(formRefusal(r.error!.details as any).code).toBe('VAL_PASSWORD_STARTER');
      expect(() => assertNewPassword('Admin@123')).toThrow(expect.objectContaining({ errorCode: 'VAL_PASSWORD_STARTER' }));
    } finally { process.env.NODE_ENV = prev.NODE_ENV; process.env.SEED_ON_STARTUP = prev.SEED_ON_STARTUP; }
  });

  it('the change form needs the current password and a new one under the rule; the confirm copy is never sent on', () => {
    const missing = changePasswordSchema.validate({ newPassword: 'GoodPass1' }, { abortEarly: false });
    expect(formRefusal(missing.error!.details as any).code).toBe('AU_PW_CURRENT_MISSING');
    const ok = changePasswordSchema.validate({ currentPassword: 'x', newPassword: 'GoodPass1', confirmPassword: 'GoodPass1' }, { stripUnknown: false });
    expect(ok.error).toBeUndefined();
    expect(ok.value).toEqual({ currentPassword: 'x', newPassword: 'GoodPass1' });
    expect(Joi.isSchema(changePasswordSchema)).toBe(true);
  });
});

describe('PasswordChangeService.change', () => {
  it('a wrong current password is a refusal on the field (never a sign-out), recorded without the password, nothing changed', async () => {
    db();
    expect(await codeOf(PasswordChangeService.change(USER, 'WrongPass1', 'NewPass12'))).toBe('AU_PW_CURRENT_WRONG');
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatch(/INSERT INTO audit_logs/);
    const params = query.mock.calls.find(c => /INSERT INTO audit_logs/.test(c[0]))![1];
    expect(params[1]).toBe('user.password_check_failed');
    expect(JSON.stringify(params)).not.toContain('WrongPass1');
    expect(writes.some(w => /UPDATE users SET password_hash/.test(w))).toBe(false);
  });

  it(`${LOCK_AFTER} wrong tries in 15 minutes lock it, even with the right password, and say for how long`, async () => {
    db(); failures = LOCK_AFTER;
    await expect(PasswordChangeService.change(USER, 'OldPass1', 'NewPass12')).rejects.toMatchObject({ errorCode: 'AU_PW_LOCKED', statusCode: 429, params: { minutes: 15 } });
    expect(writes).toHaveLength(0);
  });

  it('the new password must differ from the current one', async () => {
    db();
    expect(await codeOf(PasswordChangeService.change(USER, 'OldPass1', 'OldPass1'))).toBe('AU_PW_SAME');
    expect(writes).toHaveLength(0);
  });

  it('a shared demo account on a site that reseeds is refused in words; a person\'s own account is not', async () => {
    db();
    process.env.SEED_ON_STARTUP = 'true';
    expect(isSharedDemoAccount('f0000000-0000-0000-0000-000000000001')).toBe(true);
    expect(isSharedDemoAccount(USER)).toBe(false);
    expect(await codeOf(PasswordChangeService.change('f0000000-0000-0000-0000-000000000001', 'Demo@123', 'NewPass12'))).toBe('AU_PW_DEMO');
    delete process.env.SEED_ON_STARTUP;
    expect(isSharedDemoAccount('f0000000-0000-0000-0000-000000000001')).toBe(false);
  });

  it('changes it, signs out every other device, gives this one a fresh sign-in, logs it and tells the person', async () => {
    db();
    const out = await PasswordChangeService.change(USER, 'OldPass1', 'NewPass12', { ip: '1.2.3.4', userAgent: 'phone' });
    expect(out.refreshToken).toBe('fresh-refresh');
    expect(typeof out.token).toBe('string');
    const update = query.mock.calls.find(c => /UPDATE users SET password_hash/.test(c[0]))!;
    expect(update[1][1]).toBe(USER);
    expect(await bcrypt.compare('NewPass12', update[1][0])).toBe(true);
    const order = writes.map(w => (/password_hash/.test(w) ? 'pw' : /refresh_tokens/.test(w) ? 'revoke' : /sessions_revoked_at/.test(w) ? 'cut' : /audit_logs/.test(w) ? 'audit' : 'other'));
    expect(order).toEqual(['pw', 'revoke', 'cut', 'audit']);
    expect(NotificationService.createNotification).toHaveBeenCalledWith(USER, 'system', 'Your password was changed', expect.stringContaining('Forgot password'), 'in_app',
      expect.objectContaining({ email: true, security: true, i18n: expect.objectContaining({ body: expect.objectContaining({ code: 'NOTIF_PASSWORD_CHANGED_BODY' }) }) }));
    expect(SmsService.send).not.toHaveBeenCalled();
  });

  it('the fresh sign-in is never stamped before the sign-out, even when the database clock is ahead (CPW-009)', async () => {
    db();
    // the database recorded the sign-out 1.5 s ahead of this server's clock: the old stamping gave a token a second "before" it
    const ahead = new Date(Date.now() + 1500);
    const base = query.getMockImplementation()!;
    query.mockImplementation(async (sql: string, params?: unknown[]) =>
      (/SET sessions_revoked_at = NOW\(\) WHERE id = \$1 RETURNING/.test(sql) ? (writes.push(sql), { rows: [{ sessions_revoked_at: ahead }], rowCount: 1 }) : base(sql, params)));
    const out = await PasswordChangeService.change(USER, 'OldPass1', 'NewPass12');
    const iat = JSON.parse(Buffer.from(out.token.split('.')[1], 'base64url').toString()).iat;
    expect(iat).toBeGreaterThanOrEqual(Math.floor(ahead.getTime() / 1000));
  });

  it('a phone-only account is told to contact support, by SMS too', async () => {
    db({ email: 'ph919876543210@farm.invalid' });
    await PasswordChangeService.change(USER, 'OldPass1', 'NewPass12');
    expect(NotificationService.createNotification).toHaveBeenCalledWith(USER, 'system', expect.any(String), expect.stringContaining('contact support'), 'in_app',
      expect.objectContaining({ i18n: expect.objectContaining({ body: expect.objectContaining({ code: 'NOTIF_PASSWORD_CHANGED_BODY_PHONE' }) }) }));
    expect(SmsService.send).toHaveBeenCalledWith(expect.objectContaining({ to: '+919876543210', template: 'password_changed' }));
    expect(isPlaceholderEmail('x@erased.invalid')).toBe(true);
    expect(isPlaceholderEmail('ravi@example.in')).toBe(false);
  });

  it('a notice that cannot be sent never undoes or blocks the change', async () => {
    db();
    (NotificationService.createNotification as jest.Mock).mockRejectedValueOnce(new Error('mail down'));
    await expect(PasswordChangeService.change(USER, 'OldPass1', 'NewPass12')).resolves.toHaveProperty('token');
  });
});
