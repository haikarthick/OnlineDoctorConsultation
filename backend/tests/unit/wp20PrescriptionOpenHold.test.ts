import database from '../../src/utils/database';
import WithdrawalService from '../../src/services/withdrawal/WithdrawalService';
import { lineWithdrawal, withdrawalAnswered, OPEN_HOLD_UNTIL } from '../../src/services/withdrawal/withdrawalMath';

jest.mock('../../src/utils/database');
jest.mock('../../src/services/UploadedFileService', () => ({ __esModule: true, default: {} }));
const notify = jest.fn().mockResolvedValue(undefined);
jest.mock('../../src/services/NotificationService', () => ({ __esModule: true, default: { createNotification: (...a: unknown[]) => notify(...a) } }));

const rules: Record<string, number> = {};
jest.mock('../../src/services/farm/FarmRules', () => ({
  ...jest.requireActual('../../src/services/farm/FarmRules'),
  farmRule: async (k: string) => rules[k] ?? ({ 'farm.withdrawal.open_hold_min_milk_days': 7, 'farm.withdrawal.open_hold_min_egg_days': 10 } as Record<string, number>)[k] ?? 7,
}));
const q = database.query as jest.Mock;
beforeEach(() => { q.mockReset(); notify.mockClear(); });

describe('HP-045 a vet\'s prescription line "not for milking or laying animals"', () => {
  const line = { name: 'Enrofloxacin', kind: 'medicine', treatmentDays: 3, withdrawalMeatDays: 7, notForMilkOrEggs: true };

  it('holds milk and eggs with no end date and keeps the label\'s meat days', () => {
    const w = lineWithdrawal(line, '2026-12-01', null);
    expect(w).toMatchObject({ applies: true, milkOpen: true, milkUntil: OPEN_HOLD_UNTIL, meatUntil: '2026-12-10', milkDays: 0, milkClearedOn: null });
  });

  it('once cleared it ends the day before clearing, never before the last dose', () => {
    expect(lineWithdrawal(line, '2026-12-01', null, '2026-12-20')).toMatchObject({ milkOpen: false, milkUntil: '2026-12-19', milkClearedOn: '2026-12-20' });
  });

  it('the mark answers the milk part; the meat days are still required', () => {
    expect(withdrawalAnswered({ notForMilkOrEggs: true, withdrawalMeatDays: 7 })).toBe(true);
    expect(withdrawalAnswered({ notForMilkOrEggs: true })).toBe(false);
    expect(lineWithdrawal({ name: 'x', kind: 'medicine', withdrawalMilkDays: 4, withdrawalMeatDays: 7 }, '2026-12-01', null).milkOpen).toBeUndefined();
  });
});

describe('HP-049 clearing a prescription\'s open hold', () => {
  const rx = (over: Record<string, unknown> = {}) => ({ started: '2026-12-01', last_dose_on: null, milk_hold_cleared_on: null,
    medications: [{ name: 'Enrofloxacin', kind: 'medicine', treatmentDays: 3, withdrawalMeatDays: 7, notForMilkOrEggs: true }], ...over });

  it('keeps who, when, the vet and a note', async () => {
    q.mockImplementation(async (sql: string) => (/FROM prescriptions WHERE id/.test(sql) && !/UPDATE/.test(sql) ? { rows: [rx({ animal_id: 'a1' })] }
      : /AS gives/.test(sql) ? { rows: [{ id: 'a1', milk: true, eggs: false, gives: true }] } : /UPDATE prescriptions/.test(sql) ? { rows: [{ id: 'rx1' }] } : { rows: [] }));
    await WithdrawalService.clearPrescriptionMilkHold('rx1', 'u1', { vetName: ' Dr Meena ', note: 'CMT negative' });
    const upd = q.mock.calls.find(c => /UPDATE prescriptions/.test(String(c[0])))!;
    expect(String(upd[0])).toMatch(/UPDATE prescriptions SET milk_hold_cleared_on = app_today\(\), milk_hold_cleared_by = \$2/);
    expect(upd[1]).toEqual(['rx1', 'u1', 'Dr Meena', 'CMT negative']);
    q.mockReset();
  });

  it('refuses in words when nothing is open, already cleared, or the course still runs', async () => {
    q.mockResolvedValueOnce({ rows: [rx({ medications: [{ name: 'x', kind: 'medicine', withdrawalMilkDays: 2, withdrawalMeatDays: 2 }] })] });
    await expect(WithdrawalService.clearPrescriptionMilkHold('rx1', 'u1')).rejects.toMatchObject({ errorCode: 'WD_NO_OPEN_HOLD' });
    q.mockResolvedValueOnce({ rows: [rx({ milk_hold_cleared_on: '2026-12-20' })] });
    await expect(WithdrawalService.clearPrescriptionMilkHold('rx1', 'u1')).rejects.toMatchObject({ errorCode: 'WD_NO_OPEN_HOLD' });
    q.mockResolvedValueOnce({ rows: [rx({ started: '2999-01-01' })] });
    await expect(WithdrawalService.clearPrescriptionMilkHold('rx1', 'u1')).rejects.toMatchObject({ errorCode: 'WD_HOLD_COURSE_RUNNING' });
    expect(q.mock.calls.some(c => /UPDATE prescriptions/.test(String(c[0])))).toBe(false);
  });

  it('a changed last dose opens a cleared hold again', async () => {
    q.mockResolvedValueOnce({ rows: [{ started: '2026-12-01' }] }).mockResolvedValueOnce({ rows: [] });
    await WithdrawalService.correctCourse('rx1', '2026-12-05', 'u1');
    expect(String(q.mock.calls[1][0])).toMatch(/milk_hold_cleared_on = CASE WHEN last_dose_on IS DISTINCT FROM \$2::date THEN NULL/);
  });

  it('cancelling a prescription with only a marked line still asks for the last dose (the hold is kept)', async () => {
    q.mockResolvedValueOnce({ rows: [{ started: '2026-12-01', last_dose_on: null, medications: [{ name: 'x', kind: 'medicine', notForMilkOrEggs: true, withdrawalMeatDays: 0 }] }] });
    await expect(WithdrawalService.prepareCancel('rx1', {}, 'u1')).rejects.toMatchObject({ errorCode: 'WD_CANCEL_ASK_LAST_DOSE' });
  });

  it('the vet\'s next line is filled with the mark from their own last one', async () => {
    q.mockResolvedValueOnce({ rows: [{ name: 'Enrofloxacin', kind: 'medicine', dosage: '5 ml', frequency: 'daily', treatment_days: 3, milk_days: null, meat_days: 7, not_for_milk: true }] });
    expect((await WithdrawalService.recentLinesOf('v1'))[0]).toMatchObject({ notForMilkOrEggs: true, withdrawalMilkDays: null, withdrawalMeatDays: 7 });
  });
});

describe('HP-045 domain review 13c: the pharmacy sees a marked line that contradicts its product record', () => {
  it('a line "not for milking or laying animals" differs from a product with milk days, not from one with none', () => {
    const { labelDaysDiffer } = jest.requireActual('../../src/services/withdrawal/withdrawalMath');
    expect(labelDaysDiffer({ milkDays: 3, meatDays: 7 }, { notForMilkOrEggs: true, withdrawalMeatDays: 7 })).toBe(true);
    expect(labelDaysDiffer({ milkDays: 0, meatDays: 7 }, { notForMilkOrEggs: true, withdrawalMeatDays: 7 })).toBe(false);
    expect(labelDaysDiffer({ milkDays: null, meatDays: 7 }, { notForMilkOrEggs: true, withdrawalMeatDays: 9 })).toBe(true);
    expect(labelDaysDiffer({ milkDays: 3, meatDays: 7 }, { withdrawalMilkDays: 3, withdrawalMeatDays: 7 })).toBe(false);
  });
});

describe('HP-050 journey finding 2026-12-31: the vet\'s list says from which day an open hold may be cleared', () => {
  it('the longest marked line\'s last dose plus the minimum for what the animal gives', async () => {
    q.mockImplementation(async (sql: string) => (/AS gives/.test(sql) ? { rows: [{ id: 'a1', milk: true, eggs: false, gives: true }, { id: 'g1', milk: false, eggs: true, gives: true }] } : { rows: [] }));
    const rows: any[] = [
      { animalId: 'a1', withdrawalLines: [{ milkOpen: true, lastDose: '2026-12-03' }, { milkOpen: true, lastDose: '2026-12-05' }] },
      { groupId: 'g1', withdrawalLines: [{ milkOpen: true, lastDose: '2026-12-05' }] },
      { animalId: 'a1', milkHoldClearedOn: '2026-12-20', withdrawalLines: [{ milkOpen: false, lastDose: '2026-12-05' }] },
      { animalId: 'a1', withdrawalLines: [{ milkOpen: false, lastDose: '2026-12-05' }] },
    ];
    await WithdrawalService.attachClearFrom(rows);
    expect(rows.map(r => r.milkClearFrom)).toEqual(['2026-12-12', '2026-12-15', undefined, undefined]);
  });
});

describe('completeness audit 2026-12-31', () => {
  it('a marked line counts as having its label days in the admin withdrawal counts', async () => {
    q.mockResolvedValue({ rows: [{ food_lines: 1, with_days: 1, none_lines: 0, n: 0 }] });
    await WithdrawalService.adminCounts();
    expect(String(q.mock.calls[0][0])).toMatch(/\(\(m->>'withdrawalMilkDays'\) IS NOT NULL OR m->>'notForMilkOrEggs' = 'true'\) AND \(m->>'withdrawalMeatDays'\) IS NOT NULL/);
  });

  it('the farm list gives a campaign still marked running no clear day, and says so', async () => {
    q.mockImplementation(async (sql: string) => {
      if (/FROM self_treatments s JOIN treatment_campaigns tc/.test(sql)) return { rows: [{ id: 's1' }] };
      if (/UNION ALL SELECT id, name, 'group'/.test(sql)) return { rows: [{ id: 'g1', name: 'Milking line' }] };
      if (/self_treatments/.test(sql) && /UNION ALL/.test(sql)) return { rows: [{ source: 'self', source_id: 's1', medicine: 'Oxytetracycline', kind: 'medicine', animal_id: null, group_id: 'g1', started_on: '2026-12-01', treatment_days: 3, last_dose_on: null, milk_days: 0, meat_days: 7, milk_open: true, milk_cleared_on: null }] };
      return { rows: [] };
    });
    const rows = await WithdrawalService.listForFarm('e1');
    const open = rows.find(r => r.open)!;
    expect(open).toBeDefined();
    expect(open.campaignRunning).toBe(true);
    expect(open.clearFrom).toBeUndefined();
  });
});
