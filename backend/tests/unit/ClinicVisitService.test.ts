import { describe, it, expect } from '@jest/globals';
import { visitTotals } from '../../src/services/ClinicVisitService';

const line = (kind: string, quantity: number, unitPrice: number, taxRate = 0) => ({ kind, description: kind, quantity, unitPrice, taxRate });

describe('visitTotals (VPR-060, VPR-065)', () => {
  it('adds the lines to the paisa and takes the discount off', () => {
    expect(visitTotals([line('service', 1, 300), line('other', 3, 10.1)], 3030, false)).toMatchObject({ subtotal: 33030, discount: 3030, total: 30000, tax: 0 });
  });
  it('shows the GST inside a medicine price and never on the vet\'s service', () => {
    const r = visitTotals([line('service', 1, 500, 18), line('medicine', 1, 112, 12)], 0, true);
    expect(r).toMatchObject({ subtotal: 61200, total: 61200, tax: 1200 });
    expect(r.lines.map(l => l.taxRate)).toEqual([0, 12]);
  });
  it('charges no tax line at all without a GST number', () => {
    expect(visitTotals([line('medicine', 1, 112, 12)], 0, false).tax).toBe(0);
  });
  it('spreads a discount over the tax, so the tax is of what was really paid', () => {
    expect(visitTotals([line('medicine', 1, 112, 12)], 5600, true)).toMatchObject({ total: 5600, tax: 600 });
  });
});
