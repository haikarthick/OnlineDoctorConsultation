import database from '../../src/utils/database';
import FarmDueNotifier, { summarise } from '../../src/services/FarmDueNotifier';
import FarmDueService from '../../src/services/FarmDueService';
import NotificationService from '../../src/services/NotificationService';
import { isFarmRecordsEnabled } from '../../src/services/farmRecords/FarmRecordsConfig';
import WithdrawalService from '../../src/services/withdrawal/WithdrawalService';

jest.mock('../../src/utils/database');
jest.mock('../../src/services/FarmDueService');
jest.mock('../../src/services/NotificationService');
jest.mock('../../src/services/farmRecords/FarmRecordsConfig');
jest.mock('../../src/services/withdrawal/WithdrawalService');

const query = database.query as jest.Mock;
const listForFarm = FarmDueService.listForFarm as jest.Mock;
const create = NotificationService.createNotification as jest.Mock;
const enabled = isFarmRecordsEnabled as jest.Mock;

const item = (over: Record<string, unknown>) => ({ kind: 'birth_expected', date: '2026-11-18', inDays: 2, animalId: 'a', groupId: null, name: 'Lakshmi', detail: null, ...over });

beforeEach(() => { jest.resetAllMocks(); enabled.mockResolvedValue(true); });

describe('summarise', () => {
  it('says what is coming, when, in plain words', () => {
    const s = summarise([item({}), item({ kind: 'vaccination_due', inDays: -2, name: 'Bessie', detail: 'FMD' }), item({ kind: 'withdrawal_ending', inDays: 0, name: 'Herd', detail: 'milk' })] as any);
    expect(s.title).toBe('3 things coming up on your farm');
    expect(s.message).toContain('Lakshmi: birth expected (in 2 days)');
    expect(s.message).toContain('Bessie: FMD due (2 days overdue)');
    expect(s.message).toContain('Herd: milk withdrawal ends (today)');
  });
  it('names a pregnancy check and a dry-off in plain words (TEC-07)', () => {
    const s = summarise([item({ kind: 'pregnancy_check_due', inDays: 0, name: 'Kaveri' }), item({ kind: 'dry_off_due', inDays: 1, name: 'Ganga' })] as any);
    expect(s.message).toContain('Kaveri: pregnancy check due (today)');
    expect(s.message).toContain('Ganga: time to dry off before the birth (tomorrow)');
  });
  it('one item has a singular title; a long list is cut with a count', () => {
    expect(summarise([item({})] as any).title).toBe('Coming up on your farm');
    expect(summarise(Array.from({ length: 10 }, () => item({})) as any).message).toContain('and 2 more');
  });
});

describe('FarmDueNotifier', () => {
  it('does nothing while the module is switched off', async () => {
    enabled.mockResolvedValue(false);
    expect(await FarmDueNotifier.run()).toBe(0);
    expect(query).not.toHaveBeenCalled();
  });

  it('tells the owner and managers once, and only about urgent items', async () => {
    listForFarm.mockResolvedValue([item({ inDays: 2 }), item({ name: 'Far', inDays: 10 })]);
    query.mockImplementation(async (sql: string) => {
      if (/SELECT id, name FROM enterprises/.test(sql)) return { rows: [{ id: 'e1', name: 'Green Pastures' }] };
      if (/enterprise_members em/.test(sql)) return { rows: [{ user_id: 'owner' }, { user_id: 'mgr' }] };
      return { rows: [] }; // nothing sent yet today
    });
    expect(await FarmDueNotifier.run()).toBe(2);
    expect(create).toHaveBeenCalledTimes(2);
    const [, , title, message, channel, meta] = create.mock.calls[0];
    expect(title).toContain('Green Pastures');
    expect(message).toContain('Lakshmi');
    expect(message).not.toContain('Far');
    expect(channel).toBe('in_app');
    expect(meta.dedupeKey).toMatch(/^farm-due:e1:\d{4}-\d{2}-\d{2}$/);
  });

  it('never sends twice in a day to the same person', async () => {
    listForFarm.mockResolvedValue([item({})]);
    query.mockImplementation(async (sql: string) => {
      if (/SELECT id, name FROM enterprises/.test(sql)) return { rows: [{ id: 'e1', name: 'F' }] };
      if (/enterprise_members em/.test(sql)) return { rows: [{ user_id: 'owner' }] };
      if (/FROM notifications/.test(sql)) return { rows: [{ '?column?': 1 }] };
      return { rows: [] };
    });
    expect(await FarmDueNotifier.run()).toBe(0);
    expect(create).not.toHaveBeenCalled();
  });

  it('a farm with nothing urgent sends nothing, and one failing farm does not stop the others', async () => {
    listForFarm.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce([]);
    query.mockImplementation(async (sql: string) => (/SELECT id, name FROM enterprises/.test(sql) ? { rows: [{ id: 'e1', name: 'A' }, { id: 'e2', name: 'B' }] } : { rows: [] }));
    expect(await FarmDueNotifier.run()).toBe(0);
    expect(listForFarm).toHaveBeenCalledTimes(2);
  });
});

describe('WDR-035 withdrawal "ends tomorrow" reminder', () => {
  const status = WithdrawalService.status as jest.Mock;
  const farm = (seen = false) => query.mockImplementation(async (sql: string) => {
    if (/SELECT id, name FROM enterprises/.test(sql)) return { rows: [{ id: 'e1', name: 'F' }] };
    if (/enterprise_members em/.test(sql)) return { rows: [{ user_id: 'owner' }, { user_id: 'mgr' }] };
    if (/FROM notifications/.test(sql)) return { rows: seen ? [{ x: 1 }] : [] };
    return { rows: [] };
  });
  const ending = item({ kind: 'withdrawal_ending', date: '2026-12-10', inDays: 1, animalId: 'a1', name: 'Lakshmi', detail: 'milk' });

  it('tells each person once that the withdrawal ends tomorrow, in a coded, translatable note', async () => {
    listForFarm.mockResolvedValue([ending]); farm(); status.mockResolvedValue({ milkUntil: '2026-12-10', meatUntil: null });
    expect(await FarmDueNotifier.run()).toBe(2);
    const meta = create.mock.calls[0][5];
    expect(meta.dedupeKey).toBe('wd-end:a1:milk:2026-12-10');
    expect(meta.i18n.body.code).toBe('NOTIF_WD_END_MILK');
  });
  it('does not repeat for the same course', async () => {
    listForFarm.mockResolvedValue([ending]); farm(true); status.mockResolvedValue({ milkUntil: '2026-12-10', meatUntil: null });
    expect(await FarmDueNotifier.run()).toBe(0);
  });
  it('says nothing when a later course keeps the animal held back', async () => {
    listForFarm.mockResolvedValue([ending]); farm(); status.mockResolvedValue({ milkUntil: '2026-12-20', meatUntil: null });
    expect(await FarmDueNotifier.run()).toBe(0);
  });
  it('the daily digest no longer carries withdrawals', async () => {
    listForFarm.mockResolvedValue([item({ kind: 'withdrawal_ending', inDays: 2, detail: 'milk' })]); farm();
    expect(await FarmDueNotifier.run()).toBe(0);
    expect(create).not.toHaveBeenCalled();
  });
});
