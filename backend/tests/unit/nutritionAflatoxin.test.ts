jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn(), transaction: jest.fn() } }));

import database from '../../src/utils/database';
import { aflatoxinStorageRisk } from '../../src/services/nutrition/engine/rules';
import NutritionAdminService from '../../src/services/nutrition/NutritionAdminService';

/** NUT-078: stored feed that moulds easily gets a storage caution - 30 days held, 14 in the damp months (June-December). */
describe('aflatoxin storage caution', () => {
  const DRY = new Date('2026-03-15T06:00:00Z');   // March, India time
  const WET = new Date('2026-08-15T06:00:00Z');   // August, monsoon
  const ago = (now: Date, days: number) => new Date(now.getTime() - days * 86400000).toISOString();

  it('a risky feed held over 30 days in the dry months is cautioned with the days held', () => {
    expect(aflatoxinStorageRisk({ risky: true, inStock: true, heldSince: ago(DRY, 31), now: DRY })).toEqual({ daysHeld: 31, humid: false });
    expect(aflatoxinStorageRisk({ risky: true, inStock: true, heldSince: ago(DRY, 30), now: DRY })).toBeNull();
  });

  it('in the monsoon months the caution comes after 14 days', () => {
    expect(aflatoxinStorageRisk({ risky: true, inStock: true, heldSince: ago(WET, 15), now: WET })).toEqual({ daysHeld: 15, humid: true });
    expect(aflatoxinStorageRisk({ risky: true, inStock: true, heldSince: ago(WET, 14), now: WET })).toBeNull();
  });

  it('a feed that does not mould easily, an empty stock, no date or a future date gets no caution', () => {
    expect(aflatoxinStorageRisk({ risky: false, inStock: true, heldSince: ago(WET, 90), now: WET })).toBeNull();
    expect(aflatoxinStorageRisk({ risky: true, inStock: false, heldSince: ago(WET, 90), now: WET })).toBeNull();
    expect(aflatoxinStorageRisk({ risky: true, inStock: true, heldSince: null, now: WET })).toBeNull();
    expect(aflatoxinStorageRisk({ risky: true, inStock: true, heldSince: ago(WET, -3), now: WET })).toBeNull();
  });

  it('December (north-east monsoon in the south) is a damp month; January is not', () => {
    const dec = new Date('2026-12-10T06:00:00Z'); const jan = new Date('2027-01-10T06:00:00Z');
    expect(aflatoxinStorageRisk({ risky: true, inStock: true, heldSince: ago(dec, 20), now: dec })?.humid).toBe(true);
    expect(aflatoxinStorageRisk({ risky: true, inStock: true, heldSince: ago(jan, 20), now: jan })).toBeNull();
  });

  it('the month is read in India time: 31 May 20:00 UTC is already June there', () => {
    const now = new Date('2026-05-31T20:00:00Z');
    expect(aflatoxinStorageRisk({ risky: true, inStock: true, heldSince: ago(now, 20), now })?.humid).toBe(true);
  });
});

/** NUT-259..261: damp months per state, the admin's day limits, and "dry, no mould" resting the caution. */
describe('aflatoxin caution: state months, admin limits, farmer check', () => {
  const ago = (now: Date, days: number) => new Date(now.getTime() - days * 86400000).toISOString();
  const APR = new Date('2026-04-20T06:00:00Z');
  const JAN = new Date('2027-01-20T06:00:00Z');
  const ALL = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

  it('a state damp all year (Kerala) cautions at 14 days in April; the June-December default does not', () => {
    const base = { risky: true, inStock: true, heldSince: ago(APR, 20), now: APR };
    expect(aflatoxinStorageRisk({ ...base, humidMonths: ALL })).toEqual({ daysHeld: 20, humid: true });
    expect(aflatoxinStorageRisk({ ...base, humidMonths: null })).toBeNull();
  });

  it('Tamil Nadu (June to January) is damp in January; the default and a state with no damp months are not', () => {
    const base = { risky: true, inStock: true, heldSince: ago(JAN, 20), now: JAN };
    expect(aflatoxinStorageRisk({ ...base, humidMonths: [1, 6, 7, 8, 9, 10, 11, 12] })?.humid).toBe(true);
    expect(aflatoxinStorageRisk({ ...base })).toBeNull();
    expect(aflatoxinStorageRisk({ ...base, humidMonths: [] })).toBeNull();
  });

  it("the admin's day limits replace the defaults, and the damp days are never more than the dry days", () => {
    const base = { risky: true, inStock: true, heldSince: ago(APR, 20), now: APR };
    expect(aflatoxinStorageRisk({ ...base, heldDays: 15 })).toEqual({ daysHeld: 20, humid: false });
    expect(aflatoxinStorageRisk({ ...base, humidMonths: ALL, humidHeldDays: 25 })).toBeNull();
    expect(aflatoxinStorageRisk({ ...base, humidMonths: ALL, heldDays: 18, humidHeldDays: 40 })).toEqual({ daysHeld: 20, humid: true });
  });

  it('"dry, no mould" rests the caution for the pause days (default 7), then it asks again', () => {
    const base = { risky: true, inStock: true, heldSince: ago(APR, 40), now: APR };
    const rested = aflatoxinStorageRisk({ ...base, checkedAt: ago(APR, 3) });
    expect(rested?.checkedAt).toBe(ago(APR, 3));
    expect(rested?.checkAgainOn).toBe(new Date(APR.getTime() + 4 * 86400000).toISOString());
    expect(aflatoxinStorageRisk({ ...base, checkedAt: ago(APR, 8) })).toEqual({ daysHeld: 40, humid: false });
  });

  it('in the damp months a rest is never longer than the damp days', () => {
    const r = aflatoxinStorageRisk({ risky: true, inStock: true, heldSince: ago(APR, 40), now: APR, humidMonths: ALL, humidHeldDays: 5, checkPauseDays: 14, checkedAt: ago(APR, 6) });
    expect(r).toEqual({ daysHeld: 40, humid: true });
  });

  it('a check made before the bags came in (an older delivery) does not rest the caution', () => {
    const r = aflatoxinStorageRisk({ risky: true, inStock: true, heldSince: ago(APR, 40), now: APR, checkedAt: ago(APR, 45), checkPauseDays: 14 });
    expect(r).toEqual({ daysHeld: 40, humid: false });
  });
});

/** Migration 153: an admin's empty milk limit is stored as 0, so the default fill at boot (only NULL) never switches it back on. */
describe('milk limit switched off survives a restart', () => {
  const q = database.query as jest.Mock;
  beforeEach(() => { q.mockReset(); q.mockResolvedValue({ rows: [], rowCount: 1 }); });

  it('emptying a species limit writes 0, not NULL', async () => {
    await NutritionAdminService.setSpeciesMilkLimits('Cattle', { milkSccLimitK: null, milkBulkSccLimitK: 350 });
    const [sql, values] = q.mock.calls[0];
    expect(sql).toContain('milk_scc_limit_k = $2');
    expect(values).toEqual(['Cattle', 0, 350]);
  });

  it('emptying a breed limit (= the species limit) writes 0', async () => {
    await NutritionAdminService.setBreedMilkLimit('b1', null);
    expect(q.mock.calls[0][1]).toEqual(['b1', 0]);
  });

  it('a stored 0 reads back as empty on the admin screen', async () => {
    q.mockResolvedValue({ rows: [{ code: 'Cattle', label: 'Cattle', milk_scc_limit_k: 0, milk_fpr_limit: '1.50', milk_bulk_scc_limit_k: null }] });
    const [c] = await NutritionAdminService.listSpecies();
    expect([c.milkSccLimitK, c.milkFprLimit, c.milkBulkSccLimitK]).toEqual([null, 1.5, null]);
  });
});
