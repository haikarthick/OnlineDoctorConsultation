import database from '../../src/utils/database';
import TreatmentCampaignService from '../../src/services/TreatmentCampaignService';
import WithdrawalService from '../../src/services/withdrawal/WithdrawalService';
import VetHospitalService from '../../src/services/VetHospitalService';
import BatchManagementService from '../../src/services/BatchManagementService';
import { itemFor, summarise, OPEN_HOLD_UNTIL, isOpenHold } from '../../src/services/withdrawal/withdrawalMath';

jest.mock('../../src/utils/database');
jest.mock('../../src/services/UploadedFileService', () => ({ __esModule: true, default: {} }));
const notify = jest.fn().mockResolvedValue(undefined);
jest.mock('../../src/services/NotificationService', () => ({ __esModule: true, default: { createNotification: (...a: unknown[]) => notify(...a) } }));
const rules: Record<string, number> = {};
jest.mock('../../src/services/farm/FarmRules', () => ({
  ...jest.requireActual('../../src/services/farm/FarmRules'),
  farmRule: async (k: string) => rules[k] ?? ({ 'farm.withdrawal.open_hold_min_milk_days': 7, 'farm.withdrawal.open_hold_min_egg_days': 10 } as Record<string, number>)[k] ?? 7,
}));
/** One self-treatment row to clear; the subject and what it gives come from their own queries. */
function routeClear(held: Record<string, unknown>) {
  q.mockImplementation(async (sql: string) => {
    if (/milk_hold_open, .*milk_hold_cleared_on|campaign_status/s.test(sql) && /FROM self_treatments/.test(sql) && !/UPDATE/.test(sql)) return { rows: [held] };
    if (/SELECT animal_id, group_id FROM self_treatments/.test(sql)) return { rows: [{ animal_id: null, group_id: 'g1' }] };
    if (/AS gives/.test(sql)) return { rows: [{ id: 'g1', milk: true, eggs: false, gives: true }] };
    if (/UPDATE self_treatments SET milk_hold_cleared_on/.test(sql)) return { rows: [{ id: 's1' }] };
    return { rows: [] };
  });
}

const q = database.query as jest.Mock;

describe('HP-041 a "not for milking or laying animals" medicine holds milk and eggs until cleared', () => {
  const line = { source: 'self' as const, sourceId: 's1', medicine: 'Enrofloxacin', kind: 'medicine', startedOn: '2026-12-01', treatmentDays: 3, lastDoseOn: null, milkDays: 0, meatDays: 7 };

  it('an open hold has no end date: it is held today and in a year, while meat follows the label', () => {
    const i = itemFor({ ...line, milkOpen: true });
    expect(i.milkUntil).toBe(OPEN_HOLD_UNTIL);
    expect(i.milkOpen).toBe(true);
    expect(i.meatUntil).toBe('2026-12-10');
    const now = summarise([i], '2026-12-30');
    expect(now.milkActive && now.milkOpen).toBe(true);
    expect(now.meatActive).toBe(false);
    expect(summarise([i], '2027-12-30').milkActive).toBe(true);
    expect(isOpenHold(now.milkUntil)).toBe(true);
    expect(itemFor(line).milkOpen).toBe(false);
  });

  it('every check reads the open flag from the farmer\'s own treatment and (HP-045) from a vet\'s marked prescription line', async () => {
    q.mockReset();
    q.mockResolvedValueOnce({ rows: [] });
    await WithdrawalService.status({ groupId: 'g1' }).catch(() => undefined);
    const sql = String(q.mock.calls[0][0]);
    expect(sql).toMatch(/\(COALESCE\(m->>'notForMilkOrEggs', ''\) = 'true'\) AS milk_open, p\.milk_hold_cleared_on::text AS milk_cleared_on/);
    expect(sql).toMatch(/s\.milk_hold_open AS milk_open, s\.milk_hold_cleared_on::text AS milk_cleared_on/);
  });

  it('the milk / egg entry warns in words with no date, and says the hold has no end', async () => {
    q.mockReset();
    q.mockImplementation(async (sql: string) => {
      if (/FROM prescriptions p/.test(sql)) return { rows: [{ source: 'self', source_id: 's1', animal_id: null, group_id: 'g1', medicine: 'Enrofloxacin', kind: 'medicine', started_on: '2026-12-01', treatment_days: 3, last_dose_on: null, milk_days: 0, meat_days: 7, label_missing: false, milk_open: true }] };
      if (/FROM animals WHERE id = ANY/.test(sql)) return { rows: [{ id: 'g1', name: 'Milking line', enterprise_id: 'e1' }] };
      return { rows: [] };
    });
    await expect(WithdrawalService.guard({ groupId: 'g1' }, 'milk', false, { userId: 'u1', action: 'milk_entry' }))
      .rejects.toMatchObject({ errorCode: 'WITHDRAWAL_CONFIRM', params: expect.objectContaining({ open: true, until: OPEN_HOLD_UNTIL }) });
  });

  it('a hold with no end date is listed as held back, never as "ending soon" in the due list', async () => {
    q.mockReset();
    q.mockImplementation(async (sql: string) => {
      if (/FROM prescriptions p/.test(sql)) return { rows: [{ source: 'self', source_id: 's1', animal_id: null, group_id: 'g1', medicine: 'Enrofloxacin', kind: 'medicine', started_on: '2026-12-29', treatment_days: 1, last_dose_on: null, milk_days: 0, meat_days: 0, label_missing: false, milk_open: true }] };
      if (/SELECT id, name, 'animal'/.test(sql)) return { rows: [{ id: 'g1', name: 'Milking line' }] };
      return { rows: [] };
    });
    const all = await WithdrawalService.listForFarm('e1');
    expect(all).toEqual([expect.objectContaining({ what: 'milk', open: true, until: OPEN_HOLD_UNTIL })]);
    expect(await WithdrawalService.listForFarm('e1', { endingWithinDays: 7 })).toEqual([]);
  });

  it('clearing keeps who, when, the vet and a note; clearing again says so and changes nothing', async () => {
    q.mockReset();
    const held = { started: '2026-12-01', treatment_days: 1, last_dose_on: '2026-12-01', milk_hold_open: true, milk_hold_cleared_on: null, campaign_status: 'completed' };
    routeClear(held);
    await WithdrawalService.clearMilkHold('s1', 'u1', { vetName: ' Dr Meena ', note: 'CMT negative' });
    const upd = q.mock.calls.find(c => /UPDATE self_treatments SET milk_hold_cleared_on/.test(String(c[0])))!;
    expect(String(upd[0])).toMatch(/SET milk_hold_cleared_on = app_today\(\), milk_hold_cleared_by = \$2, milk_hold_vet_name = \$3, milk_hold_clear_note = \$4/);
    expect(upd[1]).toEqual(['s1', 'u1', 'Dr Meena', 'CMT negative']);
    q.mockReset();
    q.mockResolvedValueOnce({ rows: [{ ...held, milk_hold_cleared_on: '2026-12-20' }] });
    await expect(WithdrawalService.clearMilkHold('s1', 'u1')).rejects.toMatchObject({ errorCode: 'WD_NO_OPEN_HOLD' });
  });

  it('never while the medicine is still being given (a running campaign, or a last dose still ahead)', async () => {
    q.mockReset();
    q.mockResolvedValueOnce({ rows: [{ started: '2026-12-01', treatment_days: 1, last_dose_on: null, milk_hold_open: true, milk_hold_cleared_on: null, campaign_status: 'in_progress' }] });
    // audit 2026-12-31: a campaign still marked running names the step that unblocks it
    await expect(WithdrawalService.clearMilkHold('s1', 'u1')).rejects.toMatchObject({ errorCode: 'WD_HOLD_CAMPAIGN_RUNNING' });
    q.mockResolvedValueOnce({ rows: [{ started: '2999-01-01', treatment_days: 5, last_dose_on: null, milk_hold_open: true, milk_hold_cleared_on: null, campaign_status: null }] });
    await expect(WithdrawalService.clearMilkHold('s1', 'u1')).rejects.toMatchObject({ errorCode: 'WD_HOLD_COURSE_RUNNING' });
    expect(q.mock.calls.some(c => /UPDATE self_treatments/.test(String(c[0])))).toBe(false);
  });

  it('a cleared hold still covers the held days (stored milk made into ghee later is still held), never before the last dose', () => {
    const cleared = itemFor({ ...line, milkOpen: true, milkClearedOn: '2026-12-20' });
    expect(cleared.milkUntil).toBe('2026-12-19');
    expect(cleared.milkOpen).toBe(false);
    expect(cleared.milkClearedOn).toBe('2026-12-20');
    expect(summarise([cleared], '2026-12-25').milkActive).toBe(false);
    expect(itemFor({ ...line, milkOpen: true, milkClearedOn: '2026-12-02' }).milkUntil).toBe('2026-12-03'); // last dose 12-03
  });

  it('a movement or certificate refusal never shows the placeholder date; it says what to do', async () => {
    const spy = jest.spyOn(BatchManagementService as any, 'getWithdrawalStatus').mockResolvedValue({ milkActive: true, milkOpen: true, milkUntil: OPEN_HOLD_UNTIL, meatActive: false, meatUntil: null });
    const err: any = await (BatchManagementService as any).assertNotUnderWithdrawal({ groupId: 'g1' }, 'milk').catch((e: any) => e);
    spy.mockRestore();
    expect(err.errorCode).toBe('FMG_UNDER_WITHDRAWAL_OPEN');
    expect(JSON.stringify({ m: err.message, p: err.params || null })).not.toContain('9999');
  });

  describe('the campaign', () => {
    const camp = (over: Record<string, unknown> = {}) => ({
      id: 'c1', enterprise_id: 'e1', group_id: 'g1', campaign_type: 'treatment', name: 'Mastitis course', status: 'in_progress',
      product_used: 'Enrofloxacin', target_count: 12, completed_count: 0, treatment_days: 3, withdrawal_milk_days: null, withdrawal_meat_days: null,
      completed_at: null, owner_id: 'u1', not_for_milk_or_eggs: false, ...over,
    });
    let food: jest.SpyInstance;
    beforeEach(() => { q.mockReset(); food = jest.spyOn(WithdrawalService, 'isFoodProducing').mockResolvedValue(true); });
    afterEach(() => food.mockRestore());

    it('asks no milk / egg days when marked, writes an open hold, and keeps the meat days', async () => {
      const done = camp({ status: 'completed', not_for_milk_or_eggs: true, withdrawal_milk_days: 0, withdrawal_meat_days: 7, completed_at: '2026-12-30T06:00:00Z', gives_milk_or_eggs: true });
      q.mockImplementation(async (sql: string) => {
        if (/^\s*SELECT tc\.\*, ag\.name/.test(sql)) return { rows: [camp()] };
        if (/SELECT tc\.\*, e\.owner_id/.test(sql)) return { rows: [done] };
        return { rows: [] };
      });
      await TreatmentCampaignService.updateCampaign('c1', { status: 'completed', notForMilkOrEggs: true, withdrawalMeatDays: 7 });
      const upd = q.mock.calls.find(c => /UPDATE treatment_campaigns/.test(String(c[0])));
      expect(String(upd![0])).toMatch(/not_for_milk_or_eggs = /);
      const hold = q.mock.calls.find(c => /INSERT INTO self_treatments/.test(String(c[0])));
      expect(String(hold![0])).toMatch(/milk_hold_open = EXCLUDED\.milk_hold_open/);
      // a later dose or a new start opens a cleared hold again (review 2026-12-30)
      expect(String(hold![0])).toMatch(/milk_hold_cleared_on = CASE WHEN self_treatments\.started_on IS DISTINCT FROM EXCLUDED\.started_on/);
      const p = hold![1];
      expect([p[4], p[5]]).toEqual([0, 7]);
      expect(p[11]).toBe(true);
    });

    it('a group that gives neither milk nor eggs gets no open hold even when marked', async () => {
      const done = camp({ status: 'completed', not_for_milk_or_eggs: true, withdrawal_milk_days: null, withdrawal_meat_days: 5, completed_at: '2026-12-30T06:00:00Z' });
      q.mockImplementation(async (sql: string) => {
        if (/AS gives/.test(sql)) return { rows: [{ id: 'g1', milk: true, eggs: false, gives: false }] };
        if (/^\s*SELECT tc\.\*, ag\.name/.test(sql)) return { rows: [camp()] };
        if (/SELECT tc\.\*, e\.owner_id/.test(sql)) return { rows: [done] };
        return { rows: [] };
      });
      await TreatmentCampaignService.updateCampaign('c1', { status: 'completed', notForMilkOrEggs: true, withdrawalMeatDays: 5 });
      // the stored milk days stay empty (as on a real database); the meat hold must still be written (journey rv2, pigs)
      const p = q.mock.calls.find(c => /INSERT INTO self_treatments/.test(String(c[0])))![1];
      expect([p[4], p[5], p[11]]).toEqual([0, 5, false]);
    });

    it('without the mark, the milk / egg days are still asked', async () => {
      q.mockResolvedValueOnce({ rows: [camp()] });
      await expect(TreatmentCampaignService.updateCampaign('c1', { status: 'completed', withdrawalMeatDays: 7 }))
        .rejects.toMatchObject({ errorCode: 'WD_CAMPAIGN_LABEL_DAYS' });
    });
  });
});

describe('HP-035 a clinic adds only vets whose registration is checked', () => {
  beforeEach(() => q.mockReset());

  it('refuses an unchecked vet at a clinic with HSP_VET_NOT_CHECKED and writes nothing', async () => {
    q.mockResolvedValueOnce({ rows: [{ role: 'veterinarian', checked: false }] }).mockResolvedValueOnce({ rows: [{ net: false }] });
    await expect(VetHospitalService.addDoctor('h1', { doctorId: 'v1' }, 'veterinarian')).rejects.toMatchObject({ errorCode: 'HSP_VET_NOT_CHECKED' });
    expect(q.mock.calls.some(c => /INSERT INTO hospital_doctors/.test(String(c[0])))).toBe(false);
  });

  it('the admin may add any vet; a network hospital keeps its own rule', async () => {
    q.mockResolvedValueOnce({ rows: [{ role: 'veterinarian', checked: false }] }).mockResolvedValueOnce({ rows: [{ id: 'hd1' }] });
    await VetHospitalService.addDoctor('h1', { doctorId: 'v1' }, 'admin');
    expect(q.mock.calls.some(c => /INSERT INTO hospital_doctors/.test(String(c[0])))).toBe(true);
    q.mockReset();
    q.mockResolvedValueOnce({ rows: [{ role: 'veterinarian', checked: false }] }).mockResolvedValueOnce({ rows: [{ net: true }] }).mockResolvedValueOnce({ rows: [{ id: 'hd1' }] });
    await VetHospitalService.addDoctor('h1', { doctorId: 'v1' }, 'veterinarian');
    expect(q.mock.calls.some(c => /INSERT INTO hospital_doctors/.test(String(c[0])))).toBe(true);
  });

  it('someone without a vet account is refused in plain words (HSP_NOT_A_VET), not a database error', async () => {
    q.mockResolvedValueOnce({ rows: [] });
    await expect(VetHospitalService.addDoctor('h1', { doctorId: 'p1' }, 'veterinarian')).rejects.toMatchObject({ errorCode: 'HSP_NOT_A_VET' });
  });
});

describe('HP-041 completeness audit 2026-12-30', () => {
  beforeEach(() => { q.mockReset(); notify.mockClear(); });

  it('a prescription notice on an animal already held open never shows the placeholder date', async () => {
    const st = jest.spyOn(WithdrawalService, 'status').mockResolvedValue({ active: true, milkActive: true, meatActive: true, milkOpen: true, milkUntil: OPEN_HOLD_UNTIL, meatUntil: '2027-01-05', items: [] } as any);
    q.mockImplementation(async (sql: string) => {
      if (/FROM animals a LEFT JOIN enterprises/.test(sql)) return { rows: [{ name: 'Gauri', enterprise_id: 'e1', owner_id: 'u1' }] };
      if (/SELECT owner_id AS id FROM enterprises/.test(sql)) return { rows: [{ id: 'u1' }] };
      return { rows: [] };
    });
    await WithdrawalService.notifyStarted({ id: 'rx1', animalId: 'a1', groupId: null, medications: [{ name: 'Oxytet', withdrawalMilkDays: 4, withdrawalMeatDays: 7 }] });
    st.mockRestore();
    expect(notify).toHaveBeenCalledTimes(1);
    const [, , , body, , meta] = notify.mock.calls[0];
    expect(JSON.stringify({ body, meta })).not.toContain('9999');
    expect(meta.i18n.body.code).toBe('NOTIF_WD_MILK_OPEN_MEAT');
  });

  it('a later last dose on the farmer\'s own open hold opens a cleared hold again', async () => {
    q.mockResolvedValueOnce({ rows: [{ started: '2026-12-01' }] }).mockResolvedValueOnce({ rows: [] });
    await WithdrawalService.correctSelfCourse('s1', '2026-12-05');
    const sql = String(q.mock.calls[1][0]);
    expect(sql).toMatch(/milk_hold_cleared_on = CASE WHEN milk_hold_open AND last_dose_on IS DISTINCT FROM \$2::date THEN NULL/);
    expect(sql).toMatch(/milk_hold_vet_name = CASE/);
  });

  it('a cancelled campaign gives no more doses, so its hold can be cleared', async () => {
    routeClear({ started: '2026-12-01', treatment_days: 1, last_dose_on: '2026-12-01', milk_hold_open: true, milk_hold_cleared_on: null, campaign_status: 'cancelled' });
    await expect(WithdrawalService.clearMilkHold('s1', 'u1')).resolves.toBeUndefined();
  });

  it('a farmer\'s own mark on a herd that gives neither milk nor eggs keeps its meat days and is never held open', async () => {
    q.mockImplementation(async (sql: string) => {
      if (/SELECT 1 FROM animal_groups/.test(sql)) return { rows: [{ '?column?': 1 }] };
      if (/AS gives/.test(sql)) return { rows: [{ gives: false }] };
      if (/INSERT INTO self_treatments/.test(sql)) return { rows: [{ id: 'n1' }] };
      return { rows: [] };
    });
    await WithdrawalService.addSelfTreatment('e1', { groupId: 'g1', medicineName: 'Ivermectin', treatmentDays: 1, withdrawalMilkDays: undefined as any, withdrawalMeatDays: 5, notForMilkOrEggs: true }, 'u1');
    const p = q.mock.calls.find(c => /INSERT INTO self_treatments/.test(String(c[0])))![1];
    expect([p[5], p[6], p[11]]).toEqual([0, 5, false]);
  });

  it('says what each animal / herd gives; an unknown species counts as both, the safe side', async () => {
    q.mockResolvedValueOnce({ rows: [{ id: 'a1', milk: true, eggs: false, gives: true }, { id: 'g1', milk: false, eggs: false, gives: false }, { id: 'g2', milk: null, eggs: null, gives: null }, { id: 'g3', milk: false, eggs: true, gives: true }] });
    expect(await WithdrawalService.produceOfFarm('e1')).toEqual({ a1: 'milk', g1: 'none', g2: 'both', g3: 'eggs' });
  });
});

describe('HP-041 / HP-045 domain review 2026-12-30', () => {
  beforeEach(() => { q.mockReset(); for (const k of Object.keys(rules)) delete rules[k]; });

  it('an open hold is never cleared sooner than the admin minimum after the last dose, and says from which day', async () => {
    const today = new Date().toISOString().slice(0, 10);
    routeClear({ started: today, treatment_days: 1, last_dose_on: today, milk_hold_open: true, milk_hold_cleared_on: null, campaign_status: 'completed' });
    const err: any = await WithdrawalService.clearMilkHold('s1', 'u1').catch(e => e);
    expect(err).toMatchObject({ errorCode: 'WD_HOLD_TOO_SOON' });
    expect(err.params).toMatchObject({ days: 7 });
    expect(String(err.params.date)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(q.mock.calls.some(c => /UPDATE self_treatments SET milk_hold_cleared_on/.test(String(c[0])))).toBe(false);
    rules['farm.withdrawal.open_hold_min_milk_days'] = 1;
    // the admin's number decides: with 1 day, a dose given yesterday may be cleared today
    const y = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    routeClear({ started: y, treatment_days: 1, last_dose_on: y, milk_hold_open: true, milk_hold_cleared_on: null, campaign_status: 'completed' });
    await expect(WithdrawalService.clearMilkHold('s1', 'u1')).resolves.toBeUndefined();
  });

  it('who may give milk or eggs comes from master data: male class, bullock herd, broiler batch give none; unknown gives', async () => {
    const sqls: string[] = [];
    q.mockImplementation(async (sql: string) => { sqls.push(sql); return { rows: [{ id: 'x', milk: true, eggs: false, gives: false }] }; });
    expect(await WithdrawalService.givesMilkOrEggs({ animalId: 'x' })).toBe(false);
    const sql = sqls.find(s => /AS gives/.test(s))!;
    expect(sql).toMatch(/WHEN ms\.id IS NULL THEN true/);
    expect(sql).toMatch(/'batch' THEN \(gt\.yields_milk OR gt\.yields_eggs\)/);
    expect(sql).toMatch(/gc\.implied_gender, 'unknown'\) <> 'male'/);
    expect(sql).toMatch(/NULLIF\(ac\.implied_gender, 'unknown'\), x\.gender, 'unknown'\) <> 'male'/);
    q.mockImplementation(async () => ({ rows: [] }));
    expect(await WithdrawalService.givesMilkOrEggs({ groupId: 'gone' })).toBe(true);
  });
});
