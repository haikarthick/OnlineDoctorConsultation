import database from '../../src/utils/database';
import storage from '../../src/utils/storage';
import uploadedFileService from '../../src/services/UploadedFileService';

jest.mock('../../src/utils/database');
jest.mock('../../src/utils/storage', () => ({
  __esModule: true,
  default: { delete: jest.fn() },
  extractStorageKeyFromUrl: jest.fn(),
}));

/**
 * ORPH-243: a file nobody ever attached is removed after 30 days; a file any saved record still shows is never removed;
 * a failed delete leaves the file (and its owner record) for the next run.
 */
describe('UploadedFileService.sweepUnattached', () => {
  const query = database.query as jest.Mock;
  beforeEach(() => { jest.resetAllMocks(); });

  /** old files listed by the first query; then per file: isInUse (one query), and destroy's DELETE */
  const arrange = (files: Array<{ key: string; used: boolean }>) => {
    query.mockImplementation(async (sql: string, params: unknown[]) => {
      if (/FROM uploaded_files WHERE created_at/.test(sql)) return { rows: files.map(f => ({ storage_key: f.key })) };
      if (/SELECT \(/.test(sql)) return { rows: [{ used: files.find(f => f.key === params[0])?.used === true }] };
      return { rows: [] };
    });
  };

  it('removes only the old files that no record shows', async () => {
    arrange([{ key: 'a.jpg', used: false }, { key: 'b.jpg', used: true }, { key: 'c.jpg', used: false }]);
    (storage.delete as jest.Mock).mockResolvedValue(true);
    const r = await uploadedFileService.sweepUnattached(30, 200);
    expect(r).toEqual({ checked: 3, removed: 2 });
    expect((storage.delete as jest.Mock).mock.calls.map(c => c[0]).sort()).toEqual(['a.jpg', 'c.jpg']);
    expect(query.mock.calls.some(c => /DELETE FROM uploaded_files/.test(c[0]) && c[1][0] === 'b.jpg')).toBe(false);
  });

  it('asks only for files older than the given number of days', async () => {
    arrange([]);
    await uploadedFileService.sweepUnattached(30, 200);
    const first = query.mock.calls[0];
    expect(first[0]).toMatch(/created_at < NOW\(\) - \(\$1::int \* INTERVAL '1 day'\)/);
    expect(first[1]).toEqual([30, 200]);
  });

  it('keeps a file whose delete fails, and carries on with the others', async () => {
    arrange([{ key: 'x.jpg', used: false }, { key: 'y.jpg', used: false }]);
    (storage.delete as jest.Mock).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const r = await uploadedFileService.sweepUnattached();
    expect(r).toEqual({ checked: 2, removed: 1 });
    expect(query.mock.calls.some(c => /DELETE FROM uploaded_files/.test(c[0]) && c[1][0] === 'x.jpg')).toBe(false);
  });

  it('never throws when the database is down', async () => {
    query.mockRejectedValue(new Error('connection lost'));
    await expect(uploadedFileService.sweepUnattached()).resolves.toEqual({ checked: 0, removed: 0 });
  });
});
