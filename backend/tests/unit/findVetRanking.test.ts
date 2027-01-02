import VetProfileService from '../../src/services/VetProfileService';
import database from '../../src/utils/database';

jest.mock('../../src/utils/database');

/**
 * VPR-113 (owner 2026-12-16): paying never buys a place in Find a Vet. The list is ordered only by what the person chose
 * (rating, fee, experience, reviews, name, newest); no plan, subscription or seat table is ever read, whatever sort is asked.
 */
describe('Find a Vet ranking ignores the plan (VPR-113)', () => {
  const PAID = /subscription|plan|seat|trial|whatsapp|audience/i;
  const sorts = [undefined, 'rating', 'fee_asc', 'fee_desc', 'experience', 'consultations', 'reviews', 'name', 'newest', 'plan', 'paid'];

  beforeEach(() => {
    (database.query as jest.Mock).mockReset();
    (database.query as jest.Mock).mockResolvedValue({ rows: [{ count: '0' }] });
  });

  it.each(sorts)('sort %s: no plan table and no plan column in the query', async (sortBy) => {
    await VetProfileService.listVets(20, 0, sortBy ? { sortBy } as any : undefined);
    const sql = (database.query as jest.Mock).mock.calls.map(c => String(c[0])).join('\n');
    expect(sql).toMatch(/FROM vet_profiles/);
    expect(sql).not.toMatch(PAID);
  });

  it('an unknown sort such as "plan" falls back to rating, never to anything paid', async () => {
    await VetProfileService.listVets(20, 0, { sortBy: 'plan' } as any);
    const sql = (database.query as jest.Mock).mock.calls.map(c => String(c[0])).join('\n');
    expect(sql).toMatch(/ORDER BY vp\.rating DESC/);
  });
});
