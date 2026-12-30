/**
 * Digital Twin "what if" engines. Pure functions: (what the person entered, the farm's snapshot) -> result.
 *
 * Rule: a number about THE FARM (head count, vaccination cover, team, income, space) comes from the farm's own records
 * (snapshot.ts) or from what the person typed - never from a made-up default. A number about THE SCENARIO (how fast a
 * disease spreads, how many days to recover, how many animals one person can look after) is an assumption the person
 * sees and can change; those are the only defaults here, and each result says which inputs came from records.
 */
import { CodedError } from '../../utils/errors';
import type { FarmSnapshot } from './snapshot';

export const SCENARIO_TYPES = ['disease_spread', 'resource_optimization', 'financial_forecast', 'capacity_planning'] as const;
export type ScenarioType = typeof SCENARIO_TYPES[number];

/** Scenario assumptions (not farm facts). The screen shows these as editable starting values. */
export const SCENARIO_ASSUMPTIONS = {
  disease_spread: { infectionRate: 0.3, recoveryDays: 7, simulationDays: 60, initialInfected: 1 },
  financial_forecast: { growthRate: 0, costGrowthRate: 0, months: 12 },
  capacity_planning: { months: 24 },
} as const;

/** Where an input came from: the farm's records, or what the person typed. */
export type InputSource = 'records' | 'entered' | 'assumption';

export interface EngineResult {
  rows: Record<string, number | boolean | null>[];
  summary: Record<string, number | null>;
  totalRows: number;
  /** Every input the run used, its value and where it came from. */
  inputs: Record<string, { value: number; source: InputSource }>;
}

export const NEEDS_INPUT_MESSAGE =
  'Some numbers this plan needs are not in your farm records yet, so nothing was run. Fill in the empty boxes, then run it again.';

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

class Inputs {
  readonly used: EngineResult['inputs'] = {};
  readonly missing: string[] = [];
  constructor(private params: Record<string, unknown>) {}

  /** The person's number, else the farm's recorded one; missing when neither exists. */
  fact(key: string, recorded: number | null | undefined): number {
    const typed = num(this.params[key]);
    if (typed !== null) { this.used[key] = { value: typed, source: 'entered' }; return typed; }
    const rec = num(recorded);
    if (rec !== null) { this.used[key] = { value: rec, source: 'records' }; return rec; }
    this.missing.push(key);
    return NaN;
  }

  /** An optional farm fact: null when neither typed nor recorded. */
  optionalFact(key: string, recorded: number | null | undefined): number | null {
    const typed = num(this.params[key]);
    if (typed !== null) { this.used[key] = { value: typed, source: 'entered' }; return typed; }
    const rec = num(recorded);
    if (rec !== null) { this.used[key] = { value: rec, source: 'records' }; return rec; }
    return null;
  }

  /** A scenario assumption: the person's number, else the stated starting value. */
  assumption(key: string, fallback: number): number {
    const typed = num(this.params[key]);
    const value = typed !== null ? typed : fallback;
    this.used[key] = { value, source: typed !== null ? 'entered' : 'assumption' };
    return value;
  }

  /** A required number the farm records never hold. */
  required(key: string): number {
    const typed = num(this.params[key]);
    if (typed !== null) { this.used[key] = { value: typed, source: 'entered' }; return typed; }
    this.missing.push(key);
    return NaN;
  }

  check(): void {
    if (this.missing.length) {
      throw new CodedError(400, 'DT_NEEDS_INPUT', NEEDS_INPUT_MESSAGE, { inputs: this.missing.join('|') });
    }
  }
}

const round = (n: number, dp = 0) => { const f = 10 ** dp; return Math.round(n * f) / f; };
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** SIR model, one-day steps on real numbers (rounded only for display), vaccinated animals start protected. */
function diseaseSpread(params: Record<string, unknown>, s: FarmSnapshot): EngineResult {
  const a = SCENARIO_ASSUMPTIONS.disease_spread;
  const inp = new Inputs(params);
  const animals = inp.fact('animals', s.headCount > 0 ? s.headCount : null);
  const coverage = inp.fact('vaccinationRate', s.vaccinationCoverage);
  const beta = inp.assumption('infectionRate', a.infectionRate);
  const recoveryDays = inp.assumption('recoveryDays', a.recoveryDays);
  const days = Math.round(inp.assumption('simulationDays', a.simulationDays));
  const firstSick = inp.assumption('initialInfected', a.initialInfected);
  inp.check();
  if (animals < 2) throw new CodedError(400, 'DT_TOO_FEW_ANIMALS', 'A disease plan needs at least 2 animals. Add your animals to the farm first, or enter the number of animals.');

  const n = animals;
  const sick0 = clamp(firstSick, 1, n);
  const vacc = clamp(coverage, 0, 1);
  const protectedHead = (n - sick0) * vacc;
  let S = n - sick0 - protectedHead;
  let I = sick0;
  let R = 0;
  const gamma = 1 / Math.max(1, recoveryDays);
  const rows: EngineResult['rows'] = [];
  let peak = { day: 0, sick: I };
  for (let d = 1; d <= days; d++) {
    const newSick = Math.min(S, beta * S * I / n);
    const newWell = I * gamma;
    S -= newSick;
    I = I + newSick - newWell;
    R += newWell;
    if (I > peak.sick) peak = { day: d, sick: I };
    rows.push({ day: d, atRisk: round(S), sick: round(I), recovered: round(R) });
  }
  return {
    rows,
    summary: {
      peakSick: round(peak.sick),
      peakDay: peak.day,
      totalFallSick: round(n - protectedHead - S),
      neverSick: round(S + protectedHead),
      protectedByVaccination: round(protectedHead),
    },
    totalRows: rows.length,
    inputs: inp.used,
  };
}

/** People and feed: how many animals each person looks after, how long the feed in stock lasts. */
function resourceCheck(params: Record<string, unknown>, s: FarmSnapshot): EngineResult {
  const inp = new Inputs(params);
  const animals = inp.fact('animals', s.headCount > 0 ? s.headCount : null);
  const workers = inp.fact('workers', s.workers > 0 ? s.workers : null);
  const limit = inp.required('maxAnimalsPerWorker');
  const feedPerDay = inp.optionalFact('feedKgPerDay', s.feedKgPerDay);
  const stock = inp.optionalFact('feedStockKg', s.feedStockKg);
  inp.check();
  if (animals < 1 || workers < 1 || limit <= 0) throw new CodedError(400, 'DT_NEEDS_INPUT', NEEDS_INPUT_MESSAGE, { inputs: 'animals|workers|maxAnimalsPerWorker' });

  const recommended = Math.ceil(animals / limit);
  const lo = Math.max(1, Math.min(workers, recommended) - 2);
  const hi = Math.max(workers, recommended) + 2;
  const rows: EngineResult['rows'] = [];
  for (let w = lo; w <= hi && rows.length < 40; w++) {
    const perWorker = animals / w;
    rows.push({ workers: w, animalsPerWorker: round(perWorker, 1), withinLimit: perWorker <= limit });
  }
  return {
    rows,
    summary: {
      currentWorkers: workers,
      recommendedWorkers: recommended,
      animalsPerWorkerNow: round(animals / workers, 1),
      feedPerAnimalKg: feedPerDay !== null ? round(feedPerDay / animals, 2) : null,
      feedDaysLeft: feedPerDay !== null && feedPerDay > 0 && stock !== null ? Math.floor(stock / feedPerDay) : null,
    },
    totalRows: rows.length,
    inputs: inp.used,
  };
}

/** Income and cost month by month from the farm's own average month. */
function financialForecast(params: Record<string, unknown>, s: FarmSnapshot): EngineResult {
  const a = SCENARIO_ASSUMPTIONS.financial_forecast;
  const inp = new Inputs(params);
  const income = inp.fact('monthlyRevenue', s.monthlyIncome);
  const cost = inp.fact('monthlyCost', s.monthlyCost);
  const growth = inp.assumption('growthRate', a.growthRate);
  const costGrowth = inp.assumption('costGrowthRate', a.costGrowthRate);
  const months = Math.round(inp.assumption('months', a.months));
  inp.check();

  const rows: EngineResult['rows'] = [];
  let totalIncome = 0; let totalCost = 0; let firstLossMonth: number | null = null;
  for (let m = 1; m <= months; m++) {
    const inc = Math.round(income * (1 + growth) ** (m - 1));
    const cst = Math.round(cost * (1 + costGrowth) ** (m - 1));
    totalIncome += inc; totalCost += cst;
    if (inc < cst && firstLossMonth === null) firstLossMonth = m;
    rows.push({ month: m, income: inc, cost: cst, profit: inc - cst, totalProfit: totalIncome - totalCost });
  }
  return {
    rows,
    summary: { totalIncome, totalCost, netProfit: totalIncome - totalCost, avgMonthlyProfit: Math.round((totalIncome - totalCost) / months), firstLossMonth },
    totalRows: rows.length,
    inputs: inp.used,
  };
}

/** Head count against the space the farm has, month by month at the farm's own rate of change. */
function capacityPlanning(params: Record<string, unknown>, s: FarmSnapshot): EngineResult {
  const a = SCENARIO_ASSUMPTIONS.capacity_planning;
  const inp = new Inputs(params);
  const current = inp.fact('currentAnimals', s.headCount > 0 ? s.headCount : null);
  const space = inp.fact('maxCapacity', s.capacity);
  const change = inp.fact('growthPerMonth', s.netChangePerMonth);
  const months = Math.round(inp.assumption('months', a.months));
  inp.check();
  if (space <= 0) throw new CodedError(400, 'DT_NEEDS_INPUT', NEEDS_INPUT_MESSAGE, { inputs: 'maxCapacity' });

  const rows: EngineResult['rows'] = [];
  let count = current;
  let fullMonth: number | null = current >= space * 0.9 ? 0 : null;
  for (let m = 1; m <= months; m++) {
    count = clamp(count + change, 0, space);
    const pct = round((count / space) * 100, 1);
    if (fullMonth === null && pct >= 90) fullMonth = m;
    rows.push({ month: m, animals: round(count), percentFull: pct, spaceLeft: round(space - count) });
  }
  const last = rows[rows.length - 1];
  return {
    rows,
    summary: {
      spaceLeftNow: round(space - current),
      monthReaching90: fullMonth,
      finalAnimals: last ? (last.animals as number) : round(current),
      finalPercentFull: last ? (last.percentFull as number) : round((current / space) * 100, 1),
    },
    totalRows: rows.length,
    inputs: inp.used,
  };
}

const ENGINES: Record<ScenarioType, (p: Record<string, unknown>, s: FarmSnapshot) => EngineResult> = {
  disease_spread: diseaseSpread,
  resource_optimization: resourceCheck,
  financial_forecast: financialForecast,
  capacity_planning: capacityPlanning,
};

export function runEngine(scenarioType: string, params: Record<string, unknown>, snapshot: FarmSnapshot): EngineResult {
  const engine = (ENGINES as Record<string, typeof diseaseSpread>)[scenarioType];
  if (!engine) {
    throw new CodedError(400, 'DT_UNKNOWN_SCENARIO', 'That kind of plan is not one this screen can run. Choose one of the plans shown, then run it again.');
  }
  return engine(params || {}, snapshot);
}
