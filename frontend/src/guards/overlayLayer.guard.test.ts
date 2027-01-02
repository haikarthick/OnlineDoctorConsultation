import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'

/**
 * A dialog must cover the phone's bottom tab bar. On 2026-12-21 the shared dialog layer (1000) sat UNDER the bar (1002), so on a phone the buttons at the
 * bottom of a tall dialog could not be tapped. Any full-screen dimmed layer in any stylesheet has to be above the bar.
 */
const SRC = path.join(__dirname, '..')
const cssFiles = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? cssFiles(path.join(dir, e.name)) : e.name.endsWith('.css') ? [path.join(dir, e.name)] : [])
const rules = cssFiles(SRC).flatMap(f => [...fs.readFileSync(f, 'utf8').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ file: path.basename(f), selector: m[1].trim().split('\n').pop()!.trim(), body: m[2] })))
const layer = (body: string) => Number(body.match(/z-index:\s*(\d+)/)?.[1] ?? NaN)

describe('dialogs cover the phone tab bar', () => {
  it('no dimmed full-screen layer sits at or below the tab bar', () => {
    const bar = layer(rules.find(r => r.selector === '.bottom-tabbar' && /z-index/.test(r.body))!.body)
    expect(bar).toBeGreaterThan(0)
    const low = rules
      .filter(r => /position:\s*fixed/.test(r.body) && /rgba\(/.test(r.body) && (/inset:\s*0/.test(r.body) || (/top:\s*0/.test(r.body) && /bottom:\s*0/.test(r.body))))
      // the menu's own backdrop belongs under the menu
      .filter(r => r.selector !== '.nav-overlay' && layer(r.body) <= bar)
      .map(r => `${r.file} ${r.selector} (${layer(r.body)})`)
    expect(low, 'raise these to 10000, the layer of .modal-overlay and .bottom-sheet-backdrop').toEqual([])
  })
})
