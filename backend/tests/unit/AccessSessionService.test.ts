import AccessSessionService, { supportLabel } from '../../src/services/AccessSessionService';

jest.mock('../../src/utils/database');

const act = { adminId: 'a', sessionId: 's', mode: 'act' as const, adminName: 'Asha' };
const view = { ...act, mode: 'view' as const };
const deny = (actor: any, role: string, m: string, p: string, body: any = {}) => AccessSessionService.denial(actor, role, m, p, body);

describe('AccessSessionService.denial (what an admin session may not do)', () => {
  it('view as is read-only: any write is refused, reads pass', () => {
    expect(deny(view, 'farmer', 'GET', '/api/v1/animals')).toBeNull();
    expect(deny(view, 'farmer', 'POST', '/api/v1/animals')).toEqual({ code: 'AU_VIEW_ONLY', status: 403 });
    expect(deny(view, 'farmer', 'DELETE', '/api/v1/animals/1')).toEqual({ code: 'AU_VIEW_ONLY', status: 403 });
  });

  it('a session may always be asked who is acting and ended', () => {
    expect(deny(view, 'farmer', 'POST', '/api/v1/access/end')).toBeNull();
    expect(deny(act, 'farmer', 'GET', '/api/v1/access/session')).toBeNull();
  });

  it('no admin route and no new session from inside a session', () => {
    expect(deny(act, 'farmer', 'GET', '/api/v1/admin/users')).toMatchObject({ code: 'AU_ACT_AS_DENIED' });
    expect(deny(act, 'farmer', 'POST', '/api/v1/admin/access/start')).toMatchObject({ code: 'AU_ACT_AS_DENIED' });
    expect(deny(view, 'farmer', 'GET', '/api/v1/admin/users')).toMatchObject({ code: 'AU_ACT_AS_DENIED' });
  });

  it('act as never touches passwords, sessions, identity, consent or closing the account', () => {
    for (const p of ['/auth/reset-password', '/auth/forgot-password', '/auth/logout-all', '/auth/account/close', '/role-change-requests', '/vet-hospitals/invites/accept', '/patient-consent']) {
      expect(deny(act, 'farmer', 'POST', `/api/v1${p}`)).toMatchObject({ code: 'AU_ACT_AS_DENIED' });
    }
    expect(deny(act, 'farmer', 'PUT', '/api/v1/auth/profile', { phone: '9' })).toMatchObject({ code: 'AU_ACT_AS_DENIED' });
    expect(deny(act, 'farmer', 'PUT', '/api/v1/auth/profile', { village: 'Aluva' })).toBeNull();
    // the profile form sends the unchanged number with every save
    const same = { phone: '9876543210', email: 'a@b.c' };
    expect(AccessSessionService.denial(act, 'farmer', 'PUT', '/api/v1/auth/profile', { firstName: 'A', phone: '9876543210' }, same)).toBeNull();
    expect(AccessSessionService.denial(act, 'farmer', 'PUT', '/api/v1/auth/profile', { phone: '9000000000' }, same)).toMatchObject({ code: 'AU_ACT_AS_DENIED' });
    expect(AccessSessionService.denial(act, 'farmer', 'PUT', '/api/v1/auth/profile', { phone: '' }, same)).toMatchObject({ code: 'AU_ACT_AS_DENIED' });
  });

  it('act as never touches money', () => {
    for (const p of ['/payments/checkout/1', '/wallet/withdrawals', '/withdrawals/request', '/refunds/1', '/doctor/earnings/x', '/invoices/1']) {
      expect(deny(act, 'veterinarian', 'POST', `/api/v1${p}`)).toMatchObject({ code: 'AU_ACT_AS_DENIED' });
    }
  });

  it('act as a vet cannot write prescriptions, records, certificates or consultations; a farmer can add records', () => {
    for (const p of ['/prescriptions', '/medical-records/1', '/certificates', '/consultations/1']) {
      expect(deny(act, 'veterinarian', 'POST', `/api/v1${p}`)).toMatchObject({ code: 'AU_ACT_AS_DENIED' });
    }
    expect(deny(act, 'farmer', 'POST', '/api/v1/farm-records')).toBeNull();
    expect(deny(act, 'farmer', 'POST', '/api/v1/animals')).toBeNull();
    expect(deny(act, 'veterinarian', 'GET', '/api/v1/prescriptions')).toBeNull();
  });

  it('what a person reads about the admin is first name only', () => {
    expect(supportLabel('Asha')).toBe('Platform support (Asha)');
    expect(supportLabel(null)).toBe('Platform support');
  });
});
