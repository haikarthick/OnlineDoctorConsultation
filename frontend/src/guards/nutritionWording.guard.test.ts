import { describe, it, expect } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'

/**
 * NUT-205 / NUT-206: what a farmer reads on the nutrition screens.
 *  - no "being built" leftovers, in any language
 *  - no scientific units (Mcal, NEL, TDN) on a farmer screen
 *  - the body-condition-after-birth alert is worded for every species (a dog or cat is not told about ketosis)
 */
const SRC = path.resolve(__dirname, '..')
const LANGS = ['en', 'hi', 'kn', 'ml', 'ta', 'te']
const load = (lang: string, file: string) => JSON.parse(fs.readFileSync(path.join(SRC, 'locales', lang, 'modules', file), 'utf8'))

const strings = (o: unknown, out: string[] = []): string[] => {
  if (typeof o === 'string') out.push(o)
  else if (o && typeof o === 'object') for (const v of Object.values(o)) strings(v, out)
  return out
}

describe('nutrition wording', () => {
  it('no unfinished-feature text and no scientific units on any farmer screen, in any language', () => {
    for (const lang of LANGS) {
      const all = strings(load(lang, 'nutrition.json'))
      for (const s of all) {
        expect(s, `${lang}: ${s}`).not.toMatch(/being built|under construction|\bMcal\b|\bNEL\b|\bTDN\b/i)
      }
    }
  })

  it('the alert for condition lost after giving birth names no disease that only some species get', () => {
    for (const lang of LANGS) {
      const alert = load(lang, 'nutrition.json').nutrition.flags.transition_condition_loss
      expect(strings(alert).join(' '), lang).not.toMatch(/ketosis|कीटोसिस|ಕೀಟೋಸಿಸ್|കീറ്റോസിസ്|கீட்டோசிஸ்|కీటోసిస్/i)
    }
  })

  it('a ration with an unpriced feed says so in every language', () => {
    for (const lang of LANGS) expect(load(lang, 'nutrition.json').nutrition.ration.unpriced, lang).toContain('{{feeds}}')
  })

  it('each horse work level has its own description of how much and what kind of work, in every language (NUT-207)', () => {
    for (const lang of LANGS) {
      const d = load(lang, 'nutrition.json').nutrition.ration.workDesc
      const texts = ['low', 'moderate', 'high', 'working'].map(level => d[level] as string)
      for (const t of texts) expect(t, lang).toBeTruthy()
      expect(new Set(texts).size, lang).toBe(4)
    }
  })
})
