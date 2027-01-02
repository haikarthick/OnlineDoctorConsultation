import { describe, it, expect } from '@jest/globals';
import { findBanned, type MedicineRule } from '../../src/services/MedicineRuleService';

const rule = (name: string, appliesTo: 'all' | 'food', otherNames: string[] = [], isActive = true): MedicineRule => ({ id: name, name, appliesTo, otherNames, basis: null, isActive });
const rules = [rule('Diclofenac', 'all'), rule('Nitrofurans', 'food', ['furazolidone']), rule('Nimesulide', 'all', [], false)];

describe('findBanned (VPR-070)', () => {
  it('finds the substance inside the written medicine, for any animal', () => {
    expect(findBanned('Inj. DICLOFENAC sodium 75mg', false, rules)?.name).toBe('Diclofenac');
  });
  it('applies a food-animal ban only to food animals, by any of its names', () => {
    expect(findBanned('Furazolidone powder', true, rules)?.name).toBe('Nitrofurans');
    expect(findBanned('Furazolidone powder', false, rules)).toBeUndefined();
  });
  it('lets through a rule that is switched off and a medicine nobody listed', () => {
    expect(findBanned('Nimesulide', true, rules)).toBeUndefined();
    expect(findBanned('Meloxicam 5 mg/ml', true, rules)).toBeUndefined();
  });
});
