/** VPR-026: a practice reads only what it wrote, and no owner details leave with it. */
jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn() } }));

import database from '../../src/utils/database';
import PracticeRecordsService from '../../src/services/PracticeRecordsService';

const query = database.query as jest.Mock;

describe('past patients', () => {
  beforeEach(() => query.mockReset());

  it('filters every list and every record on the practice', async () => {
    query.mockResolvedValue({ rows: [{ kind: 'record', total: 1, id: 'a' }] });
    await PracticeRecordsService.patients('p', '', 1);
    await PracticeRecordsService.records('p', 'a');
    for (const [sql, params] of query.mock.calls) {
      expect(sql).toMatch(/practice_id = \$1/);
      expect(params[0]).toBe('p');
      expect(sql).not.toMatch(/owner|phone|email/i);
    }
  });

  it('says so when the clinic never wrote anything for that animal', async () => {
    query.mockResolvedValue({ rows: [] });
    await expect(PracticeRecordsService.records('p', 'a')).rejects.toThrow(/Past patient/);
  });
});
