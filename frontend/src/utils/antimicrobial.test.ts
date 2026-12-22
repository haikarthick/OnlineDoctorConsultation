import { describe, it, expect } from 'vitest'
import { classifyMedicine } from './antimicrobial'

const list = [
  { id: '1', name: 'Enrofloxacin', otherNames: [], drugClass: 'Fluoroquinolone', highestPriority: true, isActive: true },
  { id: '2', name: 'Amoxicillin', otherNames: ['amoxyclav', 'co-amoxiclav'], drugClass: 'Penicillin', highestPriority: false, isActive: true },
  { id: '3', name: 'Tylosin', otherNames: [], drugClass: 'Macrolide', highestPriority: true, isActive: false },
]

describe('the class of what a vet prescribes', () => {
  it('finds the antibiotic inside the typed name, brands and other names included', () => {
    expect(classifyMedicine('Inj. Enrofloxacin 10%', list)?.drugClass).toBe('Fluoroquinolone')
    expect(classifyMedicine('Tab Amoxyclav 625', list)?.name).toBe('Amoxicillin')
  })
  it('does not match part of a word, a short name, or an entry switched off', () => {
    expect(classifyMedicine('Enrofloxacinol', list)).toBeUndefined()
    expect(classifyMedicine('En', list)).toBeUndefined()
    expect(classifyMedicine('Tylosin powder', list)).toBeUndefined()
    expect(classifyMedicine('Meloxicam', list)).toBeUndefined()
  })
})
