jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn() } }));

import database from '../../src/utils/database';
import RegistrationFunnelService from '../../src/services/RegistrationFunnelService';

/** FRM-024: anonymous registration measuring - field names from a fixed list only, one start / finish per visit. */
describe('RegistrationFunnelService', () => {
  const q = database.query as jest.Mock;
  beforeEach(() => { q.mockReset(); q.mockResolvedValue({ rows: [] }); });

  it('keeps only known field names and roles, so nothing a person typed can be stored', async () => {
    await RegistrationFunnelService.record({ visitKey: 'abcdefgh1', event: 'refused', role: 'hacker', fields: ['email', 'jane@example.com', 'email', 'terms'] });
    const [sql, values] = q.mock.calls[0];
    expect(sql).toContain('INSERT INTO registration_events');
    expect(values).toEqual(['abcdefgh1', 'refused', null, ['email', 'terms'], 'form']);
  });

  it('a second start (or finish) of the same visit is not counted twice; refusals are', async () => {
    q.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
    await RegistrationFunnelService.record({ visitKey: 'abcdefgh1', event: 'start', role: 'farmer' });
    expect(q.mock.calls.some(c => String(c[0]).includes('INSERT'))).toBe(false);
    q.mockClear();
    await RegistrationFunnelService.record({ visitKey: 'abcdefgh1', event: 'refused', role: 'farmer', fields: ['phone'] });
    expect(q.mock.calls).toHaveLength(1);
  });

  it('summary: finish rate from distinct visits, period kept within 1-180 days, old rows removed', async () => {
    q.mockImplementation(async (sql: string) => {
      if (/DELETE/.test(sql)) return { rows: [] };
      if (/unnest/.test(sql)) return { rows: [{ field: 'phone', visits: '3', server_visits: '0' }] };
      if (/GROUP BY 1/.test(sql)) return { rows: [{ role: 'farmer', started: '4', finished: '1' }] };
      if (/FROM users/.test(sql)) return { rows: [{ n: '2' }] };
      return { rows: [{ started: '8', finished: '2' }] };
    });
    const s = await RegistrationFunnelService.summary(999);
    expect(s).toMatchObject({ days: 180, started: 8, finished: 2, finishRate: 25, accountsCreated: 2 });
    expect(s.topFields[0]).toEqual({ field: 'phone', visits: 3, serverVisits: 0 });
    expect(q.mock.calls[0][0]).toMatch(/DELETE FROM registration_events/);
  });
});
