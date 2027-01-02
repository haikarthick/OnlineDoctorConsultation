/** VPR-238: legal erasure - who may ask, the wait, the recorded legal check, and an erasure that replaces details and deletes no record. */
jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn(), transaction: jest.fn() } }));
jest.mock('../../src/services/NotificationService', () => ({ __esModule: true, default: { createNotification: jest.fn().mockResolvedValue({}) } }));
jest.mock('../../src/services/EmailService', () => ({ __esModule: true, default: { send: jest.fn().mockResolvedValue(undefined) } }));
jest.mock('../../src/services/PracticeRules', () => ({ __esModule: true, practiceRule: { bool: jest.fn(), num: jest.fn() } }));
jest.mock('../../src/services/AccountClosureService', () => ({ __esModule: true, default: { blockers: jest.fn() } }));
jest.mock('../../src/services/AccountStatusService', () => ({ __esModule: true, default: { archive: jest.fn().mockResolvedValue({}), log: jest.fn().mockResolvedValue(undefined) } }));
jest.mock('../../src/utils/security', () => ({ SecurityUtils: { comparePassword: jest.fn() } }));
// The one password check with its lockout (CPW-029) is tested on its own (changePassword.test.ts); here it answers like the password compare.
jest.mock('../../src/services/auth/PasswordChangeService', () => ({ __esModule: true, default: { checkOwnPassword: jest.fn(async (_u: string, pw: unknown, _p: string, wrong: { code: string; message: string }) => {
  const { SecurityUtils } = jest.requireMock('../../src/utils/security');
  if (!pw || !(await SecurityUtils.comparePassword(pw, 'h'))) { const { ValidationError } = jest.requireActual('../../src/utils/errors'); throw new ValidationError(wrong.message, undefined, wrong.code); }
  return {};
}) } }));

import database from '../../src/utils/database';
import EmailService from '../../src/services/EmailService';
import { practiceRule } from '../../src/services/PracticeRules';
import AccountClosureService from '../../src/services/AccountClosureService';
import AccountStatusService from '../../src/services/AccountStatusService';
import { SecurityUtils } from '../../src/utils/security';
import ErasureService from '../../src/services/ErasureService';

const query = database.query as jest.Mock;
const transaction = database.transaction as jest.Mock;
const codeOf = async (p: Promise<unknown>) => { try { await p; return 'none'; } catch (e: any) { return e.errorCode; } };
const R = '33333333-3333-4333-8333-333333333333';

describe('legal erasure', () => {
  beforeEach(() => {
    query.mockReset(); transaction.mockReset(); (EmailService.send as jest.Mock).mockClear(); (AccountStatusService.archive as jest.Mock).mockClear();
    (practiceRule.bool as jest.Mock).mockResolvedValue(true); (practiceRule.num as jest.Mock).mockResolvedValue(30);
    (AccountClosureService.blockers as jest.Mock).mockResolvedValue([]);
    (SecurityUtils.comparePassword as jest.Mock).mockResolvedValue(true);
  });

  it('is refused in words when the admin turned asking off, for a vet, for a wrong password, and while something is still open', async () => {
    (practiceRule.bool as jest.Mock).mockResolvedValue(false);
    expect(await codeOf(ErasureService.request('u1', 'pw', ''))).toBe('AU_ERASE_SELF_OFF');
    (practiceRule.bool as jest.Mock).mockResolvedValue(true);
    query.mockResolvedValueOnce({ rows: [{ role: 'veterinarian', password_hash: 'h' }] });
    expect(await codeOf(ErasureService.request('u1', 'pw', ''))).toBe('AU_ERASE_ROLE');
    query.mockResolvedValueOnce({ rows: [{ role: 'pet_owner', password_hash: 'h' }] });
    (SecurityUtils.comparePassword as jest.Mock).mockResolvedValueOnce(false);
    expect(await codeOf(ErasureService.request('u1', 'bad', ''))).toBe('AU_CLOSE_WRONG_PASSWORD');
    query.mockResolvedValueOnce({ rows: [{ role: 'farmer', password_hash: 'h' }] });
    (AccountClosureService.blockers as jest.Mock).mockResolvedValueOnce([{ kind: 'wallet_balance', count: 1, link: '/wallet' }]);
    expect(await codeOf(ErasureService.request('u1', 'pw', ''))).toBe('AU_ERASE_BLOCKED');
  });

  it('a request waits the set days, and a second one while it waits is refused', async () => {
    const due = new Date(Date.now() + 30 * 86400000).toISOString();
    query.mockImplementation(async (sql: string, params: any[]) => {
      if (/SELECT role, password_hash/.test(sql)) return { rows: [{ role: 'pet_owner', password_hash: 'h' }] };
      if (/INSERT INTO erasure_requests/.test(sql)) { expect(params[2]).toBe(30); return { rows: [{ id: R, dueAt: due }] }; }
      return { rows: [] };
    });
    expect(await ErasureService.request('u1', 'pw', 'moving away')).toEqual({ id: R, dueAt: due });
    query.mockImplementation(async (sql: string) => (/SELECT role, password_hash/.test(sql) ? { rows: [{ role: 'pet_owner', password_hash: 'h' }] } : { rows: [] }));
    expect(await codeOf(ErasureService.request('u1', 'pw', ''))).toBe('AU_ERASE_OPEN');
  });

  it('the admin cannot erase before the day, nor without writing down the legal check', async () => {
    expect(await codeOf(ErasureService.adminErase('a1', R, '', 'REF-1', ''))).toBe('ADM_ERASE_CHECK');
    query.mockResolvedValueOnce({ rows: [{ id: R, user_id: 'u1', status: 'waiting', due_at: new Date(Date.now() + 86400000) }] });
    expect(await codeOf(ErasureService.adminErase('a1', R, 'Legal team', 'REF-1', ''))).toBe('ADM_ERASE_TOO_EARLY');
    query.mockResolvedValueOnce({ rows: [{ id: R, user_id: 'u1', status: 'erased', due_at: new Date(0) }] });
    expect(await codeOf(ErasureService.adminErase('a1', R, 'Legal team', 'REF-1', ''))).toBe('AU_ERASE_NONE');
  });

  it('erasing archives first, replaces the details, ends sign-in and sharing, deletes no record, and mails the old address once', async () => {
    const seen: Array<[string, any[]]> = [];
    const run = async (sql: string, params: any[] = []) => {
      seen.push([sql, params]);
      if (/SELECT \* FROM erasure_requests/.test(sql)) return { rows: [{ id: R, user_id: 'u1', status: 'waiting', due_at: new Date(0) }] };
      if (/SELECT id, email, language, account_status, role FROM users/.test(sql)) return { rows: [{ id: 'u1', email: 'ravi@example.com', language: 'kn', account_status: 'active', role: 'farmer' }] };
      if (/SELECT status FROM erasure_requests WHERE id = \$1 FOR UPDATE/.test(sql)) return { rows: [{ status: 'waiting' }] };
      return { rows: [] };
    };
    query.mockImplementation(run);
    transaction.mockImplementation(async (cb: any) => cb({ query: run }));
    expect(await ErasureService.adminErase('a1', R, 'Legal team', 'REF-7', '')).toEqual({ erased: true });
    expect(AccountStatusService.archive).toHaveBeenCalledWith('u1', 'Erasure request REF-7', 'a1');
    const upd = seen.find(([s]) => /UPDATE users SET first_name = 'Erased'/.test(s));
    expect(upd?.[1][1]).toMatch(/@erased\.invalid$/);
    expect(seen.some(([s]) => /patient_data_consent SET is_active = false/.test(s))).toBe(true);
    expect(seen.some(([s]) => /DELETE FROM refresh_tokens/.test(s))).toBe(true);
    expect(seen.some(([s]) => /DELETE FROM (users|animals|medical_records|vaccination_records|prescriptions|clinic_visits)\b/.test(s))).toBe(false);
    expect(seen.some(([s, p]) => /status = 'erased'/.test(s) && p[2] === 'REF-7')).toBe(true);
    expect(EmailService.send).toHaveBeenCalledTimes(1);
    expect((EmailService.send as jest.Mock).mock.calls[0][0].to).toBe('ravi@example.com');
  });

  it('an admin refusal needs a reason; withdrawing with nothing waiting is said in words', async () => {
    expect(await codeOf(ErasureService.adminRefuse('a1', R, 'no'))).toBe('ADM_REASON_SHORT');
    query.mockResolvedValue({ rows: [] });
    expect(await codeOf(ErasureService.withdraw('u1'))).toBe('AU_ERASE_NONE');
  });
});
