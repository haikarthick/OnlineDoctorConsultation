import database from '../../src/utils/database';
import { checkFarmRuleValue, farmRule, invalidateFarmRules } from '../../src/services/farm/FarmRules';
import FeedPriceService from '../../src/services/farm/FeedPriceService';
import PlacesService from '../../src/services/farm/PlacesService';
import FeedInventoryService, { cleanBarcode } from '../../src/services/FeedInventoryService';

jest.mock('../../src/utils/database');
const query = database.query as jest.Mock;

beforeEach(() => { jest.resetAllMocks(); invalidateFarmRules(); });

const codeOf = async (p: Promise<unknown>) => { try { await p; return null; } catch (e: any) { return e.errorCode; } };
const codeOfSync = (f: () => unknown) => { try { f(); return null; } catch (e: any) { return e.errorCode; } };

describe('Farm data rules (NUT-229)', () => {
  it('never lets the fewest-farms rule go below 3', () => {
    expect(codeOfSync(() => checkFarmRuleValue('farm.price.min_owners', '2'))).toBe('ADM_FARM_RULE_RANGE');
    expect(codeOfSync(() => checkFarmRuleValue('farm.price.min_owners', '3'))).toBeNull();
  });
  it('refuses a number that is not whole or out of range, in words', () => {
    expect(codeOfSync(() => checkFarmRuleValue('farm.price.days', '2.5'))).toBe('ADM_FARM_RULE_RANGE');
    expect(codeOfSync(() => checkFarmRuleValue('farm.price.days', 'abc'))).toBe('ADM_FARM_RULE_RANGE');
    expect(codeOfSync(() => checkFarmRuleValue('farm.device.quiet_days', '0'))).toBe('ADM_FARM_RULE_RANGE');
  });
  it('takes only on or off for the device switch', () => {
    expect(codeOfSync(() => checkFarmRuleValue('farm.device.intake.enabled', 'maybe'))).toBe('ADM_FARM_RULE_ONOFF');
    expect(codeOfSync(() => checkFarmRuleValue('farm.device.intake.enabled', 'false'))).toBeNull();
  });
  it('leaves other settings alone', () => {
    expect(codeOfSync(() => checkFarmRuleValue('app.timezone', 'Asia/Kolkata'))).toBeNull();
  });
  it('keeps a hand-edited database value inside the limits', async () => {
    query.mockResolvedValue({ rows: [{ key: 'farm.price.min_owners', value: '1' }] });
    expect(await farmRule('farm.price.min_owners')).toBe(3);
  });
  it('uses the default when the value is missing or not a number', async () => {
    query.mockResolvedValue({ rows: [{ key: 'farm.price.days', value: 'x' }] });
    expect(await farmRule('farm.price.days')).toBe(60);
  });
});

describe('Feed price near you (NUT-233)', () => {
  const rules = { rows: [{ key: 'farm.price.min_owners', value: '3' }, { key: 'farm.price.days', value: '60' }] };

  it('a farm with no district gets no prices and no price query runs', async () => {
    query.mockResolvedValueOnce(rules).mockResolvedValueOnce({ rows: [{ district_code: null, district: null, owner_id: 'o1' }] });
    const r = await FeedPriceService.nearYou('e1', ['11111111-1111-1111-1111-111111111111']);
    expect(r.items).toEqual([]);
    expect(query).toHaveBeenCalledTimes(2);
  });
  it('leaves out the viewer, counts owners and asks for at least the rule (never below 3)', async () => {
    query.mockResolvedValueOnce({ rows: [{ key: 'farm.price.min_owners', value: '1' }] })
      .mockResolvedValueOnce({ rows: [{ district_code: 569, district: 'Erode', owner_id: 'o1' }] })
      .mockResolvedValueOnce({ rows: [{ ingredient_id: 'i1', owners: 3, price: 21.456, from_month: '2026-10', to_month: '2026-12' }] });
    const r = await FeedPriceService.nearYou('e1', ['11111111-1111-1111-1111-111111111111', 'not-an-id']);
    const [sql, params] = query.mock.calls[2];
    expect(sql).toMatch(/e\.owner_id <> \$3/);
    expect(sql).toMatch(/HAVING COUNT\(\*\) >= \$5/);
    expect(params[1]).toEqual(['11111111-1111-1111-1111-111111111111']);
    expect(params[2]).toBe('o1');
    expect(params[4]).toBe(3);
    // Only a middle price, how many owners and months: never a farm, a day or a single price.
    expect(r.items).toEqual([{ ingredientId: 'i1', pricePerKg: 21.46, owners: 3, fromMonth: '2026-10', toMonth: '2026-12' }]);
  });
});

describe('Places (NUT-230, NUT-231)', () => {
  it('refuses a district without a state', async () => {
    expect(await codeOf(PlacesService.resolve(null, 569))).toBe('PLACE_STATE_FIRST');
  });
  it('refuses a district that is not in that state', async () => {
    query.mockResolvedValueOnce({ rows: [{ name: 'Tamil Nadu' }] }).mockResolvedValueOnce({ rows: [] });
    expect(await codeOf(PlacesService.resolve(33, 1))).toBe('PLACE_DISTRICT_FROM_LIST');
  });
  it('returns the official names for the chosen codes', async () => {
    query.mockResolvedValueOnce({ rows: [{ name: 'Tamil Nadu' }] }).mockResolvedValueOnce({ rows: [{ name: 'Erode' }] });
    expect(await PlacesService.resolve(33, 569)).toEqual({ stateCode: 33, state: 'Tamil Nadu', districtCode: 569, district: 'Erode' });
  });
  it('renaming a district renames it on farms AND on existing marketplace listings', async () => {
    query
      .mockResolvedValueOnce({ rows: [{ name: 'Erode', state_code: 33 }] })   // old name
      .mockResolvedValueOnce({ rowCount: 1, rows: [] })                        // the update
      .mockResolvedValueOnce({ rows: [] })                                     // farms
      .mockResolvedValueOnce({ rows: [{ name: 'Tamil Nadu' }] })               // state name
      .mockResolvedValueOnce({ rows: [] });                                    // listings
    await PlacesService.updatePlace('district', 569, { name: 'Erode Dist' });
    const listings = query.mock.calls.find(c => /UPDATE marketplace_listings SET district/.test(c[0]));
    expect(listings?.[1]).toEqual(['Erode Dist', 'Erode', 'Tamil Nadu']);
  });
  it('a cleared place is saved as empty', async () => {
    expect(await PlacesService.resolve(null, null)).toEqual({ stateCode: null, state: null, districtCode: null, district: null });
  });
});

describe('Bag barcode (NUT-238, NUT-239)', () => {
  it('keeps codes in one shape and refuses what is not a bag code', () => {
    expect(cleanBarcode(' 8901 2345 6789 ')).toBe('890123456789');
    expect(cleanBarcode('https://x.in/p/AB-12')).toBe('HTTPS://X.IN/P/AB-12');
    expect(cleanBarcode('')).toBeNull();
    expect(cleanBarcode(undefined)).toBeUndefined();
    expect(codeOfSync(() => cleanBarcode('<script>'))).toBe('FM_BARCODE_FORMAT');
    expect(codeOfSync(() => cleanBarcode('12'))).toBe('FM_BARCODE_FORMAT');
  });
  it('looks a code up only within the farm asked for', async () => {
    query.mockResolvedValueOnce({ rows: [] });
    expect(await FeedInventoryService.findByBarcode('farm-a', '890123456789')).toBeNull();
    const [sql, params] = query.mock.calls[0];
    expect(sql).toMatch(/fi\.enterprise_id = \$1 AND fi\.barcode = \$2/);
    expect(params).toEqual(['farm-a', '890123456789']);
  });
  it('a code already on another feed of the farm is refused with that feed named', async () => {
    query.mockResolvedValueOnce({ rows: [{ feed_name: 'Cattle feed 20kg' }] });
    const err: any = await FeedInventoryService.createFeed('farm-a', { feedName: 'New', barcode: '890123456789' }).catch(e => e);
    expect(err.errorCode).toBe('FM_BARCODE_TAKEN');
    expect(err.params).toEqual({ feed: 'Cattle feed 20kg' });
  });
});

describe('Feed price privacy default', () => {
  it('needs 5 farm owners by default (3 would show one farm\'s own price); the admin may still go down to 3', async () => {
    query.mockResolvedValue({ rows: [] });
    expect(await farmRule('farm.price.min_owners')).toBe(5);
  });
});
