/** VPR-135: rabies after a bite starts on the bite day; the plan is chosen by the animal's vaccination, never by age. */
const query = jest.fn();
jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: (...a: unknown[]) => query(...a) } }));
jest.mock('../../src/utils/logger', () => ({ __esModule: true, default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('../../src/services/NotificationService', () => ({ __esModule: true, default: { createNotification: jest.fn() } }));
const assign = jest.fn().mockResolvedValue({});
jest.mock('../../src/services/VaccineProtocolService', () => ({ __esModule: true, default: { assignProtocolToAnimal: (...a: unknown[]) => assign(...a) } }));

import VaccineScheduleService from '../../src/services/VaccineScheduleService';

const SHORT = { id: 'p-short', name: 'Rabies after a bite - vaccinated', dose_days: [0, 3] };
const FULL = { id: 'p-full', name: 'Rabies after a bite - not vaccinated', dose_days: [0, 3, 7, 14, 28] };

function answer(opts: { dateOk?: boolean; plans?: unknown[]; open?: boolean; lastDose?: number }) {
  query.mockImplementation(async (sql: string, params: unknown[]) => {
    if (sql.includes('app_today() - 30')) return { rows: [{ ok: opts.dateOk !== false }] };
    if (sql.includes('SELECT species FROM animals')) return { rows: [{ species: 'dog' }] };
    if (sql.includes('after_bite = true AND is_active')) return { rows: opts.plans ?? [SHORT, FULL] };
    if (sql.includes("s.status IN ('pending', 'overdue')")) return { rows: opts.open ? [{}] : [] };
    if (sql.includes('FROM animal_vaccine_assignments')) return { rows: [{ id: 'asg' }] };
    if (sql.includes('MAX(dose_number)')) return { rows: [{ n: opts.lastDose ?? 0 }] };
    if (sql.includes('INSERT INTO vaccine_schedule')) return { rows: [{ d: `${params[4]}+${params[5]}#${params[3]}` }] };
    throw new Error('unexpected ' + sql);
  });
}

describe('rabies after a bite', () => {
  beforeEach(() => { query.mockReset(); assign.mockClear(); });

  it('an unvaccinated animal gets five doses from the bite day', async () => {
    answer({});
    const r = await VaccineScheduleService.startAfterBite('a1', 'u1', '2026-12-20', false);
    expect(r.protocolId).toBe('p-full');
    expect(r.doses).toEqual(['2026-12-20+0#1', '2026-12-20+3#2', '2026-12-20+7#3', '2026-12-20+14#4', '2026-12-20+28#5']);
    expect(assign).toHaveBeenCalledWith('a1', 'p-full', 'u1', 'After a bite on 2026-12-20');
  });

  it('a vaccinated animal gets two doses, and a second bite carries on the numbering', async () => {
    answer({ lastDose: 2 });
    const r = await VaccineScheduleService.startAfterBite('a1', 'u1', '2026-12-20', true);
    expect(r.protocolId).toBe('p-short');
    expect(r.doses).toEqual(['2026-12-20+0#3', '2026-12-20+3#4']);
  });

  it('refuses in plain words: a bad or old date, no plan for the species, a course still running', async () => {
    answer({ dateOk: false });
    await expect(VaccineScheduleService.startAfterBite('a1', 'u1', '2026-10-01', false)).rejects.toMatchObject({ errorCode: 'HSP_BITE_DATE' });
    await expect(VaccineScheduleService.startAfterBite('a1', 'u1', 'yesterday', false)).rejects.toMatchObject({ errorCode: 'HSP_BITE_DATE' });
    answer({ plans: [] });
    await expect(VaccineScheduleService.startAfterBite('a1', 'u1', '2026-12-20', false)).rejects.toMatchObject({ errorCode: 'HSP_NO_AFTER_BITE_PLAN' });
    answer({ open: true });
    await expect(VaccineScheduleService.startAfterBite('a1', 'u1', '2026-12-20', false)).rejects.toMatchObject({ errorCode: 'HSP_AFTER_BITE_OPEN' });
    expect(assign).not.toHaveBeenCalled();
  });
});
