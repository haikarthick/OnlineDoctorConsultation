import { animalIdTerm, checkDigit, newAnimalId } from '../../src/utils/animalId';

describe('animal ID', () => {
  it('is eight digits in two groups of four, ending in a check digit', () => {
    for (let i = 0; i < 200; i++) {
      const id = newAnimalId();
      expect(id).toMatch(/^[1-9]\d{3}-\d{4}$/);
      const digits = id.replace('-', '');
      expect(checkDigit(digits.slice(0, 7))).toBe(Number(digits[7]));
    }
  });

  it('is found however it is typed, and leaves other searches alone', () => {
    for (const typed of ['4821 9375', '48219375', ' 4821-9375 ']) expect(animalIdTerm(typed)).toBe('4821-9375');
    for (const other of ['Ganga', 'VC-DOG-26-000001', '981000012345678']) expect(animalIdTerm(other)).toBe(other);
  });

  it('catches any single misheard digit', () => {
    const body = '4821937';
    for (let i = 0; i < body.length; i++) for (let d = 0; d <= 9; d++) {
      if (String(d) === body[i]) continue;
      expect(checkDigit(body.slice(0, i) + d + body.slice(i + 1))).not.toBe(checkDigit(body));
    }
  });
});
