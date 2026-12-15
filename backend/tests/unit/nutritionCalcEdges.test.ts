import BodyMeasurementService from '../../src/services/BodyMeasurementService';
import database from '../../src/utils/database';
import { evaluateRisks } from '../../src/services/nutrition/engine/rules';
import { companionEnergy } from '../../src/services/nutrition/engine/companionEnergy';
import { balanceRuminantRation, type FeedOption, type RuminantRequirements } from '../../src/services/nutrition/engine/ruminantRation';
import type { AnimalFacts } from '../../src/services/nutrition/engine/facts';

jest.mock('../../src/utils/database');
const query = database.query as jest.Mock;

const day = (n: number) => new Date(Date.now() - n * 86400000).toISOString();
const facts = (over: Partial<AnimalFacts>): AnimalFacts => ({
  speciesCode: 'Dog', model: 'companion_energy', dateOfBirth: null, gender: 'male', isNeutered: false, activityLevel: 'moderate', housing: 'indoor',
  breedingStatus: null, expectedDueDate: null, lastBirthDate: null, avgDailyMilkLitres: null, weightKg: 8, weightRecordedAt: null,
  bcs9: 5, bcsRecordedAt: null, muscleCondition: null, ...over,
});
const monthsAgo = (m: number) => new Date(Date.now() - m * 30.4 * 86400000).toISOString().slice(0, 10);

describe('NUT-126: a weight typed in quintals is stored as kg', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    query.mockImplementation(async (sql: string) => /^\s*INSERT INTO weight_history/.test(sql) ? { rows: [{ id: 'w1' }] } : { rows: [{ id: 'w1', animal_id: 'a1', weight: 400, unit: 'kg', recorded_at: new Date() }] });
  });
  it('3.5 quintal is 350 kg in history and on the animal', async () => {
    await BodyMeasurementService.record({ animalId: 'a1', weight: 3.5, unit: 'quintal', source: 'medical_record' } as any);
    const ins = query.mock.calls.find(c => /INSERT INTO weight_history/.test(String(c[0])))!;
    expect(ins[1][1]).toBe(350);
    expect(ins[1][2]).toBe('kg');
    const upd = query.mock.calls.find(c => /UPDATE animals SET weight/.test(String(c[0])))!;
    expect(upd[1][0]).toBe(350);
    expect(upd[1][1]).toBe('kg');
  });
  it('a quintal weight that is absurd for any animal is still refused in words', async () => {
    await expect(BodyMeasurementService.record({ animalId: 'a1', weight: 500, unit: 'quintal', source: 'medical_record' } as any)).rejects.toThrow(/Weight must be a number above zero/);
  });
});

describe('NUT-077: a growing pet that stops gaining weight is flagged', () => {
  const puppy = facts({ dateOfBirth: monthsAgo(5) });
  it('no gain over two weeks or more raises growth_stalled', () => {
    const flags = evaluateRisks({ facts: puppy, weights: [{ kg: 8, at: day(21) }, { kg: 8, at: day(1) }], goal: null, feeding7d: null, hasPlan: false, conditions: [] });
    expect(flags.find(f => f.type === 'growth_stalled')).toMatchObject({ severity: 'watch', params: { days: 20 } });
  });
  it('a puppy that is gaining raises nothing', () => {
    const flags = evaluateRisks({ facts: puppy, weights: [{ kg: 7, at: day(21) }, { kg: 8, at: day(1) }], goal: null, feeding7d: null, hasPlan: false, conditions: [] });
    expect(flags.some(f => f.type === 'growth_stalled')).toBe(false);
  });
  it('an adult holding steady is not flagged; neither is a weighing under two weeks apart', () => {
    const adult = facts({ dateOfBirth: monthsAgo(40) });
    expect(evaluateRisks({ facts: adult, weights: [{ kg: 8, at: day(30) }, { kg: 8, at: day(1) }], goal: null, feeding7d: null, hasPlan: false, conditions: [] }).some(f => f.type === 'growth_stalled')).toBe(false);
    expect(evaluateRisks({ facts: puppy, weights: [{ kg: 8, at: day(8) }, { kg: 8, at: day(1) }], goal: null, feeding7d: null, hasPlan: false, conditions: [] }).some(f => f.type === 'growth_stalled')).toBe(false);
  });
});

describe('NUT-129: a young animal with an unknown adult weight still gets an energy plan', () => {
  it('a mixed-breed puppy is planned from its current weight and age, with no adult weight asked for', () => {
    const r = companionEnergy({
      facts: facts({ dateOfBirth: monthsAgo(3), weightKg: 6 }), goal: 'growth',
      factors: [{ factorKey: 'growth_under_4m', factor: 3, status: 'unvalidated', source: 'x' }, { factorKey: 'growth_4m_to_adult', factor: 2, status: 'unvalidated', source: 'x' }] as any,
    });
    expect(r.reasons).toContain('growing');
    expect(r.dailyKcal).toBeGreaterThan(0);
  });
});

describe('NUT-132: a feed with no price still solves and costs nothing for that feed', () => {
  const req: RuminantRequirements = {
    nelMaintenancePerKgBw075: 0.08, latePregnancyExtraFraction: 0.25, dmiMinPctBw: 2.2, dmiMaxPctBw: 2.8, cpMinPctDm: 12, caMinPctDm: 0.4, pMinPctDm: 0.3,
    ndfMinPctDm: 30, forageMinPctDm: 50, milkFatPct: 4, milkProteinPct: 3.2, milkLactosePct: 4.8, targetAdgKg: 0.5, nelPerKgGain: 3, mineralAllowanceG: 50, firstLactationFraction: 0.2,
  };
  const feed = (o: Partial<FeedOption> & { key: string }): FeedOption => ({ label: o.key, isForage: false, dmPct: 90, nelMcalPerKgDm: 1.6, cpPctDm: 18, caPctDm: 0.5, pPctDm: 0.5, ndfPctDm: 30, pricePerKgAsFed: 20, ...o });
  it('solves with a missing price (0) and reports no cost for that feed', () => {
    const r = balanceRuminantRation({
      bodyWeightKg: 400, milkLitresPerDay: 6, state: 'lactating', requirements: req,
      feeds: [feed({ key: 'grass', isForage: true, dmPct: 20, nelMcalPerKgDm: 1.3, cpPctDm: 14, ndfPctDm: 55, pricePerKgAsFed: 0 }), feed({ key: 'cake', cpPctDm: 30, pricePerKgAsFed: 40 })],
    } as any);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.lines.find(l => l.key === 'grass')!.costPerDay).toBe(0);
  });
});
