import { describe, it, expect } from 'vitest'
import { dosePicture } from './dosePicture'

describe('dosing pictures read only what is clear', () => {
  it('reads the 1-0-1 grid Indian prescriptions use', () => {
    expect(dosePicture('1-0-1', '1 tab')).toEqual({ slots: { morning: 1, noon: 0, night: 1 }, amount: 1, unit: 'tablet' })
    expect(dosePicture('½-0-½', '')?.slots).toEqual({ morning: 0.5, noon: 0, night: 0.5 })
  })
  it('reads the usual words and short forms', () => {
    expect(dosePicture('Twice daily', '5 ml')).toEqual({ slots: { morning: 1, noon: 0, night: 1 }, amount: 5, unit: 'ml' })
    expect(dosePicture('BD', '½ tab')?.amount).toBe(0.5)
    expect(dosePicture('TDS', '2 drops')).toEqual({ slots: { morning: 1, noon: 1, night: 1 }, amount: 2, unit: 'drop' })
    expect(dosePicture('Once daily', '1 capsule')?.slots).toEqual({ morning: 1, noon: 0, night: 0 })
    expect(dosePicture('at night', '1 tab')?.slots).toEqual({ morning: 0, noon: 0, night: 1 })
  })
  it('guesses nothing it cannot read', () => {
    expect(dosePicture('QID', '1 tab')).toBeNull()
    expect(dosePicture('as needed', '1 tab')).toBeNull()
    expect(dosePicture('0-0-0', '1 tab')).toBeNull()
    expect(dosePicture('', '1 tab')).toBeNull()
    expect(dosePicture('BD', 'apply thinly')).toEqual({ slots: { morning: 1, noon: 0, night: 1 }, amount: null, unit: null })
  })
})
