import Joi from 'joi';
import { ValidationError } from '../../utils/errors';

/**
 * The ONE password rule (CPW-005): 8-128 characters with a small letter, a capital and a digit, and never a starter password on a
 * live site (CPW-007). Register, the reset link, joining a farm, a clinic invitation, an admin reset and "Change password" all use
 * it. The screens show the same rules as a live checklist (frontend `forms/rules.ts` PASSWORD_RULES).
 */
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;
const MIX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/;

export const PASSWORD_SHORT = 'Password must be at least 8 characters';
export const PASSWORD_MIXED = 'Password must contain at least one uppercase letter, one lowercase letter, and one number';
export const PASSWORD_STARTER = 'That password is published with the software, so anyone could know it. Choose a different password.';

// Passwords published with the software (docker/seeds/01_platform_required.sql, the demo seed).
const STARTER_PASSWORDS = new Set(['Admin@123', 'Demo@123']);

/** A live site (production without the demo seed): a starter password would let anyone who read the code in. */
export function isLiveSite(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === 'production' && String(env.SEED_ON_STARTUP).toLowerCase() !== 'true';
}

export function isBlockedStarterPassword(password: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return isLiveSite(env) && STARTER_PASSWORDS.has(password);
}

/** The Joi rule for a NEW password field. `requiredMessage` is the field's own "please choose" sentence. */
export function newPasswordRule(requiredMessage = 'Password is required') {
  return Joi.string().min(PASSWORD_MIN).max(PASSWORD_MAX).required().pattern(MIX)
    .custom((value: string, helpers: any) => (isBlockedStarterPassword(value) ? helpers.error('password.starter') : value))
    .messages({
      'string.min': PASSWORD_SHORT,
      'string.max': PASSWORD_SHORT,
      'string.pattern.base': PASSWORD_MIXED,
      'password.starter': PASSWORD_STARTER,
      'any.required': requiredMessage,
      'string.empty': requiredMessage,
    });
}

/** The same rule for code that takes a password outside a Joi schema; throws the coded refusal the screens translate. */
export function assertNewPassword(password: unknown): asserts password is string {
  const pw = typeof password === 'string' ? password : '';
  if (pw.length < PASSWORD_MIN || pw.length > PASSWORD_MAX) throw new ValidationError(PASSWORD_SHORT, undefined, 'VAL_PASSWORD_SHORT');
  if (!MIX.test(pw)) throw new ValidationError(PASSWORD_MIXED, undefined, 'VAL_PASSWORD_MIX');
  if (isBlockedStarterPassword(pw)) throw new ValidationError(PASSWORD_STARTER, undefined, 'VAL_PASSWORD_STARTER');
}
