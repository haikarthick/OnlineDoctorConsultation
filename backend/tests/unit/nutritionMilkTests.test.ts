jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn(), transaction: jest.fn() } }));

import { evaluateMilkTests, evaluateHerdMilkTests, type MilkTest } from '../../src/services/nutrition/engine/rules';
import FarmRecordService from '../../src/services/FarmRecordService';

/** NUT-078: milk test results on the milk entry -> cell count and fat-to-protein warnings, limits per species (data). */
const NOW = new Date('2026-12-24T10:00:00Z');
const cow = { sccLimitK: 200, fprLimit: 1.5 };
const buffalo = { sccLimitK: 200, fprLimit: null };
const goat = { sccLimitK: null, fprLimit: null };
const test = (date: string, over: Partial<MilkTest> = {}): MilkTest => ({ date, fatPct: null, proteinPct: null, cellCountK: null, ...over });

describe('milk test warnings - cell count', () => {
  it('one high test raises a watch alert with the count, the limit and the date', () => {
    const f = evaluateMilkTests({ tests: [test('2026-12-20', { cellCountK: 350 })], limits: cow, lastBirthDate: null, now: NOW });
    expect(f).toEqual([{ type: 'milk_cell_count_high', severity: 'watch', params: { cellCount: 350, limit: 200, date: '2026-12-20', times: 1 } }]);
  });

  it('two high tests within 60 days are a lasting infection: act now', () => {
    const f = evaluateMilkTests({ tests: [test('2026-11-22', { cellCountK: 420 }), test('2026-12-20', { cellCountK: 350 })], limits: cow, lastBirthDate: null, now: NOW });
    expect(f[0].severity).toBe('act');
    expect(f[0].params.times).toBe(2);
  });

  it('a count at or under the limit, an old test, or a lower latest test raises nothing', () => {
    expect(evaluateMilkTests({ tests: [test('2026-12-20', { cellCountK: 200 })], limits: cow, lastBirthDate: null, now: NOW })).toEqual([]);
    expect(evaluateMilkTests({ tests: [test('2026-10-01', { cellCountK: 900 })], limits: cow, lastBirthDate: null, now: NOW })).toEqual([]);
    expect(evaluateMilkTests({ tests: [test('2026-11-25', { cellCountK: 900 }), test('2026-12-20', { cellCountK: 90 })], limits: cow, lastBirthDate: null, now: NOW })).toEqual([]);
  });

  it('a species with no limit (goats by default: their normal count is much higher) is never warned', () => {
    expect(evaluateMilkTests({ tests: [test('2026-12-20', { cellCountK: 1200, fatPct: 6, proteinPct: 3 })], limits: goat, lastBirthDate: '2026-12-01', now: NOW })).toEqual([]);
  });

  it('the same slip copied onto the morning and evening entries is one test, not a lasting infection', () => {
    const f = evaluateMilkTests({ tests: [test('2026-12-20', { cellCountK: 420 }), test('2026-12-20', { cellCountK: 420 }), test('2026-12-14', { cellCountK: 400 })], limits: cow, lastBirthDate: null, now: NOW });
    expect(f[0].severity).toBe('watch');
  });

  it('milk of the first five days after giving birth (colostrum) is not judged', () => {
    expect(evaluateMilkTests({ tests: [test('2026-12-22', { cellCountK: 900 })], limits: cow, lastBirthDate: '2026-12-19', now: NOW })).toEqual([]);
    expect(evaluateMilkTests({ tests: [test('2026-12-23', { cellCountK: 900 })], limits: cow, lastBirthDate: '2026-12-17', now: NOW })[0]?.type).toBe('milk_cell_count_high');
  });

  it('a test dated in the future is ignored', () => {
    expect(evaluateMilkTests({ tests: [test('2026-12-30', { cellCountK: 900 })], limits: cow, lastBirthDate: null, now: NOW })).toEqual([]);
  });
});

describe('milk test warnings - fat-to-protein ratio after giving birth', () => {
  it('a ratio above 1.5 in the first 60 days after calving is a watch alert', () => {
    const f = evaluateMilkTests({ tests: [test('2026-12-20', { fatPct: 5.2, proteinPct: 3.0 })], limits: cow, lastBirthDate: '2026-11-25', now: NOW });
    expect(f).toEqual([{ type: 'milk_fat_protein_high', severity: 'watch', params: { ratio: 1.73, limit: 1.5, days: 25, date: '2026-12-20' } }]);
  });

  it('is quiet at a normal ratio, after 60 days, with no calving date, or with only one of the two values', () => {
    expect(evaluateMilkTests({ tests: [test('2026-12-20', { fatPct: 4.2, proteinPct: 3.2 })], limits: cow, lastBirthDate: '2026-11-25', now: NOW })).toEqual([]);
    expect(evaluateMilkTests({ tests: [test('2026-12-20', { fatPct: 5.2, proteinPct: 3.0 })], limits: cow, lastBirthDate: '2026-09-01', now: NOW })).toEqual([]);
    expect(evaluateMilkTests({ tests: [test('2026-12-20', { fatPct: 5.2, proteinPct: 3.0 })], limits: cow, lastBirthDate: null, now: NOW })).toEqual([]);
    expect(evaluateMilkTests({ tests: [test('2026-12-20', { fatPct: 5.2 })], limits: cow, lastBirthDate: '2026-11-25', now: NOW })).toEqual([]);
  });

  it('buffalo milk is rich by nature (7% fat, 4.2% protein): no ratio warning by default, cell count still checked', () => {
    const f = evaluateMilkTests({ tests: [test('2026-12-20', { fatPct: 7, proteinPct: 4.2, cellCountK: 300 })], limits: buffalo, lastBirthDate: '2026-12-01', now: NOW });
    expect(f.map(x => x.type)).toEqual(['milk_cell_count_high']);
  });

  it('the first week after calving (rich transition milk) is not judged for the ratio', () => {
    expect(evaluateMilkTests({ tests: [test('2026-12-20', { fatPct: 5.6, proteinPct: 3.0 })], limits: cow, lastBirthDate: '2026-12-15', now: NOW })).toEqual([]);
  });

  it('a zebu breed limit of 1.7 keeps a healthy Sahiwal (5.2 / 3.3 = 1.58) quiet', () => {
    const tests = [test('2026-12-20', { fatPct: 5.2, proteinPct: 3.3 })];
    expect(evaluateMilkTests({ tests, limits: { sccLimitK: 200, fprLimit: 1.7 }, lastBirthDate: '2026-11-25', now: NOW })).toEqual([]);
    expect(evaluateMilkTests({ tests, limits: cow, lastBirthDate: '2026-11-25', now: NOW })[0]?.type).toBe('milk_fat_protein_high');
  });

  it('a test taken before the calving does not count', () => {
    expect(evaluateMilkTests({ tests: [test('2026-11-20', { fatPct: 5.2, proteinPct: 3.0 })], limits: cow, lastBirthDate: '2026-12-01', now: NOW })).toEqual([]);
  });
});

describe('milk entry fields - the test results are optional and bounded', () => {
  const fields = [
    { key: 'session', type: 'choice', options: ['am', 'pm'], required: true },
    { key: 'quantity', type: 'number', required: true },
    { key: 'fatPct', type: 'number', min: 0.5, max: 15, section: 'test' },
    { key: 'proteinPct', type: 'number', min: 1, max: 10, section: 'test' },
    { key: 'cellCount', type: 'number', min: 1, max: 20000, section: 'test' },
  ];
  it('a milk entry without test results saves exactly as before', () => {
    expect(FarmRecordService.shape(fields, { recordType: 'milk', session: 'am', quantity: 6 })).toEqual({ quantity: 6, session: 'am', detail: {} });
  });
  it('test results are kept with the entry', () => {
    expect(FarmRecordService.shape(fields, { recordType: 'milk', session: 'pm', quantity: 5, detail: { fatPct: '4.1', cellCount: 350 } }).detail)
      .toEqual({ fatPct: 4.1, cellCount: 350 });
  });
  it('a value outside the field\'s range is refused in words, naming the range', () => {
    expect(() => FarmRecordService.shape(fields, { recordType: 'milk', session: 'am', quantity: 6, detail: { fatPct: 41 } }))
      .toThrow(/between 0.5 and 15/);
    try { FarmRecordService.shape(fields, { recordType: 'milk', session: 'am', quantity: 6, detail: { proteinPct: 0.2 } }); }
    catch (e: any) { expect(e.errorCode).toBe('FM_FIELD_RANGE'); expect(e.params).toMatchObject({ fieldKey: 'proteinPct', min: '1', max: '10' }); }
  });
});

/** NUT-255: a herd's own (pooled) milk entry against the species' bulk-milk limit - 400 thousand per mL for cattle and buffalo. */
describe('herd milk test warning - pooled cell count', () => {
  const herd = (date: string, cellCountK: number | null) => ({ date, cellCountK });

  it('one pooled test above 400 raises a watch alert with the count, the limit and the date', () => {
    expect(evaluateHerdMilkTests({ tests: [herd('2026-12-20', 520)], bulkLimitK: 400, now: NOW }))
      .toEqual([{ type: 'herd_milk_cells_high', severity: 'watch', params: { cellCount: 520, limit: 400, date: '2026-12-20' } }]);
  });

  it('a pooled count of 350 is above a single cow\'s 200 but not the herd limit: nothing', () => {
    expect(evaluateHerdMilkTests({ tests: [herd('2026-12-20', 350)], bulkLimitK: 400, now: NOW })).toEqual([]);
    expect(evaluateHerdMilkTests({ tests: [herd('2026-12-20', 400)], bulkLimitK: 400, now: NOW })).toEqual([]);
  });

  it('two high pooled tests 14-60 days apart are act now; the same slip twice in a day is still one', () => {
    expect(evaluateHerdMilkTests({ tests: [herd('2026-11-20', 450), herd('2026-12-20', 520)], bulkLimitK: 400, now: NOW })[0].severity).toBe('act');
    expect(evaluateHerdMilkTests({ tests: [herd('2026-12-20', 520), herd('2026-12-20', 520)], bulkLimitK: 400, now: NOW })[0].severity).toBe('watch');
    expect(evaluateHerdMilkTests({ tests: [herd('2026-09-01', 900), herd('2026-12-20', 520)], bulkLimitK: 400, now: NOW })[0].severity).toBe('watch');
  });

  it('a pooled test speaks for 90 days (tests are often quarterly); one test at 2.5 times the limit is act at once', () => {
    expect(evaluateHerdMilkTests({ tests: [herd('2026-10-10', 520)], bulkLimitK: 400, now: NOW })[0].severity).toBe('watch');
    expect(evaluateHerdMilkTests({ tests: [herd('2026-12-20', 1000)], bulkLimitK: 400, now: NOW })[0].severity).toBe('act');
    expect(evaluateHerdMilkTests({ tests: [herd('2026-12-20', 999)], bulkLimitK: 400, now: NOW })[0].severity).toBe('watch');
  });

  it('an old test, a lower latest test, a future date, no count or no limit (goats, sheep) raise nothing', () => {
    expect(evaluateHerdMilkTests({ tests: [herd('2026-09-01', 900)], bulkLimitK: 400, now: NOW })).toEqual([]);
    expect(evaluateHerdMilkTests({ tests: [herd('2026-12-01', 900), herd('2026-12-20', 300)], bulkLimitK: 400, now: NOW })).toEqual([]);
    expect(evaluateHerdMilkTests({ tests: [herd('2026-12-30', 900)], bulkLimitK: 400, now: NOW })).toEqual([]);
    expect(evaluateHerdMilkTests({ tests: [herd('2026-12-20', null)], bulkLimitK: 400, now: NOW })).toEqual([]);
    expect(evaluateHerdMilkTests({ tests: [herd('2026-12-20', 1500)], bulkLimitK: null, now: NOW })).toEqual([]);
  });
});
