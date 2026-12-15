/**
 * "Today" for the whole app (TEC-12): the business time zone, India by default, set in Admin -> System Settings
 * and delivered with the public settings. Never take "today" from `toISOString()` - that is the UTC date.
 * Mirrors backend/src/utils/businessDate.ts.
 */
export const DEFAULT_BUSINESS_TZ = 'Asia/Kolkata'
let zone = DEFAULT_BUSINESS_TZ

export function setBusinessTimeZone(value: string | null | undefined): void {
  try {
    if (value) new Intl.DateTimeFormat('en-CA', { timeZone: value })
    zone = value || DEFAULT_BUSINESS_TZ
  } catch {
    zone = DEFAULT_BUSINESS_TZ
  }
}

/** YYYY-MM-DD of an instant, in the business time zone. */
export function businessDate(at: Date | string | number = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at))
}

export const businessToday = (): string => businessDate()

/** Today plus (or minus) a number of calendar days. */
export function businessDaysFromToday(days: number): string {
  const d = new Date(`${businessToday()}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
