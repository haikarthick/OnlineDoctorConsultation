import { afterEach, describe, expect, it, vi } from 'vitest'
import { businessDaysFromToday, businessToday, setBusinessTimeZone } from './businessDate'

describe('business date (TEC-12)', () => {
  afterEach(() => { vi.useRealTimers(); setBusinessTimeZone(null) })

  it('is the India date while UTC is still on the previous day, and follows the setting', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-03T19:00:00Z'))
    expect(businessToday()).toBe('2026-12-04')
    expect(businessDaysFromToday(1)).toBe('2026-12-05')
    setBusinessTimeZone('UTC')
    expect(businessToday()).toBe('2026-12-03')
    setBusinessTimeZone('Not/AZone')
    expect(businessToday()).toBe('2026-12-04')
  })
})
