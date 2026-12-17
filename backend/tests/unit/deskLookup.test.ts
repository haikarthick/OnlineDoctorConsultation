/** VPR-040 / VPR-044: only one exact identifier finds anything, and a clinic's searches are limited. */
jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn() } }));

import database from '../../src/utils/database';
import DeskLookupService, { exactIdentifier, SEARCHES_PER_HOUR } from '../../src/services/DeskLookupService';

const query = database.query as jest.Mock;

describe('desk search', () => {
  beforeEach(() => query.mockReset());

  it('takes the owner name together with the village, both in full', () => {
    expect(exactIdentifier('Ganga  Devi, Rampur ').values).toEqual(['ganga devi', 'rampur']);
  });

  it.each(['Ganga', 'Ganga,', ', Rampur', 'a, b, c', '98765', 'Dog'])('refuses %p', typed => {
    expect(() => exactIdentifier(typed)).toThrow(/name alone does not search/);
  });

  it('stops a clinic that has reached the hourly limit, before searching', async () => {
    query.mockResolvedValueOnce({ rows: [{ n: SEARCHES_PER_HOUR }] });
    await expect(DeskLookupService.lookup('h', 'u', '9876543210')).rejects.toThrow(/searched many times/);
    expect(query).toHaveBeenCalledTimes(1);
  });
});
