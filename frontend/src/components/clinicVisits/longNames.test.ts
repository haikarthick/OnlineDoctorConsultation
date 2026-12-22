import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * VPR-183: a 60-letter Tamil, Kannada or Malayalam name has no spaces to break at, so every place the desk and the
 * receipt print a family's or an animal's name must be allowed to wrap anywhere - on the desk card, in the visit row
 * and on the printed receipt. Losing one of these rules pushes the name off a phone screen or off the paper.
 */
const css = (rel: string) => readFileSync(resolve(__dirname, rel), 'utf8')
const ruleFor = (sheet: string, selector: string) => {
  const at = sheet.split('\n').find(l => l.trim().startsWith(selector + ' {') || l.trim().startsWith(selector + '{'))
  return at || ''
}

describe('long names wrap on the desk and the receipt (VPR-183)', () => {
  const desk = css('../clinicDesk/clinicDesk.css')
  const visits = css('./clinicVisits.css')

  it('the desk card lets the family and animal name wrap', () => {
    expect(ruleFor(desk, '.cd-who')).toMatch(/min-width:\s*0/)
    expect(ruleFor(desk, '.cd-who')).toMatch(/overflow-wrap:\s*anywhere/)
  })

  it('the visit row lets the name wrap', () => {
    expect(ruleFor(visits, '.cv-open')).toMatch(/min-width:\s*0/)
    expect(ruleFor(visits, '.cv-open')).toMatch(/overflow-wrap:\s*anywhere/)
  })

  it('the printed receipt lets every line wrap, and only the money column stays on one line', () => {
    expect(ruleFor(visits, '.cv-print .cv-page')).toMatch(/overflow-wrap:\s*anywhere/)
    expect(ruleFor(visits, '.cv-print .cv-num')).toMatch(/white-space:\s*nowrap/)
  })
})
