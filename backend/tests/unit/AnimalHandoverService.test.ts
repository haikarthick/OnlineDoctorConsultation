/** VPR-056 / 241: handing an animal to a new owner - the refusals, and the one owner change. */
jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn(), transaction: jest.fn() } }));
jest.mock('../../src/services/NotificationService', () => ({ __esModule: true, default: { createNotification: jest.fn().mockResolvedValue({}) } }));

import database from '../../src/utils/database';
import AnimalHandoverService, { handoverBlocker, changeOwner, normaliseCode } from '../../src/services/AnimalHandoverService';

const query = database.query as jest.Mock;
const codeOf = async (p: Promise<unknown>) => { try { await p; return 'none'; } catch (e: any) { return e.errorCode; } };

describe('animal handover', () => {
  beforeEach(() => query.mockReset());

  it('a second handover while one waits is refused in words, never as a database error (two taps racing included)', async () => {
    query.mockImplementation(async (sql: string) => {
      if (/SELECT owner_id FROM animals/.test(sql)) return { rows: [{ owner_id: 'u1' }] };
      if (/SELECT status, is_active, enterprise_id/.test(sql)) return { rows: [{ status: 'active', is_active: true, enterprise_id: null, group_id: null }] };
      if (/AS booked/.test(sql)) return { rows: [{ booked: false, admitted: false, listed: false, grooming: false, network: false }] };
      if (/INSERT INTO animal_handovers/.test(sql)) {
        expect(sql).toMatch(/ON CONFLICT DO NOTHING/);
        return { rows: [] };
      }
      return { rows: [] };
    });
    expect(await codeOf(AnimalHandoverService.start('a1', 'u1'))).toBe('AN_TRANSFER_OPEN');
  });

  it('reads a code however it was typed', () => {
    expect(normaliseCode(' abcd-2345 ')).toBe('ABCD2345');
    expect(normaliseCode(null)).toBe('');
  });

  it('a farm animal is never handed over here: the farm records the sale', async () => {
    query.mockResolvedValueOnce({ rows: [{ status: 'active', is_active: true, enterprise_id: 'e1', group_id: null }] });
    expect((await handoverBlocker(database as any, 'a1'))?.errorCode).toBe('AN_TRANSFER_FARM');
  });

  it('an open appointment blocks it, before anything else that is open', async () => {
    query.mockResolvedValueOnce({ rows: [{ status: 'active', is_active: true, enterprise_id: null, group_id: null }] })
      .mockResolvedValueOnce({ rows: [{ booked: true, admitted: true, listed: false, grooming: false, network: false }] });
    expect((await handoverBlocker(database as any, 'a1'))?.errorCode).toBe('AN_TRANSFER_OPEN_BOOKING');
  });

  it('a short code is refused without looking anything up, and counts as a try', async () => {
    query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ n: 1 }] });
    expect(await codeOf(AnimalHandoverService.preview('AB12', 'u2', ['pet_owner']))).toBe('AN_CODE_INVALID');
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('the giver cannot receive their own animal, and a staff account cannot keep one', async () => {
    const open = { id: 'h1', animal_id: 'a1', from_user_id: 'u1', expires_at: '2099-01-01', name: 'Moti', species: 'Dog', breed: null, from_first_name: 'Ravi' };
    query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ n: 1 }] }).mockResolvedValueOnce({ rows: [open] });
    expect(await codeOf(AnimalHandoverService.preview('ABCD2345', 'u1', ['pet_owner']))).toBe('AN_CODE_SELF');
    query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ n: 1 }] }).mockResolvedValueOnce({ rows: [open] });
    expect(await codeOf(AnimalHandoverService.preview('ABCD2345', 'u3', ['hospital_staff']))).toBe('AN_CODE_ROLE');
    query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ n: 1 }] }).mockResolvedValueOnce({ rows: [open] });
    const seen = await AnimalHandoverService.preview('ABCD2345', 'u3', ['farmer']);
    expect(seen).toEqual({ name: 'Moti', species: 'Dog', breed: null, fromName: 'Ravi', expiresAt: '2099-01-01' });
  });

  it('the owner change moves only the previous owner\'s animal off a farm, and writes the audit line', async () => {
    const client = { query: jest.fn().mockResolvedValueOnce({ rows: [] }) };
    expect(await changeOwner(client, { animalId: 'a1', fromId: 'u1', toId: 'u2', via: 'marketplace', actorId: 'u2' })).toBe(false);
    expect(client.query).toHaveBeenCalledTimes(1);
    const c2 = { query: jest.fn().mockResolvedValue({ rows: [{ insurance_provider: 'X' }] }) };
    expect(await changeOwner(c2, { animalId: 'a1', fromId: 'u1', toId: 'u2', via: 'handover', actorId: 'u2' })).toBe(true);
    const sqls = c2.query.mock.calls.map((c: any[]) => c[0]);
    expect(sqls[0]).toMatch(/enterprise_id IS NULL AND group_id IS NULL FOR UPDATE/);
    expect(sqls[1]).toMatch(/owner_since = NOW\(\), insurance_provider = NULL/);
    expect(sqls.some((q: string) => /former_owner/.test(q))).toBe(true);
    expect(sqls.some((q: string) => /animal_owner_changed/.test(q))).toBe(true);
  });

  it('VPR-245: the previous owner\'s sharing ends at the change, and an active network enrolment refuses it', async () => {
    const c = { query: jest.fn().mockResolvedValue({ rows: [{}] }) };
    await changeOwner(c, { animalId: 'a1', fromId: 'u1', toId: 'u2', via: 'handover', actorId: 'u2' });
    const consent = c.query.mock.calls.find((x: any[]) => /UPDATE patient_data_consent/.test(x[0]));
    expect(consent?.[0]).toMatch(/is_active = false, revoked_at = NOW\(\)/);
    expect(consent?.[0]).toMatch(/owner_id = \$2/);
    expect(consent?.[1]).toEqual(['a1', 'u1']);
    const db = { query: jest.fn()
      .mockResolvedValueOnce({ rows: [{ status: 'active', is_active: true, enterprise_id: null, group_id: null }] })
      .mockResolvedValueOnce({ rows: [{ booked: false, admitted: false, listed: false, grooming: false, network: true }] }) };
    expect((await handoverBlocker(db, 'a1', { forDeal: true }))?.errorCode).toBe('AN_TRANSFER_NETWORK');
  });
});
