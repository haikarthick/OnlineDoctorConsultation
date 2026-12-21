import { describe, it, expect } from 'vitest'
import { findReportable } from './reportableDisease'

const list = [
  { id: '1', name: 'Foot and mouth disease', otherNames: ['FMD'], spreadsToPeople: false, isActive: true },
  { id: '2', name: 'Rabies', otherNames: [], spreadsToPeople: true, isActive: true },
]

describe('findReportable (VPR-134)', () => {
  it('finds a disease by its name or short form, in any case', () => {
    expect(findReportable('Suspected fmd, vesicles on tongue', list)?.name).toBe('Foot and mouth disease')
    expect(findReportable('RABIES?', list)?.id).toBe('2')
  })
  it('says nothing for part of a word, a ruled-out disease or an empty box', () => {
    expect(findReportable('fmdx', list)).toBeUndefined()
    expect(findReportable('fever, no rabies', list)).toBeUndefined()
    expect(findReportable('', list)).toBeUndefined()
  })
})
