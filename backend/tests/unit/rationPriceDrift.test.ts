import database from '../../src/utils/database';
import NutritionService from '../../src/services/nutrition/NutritionService';

jest.mock('../../src/utils/database');
const query = database.query as jest.Mock;
const drift = (plan: any, items: any[]) => (NutritionService as any).priceDrift(plan, items);
const plan = { id: 'p1', status: 'active', nutrition_model: 'ruminant_dm', enterprise_id: 'e1' };
const items = [
  { id: 'i1', unit: 'kg', amount_per_day: 10, cost_per_day: 100 },
  { id: 'i2', unit: 'kg', amount_per_day: 2, cost_per_day: 40 },
];

beforeEach(() => jest.resetAllMocks());

describe('ration price check (NUT-249)', () => {
  it('says what the same ration costs today when stock prices moved by 10% or more', async () => {
    // item 1 now 12/kg (was 10/kg): 120 + 40 = 160 against 140
    query.mockResolvedValueOnce({ rows: [{ id: 'i1', price: '12' }, { id: 'i2', price: null }] });
    expect(await drift(plan, items)).toEqual({ was: 140, now: 160, changePct: 14 });
  });
  it('says nothing for a small change', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: 'i1', price: '10.5' }, { id: 'i2', price: null }] });
    expect(await drift(plan, items)).toBeNull();
  });
  it('a fall in price is shown as a negative change', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: 'i1', price: '7' }, { id: 'i2', price: null }] });
    expect(await drift(plan, items)).toEqual({ was: 140, now: 110, changePct: -21 });
  });
  it('only an active farm ration is checked, and a failed check never breaks the plan', async () => {
    expect(await drift({ ...plan, status: 'archived' }, items)).toBeNull();
    expect(await drift({ ...plan, nutrition_model: 'companion_energy' }, items)).toBeNull();
    expect(query).not.toHaveBeenCalled();
    query.mockRejectedValueOnce(new Error('db down'));
    expect(await drift(plan, items)).toBeNull();
  });
});
