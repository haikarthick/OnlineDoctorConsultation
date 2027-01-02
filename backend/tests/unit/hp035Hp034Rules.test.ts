import database from '../../src/utils/database';
import WildlifeRule from '../../src/services/WildlifeRule';
import VetProfileService, { VET_CHECKED_SQL } from '../../src/services/VetProfileService';
import TreatmentCampaignService from '../../src/services/TreatmentCampaignService';
import WithdrawalService from '../../src/services/withdrawal/WithdrawalService';

jest.mock('../../src/utils/database');
jest.mock('../../src/services/UploadedFileService', () => ({ __esModule: true, default: {} }));

const q = database.query as jest.Mock;

describe('HP-035 protected wildlife (WildlifeRule)', () => {
  beforeEach(() => q.mockReset());

  it('refuses a held species in plain words with AN_PROTECTED_WILDLIFE', async () => {
    q.mockResolvedValueOnce({ rows: [{ hold: 'Schedule I' }] });
    await expect(WildlifeRule.assertKeepable('Peacock')).rejects.toMatchObject({ errorCode: 'AN_PROTECTED_WILDLIFE', statusCode: 400 });
    await expect(WildlifeRule.assertKeepable('Peacock').catch(e => e.message)).resolves.toBeDefined();
  });

  it('matches species by code or label, case-insensitively, and a held breed of an allowed species', async () => {
    q.mockResolvedValueOnce({ rows: [{ hold: 'Schedule I' }] });
    await expect(WildlifeRule.holdOf('tortoise', 'Some held breed')).resolves.toBe('Schedule I');
    const [sql, params] = q.mock.calls[0];
    expect(sql).toMatch(/LOWER\(s\.code\) = LOWER\(\$1::text\) OR LOWER\(s\.label\) = LOWER\(\$1::text\)/);
    expect(sql).toMatch(/LOWER\(b\.name\) = LOWER\(\$2::text\)/);
    expect(params).toEqual(['tortoise', 'Some held breed']);
  });

  it('lets an allowed species through, and asks nothing for an empty species', async () => {
    q.mockResolvedValue({ rows: [] });
    await expect(WildlifeRule.assertKeepable('Tortoise', 'Sulcata')).resolves.toBeUndefined();
    expect(q).toHaveBeenCalledTimes(2);           // the species with its breed, then the breed under any species
    await expect(WildlifeRule.assertKeepable('')).resolves.toBeUndefined();
    expect(q).toHaveBeenCalledTimes(2);
  });

  it('catches the other names people type (Indian Ringneck, mor, Tokay) under any species, without the database', async () => {
    await expect(WildlifeRule.holdOf('Parrot', 'Indian Ringneck')).resolves.toMatch(/parakeet/);
    await expect(WildlifeRule.holdOf('Other', 'mor')).resolves.toMatch(/peafowl/);
    await expect(WildlifeRule.holdOf('Bird', 'मोर')).resolves.toMatch(/peafowl/);
    await expect(WildlifeRule.holdOf('Gecko', 'tokay')).resolves.toMatch(/Tokay/);
    await expect(WildlifeRule.holdOf('Peafowl')).resolves.toMatch(/peafowl/);
    expect(q).not.toHaveBeenCalled();
  });

  it('never blocks a whole name that only contains a held word, nor the shared breed words', async () => {
    q.mockResolvedValue({ rows: [] });
    await expect(WildlifeRule.holdOf('Fish', 'Peacock cichlid')).resolves.toBeNull();
    q.mockClear();
    await expect(WildlifeRule.holdOf('Chicken', 'Mixed')).resolves.toBeNull();
    // "Mixed" is a breed of held species too, but the cross-species breed look-up never runs for it.
    expect(q.mock.calls.some(c => /FROM master_breeds WHERE LOWER\(name\)/.test(String(c[0])))).toBe(false);
  });
});

describe('HP-035 a vet is bookable only with a checked registration', () => {
  beforeEach(() => q.mockReset());

  it('the shared SQL fragment is the admin check flag', () => {
    expect(VET_CHECKED_SQL('vp')).toBe('vp.is_verified = true');
  });

  it('refuses an unchecked vet with BK_VET_NOT_CHECKED, and a vet with no profile', async () => {
    q.mockResolvedValueOnce({ rows: [{ ok: false }] }).mockResolvedValueOnce({ rows: [] });
    await expect(VetProfileService.assertBookable('v1')).rejects.toMatchObject({ errorCode: 'BK_VET_NOT_CHECKED' });
    await expect(VetProfileService.assertBookable('v2')).rejects.toMatchObject({ errorCode: 'BK_VET_NOT_CHECKED' });
  });

  it('accepts a checked vet', async () => {
    q.mockResolvedValueOnce({ rows: [{ ok: true }] });
    await expect(VetProfileService.assertBookable('v1')).resolves.toBeUndefined();
  });

  it('lists only checked vets unless the admin asks for all', async () => {
    q.mockResolvedValue({ rows: [{ count: '0' }] });
    await VetProfileService.listVets(20, 0, {});
    expect(String(q.mock.calls[0][0])).toContain('vp.is_verified = true');
    expect(String(q.mock.calls[1][0])).toContain('vp.is_verified = true');
    q.mockClear();
    await VetProfileService.listVets(20, 0, { includeUnchecked: true });
    expect(String(q.mock.calls[0][0])).not.toContain('vp.is_verified = true');
  });
});

describe('HP-034 a completed medicine campaign writes the withdrawal hold', () => {
  const camp = (over: Record<string, unknown> = {}) => ({
    id: 'c1', enterprise_id: 'e1', group_id: 'g1', campaign_type: 'deworming', name: 'Monsoon deworming', status: 'in_progress',
    product_used: 'Albendazole', target_count: 40, completed_count: 0, treatment_days: null, withdrawal_milk_days: null, withdrawal_meat_days: null,
    completed_at: null, owner_id: 'u1', ...over,
  });
  let food: jest.SpyInstance;
  beforeEach(() => { q.mockReset(); food = jest.spyOn(WithdrawalService, 'isFoodProducing'); });
  afterEach(() => food.mockRestore());

  it('refuses to finish a food-producing deworming without the label days, and saves nothing', async () => {
    food.mockResolvedValue(true);
    q.mockResolvedValueOnce({ rows: [camp()] }); // getCampaign (before)
    await expect(TreatmentCampaignService.updateCampaign('c1', { status: 'completed', completedCount: 40 }))
      .rejects.toMatchObject({ errorCode: 'WD_CAMPAIGN_LABEL_DAYS' });
    expect(q.mock.calls.some(c => /UPDATE treatment_campaigns/.test(String(c[0])))).toBe(false);
  });

  it('finishing with the label days writes one group treatment the milk, egg and sale checks read', async () => {
    food.mockResolvedValue(true);
    const done = camp({ status: 'completed', withdrawal_milk_days: 3, withdrawal_meat_days: 14, treatment_days: 1, completed_at: '2026-12-30T06:00:00Z' });
    q.mockImplementation(async (sql: string) => {
      if (/^\s*SELECT tc\.\*, ag\.name/.test(sql)) return { rows: [camp()] };
      if (/SELECT tc\.\*, e\.owner_id/.test(sql)) return { rows: [done] };
      return { rows: [] };
    });
    await TreatmentCampaignService.updateCampaign('c1', { status: 'completed', completedCount: 40, withdrawalMilkDays: 3, withdrawalMeatDays: 14 });
    const hold = q.mock.calls.find(c => /INSERT INTO self_treatments/.test(String(c[0])));
    expect(hold).toBeDefined();
    expect(String(hold![0])).toMatch(/ON CONFLICT \(campaign_id\)/);
    // a corrected group moves the hold to the group really dosed (auditor 2026-12-30)
    expect(String(hold![0])).toMatch(/DO UPDATE SET\s+group_id = EXCLUDED.group_id/);
    const p = hold![1];
    expect(p[1]).toBe('g1');                   // the group
    expect(p[2]).toBe('Albendazole');          // the medicine
    expect([p[4], p[5]]).toEqual([3, 14]);     // milk / egg and meat days from the label
    expect(p[10]).toBe('c1');                  // linked to the campaign (completing twice never writes two)
  });

  it('saving a finished campaign again never moves its dates, and the last dose day the farmer chose is used', async () => {
    food.mockResolvedValue(true);
    const done = camp({ status: 'completed', withdrawal_milk_days: 3, withdrawal_meat_days: 14, treatment_days: 3,
      completed_at: '2026-12-30T06:00:00Z', last_dose_on: '2026-12-20', started_at: '2026-12-17T04:00:00Z' });
    q.mockImplementation(async (sql: string) => {
      if (/^\s*SELECT tc\.\*, ag\.name/.test(sql)) return { rows: [done] };
      if (/SELECT tc\.\*, e\.owner_id/.test(sql)) return { rows: [done] };
      return { rows: [] };
    });
    await TreatmentCampaignService.updateCampaign('c1', { status: 'completed', completedCount: 38, withdrawalMilkDays: 3, withdrawalMeatDays: 14 });
    const upd = q.mock.calls.find(c => /UPDATE treatment_campaigns/.test(String(c[0])));
    expect(String(upd![0])).toMatch(/completed_at = COALESCE\(completed_at, NOW\(\)\)/);
    const p = q.mock.calls.find(c => /INSERT INTO self_treatments/.test(String(c[0])))![1];
    expect(p[7]).toBe('2026-12-20');           // last dose: the farmer's day, not the save day
    expect(p[6]).toBe('2026-12-17');           // first dose: the day dosing started (earlier than last dose - 2)
  });

  it('starting a medicine campaign writes a running hold (no last dose yet) and asks the label days first', async () => {
    food.mockResolvedValue(true);
    q.mockResolvedValueOnce({ rows: [camp({ status: 'planned' })] });
    await expect(TreatmentCampaignService.updateCampaign('c1', { status: 'in_progress' })).rejects.toMatchObject({ errorCode: 'WD_CAMPAIGN_LABEL_DAYS' });
    q.mockReset();
    const running = camp({ status: 'in_progress', withdrawal_milk_days: 2, withdrawal_meat_days: 21, treatment_days: 5, started_at: new Date() });
    q.mockImplementation(async (sql: string) => {
      if (/^\s*SELECT tc\.\*, ag\.name/.test(sql)) return { rows: [camp({ status: 'planned' })] };
      if (/SELECT tc\.\*, e\.owner_id/.test(sql)) return { rows: [running] };
      return { rows: [] };
    });
    await TreatmentCampaignService.updateCampaign('c1', { status: 'in_progress', treatmentDays: 5, withdrawalMilkDays: 2, withdrawalMeatDays: 21 });
    const p = q.mock.calls.find(c => /INSERT INTO self_treatments/.test(String(c[0])))![1];
    expect(p[7]).toBeNull();                   // a running course: every check counts it as still going
    expect(p[3]).toBe(5);
  });

  it('a whole-farm medicine campaign on a farm with food animals asks for the group', async () => {
    q.mockImplementation(async (sql: string) => {
      if (/^\s*SELECT tc\.\*, ag\.name/.test(sql)) return { rows: [camp({ group_id: null, status: 'planned' })] };
      if (/is_food_producing = true/.test(sql)) return { rows: [{ '?column?': 1 }] };
      return { rows: [] };
    });
    await expect(TreatmentCampaignService.updateCampaign('c1', { status: 'in_progress' })).rejects.toMatchObject({ errorCode: 'WD_CAMPAIGN_NEEDS_GROUP' });
    expect(q.mock.calls.some(c => /UPDATE treatment_campaigns/.test(String(c[0])))).toBe(false);
  });

  it('refuses a last dose day after today', async () => {
    q.mockResolvedValueOnce({ rows: [camp()] });
    await expect(TreatmentCampaignService.updateCampaign('c1', { status: 'completed', lastDoseOn: '2999-01-01' })).rejects.toMatchObject({ errorCode: 'WD_CAMPAIGN_DOSE_FUTURE' });
  });

  it('HP-039: a vaccination with a slaughter wait on its label writes the hold; with no days it writes none', async () => {
    food.mockResolvedValue(true);
    const vac = (over: Record<string, unknown>) => camp({ campaign_type: 'vaccination', status: 'completed', completed_at: '2026-12-30T06:00:00Z', ...over });
    q.mockImplementation(async (sql: string) => {
      if (/^\s*SELECT tc\.\*, ag\.name/.test(sql)) return { rows: [camp({ campaign_type: 'vaccination' })] };
      if (/SELECT tc\.\*, e\.owner_id/.test(sql)) return { rows: [vac({ withdrawal_milk_days: null, withdrawal_meat_days: 21 })] };
      return { rows: [] };
    });
    await TreatmentCampaignService.updateCampaign('c1', { status: 'completed', withdrawalMeatDays: 21 });
    const p = q.mock.calls.find(c => /INSERT INTO self_treatments/.test(String(c[0])))![1];
    expect([p[4], p[5]]).toEqual([0, 21]);    // the empty milk day counts as none; meat held 21 days
    q.mockReset();
    q.mockImplementation(async (sql: string) => (/SELECT tc\.\*/.test(sql) ? { rows: [vac({})] } : { rows: [] }));
    await TreatmentCampaignService.updateCampaign('c1', { status: 'completed' });
    expect(q.mock.calls.some(c => /INSERT INTO self_treatments/.test(String(c[0])))).toBe(false);
    expect(q.mock.calls.some(c => /DELETE FROM self_treatments/.test(String(c[0])))).toBe(true);
  });

  it('a vaccination, or a group that is not food-producing, finishes without label days', async () => {
    food.mockResolvedValue(false);
    q.mockImplementation(async (sql: string) => (/SELECT tc\.\*/.test(sql) ? { rows: [camp()] } : { rows: [] }));
    await expect(TreatmentCampaignService.updateCampaign('c1', { status: 'completed' })).resolves.toBeDefined();
    expect(q.mock.calls.some(c => /INSERT INTO self_treatments/.test(String(c[0])))).toBe(false);
  });
});

describe('HP-037 / HP-038 / HP-040 registration, record note and admin names', () => {
  beforeEach(() => q.mockReset());

  it('a CITES-listed breed is sold only with its registration number (MP_WILDLIFE_REGISTRATION)', async () => {
    q.mockResolvedValue({ rows: [{ needs_registration: 'CITES Appendix I' }] });
    await expect(WildlifeRule.assertRegisteredForSale('parrot', 'African Grey', '')).rejects.toMatchObject({ errorCode: 'MP_WILDLIFE_REGISTRATION' });
    q.mockClear();
    await expect(WildlifeRule.assertRegisteredForSale('parrot', 'African Grey', 'PARIVESH/2025/123')).resolves.toBeUndefined();
    expect(q).not.toHaveBeenCalled();
    q.mockResolvedValue({ rows: [] });
    await expect(WildlifeRule.assertRegisteredForSale('Budgerigar', 'Normal', '')).resolves.toBeUndefined();
  });

  it('the record note names include held species, held breeds and the other names, never Mixed', async () => {
    q.mockResolvedValueOnce({ rows: [{ n: 'peacock' }, { n: 'indian star tortoise' }, { n: 'mixed' }, { n: 'Tokay' }] });
    const names = await WildlifeRule.names();
    expect(names).toEqual(expect.arrayContaining(['peacock', 'indian star tortoise', 'tokay', 'indian ringneck', 'chital']));
    expect(names).not.toContain('mixed');
  });

  it('HP-038: owners who already keep one are told once, in their language, also under the other names', async () => {
    q.mockResolvedValueOnce({ rowCount: 2, rows: [] });
    await expect(WildlifeRule.noticeExistingKeepers()).resolves.toBe(2);
    const [sql, params] = q.mock.calls[0];
    expect(sql).toMatch(/INSERT INTO notifications/);
    expect(sql).toMatch(/NOT EXISTS \(SELECT 1 FROM notifications n WHERE n\.user_id = a\.owner_id AND n\.metadata->>'type' = 'protected_wildlife_notice'\)/);
    expect(params.slice(1, 3)).toEqual(['AN_WILDLIFE_NOTICE_TITLE', 'AN_WILDLIFE_NOTICE_BODY']);
    expect(params[3]).toEqual(expect.arrayContaining(['indian ringneck', 'peacock', 'tokay']));
  });

  it('HP-035: an open listing typed under another name of a protected animal is closed with the words to the seller', async () => {
    q.mockResolvedValueOnce({ rowCount: 1, rows: [] });
    await expect(WildlifeRule.closeListingsUnderOtherNames()).resolves.toBe(1);
    const [sql, params] = q.mock.calls[0];
    expect(sql).toMatch(/UPDATE marketplace_listings l\s+SET status = 'rejected'/);
    expect(sql).toMatch(/l\.status NOT IN \('deleted', 'rejected', 'rehomed', 'sold', 'expired'\)/);
    expect(params[0]).toMatch(/protected wildlife/);
    expect(params[1]).toEqual(expect.arrayContaining(['peafowl', 'indian ringneck']));
  });

  it('an admin cannot rename a species or breed, in any language, to a protected name', async () => {
    const MasterDataService = (await import('../../src/services/MasterDataService')).default as any;
    await expect(MasterDataService.updateSpecies('s1', { label: 'Myna' })).rejects.toMatchObject({ errorCode: 'ADM_WILDLIFE_NAME' });
    await expect(MasterDataService.updateBreed('b1', { labelHi: 'मोर' })).rejects.toMatchObject({ errorCode: 'ADM_WILDLIFE_NAME' });
  });

  it('an admin cannot add a species or breed whose name means protected wildlife (ADM_WILDLIFE_NAME)', async () => {
    const MasterDataService = (await import('../../src/services/MasterDataService')).default as any;
    await expect(MasterDataService.createBreed({ speciesId: 's1', name: 'Indian Ringneck' })).rejects.toMatchObject({ errorCode: 'ADM_WILDLIFE_NAME' });
    await expect(MasterDataService.createSpecies({ code: 'Peafowl', label: 'Peafowl' })).rejects.toMatchObject({ errorCode: 'ADM_WILDLIFE_NAME' });
    expect(q).not.toHaveBeenCalled();
  });
});
