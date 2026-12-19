import database from '../../src/utils/database';
import AccountStatusService from '../../src/services/AccountStatusService';

jest.mock('../../src/utils/database');
jest.mock('../../src/utils/socketIO', () => ({ dropUserSockets: jest.fn() }));

describe('AccountStatusService (account archive)', () => {
  beforeEach(() => { jest.clearAllMocks(); (database.query as jest.Mock).mockReset(); (database.transaction as jest.Mock).mockReset(); });

  it('refuses a payout for a closed account, in words with a code', async () => {
    (database.query as jest.Mock).mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
    await expect(AccountStatusService.refuseIfClosed('withdrawal_requests', 'w1')).rejects.toMatchObject({ errorCode: 'WD_ACCOUNT_CLOSED', statusCode: 403 });
    expect((database.query as jest.Mock).mock.calls[0][0]).toContain('doctor_id');
  });

  it('lets a payout for an open account through, and reads the wallet column for wallet payouts', async () => {
    (database.query as jest.Mock).mockResolvedValueOnce({ rows: [] });
    await expect(AccountStatusService.refuseIfClosed('wallet_withdrawal_requests', 'w2')).resolves.toBeUndefined();
    expect((database.query as jest.Mock).mock.calls[0][0]).toContain('w.user_id');
  });

  it('needs a reason to archive or restore', async () => {
    await expect(AccountStatusService.archive('u1', '   ', 'a1')).rejects.toMatchObject({ errorCode: 'ADM_REASON' });
    await expect(AccountStatusService.restore('u1', '', 'a1')).rejects.toMatchObject({ errorCode: 'ADM_REASON' });
    expect(database.transaction).not.toHaveBeenCalled();
  });

  it('a history write failure never blocks a freeze (older admin actions)', async () => {
    (database.query as jest.Mock).mockRejectedValueOnce(new Error('relation does not exist'));
    await expect(AccountStatusService.log('u1', 'active', 'frozen', 'r', 'a1')).resolves.toBeUndefined();
  });
});
