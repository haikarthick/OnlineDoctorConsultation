import { businessInstant, calendarDay, setBusinessTimeZone } from '../../src/utils/businessDate';

// Launch audit L10: an appointment's wall-clock time is read in the business time zone, whatever the server's clock.
describe('businessInstant', () => {
  afterEach(() => setBusinessTimeZone('Asia/Kolkata'));
  it('10:00 on a day in India is 04:30 UTC', () => {
    setBusinessTimeZone('Asia/Kolkata');
    expect(businessInstant('2026-12-29', '10:00').toISOString()).toBe('2026-12-29T04:30:00.000Z');
    expect(businessInstant('2026-12-29', '00:15').toISOString()).toBe('2026-12-28T18:45:00.000Z');
  });
  it('follows the zone set in Admin, including summer time', () => {
    setBusinessTimeZone('UTC');
    expect(businessInstant('2026-12-29', '10:00').toISOString()).toBe('2026-12-29T10:00:00.000Z');
    setBusinessTimeZone('Europe/London');
    expect(businessInstant('2026-07-01', '10:00').toISOString()).toBe('2026-07-01T09:00:00.000Z');
  });
  it('reads a Postgres DATE by its own calendar day and tolerates seconds in the time', () => {
    expect(calendarDay(new Date(2026, 11, 29))).toBe('2026-12-29');
    expect(calendarDay('2026-12-29T00:00:00.000Z')).toBe('2026-12-29');
    expect(businessInstant(new Date(2026, 11, 29), '10:00:00').toISOString()).toBe('2026-12-29T04:30:00.000Z');
  });
});
