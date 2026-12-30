import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'
import { BRAND_OWNED_KEYS, isBrandOwnedKey } from './BrandOwnedCard'

// The screens and the server must agree on which settings the company record owns (HP-030), or a field could be shown as
// editable here and refused there, or the other way round. The server's list is BRAND_MIRRORS plus the registration lines.
describe('brand-owned settings', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../../../../backend/src/services/AdminOptions.ts'), 'utf8')
  const mirrors = src.slice(src.indexOf('const BRAND_MIRRORS'), src.indexOf('};', src.indexOf('const BRAND_MIRRORS')))
  const serverKeys = new Set([...mirrors.matchAll(/\[([^\]]*)\]/g)].flatMap(m => [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1])))
  const owned = src.slice(src.indexOf('export const BRAND_OWNED_KEYS'), src.indexOf(']);', src.indexOf('export const BRAND_OWNED_KEYS')))
  for (const m of owned.matchAll(/'([a-z]+\.[A-Za-z.]+)'/g)) serverKeys.add(m[1])

  it('the screen list is exactly the server list', () => {
    expect(serverKeys.size).toBeGreaterThan(10)
    expect([...BRAND_OWNED_KEYS].sort()).toEqual([...serverKeys].sort())
  })

  it('every brand and home option is owned, and a paper\'s own wording is not', () => {
    expect(isBrandOwnedKey('brand.cin')).toBe(true)
    expect(isBrandOwnedKey('home.stats.enabled')).toBe(true)
    expect(isBrandOwnedKey('prescription.footerText')).toBe(false)
    expect(isBrandOwnedKey('cert.autoNumberPrefix')).toBe(false)
  })
})
