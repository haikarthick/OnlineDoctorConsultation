import database from '../../src/utils/database';
import GroomingProviderService from '../../src/services/grooming/GroomingProviderService';

jest.mock('../../src/utils/database');
jest.mock('../../src/services/NotificationService', () => ({
  __esModule: true,
  default: { createNotification: jest.fn().mockResolvedValue({}) },
}));

const q = (database as any).query as jest.Mock;
const sqlOf = () => q.mock.calls.map(c => String(c[0]));
const P = '11111111-1111-1111-1111-111111111111';
const INV = '22222222-2222-2222-2222-222222222222';

// Launch audit S9: nobody joins a groomer's team (or gets the groomer role) without accepting, and the groomer
// cannot tell from the answer whether an email has an account.
describe('grooming team invitations', () => {
  beforeEach(() => { jest.resetAllMocks(); });

  const asOwner = () => q.mockResolvedValueOnce({ rows: [{ 1: 1 }] }); // requireManage: owner

  it('an existing account is invited, not added: no access and no groomer role yet', async () => {
    asOwner();
    q.mockResolvedValueOnce({ rows: [{ id: 'u2' }] })                              // email lookup
      .mockResolvedValueOnce({ rows: [{ id: 'row1', invite_status: 'pending' }] }) // upsert
      .mockResolvedValueOnce({ rows: [{ business_name: 'Happy Paws' }] })          // provider name for the notification
      .mockResolvedValueOnce({ rows: [{ id: 'row1', email: 'a@b.in', inviteStatus: 'pending', firstName: null }] }); // list
    const row = await GroomingProviderService.addStaffByEmail('owner', P, 'A@B.in ', 'staff', 'owner');
    expect(row).toMatchObject({ inviteStatus: 'pending', firstName: null, email: 'a@b.in' });
    const upsert = q.mock.calls.find(c => String(c[0]).includes('INSERT INTO grooming_provider_staff'))!;
    expect(String(upsert[0])).toContain("false, 'pending'");
    expect(sqlOf().some(s => s.includes('INSERT INTO user_roles'))).toBe(false);
  });

  it('an email no account uses gives the same waiting row (no enumeration)', async () => {
    asOwner();
    q.mockResolvedValueOnce({ rows: [] })                    // no such account
      .mockResolvedValueOnce({ rows: [{ id: 'row2' }] })     // email-only invite
      .mockResolvedValueOnce({ rows: [{ id: 'row2', email: 'x@y.in', inviteStatus: 'pending', firstName: null }] });
    const row = await GroomingProviderService.addStaffByEmail('owner', P, 'x@y.in', 'manager', 'owner');
    expect(row).toMatchObject({ inviteStatus: 'pending', email: 'x@y.in' });
    expect(sqlOf().some(s => s.includes('VALUES ($1, NULL'))).toBe(true);
  });

  it('the team list shows a name only once the person accepted', async () => {
    q.mockResolvedValueOnce({ rows: [] });
    await GroomingProviderService.listStaff(P);
    expect(sqlOf()[0]).toMatch(/CASE WHEN gps\.invite_status = 'accepted' THEN u\.first_name END/);
  });

  it('accepting is decided by the invitation\'s own person and grants the groomer role', async () => {
    q.mockResolvedValueOnce({ rows: [{ provider_id: P }] }).mockResolvedValueOnce({ rows: [] });
    await GroomingProviderService.answerStaffInvite('u2', INV, true);
    expect(q.mock.calls[0][0]).toContain('user_id = $2');
    expect(q.mock.calls[0][1]).toEqual([INV, 'u2', 'accepted', true]);
    expect(String(q.mock.calls[1][0])).toContain('INSERT INTO user_roles');
  });

  it('declining grants nothing; someone else\'s or an answered invitation is refused in words', async () => {
    q.mockResolvedValueOnce({ rows: [{ provider_id: P }] });
    await GroomingProviderService.answerStaffInvite('u2', INV, false);
    expect(q).toHaveBeenCalledTimes(1);
    q.mockResolvedValueOnce({ rows: [] });
    await expect(GroomingProviderService.answerStaffInvite('stranger', INV, true)).rejects.toMatchObject({ errorCode: 'GR_INVITE_GONE' });
    await expect(GroomingProviderService.answerStaffInvite('u2', 'not-an-id', true)).rejects.toMatchObject({ errorCode: 'GR_INVITE_GONE' });
  });
});
