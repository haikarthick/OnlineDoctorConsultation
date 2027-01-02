/** VPR-118: a clinic changes hands - who may take it, the admin wait, the one owner change, and what is refused in words. */
jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn(), transaction: jest.fn() } }));
jest.mock('../../src/services/NotificationService', () => ({ __esModule: true, default: { createNotification: jest.fn().mockResolvedValue({}) } }));
jest.mock('../../src/services/PracticeRules', () => ({ __esModule: true, practiceRule: { bool: jest.fn() } }));
jest.mock('../../src/services/PracticeLifecycleService', () => ({ __esModule: true, default: { handOver: jest.fn().mockResolvedValue(0) } }));
jest.mock('../../src/services/ClinicTeamService', () => ({ __esModule: true, default: { syncRole: jest.fn().mockResolvedValue(undefined) } }));

import database from '../../src/utils/database';
import NotificationService from '../../src/services/NotificationService';
import { practiceRule } from '../../src/services/PracticeRules';
import PracticeLifecycleService from '../../src/services/PracticeLifecycleService';
import ClinicSaleService from '../../src/services/ClinicSaleService';

const query = database.query as jest.Mock;
const transaction = database.transaction as jest.Mock;
const rule = practiceRule.bool as jest.Mock;
const notify = NotificationService.createNotification as jest.Mock;
const codeOf = async (p: Promise<unknown>) => { try { await p; return 'none'; } catch (e: any) { return e.errorCode; } };

const H = '11111111-1111-4111-8111-111111111111';
const T = '22222222-2222-4222-8222-222222222222';
const open = { id: T, hospital_id: H, from_user_id: 'seller', to_user_id: null, status: 'open', name: 'Paws Clinic', city: 'Mysuru', from_first_name: 'Asha' };

/** A database where the code opens one sale, and the buyer is described by `buyer`. */
function world(buyer: { verified?: boolean; networked?: boolean; busy?: boolean }, more: (sql: string, params: any[]) => any = () => undefined) {
  const seen: string[] = [];
  const run = async (sql: string, params: any[] = []) => {
    seen.push(sql);
    const custom = more(sql, params);
    if (custom) return custom;
    if (/COUNT\(\*\)::int AS n FROM audit_logs/.test(sql)) return { rows: [{ n: 1 }] };
    if (/FROM clinic_transfers t JOIN vet_hospitals h/.test(sql)) return { rows: [open] };
    if (/AS networked/.test(sql)) return { rows: [{ verified: true, networked: false, busy: false, ...buyer }] };
    if (/SELECT h.name, concat_ws/.test(sql)) return { rows: [{ name: 'Paws Clinic', owner: 'Ravi Kumar' }] };
    if (/SELECT id FROM users WHERE role = 'admin'/.test(sql)) return { rows: [{ id: 'admin1' }] };
    return { rows: [] };
  };
  query.mockImplementation(run);
  transaction.mockImplementation(async (cb: any) => cb({ query: run }));
  return seen;
}

describe('clinic sale', () => {
  beforeEach(() => { query.mockReset(); transaction.mockReset(); notify.mockClear(); rule.mockReset(); (PracticeLifecycleService.handOver as jest.Mock).mockClear(); });

  it('only a checked vet outside any network, with no busy clinic of their own, may take a clinic; the seller is told it is already theirs', async () => {
    world({});
    expect(await codeOf(ClinicSaleService.preview('ABCD-2345', 'seller', ['veterinarian']))).toBe('DESK_SALE_SELF');
    expect(await codeOf(ClinicSaleService.preview('ABCD2345', 'b1', ['pet_owner']))).toBe('DESK_SALE_BUYER_ROLE');
    world({ verified: false });
    expect(await codeOf(ClinicSaleService.preview('ABCD2345', 'b1', ['veterinarian']))).toBe('DESK_SALE_BUYER_UNVERIFIED');
    world({ networked: true });
    expect(await codeOf(ClinicSaleService.preview('ABCD2345', 'b1', ['veterinarian']))).toBe('DESK_SALE_BUYER_NETWORK');
    world({ busy: true });
    expect(await codeOf(ClinicSaleService.preview('ABCD2345', 'b1', ['veterinarian']))).toBe('DESK_SALE_BUYER_HAS_CLINIC');
  });

  it('the preview shows only the clinic, its town and the seller\'s first name', async () => {
    world({}); rule.mockResolvedValue(true);
    const p = await ClinicSaleService.preview('abcd2345', 'b1', ['veterinarian']);
    expect(p).toEqual(expect.objectContaining({ clinic: 'Paws Clinic', city: 'Mysuru', fromName: 'Asha', adminApproval: true }));
    expect(Object.keys(p)).not.toContain('from_user_id');
  });

  it('a short code is refused in words without looking for a sale', async () => {
    const seen = world({});
    expect(await codeOf(ClinicSaleService.preview('ABC', 'b1', ['veterinarian']))).toBe('DESK_SALE_CODE_INVALID');
    expect(seen.some(s => /FROM clinic_transfers t JOIN/.test(s))).toBe(false);
  });

  it('with admin approval on (the default), accepting waits: nothing changes hands and an admin is told', async () => {
    const seen = world({}); rule.mockResolvedValue(true);
    const r = await ClinicSaleService.accept('ABCD2345', 'b1', ['veterinarian']);
    expect(r).toEqual({ waiting: true, clinic: 'Paws Clinic' });
    expect(seen.some(s => /UPDATE clinic_transfers SET to_user_id/.test(s))).toBe(true);
    expect(seen.some(s => /UPDATE vet_hospitals SET owner_id/.test(s))).toBe(false);
    expect(notify.mock.calls.map(c => c[0])).toEqual(expect.arrayContaining(['seller', 'b1', 'admin1']));
  });

  it('with admin approval off, the clinic is the buyer\'s at once: the empty own practice retires first, then the owner moves, the seller leaves the team, and it is logged', async () => {
    rule.mockResolvedValue(false);
    const seen = world({}, (sql) => {
      if (/FROM clinic_transfers WHERE id = \$1 FOR UPDATE/.test(sql)) return { rows: [{ ...open, to_user_id: 'b1', status: 'open' }] };
      if (/FROM vet_hospitals h WHERE h.id = \$1 AND .* FOR UPDATE/s.test(sql)) return { rows: [{ id: H, name: 'Paws Clinic', owner_id: 'seller', closed_at: null }] };
      if (/SELECT id, role FROM users/.test(sql)) return { rows: [{ id: 'b1', role: 'veterinarian' }] };
      if (/UPDATE vet_hospitals h SET is_active = false/.test(sql)) return { rows: [{ id: 'old-own' }] };
      return undefined;
    });
    const r = await ClinicSaleService.accept('ABCD2345', 'b1', ['veterinarian']);
    expect(r).toEqual(expect.objectContaining({ waiting: false, hospitalId: H }));
    const at = (re: RegExp) => seen.findIndex(s => re.test(s));
    expect(at(/UPDATE vet_hospitals h SET is_active = false/)).toBeGreaterThan(-1);
    expect(at(/UPDATE vet_hospitals h SET is_active = false/)).toBeLessThan(at(/UPDATE vet_hospitals SET owner_id/));
    expect(at(/UPDATE hospital_doctors SET is_active = false/)).toBeGreaterThan(at(/UPDATE vet_hospitals SET owner_id/));
    expect(at(/'clinic_owner_changed'/)).toBeGreaterThan(-1);
    expect(PracticeLifecycleService.handOver).toHaveBeenCalledWith(H, 'seller');
    const codes = notify.mock.calls.map(c => c[5]?.i18n?.title?.code);
    expect(codes).toEqual(expect.arrayContaining(['NOTIF_CLINIC_SALE_SOLD_TITLE', 'NOTIF_CLINIC_SALE_BOUGHT_TITLE']));
  });

  it('if the clinic changed owner since the code was made, nothing is handed over', async () => {
    rule.mockResolvedValue(false);
    const seen = world({}, (sql) => {
      if (/FROM clinic_transfers WHERE id = \$1 FOR UPDATE/.test(sql)) return { rows: [{ ...open, to_user_id: 'b1' }] };
      if (/FROM vet_hospitals h WHERE h.id = \$1 AND .* FOR UPDATE/s.test(sql)) return { rows: [{ id: H, name: 'Paws Clinic', owner_id: 'someone-else', closed_at: null }] };
      return undefined;
    });
    expect(await codeOf(ClinicSaleService.accept('ABCD2345', 'b1', ['veterinarian']))).toBe('DESK_SALE_CHANGED');
    expect(seen.some(s => /UPDATE vet_hospitals SET owner_id/.test(s))).toBe(false);
  });

  it('an admin refusal needs a reason, and a sale no longer waiting is refused in words', async () => {
    world({});
    expect(await codeOf(ClinicSaleService.adminDecide(T, 'admin1', false, 'no'))).toBe('ADM_REASON_SHORT');
    query.mockResolvedValue({ rows: [{ id: T, status: 'done' }] });
    expect(await codeOf(ClinicSaleService.adminDecide(T, 'admin1', true, ''))).toBe('DESK_SALE_NONE');
    expect(await codeOf(ClinicSaleService.adminDecide('not-an-id', 'admin1', true, ''))).toBe('DESK_SALE_NONE');
  });

  it('a closed clinic cannot be handed over, and only its owner can start it', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: H, name: 'Paws Clinic', closed_at: new Date() }] });
    expect(await codeOf(ClinicSaleService.start(H, 'seller'))).toBe('DESK_SALE_CLOSED');
    query.mockResolvedValueOnce({ rows: [] });
    expect(await codeOf(ClinicSaleService.start(H, 'stranger'))).toBe('DESK_OWNER_ONLY');
  });
});
