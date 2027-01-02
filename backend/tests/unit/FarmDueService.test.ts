import database from '../../src/utils/database';
import FarmDueService from '../../src/services/FarmDueService';
import FarmRecordService from '../../src/services/FarmRecordService';
import WithdrawalService from '../../src/services/withdrawal/WithdrawalService';
import { NotFoundError } from '../../src/utils/errors';

jest.mock('../../src/utils/database');
jest.mock('../../src/services/FarmRecordService');
jest.mock('../../src/services/withdrawal/WithdrawalService');

const query = database.query as jest.Mock;
const access = FarmRecordService.assertFarmAccess as jest.Mock;
const caller = { userId: 'u1', role: 'farmer' };

beforeEach(() => { jest.resetAllMocks(); access.mockResolvedValue(undefined); });

describe('FarmDueService.list', () => {
  it('checks the caller belongs to the farm before reading anything', async () => {
    access.mockRejectedValue(new NotFoundError('Farm not found'));
    await expect(FarmDueService.list('e1', caller)).rejects.toBeInstanceOf(NotFoundError);
    expect(query).not.toHaveBeenCalled();
  });

  it('merges births, vaccinations and withdrawals, overdue first then soonest', async () => {
    query
      .mockResolvedValueOnce({ rows: [{ id: 'a1', name: 'Lakshmi', due: '2026-11-20', in_days: '4' }] })
      // pregnancy check after the latest mating, then drying off before the next birth (migration 157)
      .mockResolvedValueOnce({ rows: [{ id: 'a4', name: 'Kaveri', due: '2026-11-15', in_days: '-1' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'a5', name: 'Ganga', due: '2026-11-19', in_days: '3' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'a2', name: 'Bessie', vaccine_name: 'FMD', due: '2026-11-10', in_days: '-6' }] })
      // a plan's first dose with nothing recorded yet
      .mockResolvedValueOnce({ rows: [{ id: 'a3', name: 'Gauri', vaccine_name: 'Anthrax', due: '2026-11-26', in_days: '10' }] });
    // withdrawal ends come from the one withdrawal service
    (WithdrawalService.listForFarm as jest.Mock).mockResolvedValue([{ animalId: null, groupId: 'g1', name: 'Dairy herd', what: 'milk', until: '2026-11-17', inDays: 1, medicine: 'Product A', source: 'prescription' }]);
    const items = await FarmDueService.list('e1', caller);
    expect(items.map(i => [i.kind, i.name, i.inDays])).toEqual([
      ['vaccination_due', 'Bessie', -6], ['pregnancy_check_due', 'Kaveri', -1], ['withdrawal_ending', 'Dairy herd', 1], ['dry_off_due', 'Ganga', 3], ['birth_expected', 'Lakshmi', 4],
      ['vaccination_due', 'Gauri', 10],
    ]);
    expect(items[0]).toMatchObject({ detail: 'FMD', animalId: 'a2' });
    expect(items[2]).toMatchObject({ groupId: 'g1', detail: 'milk', animalId: null });
  });

  it('every query is scoped to the farm and only reads dates that were recorded', async () => {
    query.mockResolvedValue({ rows: [] });
    (WithdrawalService.listForFarm as jest.Mock).mockResolvedValue([]);
    await FarmDueService.list('e1', caller);
    expect(query).toHaveBeenCalledTimes(5);
    expect(WithdrawalService.listForFarm).toHaveBeenCalledWith('e1', expect.any(Object));
    for (const [sql, params] of query.mock.calls) {
      expect(params[0]).toBe('e1');
      expect(sql).toMatch(/enterprise_id = \$1|= \$1/);
    }
  });
});

describe('FarmDueService: pregnancy check and dry-off reminders (TEC-07, migration 157)', () => {
  it('count days only from master data per species, skip a species set to 0, and only for what was recorded', async () => {
    query.mockResolvedValue({ rows: [] });
    (WithdrawalService.listForFarm as jest.Mock).mockResolvedValue([]);
    await FarmDueService.listForFarm('e1');
    const sqls = query.mock.calls.map(c => String(c[0]));
    const check = sqls.find(q => q.includes('pregnancy_check_days'))!;
    const dry = sqls.find(q => q.includes('dry_off_days'))!;
    // the per-species value, 0 = off; never a species name in the query
    expect(check).toMatch(/ms\.pregnancy_check_days > 0/);
    expect(dry).toMatch(/ms\.dry_off_days > 0 AND ms\.produces_milk = true/);
    expect(check + dry).not.toMatch(/'Cattle'|'Buffalo'|'Goat'/);
    // the latest mating only, still open and not checked
    expect(check).toMatch(/ORDER BY b\.breeding_date DESC/);
    expect(check).toMatch(/br\.status = 'bred' AND br\.pregnancy_check_date IS NULL/);
    // a confirmed pregnancy of an animal already in milk, not dried off since her last birth, birth still ahead
    expect(dry).toMatch(/breeding_status = 'pregnant'/);
    expect(dry).toMatch(/last_birth_date IS NOT NULL OR COALESCE\(a\.parity, 0\) > 0/);
    expect(dry).toMatch(/a\.expected_due_date > app_today\(\)/);
  });
});
