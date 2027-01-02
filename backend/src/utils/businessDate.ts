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

/**
 * YYYY-MM-DD of a DATE column. node-postgres turns a DATE into local midnight, so reading it through a time zone
 * (businessDate) can move it by a day when the server runs ahead of the business zone; a calendar day has no zone.
 */
export function calendarDate(value: Date | string): string {
  if (typeof value === 'string') return value.slice(0, 10);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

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

/**
 * YYYY-MM-DD of a calendar date from Postgres or the request (launch audit L10). A DATE column arrives as a Date at
 * the server's local midnight, so its own local day is the date; text is taken as written.
 */
export function calendarDay(v: Date | string | null | undefined): string {
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  return String(v || '').slice(0, 10);
}

/** How far the business time zone is ahead of UTC at an instant, in milliseconds. */
function zoneOffsetMs(at: number): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(at)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(at / 1000) * 1000;
}

/**
 * The instant an appointment's wall-clock time happens, in the business time zone (launch audit L10): "10:00 on
 * 2026-12-29" is 10:00 in India, not 10:00 on the server's clock (UTC on the host, 5.5 hours later).
 */
export function businessInstant(date: Date | string, time: string | null | undefined): Date {
  const [y, mo, d] = calendarDay(date).split('-').map(Number);
  const [h, mi] = String(time || '00:00').split(':').map(Number);
  const wall = Date.UTC(y, (mo || 1) - 1, d || 1, h || 0, mi || 0);
  let t = wall - zoneOffsetMs(wall);
  const again = wall - zoneOffsetMs(t);
  if (again !== t) t = again;
  return new Date(t);
}
