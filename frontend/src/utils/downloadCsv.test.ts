import { describe, it, expect } from 'vitest'
import { csvCell } from './downloadCsv'

describe('csvCell', () => {
  it('quotes, and keeps a name from being read as a formula', () => {
    expect(csvCell('a "b", c')).toBe('"a ""b"", c"')
    expect(csvCell('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"')
    expect(csvCell(-200)).toBe('"-200"')
    expect(csvCell(null)).toBe('""')
  })
})
