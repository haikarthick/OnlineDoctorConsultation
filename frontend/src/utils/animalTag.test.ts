import { describe, it, expect } from 'vitest'
import { formatEarTag, formatMicrochip, tagDigits } from './animalTag'

describe('ear tag and microchip display (VPR-054)', () => {
  it('groups a 12-digit Pashu Aadhaar tag 4-4-4 however it was typed', () => {
    expect(formatEarTag('123456789012')).toBe('1234 5678 9012')
    expect(formatEarTag('1234-5678-9012')).toBe('1234 5678 9012')
    expect(formatEarTag(' 1234 5678 9012 ')).toBe('1234 5678 9012')
  })
  it('keeps any other tag as written', () => {
    expect(formatEarTag('KA-01-123')).toBe('KA-01-123')
    expect(formatEarTag('12345')).toBe('12345')
    expect(formatEarTag(null)).toBe('')
  })
  it('groups a 15-digit microchip and strips spaces for comparing', () => {
    expect(formatMicrochip('985112345678901')).toBe('985 1123 4567 8901')
    expect(formatMicrochip('ABC123')).toBe('ABC123')
    expect(tagDigits('1234 5678-9012')).toBe('123456789012')
  })
})
