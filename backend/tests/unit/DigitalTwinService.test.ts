import database from '../../src/utils/database';
jest.mock('../../src/utils/database');
const pool = database as unknown as { query: jest.Mock };

import digitalTwinService, { mapSimulation, mapTwin } from '../../src/services/DigitalTwinService';
import { runEngine, NEEDS_INPUT_MESSAGE } from '../../src/services/digitalTwin/engines';
import { buildFarmSnapshot, FarmSnapshot } from '../../src/services/digitalTwin/snapshot';
import { CodedError } from '../../src/utils/errors';
import { runSimulationSchema, createDigitalTwinSchema, updateDigitalTwinSchema } from '../../src/middleware/validation/automation';

/** A farm the records describe fully. */
const farm = (over: Partial<FarmSnapshot> = {}): FarmSnapshot => ({
  asOf: '2026-12-29T00:00:00.000Z', headCount: 40, individualAnimals: 40, batchHead: 0, bySpecies: [{ species: 'Cattle', count: 40 }],
  groups: 2, locations: 3, capacity: 60, team: 4, workers: 3, vaccinationRecords: 30, vaccinatedHead: 30, vaccinationCoverage: 0.75,
  openHealthCases: 2, milkLitresPerDay: 210.5, milkDaysRecorded: 28, feedKgPerDay: 400, feedDaysRecorded: 30, feedStockKg: 6000, feedDaysLeft: 15,
  avgDailyGainKg: 0.45, animalsWeighed: 12, monthlyIncome: 90000, monthlyCost: 60000, financeMonths: 3, netChangePerMonth: 1.5, populationEvents: 20,
  ...over,
});
/** A farm that has recorded nothing yet. */
const emptyFarm = (): FarmSnapshot => farm({
  headCount: 0, individualAnimals: 0, bySpecies: [], groups: 0, locations: 0, capacity: null, team: 1, workers: 1, vaccinationRecords: 0,
  vaccinatedHead: 0, vaccinationCoverage: null, openHealthCases: 0, milkLitresPerDay: null, milkDaysRecorded: 0, feedKgPerDay: null,
  feedDaysRecorded: 0, feedStockKg: null, feedDaysLeft: null, avgDailyGainKg: null, animalsWeighed: 0, monthlyIncome: null,
  monthlyCost: null, financeMonths: 0, netChangePerMonth: null, populationEvents: 0,
});

const codeOf = (fn: () => unknown): string | null => {
  try { fn(); return null; } catch (e) { return e instanceof CodedError ? e.errorCode : `not coded: ${String(e)}`; }
};

describe('Digital twin engines - numbers about the farm come from its records, never from a made-up default', () => {
  it('no engine uses random numbers', () => {
    const spy = jest.spyOn(Math, 'random');
    for (const st of ['disease_spread', 'resource_optimization', 'financial_forecast', 'capacity_planning']) {
      runEngine(st, { maxAnimalsPerWorker: 20 }, farm());
    }
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  describe('disease spread', () => {
    it('uses the recorded head count and vaccination cover, and says so', () => {
      const r = runEngine('disease_spread', {}, farm());
      expect(r.inputs.animals).toEqual({ value: 40, source: 'records' });
      expect(r.inputs.vaccinationRate).toEqual({ value: 0.75, source: 'records' });
      expect(r.inputs.infectionRate.source).toBe('assumption');
      expect(r.rows).toHaveLength(60);
      expect(r.summary.protectedByVaccination).toBe(29); // (40 - 1 first sick) x 75%, rounded
    });

    it('actually spreads: one sick animal in an unprotected herd infects others (the old model never moved off 1)', () => {
      const r = runEngine('disease_spread', { vaccinationRate: 0, infectionRate: 0.5, recoveryDays: 7 }, farm());
      expect(r.summary.peakSick as number).toBeGreaterThan(5);
      expect(r.summary.totalFallSick as number).toBeGreaterThan(20);
    });

    it('more vaccination means fewer animals fall sick', () => {
      const low = runEngine('disease_spread', { vaccinationRate: 0.1 }, farm());
      const high = runEngine('disease_spread', { vaccinationRate: 0.9 }, farm());
      expect(high.summary.totalFallSick as number).toBeLessThan(low.summary.totalFallSick as number);
    });

    it('a typed 0 is kept as 0 (the old `|| default` turned it into 0.15)', () => {
      const r = runEngine('disease_spread', { infectionRate: 0, vaccinationRate: 0 }, farm());
      expect(r.inputs.infectionRate).toEqual({ value: 0, source: 'entered' });
      expect(r.summary.peakSick).toBe(1);
    });

    it('a farm with no animals or vaccination records is asked for them, never given 100 animals', () => {
      expect(codeOf(() => runEngine('disease_spread', {}, emptyFarm()))).toBe('DT_NEEDS_INPUT');
      const r = runEngine('disease_spread', { animals: 10, vaccinationRate: 0 }, emptyFarm());
      expect(r.inputs.animals).toEqual({ value: 10, source: 'entered' });
    });

    it('fewer than 2 animals is a plain refusal', () => {
      expect(codeOf(() => runEngine('disease_spread', { animals: 1, vaccinationRate: 0 }, emptyFarm()))).toBe('DT_TOO_FEW_ANIMALS');
    });
  });

  describe('people and feed', () => {
    it('recommends people from the head count and the limit the farmer gives; feed days from recorded feed and stock', () => {
      const r = runEngine('resource_optimization', { maxAnimalsPerWorker: 15 }, farm());
      expect(r.summary).toMatchObject({ currentWorkers: 3, recommendedWorkers: 3, animalsPerWorkerNow: 13.3, feedPerAnimalKg: 10, feedDaysLeft: 15 });
      expect(r.rows.some(row => row.workers === 3 && row.withinLimit === true)).toBe(true);
    });

    it('the per-person limit is only the farmer\'s to give', () => {
      expect(codeOf(() => runEngine('resource_optimization', {}, farm()))).toBe('DT_NEEDS_INPUT');
    });

    it('without feed records the feed part is left empty, not invented', () => {
      const r = runEngine('resource_optimization', { maxAnimalsPerWorker: 20 }, farm({ feedKgPerDay: null, feedStockKg: null }));
      expect(r.summary.feedPerAnimalKg).toBeNull();
      expect(r.summary.feedDaysLeft).toBeNull();
    });
  });

  describe('money ahead', () => {
    it('starts from the recorded average month; no hidden growth', () => {
      const r = runEngine('financial_forecast', {}, farm());
      expect(r.inputs.monthlyRevenue).toEqual({ value: 90000, source: 'records' });
      expect(r.summary).toMatchObject({ totalIncome: 1080000, totalCost: 720000, netProfit: 360000, avgMonthlyProfit: 30000, firstLossMonth: null });
    });

    it('costs growing faster than income shows the first month at a loss', () => {
      const r = runEngine('financial_forecast', { monthlyRevenue: 100, monthlyCost: 90, costGrowthRate: 0.05, months: 12 }, emptyFarm());
      expect(r.summary.firstLossMonth).toBe(4);
    });

    it('no money records and nothing typed: asks, never assumes 50,000 / 35,000', () => {
      expect(codeOf(() => runEngine('financial_forecast', {}, emptyFarm()))).toBe('DT_NEEDS_INPUT');
    });
  });

  describe('space ahead', () => {
    it('uses recorded space and the farm\'s own monthly change', () => {
      const r = runEngine('capacity_planning', {}, farm());
      expect(r.inputs.maxCapacity).toEqual({ value: 60, source: 'records' });
      expect(r.inputs.growthPerMonth).toEqual({ value: 1.5, source: 'records' });
      expect(r.summary.monthReaching90).toBe(10); // 40 + 1.5 x 10 = 55 >= 54
      expect(r.summary.spaceLeftNow).toBe(20);
    });

    it('a shrinking herd never goes below zero', () => {
      const r = runEngine('capacity_planning', { growthPerMonth: -10 }, farm());
      expect(Math.min(...r.rows.map(x => x.animals as number))).toBe(0);
    });

    it('no space recorded: asks for it', () => {
      expect(codeOf(() => runEngine('capacity_planning', {}, farm({ capacity: null })))).toBe('DT_NEEDS_INPUT');
    });
  });

  it('an unknown plan is a coded, plain refusal', () => {
    expect(codeOf(() => runEngine('weather_magic', {}, farm()))).toBe('DT_UNKNOWN_SCENARIO');
    expect(NEEDS_INPUT_MESSAGE).toMatch(/Fill in the empty boxes/);
  });
});

/** Answer each snapshot query by what it reads, so the test does not depend on the order of Promise.all. */
function mockFarmQueries(over: Record<string, any[]> = {}) {
  const rows: Record<string, any[]> = {
    species: [{ species: 'Cattle', count: '3' }],
    groups: [{ groups: '1', head: '50' }],
    places: [{ places: '2', capacity: '80' }],
    team: [{ team: '3', workers: '2' }],
    vacc: [{ records: '4', animals: '2', batch_head: '50' }],
    health: [{ cases: '1' }],
    milk: [{ total: '300', days: '10' }],
    feed: [{ total: '900', days: '9' }],
    stock: [{ items: '1', kg: '1500' }],
    gain: [{ animals: '2', gain: '0.5123' }],
    money: [{ income: '30000', cost: '12000', income_rows: '3', cost_rows: '2', first_day: new Date(Date.now() - 100 * 86400000) }],
    change: [{ births: '2', left_farm: '1', batch_net: '-10', batch_events: '3' }],
    ...over,
  };
  pool.query.mockImplementation(async (sql: string) => {
    if (/FROM animals a WHERE a\.enterprise_id = \$1 AND a\.is_active = true GROUP BY/.test(sql)) return { rows: rows.species };
    if (/FROM animal_groups WHERE enterprise_id = \$1 AND is_active = true/.test(sql)) return { rows: rows.groups };
    if (/FROM locations/.test(sql)) return { rows: rows.places };
    if (/enterprise_members/.test(sql)) return { rows: rows.team };
    if (/vaccination_records/.test(sql)) return { rows: rows.vacc };
    if (/health_observations/.test(sql)) return { rows: rows.health };
    if (/record_type = 'milk'/.test(sql)) return { rows: rows.milk };
    if (/record_type = 'feed'/.test(sql)) return { rows: rows.feed };
    if (/feed_inventory/.test(sql)) return { rows: rows.stock };
    if (/weight_history/.test(sql)) return { rows: rows.gain };
    if (/financial_records/.test(sql)) return { rows: rows.money };
    if (/group_population_events/.test(sql)) return { rows: rows.change };
    return { rows: [], rowCount: 0 };
  });
}

describe('farm snapshot - computed from the real tables', () => {
  beforeEach(() => jest.clearAllMocks());

  it('adds individual animals and batch head, and computes each figure from its records', async () => {
    mockFarmQueries();
    const s = await buildFarmSnapshot('e1');
    expect(s).toMatchObject({
      headCount: 53, individualAnimals: 3, batchHead: 50, capacity: 80, team: 3, workers: 2,
      vaccinatedHead: 52, vaccinationCoverage: 0.981, openHealthCases: 1,
      milkLitresPerDay: 30, feedKgPerDay: 100, feedStockKg: 1500, feedDaysLeft: 15, avgDailyGainKg: 0.512,
      monthlyIncome: 10000, monthlyCost: 4000, netChangePerMonth: -0.7, // (2 born - 1 left - 10 batch) / 12
    });
    // every query is scoped to the farm that was checked
    for (const call of pool.query.mock.calls) expect(call[1]).toEqual(['e1']);
  });

  it('a farm with no records gets nulls (shown as "not recorded yet"), never placeholders', async () => {
    mockFarmQueries({
      species: [], groups: [{ groups: '0', head: '0' }], places: [{ places: '0', capacity: null }], vacc: [{ records: '0', animals: '0', batch_head: '0' }],
      health: [{ cases: '0' }], milk: [{ total: '0', days: '0' }], feed: [{ total: '0', days: '0' }], stock: [{ items: '0', kg: null }],
      gain: [{ animals: '0', gain: null }], money: [{ income: '0', cost: '0', income_rows: '0', cost_rows: '0', first_day: null }],
      change: [{ births: '0', left_farm: '0', batch_net: '0', batch_events: '0' }],
    });
    const s = await buildFarmSnapshot('e1');
    expect(s).toMatchObject({
      headCount: 0, capacity: null, vaccinationCoverage: null, milkLitresPerDay: null, feedKgPerDay: null, feedStockKg: null,
      feedDaysLeft: null, avgDailyGainKg: null, monthlyIncome: null, monthlyCost: null, netChangePerMonth: null,
    });
  });

  it('the snapshot SQL names only columns that exist (management_mode, is_valid, entered_by_mistake_at, current_count)', async () => {
    mockFarmQueries();
    await buildFarmSnapshot('e1');
    const sql = pool.query.mock.calls.map(c => c[0]).join('\n');
    expect(sql).not.toMatch(/Math\.random|RANDOM\(\)/i);
    expect(sql).toMatch(/management_mode = 'batch'/);
    expect(sql).toMatch(/entered_by_mistake_at IS NULL/);
  });
});

describe('DigitalTwinService', () => {
  beforeEach(() => jest.clearAllMocks());

  it('maps rows to the camelCase the screen reads (the old service sent snake_case, so type, date and results never showed)', () => {
    expect(mapTwin({ id: 't1', enterprise_id: 'e1', name: 'N', twin_type: 'farm', current_state: '{"headCount":3}', created_at: 'c', updated_at: 'u', simulation_count: '2' }))
      .toMatchObject({ id: 't1', enterpriseId: 'e1', twinType: 'farm', currentState: { headCount: 3 }, createdAt: 'c', simulationCount: 2 });
    expect(mapSimulation({ id: 's1', twin_id: 't1', scenario_type: 'capacity_planning', result_data: { rows: [], summary: { finalAnimals: 3 } }, outcome_summary: '{"finalAnimals":3}', duration_ms: 4 }))
      .toMatchObject({ twinId: 't1', scenarioType: 'capacity_planning', resultData: { summary: { finalAnimals: 3 } }, outcomeSummary: { finalAnimals: 3 }, durationMs: 4 });
  });

  it('createTwin stores the farm snapshot, not anything from the request', async () => {
    mockFarmQueries();
    const inner = pool.query.getMockImplementation()!;
    pool.query.mockImplementation(async (sql: string, params: any[]) => {
      if (/INSERT INTO digital_twins/.test(sql)) return { rows: [], rowCount: 1 };
      if (/SELECT \* FROM digital_twins WHERE id = \$1 AND enterprise_id = \$2/.test(sql)) return { rows: [{ id: params[0], enterprise_id: 'e1', name: 'Farm twin', twin_type: 'farm', current_state: {} }] };
      return inner(sql, params);
    });
    const twin = await digitalTwinService.createTwin({ enterpriseId: 'e1', name: 'Farm twin', createdBy: 'u1' });
    expect(twin).toMatchObject({ enterpriseId: 'e1', name: 'Farm twin', twinType: 'farm' });
    const insert = pool.query.mock.calls.find(c => /INSERT INTO digital_twins/.test(c[0]))!;
    expect(JSON.parse(insert[1][6])).toMatchObject({ headCount: 53, monthlyIncome: 10000 });
  });

  it('runSimulation refuses a twin of another farm with a coded, plain message', async () => {
    pool.query.mockResolvedValue({ rows: [] });
    await expect(digitalTwinService.runSimulation({ enterpriseId: 'e1', twinId: 't-other', name: 'x', scenarioType: 'disease_spread' }))
      .rejects.toMatchObject({ errorCode: 'DT_TWIN_NOT_FOUND', statusCode: 404 });
    expect(pool.query.mock.calls[0][0]).toMatch(/WHERE id = \$1 AND enterprise_id = \$2/);
    expect(pool.query.mock.calls[0][1]).toEqual(['t-other', 'e1']);
  });

  it('runSimulation runs on today\'s records, refreshes the twin and saves the result', async () => {
    mockFarmQueries();
    const inner = pool.query.getMockImplementation()!;
    pool.query.mockImplementation(async (sql: string, params: any[]) => {
      if (/SELECT id FROM digital_twins WHERE id = \$1 AND enterprise_id = \$2/.test(sql)) return { rows: [{ id: 't1' }] };
      if (/UPDATE digital_twins SET current_state/.test(sql) || /INSERT INTO simulation_runs/.test(sql)) return { rows: [], rowCount: 1 };
      if (/FROM simulation_runs sr JOIN digital_twins dt/.test(sql)) {
        const ins = pool.query.mock.calls.find(c => /INSERT INTO simulation_runs/.test(c[0]))!;
        return { rows: [{ id: params[0], twin_id: 't1', enterprise_id: 'e1', name: 'Plan', scenario_type: 'capacity_planning', result_data: JSON.parse(ins[1][7]), outcome_summary: ins[1][8], status: 'completed', twin_name: 'T' }] };
      }
      return inner(sql, params);
    });
    const sim = await digitalTwinService.runSimulation({ enterpriseId: 'e1', twinId: 't1', name: 'Plan', scenarioType: 'capacity_planning' });
    expect(sim?.resultData?.inputs?.currentAnimals).toEqual({ value: 53, source: 'records' });
    expect(sim?.outcomeSummary).toMatchObject({ spaceLeftNow: 27 });
    expect(pool.query.mock.calls.some(c => /UPDATE digital_twins SET current_state/.test(c[0]) && c[1][2] === 'e1')).toBe(true);
  });

  it('lists are scoped to the farm and count the real total', async () => {
    pool.query.mockImplementation(async (sql: string) => (/COUNT\(\*\) AS total/.test(sql) && !/simulation_count/.test(sql)
      ? { rows: [{ total: '7' }] } : { rows: [{ id: 't1', enterprise_id: 'e1', twin_type: 'herd' }] }));
    const r = await digitalTwinService.listTwins('e1', { limit: 'abc' });
    expect(r.total).toBe(7);
    expect(r.items[0]).toMatchObject({ id: 't1', twinType: 'herd' });
    expect(pool.query.mock.calls[0][1]).toEqual(['e1', 50, 0]); // a junk limit no longer reaches SQL
  });

  it('delete of a plan that is gone says so plainly', async () => {
    pool.query.mockResolvedValue({ rows: [], rowCount: 0 });
    await expect(digitalTwinService.deleteSimulation('s1')).rejects.toMatchObject({ errorCode: 'DT_PLAN_NOT_FOUND' });
    pool.query.mockResolvedValue({ rows: [], rowCount: 1 });
    await expect(digitalTwinService.deleteTwin('t1')).resolves.toBeUndefined();
  });

  it('updateTwin changes name and description only', async () => {
    pool.query.mockResolvedValue({ rows: [{ id: 't1', name: 'New' }] });
    await digitalTwinService.updateTwin('t1', { name: 'New', description: '' });
    expect(pool.query.mock.calls[0][0]).not.toMatch(/current_state|model_data/);
  });

  it('dashboard returns the live farm snapshot and the stated assumptions', async () => {
    mockFarmQueries();
    const inner = pool.query.getMockImplementation()!;
    pool.query.mockImplementation(async (sql: string, params: any[]) => {
      if (/SELECT COUNT\(\*\) AS total FROM digital_twins/.test(sql)) return { rows: [{ total: '1' }] };
      if (/GROUP BY scenario_type/.test(sql)) return { rows: [{ scenario_type: 'disease_spread', total: '2' }] };
      if (/ORDER BY sr.created_at DESC LIMIT 5/.test(sql)) return { rows: [] };
      return inner(sql, params);
    });
    const d = await digitalTwinService.getDashboard('e1');
    expect(d.summary).toEqual({ totalTwins: 1, totalSimulations: 2 });
    expect(d.farmNow.headCount).toBe(53);
    expect(d.assumptions.disease_spread.recoveryDays).toBe(7);
  });
});

describe('digital twin request rules', () => {
  it('a request cannot plant its own twin numbers', () => {
    const { value } = createDigitalTwinSchema.validate({ name: 'T', currentState: { headCount: 9999 }, modelData: { x: 1 } }, { stripUnknown: true });
    expect(value).toEqual({ name: 'T' });
    expect(updateDigitalTwinSchema.validate({ currentState: { a: 1 } }, { stripUnknown: true }).error).toBeTruthy();
  });

  it('plan numbers are checked against real-farm ranges and unknown plans refused', () => {
    const ok = runSimulationSchema.validate({ twinId: '7d3c1a2e-1111-4111-8111-111111111111', name: 'P', scenarioType: 'disease_spread', parameters: { vaccinationRate: 0.5, junk: 1 } }, { stripUnknown: true });
    expect(ok.error).toBeUndefined();
    expect(ok.value.parameters).toEqual({ vaccinationRate: 0.5 });
    expect(runSimulationSchema.validate({ twinId: '7d3c1a2e-1111-4111-8111-111111111111', name: 'P', scenarioType: 'disease_spread', parameters: { vaccinationRate: 5 } }).error).toBeTruthy();
    expect(runSimulationSchema.validate({ twinId: '7d3c1a2e-1111-4111-8111-111111111111', name: 'P', scenarioType: 'magic' }).error).toBeTruthy();
  });
});
