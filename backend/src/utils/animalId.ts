/**
 * The animal's platform ID: eight digits said in two groups of four ("4821 9375"), stored as NNNN-NNNN.
 * Easy to say at a clinic desk in any language; the last digit is a check digit, so one misheard digit is caught.
 * Numbers are random, so a neighbour's ID cannot be guessed by counting. animals.unique_id is UNIQUE platform-wide.
 * Older IDs (VC-DOG-26-000001) stay valid: they are printed on cards and certificates already.
 */
import { randomInt } from 'crypto';

export function checkDigit(body: string): number {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    let d = Number(body[body.length - 1 - i]);
    if (i % 2 === 0) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return (10 - (sum % 10)) % 10;
}

export function newAnimalId(): string {
  const body = String(randomInt(1_000_000, 10_000_000));
  const all = body + checkDigit(body);
  return `${all.slice(0, 4)}-${all.slice(4)}`;
}

/** What someone typed, as it is stored: "4821 9375" or "48219375" finds 4821-9375. Anything else is left as typed. */
export function animalIdTerm(term: string): string {
  const m = /^\s*(\d{4})[\s-]*(\d{4})\s*$/.exec(term || '');
  return m ? `${m[1]}-${m[2]}` : term;
}
