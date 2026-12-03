import database from '../../src/utils/database';
import NutritionService from '../../src/services/nutrition/NutritionService';
import FarmRationService from '../../src/services/nutrition/FarmRationService';
import { conditionBand, idealRangeFor } from '../../src/services/nutrition/engine/condition';
import { evaluateRisks } from '../../src/services/nutrition/engine/rules';

jest.mock('../../src/utils/database');
jest.mock('../../src/services/nutrition/NutritionService');
jest.mock('../../src/services/nutrition/NutritionNotifier');
jest.mock('../../src/services/withdrawal/WithdrawalService');
jest.mock('../../src/services/AnimalService');
jest.mock('../../src/services/AnimalAccessService');
jest.mock('../../src/services/nutrition/NutritionAccess');

const query = database.query as jest.Mock;
const unsafeFoods = NutritionService.unsafeFoods as jest.Mock;
const feedRows = (subject: any, choices: any[]) => (FarmRationService as any).feedRows(subject, choices);

const copperRule = { code: 'copper_cattle_mix', label: 'Copper in cattle mineral mixture', labelKey: 'x', severity: 'caution', matchTerms: [] };
const sheep = { model: 'ruminant_dm', speciesCode: 'sheep', ownerId: 'o1', enterpriseId: 'e1' };
const horse = { model: 'equine_dm', speciesCode: 'horse', ownerId: 'o1', enterpriseId: 'e1' };
const feed = (over: Record<string, unknown>) => ({ id: 'f1', label: 'Farm mix', kind: 'concentrate', models: [], is_shared: false, dry_matter_pct: 90, composition: {}, stock_price: 20, ...over });
const choose = (rows: any[]) => query.mockResolvedValueOnce({ rows });

beforeEach(() => { jest.resetAllMocks(); unsafeFoods.mockResolvedValue([]); });

describe('NUT-191 / NUT-211 a feed is judged by what it is, not what it is called', () => {
  it('a farm\'s own feed listed for cattle is refused for a horse (private feeds are filtered by nutrition model)', async () => {
    choose([feed({ models: ['ruminant_dm'], is_shared: false, label: 'My own mix' })]);
    const err = await feedRows(horse, [{ ingredientId: 'f1' }]).catch((e: any) => e);
    expect(err.errorCode).toBe('NUT_FEED_NOT_FOR_ANIMAL');
  });

  it('the same feed is fine for the kind of animal it is listed for', async () => {
    choose([feed({ models: ['ruminant_dm'] })]);
    await expect(feedRows(sheep, [{ ingredientId: 'f1' }])).resolves.toHaveLength(1);
  });

  it('copper comes from the composition: a feed with a harmless name but over 15 mg/kg is refused for sheep', async () => {
    unsafeFoods.mockResolvedValue([copperRule]);
    choose([feed({ label: 'Sweet pellets', composition: { cu_mg_kg_dm: 22 }, is_shared: true })]);
    const err = await feedRows(sheep, [{ ingredientId: 'f1' }]).catch((e: any) => e);
    expect(err.errorCode).toBe('NUT_FEED_COPPER');
  });

  it('a farm\'s own feed with no copper figure gets a caution; a shared, checked feed does not', async () => {
    unsafeFoods.mockResolvedValue([copperRule]);
    choose([feed({ composition: {}, is_shared: false })]);
    const own = await feedRows(sheep, [{ ingredientId: 'f1' }]);
    expect(own[0].cautions.map((c: any) => c.code)).toContain('copper_cattle_mix');
    choose([feed({ composition: {}, is_shared: true })]);
    const shared = await feedRows(sheep, [{ ingredientId: 'f1' }]);
    expect(shared[0].cautions).toEqual([]);
  });

  it('a feed on the species danger list is refused in words (code NUT_FEED_UNSAFE)', async () => {
    unsafeFoods.mockResolvedValue([{ code: 'x', label: 'Toxic', labelKey: 'k', severity: 'danger', matchTerms: ['toxic'] }]);
    choose([feed({ label: 'Toxic leaves' })]);
    const err = await feedRows(sheep, [{ ingredientId: 'f1' }]).catch((e: any) => e);
    expect(err.errorCode).toBe('NUT_FEED_UNSAFE');
  });
});

describe('NUT-196 body condition is judged per kind of animal', () => {
  it('a farm cow at 3.5 of 5 (6 of 9) is ideal; the same 6 on a dog is overweight', () => {
    expect(conditionBand(6, 'ruminant_dm')).toBe('ideal');
    expect(conditionBand(6, 'companion_energy')).toBe('overweight');
    expect(idealRangeFor('equine_dm')).toEqual({ low: 4, high: 6 });
    expect(conditionBand(5, 'equine_dm')).toBe('ideal');
  });

  it('the transition watch can fire: half a point lost on the 5-point scale (1 on the 9-point scale) after calving', () => {
    const now = new Date('2026-12-03T00:00:00Z');
    const flags = evaluateRisks({
      facts: { model: 'ruminant_dm', speciesCode: 'cattle', bcs9: 5, lastBirthDate: '2026-11-03' } as any,
      weights: [], goal: null, feeding7d: null, hasPlan: true, now,
      conditions: [{ bcs9: 6, at: '2026-11-03T00:00:00Z' }, { bcs9: 5, at: '2026-11-28T00:00:00Z' }],
    });
    const t = flags.find(f => f.type === 'transition_condition_loss');
    expect(t?.severity).toBe('watch');
  });
});
