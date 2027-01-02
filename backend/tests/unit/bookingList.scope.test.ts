/** H15: the booking list is the person's own for every role except the platform admin. */
jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn() } }));

import database from '../../src/utils/database';
import BookingService from '../../src/services/BookingService';

const query = database.query as jest.Mock;
const listSql = async (role: string) => {
  query.mockReset();
  query.mockResolvedValue({ rows: [{ count: '0' }] });
  await BookingService.listBookings('me', role, {});
  return query.mock.calls.map(c => String(c[0])).filter(sql => /FROM bookings b/.test(sql));
};

describe('booking list scope', () => {
  it.each(['groomer', 'hospital_staff', 'pharmacist', 'corporate_admin', 'support', 'a_role_added_later'])('%s sees only their own', async role => {
    const sqls = await listSql(role);
    expect(sqls.length).toBeGreaterThan(0);
    for (const sql of sqls) expect(sql).toContain('b.pet_owner_id = $1 OR b.veterinarian_id = $1');
  });
  it('the platform admin sees all', async () => {
    for (const sql of await listSql('admin')) expect(sql).not.toMatch(/WHERE b\.(pet_owner_id|veterinarian_id)/);
  });
});
