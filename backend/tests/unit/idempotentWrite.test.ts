jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn() } }));
import database from '../../src/utils/database';
import { idempotentWrite } from '../../src/utils/idempotentWrite';

const query = database.query as jest.Mock;
const req = { headers: { 'idempotency-key': 'k1' } } as any;

describe('a retry never writes twice (NUT-102)', () => {
  beforeEach(() => query.mockReset());

  it('tells a retry that overlaps the first attempt to wait, without writing', async () => {
    query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ response: { __saving: true } }] });
    const write = jest.fn();
    await expect(idempotentWrite(req, 'u1', write)).rejects.toMatchObject({ errorCode: 'SAVE_IN_PROGRESS' });
    expect(write).not.toHaveBeenCalled();
  });

  it('frees the key when the write is refused, so it can be tried again', async () => {
    query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ user_id: 'u1' }] }).mockResolvedValue({ rows: [] });
    await expect(idempotentWrite(req, 'u1', () => Promise.reject(new Error('refused')))).rejects.toThrow('refused');
    expect(String(query.mock.calls[2][0])).toContain('DELETE FROM farm_event_receipts');
  });
});
