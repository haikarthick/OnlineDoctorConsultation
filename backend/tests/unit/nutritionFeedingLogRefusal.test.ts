import NutritionService from '../../src/services/nutrition/NutritionService';
import NutritionAccess from '../../src/services/nutrition/NutritionAccess';

jest.mock('../../src/utils/database');
jest.mock('../../src/services/nutrition/NutritionNotifier');
jest.mock('../../src/services/nutrition/NutritionAccess');

/** NUT-058: the pet kcal feeding log is for pets only; farm feed is recorded in ONE place, Daily records. */
const caller: any = { userId: 'u1', role: 'farmer', roles: ['farmer'] };

function withModel(model: string) {
  jest.spyOn(NutritionService as any, 'assertEntitled').mockResolvedValue(undefined);
  (NutritionAccess.forAnimal as jest.Mock).mockResolvedValue({ animal: { ownerId: 'u1', enterpriseId: null } });
  jest.spyOn(NutritionService as any, 'loadFacts').mockResolvedValue({ facts: { model } });
}

afterEach(() => { jest.restoreAllMocks(); });

describe('the pet feeding log refuses farm animals and points to Daily records', () => {
  it.each([
    ['a cow', 'ruminant_dm'],
    ['a horse', 'equine_dm'],
    ['a pig or a single bird', 'monogastric_spec'],
    ['a fish pond', 'aqua_biomass'],
  ])('%s is sent to Daily records', async (_who, model) => {
    withModel(model);
    const err: any = await NutritionService.logFeeding('a1', { label: 'Hay', kcal: 300 }, caller).catch((e: any) => e);
    expect(err.errorCode).toBe('NUT_FEED_FOR_FARM_ANIMALS_IS');
    expect(err.statusCode).toBe(400);
    expect(String(err.message)).toMatch(/Daily records/);
  });

  it('a pet is not refused for its model (it goes on to the date checks)', async () => {
    withModel('companion_kcal');
    const err: any = await NutritionService.logFeeding('a1', { label: 'Kibble', kcal: 300, fedOn: '2001-01-01' }, caller).catch((e: any) => e);
    expect(err.errorCode).not.toBe('NUT_FEED_FOR_FARM_ANIMALS_IS');
  });
});
