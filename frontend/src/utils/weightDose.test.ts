import { describe, it, expect } from 'vitest'
import { latestWeight, doseFromWeight, weightAgeDays, decimal } from './weightDose'

describe('weight-based dosing (VPR-074)', () => {
  it('takes the newest usable weight and turns grams and pounds into kg', () => {
    expect(latestWeight([
      { weight: 20, unit: 'kg', recordedAt: '2026-10-01' },
      { weight: 44.09, unit: 'lb', recordedAt: '2026-12-01' },
      { weight: 0, unit: 'kg', recordedAt: '2026-12-20' },
      { weight: 'x', unit: 'kg', recordedAt: '2026-12-21' },
    ])?.kg).toBeCloseTo(20, 1)
    expect(latestWeight([{ weight: 850, unit: 'g', recordedAt: '2026-12-01' }])?.kg).toBeCloseTo(0.85, 3)
    expect(latestWeight([])).toBeNull()
    expect(latestWeight([{ weight: 5, unit: 'stone', recordedAt: '2026-12-01' }])).toBeNull()
  })
  it('works out mg and ml, and refuses numbers that make no sense', () => {
    expect(doseFromWeight(20, 0.2, 5)).toEqual({ mg: 4, ml: 0.8 })
    expect(doseFromWeight(450, 2.5, 100)).toEqual({ mg: 1125, ml: 11.3 })
    expect(doseFromWeight(450, 2.5)).toEqual({ mg: 1125, ml: null })
    expect(doseFromWeight(0, 2)).toBeNull()
    expect(doseFromWeight(10, -1)).toBeNull()
  })
  it('counts the age of a weight and reads a typed decimal', () => {
    expect(weightAgeDays({ kg: 1, recordedAt: '2026-12-01T00:00:00Z' }, new Date('2026-12-22T12:00:00Z'))).toBe(21)
    expect(decimal('2,5')).toBe(2.5)
    expect(decimal(' 10 ')).toBe(10)
    expect(Number.isNaN(decimal('ten'))).toBe(true)
  })
})
