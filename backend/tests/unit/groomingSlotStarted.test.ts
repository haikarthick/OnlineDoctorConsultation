import { groomingSlotStarted } from '../../src/services/grooming/GroomingOrderService';
import { businessDate, businessMinutesNow } from '../../src/utils/businessDate';

jest.mock('../../src/utils/businessDate', () => ({ businessDate: jest.fn(), businessMinutesNow: jest.fn() }));

// Launch audit L11: a no-show can only be marked once the slot has started, in business (India) time.
describe('groomingSlotStarted', () => {
  beforeEach(() => { (businessDate as jest.Mock).mockReturnValue('2026-12-29'); (businessMinutesNow as jest.Mock).mockReturnValue(10 * 60); });
  it('earlier days have started, later days have not', () => {
    expect(groomingSlotStarted('2026-12-28', '18:00')).toBe(true);
    expect(groomingSlotStarted('2026-12-30', '06:00')).toBe(false);
  });
  it('today depends on the start time', () => {
    expect(groomingSlotStarted('2026-12-29', '09:30')).toBe(true);
    expect(groomingSlotStarted('2026-12-29', '10:00')).toBe(true);
    expect(groomingSlotStarted('2026-12-29', '10:30')).toBe(false);
  });
  it('reads a Postgres DATE (a Date at local midnight) by its own calendar day', () => {
    expect(groomingSlotStarted(new Date(2026, 11, 29), '11:00')).toBe(false);
    expect(groomingSlotStarted(new Date(2026, 11, 28), '11:00')).toBe(true);
  });
});
