/**
 * VPR-048: signing up with a number or email a clinic desk already registered sends the set-password link ONLY to what is on
 * that account, and says where it went; nothing typed at sign-up receives anything, and an undelivered link is never claimed.
 */
jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn() } }));
jest.mock('../../src/services/SmsService', () => ({ __esModule: true, default: { send: jest.fn() } }));
jest.mock('../../src/services/EmailService', () => ({ __esModule: true, default: { send: jest.fn() } }));
jest.mock('../../src/services/sms/SmsConfig', () => ({ getSmsSettings: jest.fn(async () => ({ enabled: true })) }));
jest.mock('../../src/services/EnterpriseService', () => ({ __esModule: true, default: {} }));
jest.mock('../../src/services/UserService', () => ({ __esModule: true, default: {} }));

import database from '../../src/utils/database';
import SmsService from '../../src/services/SmsService';
import EmailService from '../../src/services/EmailService';
import DeskAccountService from '../../src/services/DeskAccountService';

const query = database.query as jest.Mock;
const sms = SmsService.send as jest.Mock;
const email = EmailService.send as jest.Mock;

const deskFamily = (over: Record<string, unknown> = {}) => ({ id: 'fam-1', email: 'desk-123@placeholder.local', firstName: 'Kamala', phone: '9876543210', ...over });

describe('desk account claim at sign-up', () => {
  beforeEach(() => { query.mockReset(); sms.mockReset(); email.mockReset(); });

  it('texts the link to the number on the account and says so', async () => {
    query.mockResolvedValueOnce({ rows: [deskFamily()] }) // the desk account
      .mockResolvedValueOnce({ rows: [] })                 // no recent link
      .mockResolvedValue({ rows: [] });                    // delete + insert token
    sms.mockResolvedValue({ status: 'sent' });
    await expect(DeskAccountService.refuseSignUpIfDeskAccount('someone@example.com', '9876543210'))
      .rejects.toMatchObject({ errorCode: 'AU_DESK_SMS' });
    expect(sms).toHaveBeenCalledTimes(1);
    expect(sms.mock.calls[0][0]).toMatchObject({ to: '+919876543210', template: 'account_claim' });
    expect(String(sms.mock.calls[0][0].vars.link)).toMatch(/\/reset-password\?token=[0-9a-f]{64}$/);
    expect(email).not.toHaveBeenCalled();
  });

  it('emails a real address on the account, never the one typed at sign-up', async () => {
    query.mockResolvedValueOnce({ rows: [deskFamily({ email: 'kamala@example.com' })] }).mockResolvedValueOnce({ rows: [] }).mockResolvedValue({ rows: [] });
    email.mockResolvedValue({ mode: 'sent' });
    await expect(DeskAccountService.refuseSignUpIfDeskAccount('typed@example.com', null)).rejects.toMatchObject({ errorCode: 'AU_DESK_EMAIL' });
    expect(email.mock.calls[0][0].to).toBe('kamala@example.com');
    expect(sms).not.toHaveBeenCalled();
  });

  it('removes the link again when the text could not be sent, and says how to get help', async () => {
    query.mockResolvedValueOnce({ rows: [deskFamily()] }).mockResolvedValueOnce({ rows: [] }).mockResolvedValue({ rows: [] });
    sms.mockResolvedValue({ status: 'logged' });
    await expect(DeskAccountService.refuseSignUpIfDeskAccount('x@example.com', '9876543210')).rejects.toMatchObject({ errorCode: 'AU_DESK_NO_CHANNEL' });
    const sqls = query.mock.calls.map(c => String(c[0]));
    expect(sqls.filter(q => q.startsWith('DELETE FROM password_reset_tokens')).length).toBe(2);
  });

  it('leaves a person who is not a desk family alone', async () => {
    query.mockResolvedValueOnce({ rows: [] });
    await expect(DeskAccountService.refuseSignUpIfDeskAccount('new@example.com', '9000000000')).resolves.toBeUndefined();
    expect(sms).not.toHaveBeenCalled();
  });
});
