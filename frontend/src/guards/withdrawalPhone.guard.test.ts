import { describe, it, expect } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'

/**
 * WDR-081 / WDR-090.
 *  - every withdrawal text class wraps long names (medicine, farm, herd, long Tamil / Malayalam / Kannada words) on a phone
 *  - the Register page stays a lazy import so the entry bundle holds its budget (frontend/scripts/check-bundle-budget.cjs is the number)
 */
const SRC = path.resolve(__dirname, '..')
const css = fs.readFileSync(path.join(SRC, 'styles', 'modules.css'), 'utf8')

describe('withdrawal screens on a phone', () => {
  it('long names wrap: each withdrawal text class is covered by an overflow-wrap rule', () => {
    const wrapRules = css.split('}').filter(r => /overflow-wrap:\s*(anywhere|break-word)/.test(r)).join('}')
    for (const cls of ['.wd-banner', '.wd-hint', '.wd-next', '.wd-rxline', '.wd-list li', '.wd-admin p']) {
      expect(wrapRules, cls).toContain(cls)
    }
  })

  it('every language has the withdrawal sentences (so a long word in any of them is on screen to be wrapped)', () => {
    for (const lang of ['en', 'hi', 'kn', 'ml', 'ta', 'te']) {
      const j = JSON.parse(fs.readFileSync(path.join(SRC, 'locales', lang, 'modules', 'withdrawal.json'), 'utf8')).withdrawal
      for (const k of ['bannerTitle', 'nextStep', 'nextStepGroup', 'rxMilk', 'rxMeat', 'confirmUnusual', 'cancelTitle']) expect(j[k], `${lang}.${k}`).toBeTruthy()
    }
  })
})

describe('entry bundle', () => {
  it('the Register page is loaded on demand, not in the entry bundle', () => {
    const app = fs.readFileSync(path.join(SRC, 'App.tsx'), 'utf8')
    expect(app).toMatch(/const Register = lazy\(\(\) => import\('\.\/pages\/Register'\)\)/)
    expect(app).not.toMatch(/^import Register\b/m)
  })
})
