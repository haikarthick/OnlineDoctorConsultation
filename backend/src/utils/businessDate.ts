/**
 * The ONE answer to "what day is it" (TEC-12, owner decision 2026-12-04): India time by default, changeable
 * in Admin -> System Settings (`display.businessTimezone`). SQL uses app_today() / app_date() (migration 083),
 * which read the same setting. Never take "today" from `toISOString()` - that is the UTC date.
 */
import database from './database';
import logger from './logger';

export const BUSINESS_TZ_KEY = 'display.businessTimezone';
export const DEFAULT_BUSINESS_TZ = 'Asia/Kolkata';

let zone = DEFAULT_BUSINESS_TZ;

export function isTimeZone(value: string): boolean {
  try { new Intl.DateTimeFormat('en-CA', { timeZone: value }); return !!value; } catch { return false; }
}

export function setBusinessTimeZone(value: string | null | undefined): void {
  zone = value && isTimeZone(value) ? value : DEFAULT_BUSINESS_TZ;
}

export const businessTimeZone = (): string => zone;

/** YYYY-MM-DD of an instant, in the business time zone. */
export function businessDate(at: Date | string | number = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at));
}

export const businessToday = (): string => businessDate();

/** Today plus (or minus) a number of calendar days. */
export function businessDaysFromToday(days: number): string {
  const d = new Date(`${businessToday()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Minutes since midnight now, in the business time zone. */
export function businessMinutesNow(): number {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(new Date()).split(':').map(Number);
  return h * 60 + m;
}

export async function loadBusinessTimeZone(): Promise<void> {
  try {
    const r = await database.query('SELECT value FROM system_settings WHERE key = $1', [BUSINESS_TZ_KEY]);
    setBusinessTimeZone(r?.rows?.[0]?.value);
  } catch (e: any) {
    logger.warn('Business time zone not loaded, keeping the current one', { zone, error: e.message });
  }
}
