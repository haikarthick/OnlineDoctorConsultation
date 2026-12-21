import { markEnteredByAdmin } from '../../src/services/actAsStamp';
import database from '../../src/utils/database';

jest.mock('../../src/utils/database');

describe('markEnteredByAdmin (the "entered by platform support" line, VPR-201 / 225)', () => {
  beforeEach(() => jest.resetAllMocks());

  it('marks only the rows an admin entered, with the admin first name', async () => {
    (database.query as jest.Mock).mockResolvedValueOnce({ rows: [{ row_id: 'r2', first_name: 'Asha', person: 'Ravi' }] });
    const rows: any[] = [{ id: 'r1' }, { id: 'r2' }];
    await markEnteredByAdmin('medical_records', rows);
    expect(rows[0].enteredByAdmin).toBeUndefined();
    expect(rows[1]).toMatchObject({ enteredByAdmin: true, enteredBy: 'Asha', enteredFor: 'Ravi' });
    expect((database.query as jest.Mock).mock.calls[0][1]).toEqual(['medical_records', ['r1', 'r2']]);
  });

  it('does nothing for an empty list and never breaks a list when the lookup fails', async () => {
    expect(await markEnteredByAdmin('bookings', [])).toEqual([]);
    expect(database.query).not.toHaveBeenCalled();
    (database.query as jest.Mock).mockRejectedValueOnce(new Error('no table'));
    const rows: any[] = [{ id: 'x' }];
    await expect(markEnteredByAdmin('bookings', rows)).resolves.toEqual([{ id: 'x' }]);
  });
});
