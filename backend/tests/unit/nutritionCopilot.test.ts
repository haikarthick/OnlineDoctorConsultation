import NutritionService from '../../src/services/nutrition/NutritionService';
import * as fs from 'node:fs';
import * as path from 'node:path';

jest.mock('../../src/utils/database');
jest.mock('../../src/services/nutrition/NutritionNotifier');

/** NUT-023: the AI copilot READS the animal's plan and alerts from the nutrition module and is told never to calculate amounts itself. */
const spy = (plan: any, herd: any, flags: any[], facts: any = { weightKg: 22, bcs9: 5 }) => {
  jest.spyOn(NutritionService, 'activePlan').mockResolvedValue(plan);
  jest.spyOn(NutritionService, 'herdPlanFor').mockResolvedValue(herd);
  jest.spyOn(NutritionService, 'openFlags').mockResolvedValue(flags);
  jest.spyOn(NutritionService as any, 'loadFacts').mockResolvedValue({ facts, measurements: [] });
};
afterEach(() => jest.restoreAllMocks());

describe('copilot context comes from the nutrition module', () => {
  it('quotes the plan as saved, with who checked it, and the open alerts', async () => {
    spy({ validation: 'suggested', effectiveKcal: 640, mealsPerDay: 2, ration: null, items: [{ label: 'Chicken and rice', gramsPerDay: 180 }] }, null, [{ severity: 'act', type: 'rapid_weight_loss' }]);
    const text = await NutritionService.copilotContext('a1');
    expect(text).toContain('suggested, not yet reviewed by a vet');
    expect(text).toContain('640 kcal per day, 2 meals');
    expect(text).toContain('- Chicken and rice: 180 g per day');
    expect(text).toContain('Alert (act): rapid weight loss');
    expect(text).toContain('Latest weight: 22 kg, body condition 5/9');
  });

  it('a herd animal is shown the herd ration per animal', async () => {
    spy(null, { groupName: 'Dairy herd', plan: { validation: 'vet_reviewed', dailyDmKg: 12, ration: {}, items: [{ label: 'Maize', amountPerDay: 0.5 }] } }, []);
    const text = (await NutritionService.copilotContext('a1')) as string;
    expect(text).toContain('the herd "Dairy herd" ration, per animal');
    expect(text).toContain('- Maize: 500 g per day');
  });

  it('nothing to quote means no section at all', async () => {
    spy(null, null, []);
    expect(await NutritionService.copilotContext('a1')).toBeNull();
  });

  it('the copilot prompt tells the model to quote the section and never calculate an amount', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../../src/services/AiCopilotService.ts'), 'utf8');
    expect(src).toMatch(/never calculate an amount yourself/);
    expect(src).toMatch(/NutritionService\.copilotContext/);
  });
});
