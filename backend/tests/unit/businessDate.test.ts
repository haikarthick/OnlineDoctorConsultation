import { businessDate, businessDaysFromToday, businessMinutesNow, businessToday, setBusinessTimeZone, businessTimeZone } from '../../src/utils/businessDate';

describe('business date (TEC-12)', () => {
  afterEach(() => { jest.useRealTimers(); setBusinessTimeZone(null); });

  it('is the India date between 00:00 and 05:30 IST, when UTC is still on the previous day', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-03T19:00:00Z')); // 00:30 IST on the 4th
    expect(businessToday()).toBe('2026-12-04');
    expect(businessDaysFromToday(1)).toBe('2026-12-05');
    expect(businessDaysFromToday(-4)).toBe('2026-11-30');
    expect(businessMinutesNow()).toBe(30);
  });

  it('follows the configured zone and ignores an unknown one', () => {
    setBusinessTimeZone('UTC');
    expect(businessDate('2026-12-03T19:00:00Z')).toBe('2026-12-03');
    setBusinessTimeZone('Mars/Olympus');
    expect(businessTimeZone()).toBe('Asia/Kolkata');
  });
});
