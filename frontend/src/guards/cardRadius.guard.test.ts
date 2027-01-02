import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * HP-023 / launch tracker V31: every card's corners come from the design-system radius tokens (DESIGN_SYSTEM.md §1),
 * so cards look the same on every screen and for every role. A card rule may not type its own pixel radius.
 */
const SRC = path.resolve(__dirname, '..')
const RULE = /([^{}]+)\{([^{}]*)\}/g
const CARD = /\.[a-z0-9-]*card(-[a-z]+)?$|\.card$/

function cssFiles(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) cssFiles(p, out)
    else if (p.endsWith('.css')) out.push(p)
  }
  return out
}

describe('card corners use the radius tokens (V31)', () => {
  it('no card rule types a pixel border-radius', () => {
    const offenders: string[] = []
    for (const file of cssFiles(SRC)) {
      const css = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
      for (const m of css.matchAll(RULE)) {
        const lasts = m[1].split(',').map(s => (s.trim().replace(/:(?:where|is)\(([^)]*)\)/g, '$1').split(/\s+/).pop() || '').replace(/:.*$/, ''))
        // Any card in the selector list counts: a list mixing a card with another class is still a card rule (auditor 2026-12-30)
        if (!lasts.some(x => CARD.test(x) && !/icon|badge/.test(x))) continue
        for (const r of m[2].matchAll(/border-radius\s*:\s*([^;]+);/g)) {
          if (/^\d+(\.\d+)?px$/.test(r[1].trim())) offenders.push(`${path.relative(SRC, file)}: ${m[1].trim()} -> ${r[1].trim()}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })
})
