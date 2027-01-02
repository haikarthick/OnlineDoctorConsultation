import { describe, it, expect } from 'vitest'
import { draftTotal, type DraftLine } from './visitTypes'

const line = (o: Partial<DraftLine>): DraftLine => ({ kind: 'service', description: 'Consultation', quantity: '', unitPrice: '', taxRate: '0', ...o })

describe('draftTotal (VPR-060)', () => {
  it('adds the lines, an empty quantity counts as one, and takes the discount off', () => {
    expect(draftTotal([line({ unitPrice: '300' }), line({ description: 'Tablet', quantity: '3', unitPrice: '10.10' })], '30.3')).toEqual({ subtotal: 330.3, total: 300 })
  })
  it('ignores a line nobody named', () => {
    expect(draftTotal([line({ description: ' ', unitPrice: '500' })], '').total).toBe(0)
  })
})
