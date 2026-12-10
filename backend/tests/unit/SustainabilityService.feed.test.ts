jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn() } }));
import database from '../../src/utils/database';
import SustainabilityService from '../../src/services/SustainabilityService';

describe('feed recorded as given beside measured waste (NUT-185)', () => {
  it('sums the feed from daily records and says nothing when none is recorded', async () => {
    const query = database.query as jest.Mock;
    query.mockImplementation(async (sql: string) => ({ rows: /farm_daily_records/.test(sql) ? [{ kg: '120.25' }] : [] }));
    expect((await SustainabilityService.getDashboard('e1')).feedGivenKg30d).toBe(120.3);
    query.mockImplementation(async (sql: string) => ({ rows: /farm_daily_records/.test(sql) ? [{ kg: null }] : [] }));
    expect((await SustainabilityService.getDashboard('e1')).feedGivenKg30d).toBeNull();
  });
});
