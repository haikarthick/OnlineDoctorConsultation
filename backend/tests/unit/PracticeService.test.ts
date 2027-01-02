/** VPR-020 / 038: one own practice per vet, only while the switch is on, never for a network or non-vet account. */
jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn() } }));

import database from '../../src/utils/database';
import PracticeService from '../../src/services/PracticeService';

const query = database.query as jest.Mock;
const rows = (...r: any[]) => ({ rows: r });
const vet = { firstName: 'Meena', lastName: '', networked: false };

describe('own practice', () => {
  beforeEach(() => query.mockReset());

  it('does nothing while the switch is off', async () => {
    query.mockResolvedValueOnce(rows({ value: 'false' }));
    await expect(PracticeService.ensureOwn('v')).resolves.toBeNull();
    expect(query).toHaveBeenCalledTimes(1);
  });

  it.each([['a network vet', rows({ ...vet, networked: true })], ['an account that is not a vet', rows()]])('leaves %s alone', async (_n, who) => {
    query.mockResolvedValueOnce(rows({ value: 'true' })).mockResolvedValueOnce(who);
    await expect(PracticeService.ensureOwn('v')).resolves.toBeNull();
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('keeps the clinic the vet already has', async () => {
    query.mockResolvedValueOnce(rows({ value: 'true' })).mockResolvedValueOnce(rows(vet)).mockResolvedValueOnce(rows({ id: 'h1' }));
    await expect(PracticeService.ensureOwn('v')).resolves.toEqual({ id: 'h1' });
    expect(query).toHaveBeenCalledTimes(3);
  });

  it('makes a solo clinic with the vet as its owner', async () => {
    query.mockResolvedValueOnce(rows({ value: 'true' })).mockResolvedValueOnce(rows(vet)).mockResolvedValueOnce(rows())
      .mockResolvedValueOnce(rows()).mockResolvedValueOnce(rows({ id: 'h2' })).mockResolvedValueOnce(rows());
    await expect(PracticeService.ensureOwn('v')).resolves.toEqual({ id: 'h2' });
    expect(query.mock.calls[3][1][1]).toBe('Dr Meena');
    expect(query.mock.calls[5][0]).toMatch(/INSERT INTO hospital_doctors/);
  });
});
