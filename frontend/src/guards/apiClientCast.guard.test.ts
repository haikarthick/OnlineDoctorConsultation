import { describe, it, expect } from 'vitest'

/**
 * Casting the API client to `any` hides calls to methods that do not exist. On 2026-11-27 seven such calls were found
 * on six screens (referrals, start a transfer, vaccine list, passport list, bulk import, dispute resolve) - each threw
 * when pressed while the type check, the build and the route sweep stayed green. Add a real method to services/api instead.
 */
const sources = import.meta.glob('../**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>

describe('the API client is never cast to any', () => {
  it('reads the sources', () => { expect(Object.keys(sources).length).toBeGreaterThan(200) })
  it('has no cast', () => {
    const bad = Object.entries(sources)
      .filter(([file]) => !/\.test\.|__tests__/.test(file))
      .filter(([, code]) => /\b(apiService|apiClient)\s+as\s+(unknown\s+as\s+)?any\b/.test(code))
      .map(([file]) => file)
    expect(bad).toEqual([])
  })
})
