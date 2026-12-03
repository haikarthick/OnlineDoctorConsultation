import { describe, it, expect } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * HARNESS RULE H17 - the master plan (docs/modules/master-plan.md) lists every open item exactly once (owner rule 2026-12-03).
 * A session that restarts, times out or loses its token resumes from that file, so a planned row must never be missing from it.
 *   1. every ledger row whose status is Planned or Deferred appears in exactly one package of the plan
 *   2. the plan names no ledger id that does not exist
 *   3. package ids are unique and every package has a known status
 *   4. a package marked Done holds no row that is still Planned
 *   5. a package that is not Done has a next step; TEC ids are unique
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const DIR = path.join(ROOT, 'docs', 'modules')
const STATUSES = ['Not started', 'In progress', 'Done', 'Enhancement', 'Blocked (owner)']

const ledger = new Map<string, string>()
for (const f of fs.readdirSync(DIR).filter(n => n.endsWith('-ledger.md'))) {
  for (const text of fs.readFileSync(path.join(DIR, f), 'utf8').split(/\r?\n/)) {
    if (!/^\|\s*[A-Z]{2,5}-\d{3}\s*\|/.test(text)) continue
    const cells = text.split('|').slice(1, -1).map(c => c.trim())
    ledger.set(cells[0], cells[4] || '')
  }
}

interface Pkg { id: string; rows: string[]; status: string; next: string }
const pkgs: Pkg[] = []
const tec: string[] = []
for (const text of fs.readFileSync(path.join(DIR, 'master-plan.md'), 'utf8').split(/\r?\n/)) {
  const cells = text.split('|').slice(1, -1).map(c => c.trim())
  if (/^(WP|EN|OG)-\d{2}$/.test(cells[0] || '')) {
    pkgs.push({ id: cells[0], rows: cells[2].match(/[A-Z]{2,5}-\d{3}/g) || [], status: cells[3], next: cells[4] || '' })
  } else if (/^TEC-\d{2}$/.test(cells[0] || '')) tec.push(cells[0])
}

describe('H17 - master plan covers every open item', () => {
  it('has packages', () => { expect(pkgs.length).toBeGreaterThan(0) })
  it('every Planned/Deferred ledger row is in exactly one package', () => {
    const count = new Map<string, number>()
    pkgs.forEach(p => p.rows.forEach(r => count.set(r, (count.get(r) || 0) + 1)))
    const open = [...ledger].filter(([, s]) => s === 'Planned' || s === 'Deferred').map(([id]) => id)
    expect(open.filter(id => !count.has(id))).toEqual([])
    expect([...count].filter(([, n]) => n > 1).map(([id]) => id)).toEqual([])
  })
  it('names no unknown ledger id', () => {
    expect(pkgs.flatMap(p => p.rows).filter(r => !ledger.has(r))).toEqual([])
  })
  it('unique package ids and known statuses', () => {
    const ids = pkgs.map(p => p.id)
    expect(ids.filter((x, i) => ids.indexOf(x) !== i)).toEqual([])
    expect(pkgs.filter(p => !STATUSES.includes(p.status)).map(p => `${p.id} ${p.status}`)).toEqual([])
  })
  it('a Done package has no Planned row; others have a next step', () => {
    expect(pkgs.filter(p => p.status === 'Done' && p.rows.some(r => ledger.get(r) === 'Planned')).map(p => p.id)).toEqual([])
    expect(pkgs.filter(p => p.status !== 'Done' && p.next.length < 10).map(p => p.id)).toEqual([])
  })
  it('TEC ids are unique', () => { expect(tec.filter((x, i) => tec.indexOf(x) !== i)).toEqual([]) })
})
