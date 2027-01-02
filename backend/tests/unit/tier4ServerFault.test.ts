import { isServerFault } from '../../src/controllers/Tier4Controller';
import { CodedError, NotFoundError } from '../../src/utils/errors';

// E18: a database or programming fault is a server fault (500), never "check what you entered" (400).
describe('Tier4 isServerFault', () => {
  it('treats a Postgres error as a server fault', () => {
    expect(isServerFault(Object.assign(new Error('relation "x" does not exist'), { code: '42P01', severity: 'ERROR' }))).toBe(true);
    expect(isServerFault(Object.assign(new Error('invalid input syntax for type uuid'), { code: '22P02' }))).toBe(true);
  });
  it('treats a programming error as a server fault', () => {
    expect(isServerFault(new TypeError("Cannot read properties of undefined (reading 'id')"))).toBe(true);
  });
  it('keeps a refusal written for the person as a refusal', () => {
    expect(isServerFault(new Error('You can only edit your own listings'))).toBe(false);
    expect(isServerFault(new CodedError(403, 'MP_OWN_LISTING', 'x'))).toBe(false);
    expect(isServerFault(new NotFoundError('Listing'))).toBe(false);
  });
});
