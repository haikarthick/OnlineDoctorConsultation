/** VPR-112 / 114 / 246: a clinic pays its plan in the app, its online consults earn it down, and the admin options decide both. */
jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn(), transaction: jest.fn() } }));
jest.mock('../../src/services/NotificationService', () => ({ __esModule: true, default: { createNotification: jest.fn().mockResolvedValue({}) } }));
jest.mock('../../src/services/payment/PaymentModuleConfig', () => ({ __esModule: true, default: { isEnabled: jest.fn().mockResolvedValue(true), getCurrency: jest.fn().mockResolvedValue('INR'), getString: jest.fn().mockResolvedValue('') } }));

import database from '../../src/utils/database';
import ClinicPlanService from '../../src/services/ClinicPlanService';
import { practiceRule } from '../../src/services/PracticeRules';

const query = database.query as jest.Mock;
const codeOf = async (p: Promise<unknown>) => { try { await p; return 'none'; } catch (e: any) { return e.errorCode; } };
const H = '11111111-1111-1111-1111-111111111111';
const P = '22222222-2222-2222-2222-222222222222';

/** Answers by what the SQL asks for, so the order of reads does not matter. */
function db(o: { settings?: Record<string, string>; commission?: number; used?: number; rate?: number; price?: number | null }) {
  query.mockImplementation(async (sql: string) => {
    if (/FROM system_settings/.test(sql)) return { rows: Object.entries(o.settings || {}).map(([key, value]) => ({ key, value })) };
    if (/AS commission/.test(sql)) return { rows: [{ commission: o.commission ?? 0, used: o.used ?? 0 }] };
    if (/FROM tax_codes/.test(sql)) return { rows: [{ rate: o.rate ?? 18 }] };
    if (/FROM network_subscription_plans/.test(sql)) return { rows: [{ id: P, key: 'clinic', name: 'Clinic', monthly: o.price === undefined ? 999 : o.price, annually: 9990, trialDays: 30 }] };
    return { rows: [] };
  });
}

describe('clinic plan paid in the app', () => {
  beforeEach(() => { query.mockReset(); practiceRule.forget(); });

  it('the default: credit is the whole commission, taken off the price before GST, never more than the price', async () => {
    db({ commission: 200 });
    const q = await ClinicPlanService.quote(H, P, 'monthly');
    expect(q).toMatchObject({ price: 999, creditUsed: 200, taxPercent: 18, taxAmount: 143.82, amount: 942.82 });
    practiceRule.forget(); db({ commission: 5000 });
    const all = await ClinicPlanService.quote(H, P, 'monthly');
    expect(all).toMatchObject({ creditUsed: 999, taxAmount: 0, amount: 0 });
  });

  it('the admin\'s share and off switch change the credit; used credit is not counted twice', async () => {
    db({ commission: 200, used: 50, settings: { 'clinicPlan.earnDownPercent': '50' } });
    expect((await ClinicPlanService.credit(H)).available).toBe(50);
    practiceRule.forget(); db({ commission: 200, settings: { 'clinicPlan.earnDown': 'false' } });
    expect(await ClinicPlanService.credit(H)).toMatchObject({ on: false, available: 0 });
    practiceRule.forget(); db({ commission: 10, used: 40 });
    expect((await ClinicPlanService.credit(H)).available).toBe(0); // a refund after use never shows a negative credit
  });

  it('a plan with no price for the cycle, or the Free plan, cannot be paid for', async () => {
    db({ price: null });
    expect(await codeOf(ClinicPlanService.quote(H, P, 'monthly'))).toBe('DESK_PLAN_NONE');
    expect(await codeOf(ClinicPlanService.quote(H, 'not-an-id', 'monthly'))).toBe('DESK_PLAN_NONE');
    expect(await codeOf(ClinicPlanService.quote(H, P, 'weekly'))).toBe('DESK_PLAN_NONE');
  });

  it('with paying in the app switched off, the checkout is refused in words and nothing is written', async () => {
    db({ settings: { 'clinicPlan.payOnline': 'false' } });
    expect(await codeOf(ClinicPlanService.checkout(H, 'u1', P, 'monthly'))).toBe('DESK_PLAN_ONLINE_OFF');
    expect(query.mock.calls.some((c: any[]) => /INSERT INTO payments|clinic_plan_checkouts/.test(c[0]))).toBe(false);
  });

  it('a broken stored value falls back to the default, and the admin cannot save one', async () => {
    db({ settings: { 'clinicPlan.earnDownPercent': '250', 'clinicPlan.invoicePrefix': 'sub/x' } });
    expect(await practiceRule.num('clinicPlan.earnDownPercent')).toBe(100);
    expect(await practiceRule.text('clinicPlan.invoicePrefix')).toBe('SUB');
    expect(await codeOf(practiceRule.adminSave({ 'clinicPlan.earnDownPercent': '101' }, 'a1'))).toBe('ADM_RULE_INVALID');
    expect(await codeOf(practiceRule.adminSave({ 'nope.key': 'true' }, 'a1'))).toBe('ADM_RULE_INVALID');
    expect(database.transaction).not.toHaveBeenCalled();
  });
});
