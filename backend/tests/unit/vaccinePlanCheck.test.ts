/** VPR-135: recording a vet's check of a vaccine plan - who checked, the day, kept as history and logged. */
jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn() } }));

import database from '../../src/utils/database';
import VaccinePlanCheckService from '../../src/services/VaccinePlanCheckService';

const query = database.query as jest.Mock;
const codeOf = async (p: Promise<unknown>) => { try { await p; return 'none'; } catch (e: any) { return e.errorCode; } };
const P = '44444444-4444-4444-8444-444444444444';

describe('a vet\'s check of a vaccine plan', () => {
  beforeEach(() => query.mockReset());

  it('needs the vet\'s name and registration, and a day that is not in the future', async () => {
    expect(await codeOf(VaccinePlanCheckService.record(P, 'a1', { vetName: 'Dr', registration: 'KVC-12', checkedOn: '2026-12-20' }))).toBe('ADM_PLAN_CHECK_WHO');
    expect(await codeOf(VaccinePlanCheckService.record(P, 'a1', { vetName: 'Dr Asha', registration: 'KVC-12', checkedOn: '2099-01-01' }))).toBe('ADM_PLAN_CHECK_DATE');
    expect(await codeOf(VaccinePlanCheckService.record(P, 'a1', { vetName: 'Dr Asha', registration: 'KVC-12', checkedOn: 'yesterday' }))).toBe('ADM_PLAN_CHECK_DATE');
    expect(query).not.toHaveBeenCalled();
  });

  it('a plan that is gone is said in words', async () => {
    query.mockResolvedValueOnce({ rows: [] });
    expect(await codeOf(VaccinePlanCheckService.record(P, 'a1', { vetName: 'Dr Asha', registration: 'KVC-12', checkedOn: '2026-12-20' }))).toBe('ADM_PLAN_GONE');
    expect(await codeOf(VaccinePlanCheckService.record('not-an-id', 'a1', { vetName: 'Dr Asha', registration: 'KVC-12', checkedOn: '2026-12-20' }))).toBe('ADM_PLAN_GONE');
  });

  it('a check is added (never overwrites the last one) and written to the audit log', async () => {
    const seen: string[] = [];
    query.mockImplementation(async (sql: string) => {
      seen.push(sql);
      if (/SELECT id, name FROM vaccine_protocols/.test(sql)) return { rows: [{ id: P, name: 'Rabies' }] };
      if (/INSERT INTO vaccine_protocol_checks/.test(sql)) return { rows: [{ id: 'c1', checkedOn: '2026-12-20' }] };
      return { rows: [] };
    });
    expect(await VaccinePlanCheckService.record(P, 'a1', { vetName: 'Dr Asha', registration: 'KVC-12', checkedOn: '2026-12-20', note: 'interval fine' })).toEqual({ id: 'c1', checkedOn: '2026-12-20' });
    expect(seen.some(s => /UPDATE vaccine_protocol_checks|DELETE FROM vaccine_protocol_checks/.test(s))).toBe(false);
    expect(seen.some(s => /'vaccine_plan_checked'/.test(s))).toBe(true);
  });
});
