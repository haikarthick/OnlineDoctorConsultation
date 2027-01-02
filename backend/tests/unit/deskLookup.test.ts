/** VPR-040 / VPR-044: only one exact identifier finds anything, and a clinic's searches are limited. */
jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn() } }));

import database from '../../src/utils/database';
import DeskLookupService, { exactIdentifier, deskTicket, readTicket, SEARCHES_PER_HOUR } from '../../src/services/DeskLookupService';

const query = database.query as jest.Mock;

describe('desk search', () => {
  beforeEach(() => query.mockReset());

  it('takes the owner name together with the village, both in full', () => {
    expect(exactIdentifier('Ganga  Devi, Rampur ').values).toEqual(['ganga devi', 'rampur']);
  });

  it.each(['Ganga', 'Ganga,', ', Rampur', 'a, b, c', '98765', 'Dog'])('refuses %p', typed => {
    expect(() => exactIdentifier(typed)).toThrow(/name alone does not search/);
  });

  it('stops a clinic over the hourly limit before looking for anything', async () => {
    query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ n: SEARCHES_PER_HOUR + 1 }] });
    await expect(DeskLookupService.lookup('h', 'u', '9876543210')).rejects.toThrow(/searched many times/);
    expect(query).toHaveBeenCalledTimes(2);
  });
});

describe('desk ticket', () => {
  it('does not show the animal id, and a changed ticket is refused', () => {
    const t = deskTicket('h', 'u', 'animal-1');
    expect(Buffer.from(t, 'base64url').toString()).not.toContain('animal-1');
    expect(readTicket(t, 'h', 'u')).toBe('animal-1');
    expect(() => readTicket(`${t}x`.slice(1), 'h', 'u')).toThrow(/expired/);
    expect(() => readTicket(t, 'other', 'u')).toThrow(/expired/);
  });
});
