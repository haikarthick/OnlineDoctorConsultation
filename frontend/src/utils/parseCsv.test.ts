import { describe, it, expect } from 'vitest'
import { parseCsvRows } from './parseCsv'

describe('parseCsvRows', () => {
  it('keeps a quoted value with a comma in one column', () => {
    const { rows } = parseCsvRows('name,species,color\nBessie,Cattle,"Black, White"\n')
    expect(rows).toEqual([{ name: 'Bessie', species: 'Cattle', color: 'Black, White' }])
  })
  it('reads Windows line endings and a byte-order mark', () => {
    const { headers, rows } = parseCsvRows('\uFEFFname,species\r\nRaja,Horse\r\nMoti,Dog\r\n')
    expect(headers).toEqual(['name', 'species'])
    expect(rows.map(r => r.name)).toEqual(['Raja', 'Moti'])
  })
  it('reads doubled quotes and a line break inside quotes', () => {
    const { rows } = parseCsvRows('name,notes\nA,"says ""hi""\nsecond line"\n')
    expect(rows[0].notes).toBe('says "hi"\nsecond line')
  })
  it('skips blank lines and fills a short row with empty values', () => {
    const { rows } = parseCsvRows('name,species,breed\n\nA,Dog\n\n')
    expect(rows).toEqual([{ name: 'A', species: 'Dog', breed: '' }])
  })
  it('returns nothing for empty text', () => {
    expect(parseCsvRows('')).toEqual({ headers: [], rows: [] })
  })
})
