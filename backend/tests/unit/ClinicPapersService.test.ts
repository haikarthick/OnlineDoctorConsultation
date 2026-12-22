import { describe, it, expect } from '@jest/globals';
import { registerChange } from '../../src/services/ClinicPapersService';

describe('registerChange (VPR-071)', () => {
  it('adds what came in and takes away both what was given and what was thrown away', () => {
    expect(registerChange('received', 10, 0)).toBe(10);
    expect(registerChange('used', 1.2, 0.3)).toBe(-1.5);
  });
  it('applies a correction with its own sign and keeps decimals clean', () => {
    expect(registerChange('correction', -0.5, 0)).toBe(-0.5);
    expect(registerChange('used', 0.1, 0.2)).toBe(-0.3);
  });
});
