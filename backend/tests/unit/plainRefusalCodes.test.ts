import { codeForPlainRefusal } from '../../src/utils/plainRefusalCodes';

describe('plain refusal codes', () => {
  it('codes known and generic refusals only', () => {
    expect(codeForPlainRefusal(404, 'Animal not found')).toBe('AN_NOT_FOUND');
    expect(codeForPlainRefusal(404, 'Queue entry not found')).toBe('ADM_ITEM_NOT_FOUND');
    expect(codeForPlainRefusal(400, 'pharmacyId is required')).toBe('GEN_MISSING');
    expect(codeForPlainRefusal(400, 'The dam and sire must be animals of this farm')).toBeUndefined();
    expect(codeForPlainRefusal(403, 'Animal not found')).toBeUndefined();
    expect(codeForPlainRefusal(500, 'Animal not found')).toBeUndefined();
  });
});
