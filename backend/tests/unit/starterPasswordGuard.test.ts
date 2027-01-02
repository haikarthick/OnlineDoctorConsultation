/** Launch readiness (2026-12-29): a live site refuses the starter passwords published with the software (seed files). */
import { isBlockedStarterPassword } from '../../src/controllers/AuthController';

describe('starter passwords on a live site', () => {
  const live = { NODE_ENV: 'production' } as NodeJS.ProcessEnv;
  it.each(['Admin@123', 'Demo@123'])('refuses %s in production without the demo seed', (p) => {
    expect(isBlockedStarterPassword(p, live)).toBe(true);
  });
  it('keeps the demo and dev sites (SEED_ON_STARTUP=true) and local runs working', () => {
    expect(isBlockedStarterPassword('Demo@123', { NODE_ENV: 'production', SEED_ON_STARTUP: 'TRUE' } as NodeJS.ProcessEnv)).toBe(false);
    expect(isBlockedStarterPassword('Admin@123', { NODE_ENV: 'development' } as NodeJS.ProcessEnv)).toBe(false);
  });
  it('never refuses a real password', () => {
    expect(isBlockedStarterPassword('Admin@1234', live)).toBe(false);
  });
});
