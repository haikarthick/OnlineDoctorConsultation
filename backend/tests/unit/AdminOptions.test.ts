/** ADM-OPT (owner 2026-12-27): every feature on by default, each one and the grooming rules changeable by an admin, never by a typo. */
jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn(), transaction: jest.fn() } }));

import database from '../../src/utils/database';
import GroomingModuleConfig from '../../src/services/grooming/GroomingModuleConfig';
import {
  FEATURE_SWITCHES, GROOMING_RULES, checkAdminOptionValue, featureSwitches, groomingRules, normaliseOption,
} from '../../src/services/AdminOptions';

const query = database.query as jest.Mock;
const transaction = database.transaction as jest.Mock;
const rows = (...r: any[]) => ({ rows: r });

describe('feature switches', () => {
  beforeEach(() => { query.mockReset(); transaction.mockReset(); });

  it('lists every switch the server reads, and every built one defaults to on', () => {
    const keys = FEATURE_SWITCHES.map(o => o.key);
    for (const k of ['payment.enabled', 'sms.enabled', 'whatsapp.enabled', 'grooming.enabled', 'practice.enabled', 'public_pages.enabled',
      'farm.records.enabled', 'farm.feed_draft.enabled', 'farm.device.intake.enabled', 'sustainability.methane.enabled', 'nutrition.enabled',
      'nutrition.ai_assist.enabled', 'nutrition.photo_bcs.enabled', 'nutrition.vet_summary.enabled', 'nutrition.risk_ml.enabled']) expect(keys).toContain(k);
    for (const o of FEATURE_SWITCHES) expect(o.def).toBe(o.notBuilt ? 'false' : 'true');
    expect(keys).not.toContain('maintenance.enabled'); // maintenance takes the site down: never part of "switch everything on"
  });

  it('shows the stored value, the default for a missing one, and flags a value no reader understands', async () => {
    query.mockResolvedValueOnce(rows({ key: 'grooming.enabled', value: 'false' }, { key: 'nutrition.enabled', value: 'yes' }));
    const view = await featureSwitches.adminView();
    const by = Object.fromEntries(view.map(v => [v.key, v]));
    expect(by['grooming.enabled'].value).toBe('false');
    expect(by['practice.enabled'].value).toBe('true');
    expect(by['nutrition.enabled']).toMatchObject({ value: 'true', unreadable: true });
    expect(by['nutrition.risk_ml.enabled']).toMatchObject({ value: 'false', notBuilt: true });
  });

  it('saves an off switch with the admin, writes the audit log in words, and clears the grooming cache', async () => {
    const c = { query: jest.fn().mockResolvedValue(rows()) };
    transaction.mockImplementation(async (fn: any) => fn(c));
    query.mockResolvedValue(rows({ key: 'grooming.enabled', value: 'false' }));
    const forget = jest.spyOn(GroomingModuleConfig, 'invalidate');
    await featureSwitches.adminSave({ 'grooming.enabled': 'False ' }, 'admin-1');
    expect(c.query.mock.calls[0][1]).toEqual(['grooming.enabled', 'false', 'Grooming and spa', 'features', 'admin-1']);
    expect(JSON.parse(c.query.mock.calls[1][1][2])).toEqual({ changed: [{ setting: 'Grooming and spa', value: 'off' }] });
    expect(forget).toHaveBeenCalled();
  });

  it.each([
    ['a typo', { 'grooming.enabled': 'yes' }, 'Grooming and spa'],
    ['a switch another screen owns', { 'sms.enabled': 'false' }, 'change it on SMS settings'],
    ['a feature not built yet', { 'nutrition.risk_ml.enabled': 'true' }, 'not built yet'],
    ['an unknown key', { 'made.up': 'true' }, 'made.up'],
  ])('refuses %s in words and changes nothing', async (_n, changes, words) => {
    await expect(featureSwitches.adminSave(changes, 'admin-1')).rejects.toThrow(words);
    expect(transaction).not.toHaveBeenCalled();
  });
});

describe('grooming rules', () => {
  beforeEach(() => { query.mockReset(); transaction.mockReset(); });

  it('defaults match what the grooming module uses when nothing is saved', async () => {
    query.mockResolvedValue(rows());
    expect(await GroomingModuleConfig.getCommissionDefaultPercent()).toBe(Number(GROOMING_RULES.find(r => r.key === 'grooming.commission.defaultPercent')!.def));
    expect(await GroomingModuleConfig.getTaxDefaultPercent()).toBe(18);
    expect(await GroomingModuleConfig.getAcceptanceWindowMinutes()).toBe(120);
    expect(await GroomingModuleConfig.isAutoAcceptEnabled()).toBe(false);
    expect(await GroomingModuleConfig.getDefaultRefundDestination()).toBe('gateway');
  });

  it.each([
    ['grooming.commission.defaultPercent', '12.5', '12.5'], ['grooming.commission.defaultPercent', '101', null],
    ['grooming.holdMinutes', '4', null], ['grooming.holdMinutes', '30', '30'], ['grooming.sacCode', '99972', null],
    ['grooming.invoicePrefix', 'grm2', 'GRM2'], ['grooming.invoicePrefix', 'GR-M', null],
    ['grooming.refund.defaultDestination', 'wallet', 'wallet'], ['grooming.refund.defaultDestination', 'cash', null],
    ['grooming.settlement.tdsRatePercent', '0.1', '0.1'], ['grooming.cancellation.processingFlatFee', '-1', null],
  ])('%s = %s is stored as %s', (key, v, out) => {
    expect(normaliseOption(GROOMING_RULES.find(r => r.key === key)!, v)).toBe(out);
  });

  it('refuses part-refund hours above the full-refund hours', async () => {
    query.mockResolvedValue(rows({ key: 'grooming.cancellation.freeWindowHours', value: '24' }));
    await expect(groomingRules.adminSave({ 'grooming.cancellation.partialRefundWindowHours': '30' }, 'a')).rejects.toThrow('cannot be more than the full-refund hours');
    expect(transaction).not.toHaveBeenCalled();
  });
});

describe('the general settings table', () => {
  it('only takes true or false for any switch, and checks a known option', () => {
    expect(checkAdminOptionValue('maintenance.enabled', ' TRUE')).toBe('true');
    expect(() => checkAdminOptionValue('maintenance.enabled', 'on')).toThrow('either true (on) or false (off)');
    expect(() => checkAdminOptionValue('grooming.holdMinutes', '0')).toThrow('Minutes a slot is held');
    expect(() => checkAdminOptionValue('nutrition.risk_ml.enabled', 'true')).toThrow('not built yet');
    expect(checkAdminOptionValue('display.timeFormat', '24h')).toBe('24h');
  });
});
