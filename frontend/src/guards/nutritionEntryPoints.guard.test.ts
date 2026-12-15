import { describe, it, expect } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { BOTTOM_TABS } from '../navigation/bottomTabs'

/**
 * NUT-107 / NUT-176: the ways INTO nutrition stay.
 *  - on a phone, a farmer and a pet owner reach Nutrition from the "+" quick actions (it is hidden with the module's flag by the same tab rules as the menu)
 *  - a nutrition note in Health Observations links to that animal's Nutrition panel
 */
const SRC = path.resolve(__dirname, '..')

describe('entry points to nutrition', () => {
  it('farmer and pet owner have Nutrition among the phone quick actions', () => {
    expect(BOTTOM_TABS.farmer.quickActions).toContain('nutrition')
    expect(BOTTOM_TABS.pet_owner.quickActions).toContain('nutrition')
  })

  it('a nutritional health observation links to the animal\'s Nutrition panel, in every language', () => {
    const src = fs.readFileSync(path.join(SRC, 'pages', 'HealthAnalytics.tsx'), 'utf8')
    expect(src).toMatch(/observationType === 'nutritional'[\s\S]{0,120}\/nutrition\?animal=\$\{o\.animalId\}/)
    for (const lang of ['en', 'hi', 'kn', 'ml', 'ta', 'te']) {
      const j = JSON.parse(fs.readFileSync(path.join(SRC, 'locales', lang, 'modules', 'analytics.json'), 'utf8'))
      expect(j.healthAnalytics.openNutrition, lang).toBeTruthy()
    }
  })
})
