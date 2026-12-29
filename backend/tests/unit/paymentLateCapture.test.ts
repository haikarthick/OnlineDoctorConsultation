import database from '../../src/utils/database';
import PaymentOrchestrator from '../../src/services/payment/PaymentOrchestrator';
import { getActiveGateway } from '../../src/services/payment/gateways';
import NotificationService from '../../src/services/NotificationService';

jest.mock('../../src/utils/database');
jest.mock('../../src/services/payment/gateways', () => ({ getActiveGateway: jest.fn(), getGatewayForMode: jest.fn(), demoGateway: {} }));
jest.mock('../../src/services/NotificationService', () => ({ __esModule: true, default: { createNotification: jest.fn().mockResolvedValue({}) } }));

// Launch audit L7: money captured after the booking closed is sent back, once, and the person is told.
describe('late capture refund', () => {
  const client = { query: jest.fn(), release: jest.fn() };
  const refund = jest.fn();
  beforeEach(() => {
    jest.resetAllMocks();
    (database as any).getPool = jest.fn(() => ({ connect: jest.fn().mockResolvedValue(client) }));
    (database as any).query = jest.fn().mockResolvedValue({ rows: [] });
    (database as any).transaction = jest.fn(async (cb: any) => cb({ query: jest.fn().mockResolvedValue({ rows: [{ id: 'w1' }] }) }));
    (getActiveGateway as jest.Mock).mockResolvedValue({ refund });
    (NotificationService.createNotification as jest.Mock).mockResolvedValue({});
  });
  const expiredRow = { id: 'p1', status: 'expired', amount: '500', wallet_amount_used: '100', user_id: 'u1', booking_id: 'b1' };

  it('an expired hold that is paid later is refunded to how they paid, and never completed', async () => {
    client.query.mockImplementation(async (sql: string) => (String(sql).includes('FOR UPDATE') ? { rows: [expiredRow] } : { rows: [] }));
    await PaymentOrchestrator.completeCapturedPayment('p1', { gatewayPaymentId: 'pay_X', gatewayFee: 0, method: 'upi', actorUserId: null });
    const sqls = client.query.mock.calls.map(c => String(c[0]));
    expect(sqls.some(s => s.includes("status = 'refunded'"))).toBe(true);
    expect(sqls.some(s => s.includes("status = 'completed'"))).toBe(false);
    expect(refund).toHaveBeenCalledWith('pay_X', 400, expect.objectContaining({ bookingId: 'b1' }));
    expect(NotificationService.createNotification).toHaveBeenCalled();
  });

  it('the person who just paid is told in words (PY_LATE_REFUNDED); a refused gateway refund goes to the wallet', async () => {
    client.query.mockImplementation(async (sql: string) => (String(sql).includes('FOR UPDATE') ? { rows: [expiredRow] } : { rows: [] }));
    refund.mockRejectedValue(new Error('gateway down'));
    await expect(PaymentOrchestrator.completeCapturedPayment('p1', { gatewayPaymentId: 'pay_X', gatewayFee: 0, method: 'upi', actorUserId: 'u1' }))
      .rejects.toMatchObject({ errorCode: 'PY_LATE_REFUNDED' });
    expect((database as any).transaction).toHaveBeenCalled();
  });

  it('a payment already refunded is not refunded a second time', async () => {
    client.query.mockImplementation(async (sql: string) => (String(sql).includes('FOR UPDATE') ? { rows: [{ ...expiredRow, status: 'refunded' }] } : { rows: [] }));
    await expect(PaymentOrchestrator.completeCapturedPayment('p1', { gatewayPaymentId: 'pay_X', gatewayFee: 0, method: 'upi', actorUserId: null }))
      .rejects.toMatchObject({ errorCode: 'PY_ALREADY_HANDLED' });
    expect(refund).not.toHaveBeenCalled();
  });
});
