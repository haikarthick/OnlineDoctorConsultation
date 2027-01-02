import Joi from 'joi';
import { normalizePhone } from '../../services/sms/phone';
import { newPasswordRule } from '../../services/auth/passwordPolicy';

// ─── Auth ────────────────────────────────────────────────────
export const registerSchema = Joi.object({
  email: Joi.string().email().required().max(255).messages({
    'string.email': 'Please provide a valid email address',
    'any.required': 'Email is required',
  }),
  // Names in any script, with initials ("K.") - the same rule the form applies (forms/rules.ts personName).
  firstName: Joi.string().min(2).max(100).required().pattern(/^[\p{L}\p{M}\s'.-]+$/u).messages({
    'string.min': 'First name must be at least 2 characters',
    'string.pattern.base': 'First name can only contain letters, spaces, hyphens, and apostrophes',
    'any.required': 'First name is required',
  }),
  // Optional (owner 2026-12-17): many people have no surname.
  lastName: Joi.string().max(100).allow('').optional().pattern(/^[\p{L}\p{M}\s'.-]+$/u).messages({
    'string.pattern.base': 'Last name can only contain letters, spaces, hyphens, and apostrophes',
  }),
  phone: Joi.string().required().pattern(/^\+?[\d\s()-]{7,20}$/).custom((value: string, helpers: any) => (normalizePhone(value) ? value : helpers.error('any.invalid'))).messages({
    'string.pattern.base': 'Please provide a valid mobile number',
    'any.invalid': 'Please enter a valid mobile number, for example 98765 43210.',
    'any.required': 'Mobile number is required',
  }),
  // The one password rule (services/auth/passwordPolicy.ts, CPW-005).
  password: newPasswordRule('Password is required'),
  role: Joi.string().valid('pet_owner', 'farmer', 'veterinarian', 'corporate_admin', 'groomer').default('pet_owner').messages({
    'any.only': 'Role must be one of: pet_owner, farmer, veterinarian, corporate_admin, groomer',
  }),
  confirmPassword: Joi.string().optional().strip(),
  // Veterinarian-specific fields (required when role = 'veterinarian')
  licenseNumber: Joi.when('role', {
    is: 'veterinarian',
    then: Joi.string().min(3).max(100).required().messages({
      'any.required': 'License number is required for veterinarian registration',
      'string.min': 'License number must be at least 3 characters',
    }),
    otherwise: Joi.string().optional().allow('').strip(),
  }),
  yearsOfExperience: Joi.when('role', {
    is: 'veterinarian',
    then: Joi.number().integer().min(0).max(60).optional(),
    otherwise: Joi.any().strip(),
  }),
  specializations: Joi.when('role', {
    is: 'veterinarian',
    then: Joi.array().items(Joi.string().max(100)).max(10).optional().default([]),
    otherwise: Joi.any().strip(),
  }),
  qualifications: Joi.when('role', {
    is: 'veterinarian',
    then: Joi.array().items(Joi.string().max(100)).max(10).optional().default([]),
    otherwise: Joi.any().strip(),
  }),
  clinicName: Joi.when('role', {
    is: 'veterinarian',
    then: Joi.string().max(255).optional().allow(''),
    otherwise: Joi.any().strip(),
  }),
  consultationFee: Joi.when('role', {
    is: 'veterinarian',
    then: Joi.number().min(0).optional().default(0),
    otherwise: Joi.any().strip(),
  }),
  // §17.2: registration is blocked until policies are acknowledged
  acceptTerms: Joi.boolean().valid(true).required().messages({
    'any.only': 'You must accept the Terms of Service and Privacy Policy to register',
    'any.required': 'You must accept the Terms of Service and Privacy Policy to register',
  }),
});

// Sign in with an email OR a mobile number. `identifier` is the new name; `email` is still accepted so older
// clients keep working. Either one must be present.
const emailOrPhone = Joi.string().trim().max(255).custom((value: string, helpers: any) => {
  if (value.includes('@')) {
    const { error } = Joi.string().email({ tlds: { allow: false } }).validate(value);
    if (error) return helpers.error('any.invalid');
    return value;
  }
  return normalizePhone(value) ? value : helpers.error('any.invalid');
}).messages({ 'any.invalid': 'Enter a valid email address or a 10-digit mobile number.' });

export const loginSchema = Joi.object({
  identifier: emailOrPhone,
  email: emailOrPhone,
  password: Joi.string().required().messages({ 'any.required': 'Password is required' }),
}).or('identifier', 'email').messages({ 'object.missing': 'Enter your email or mobile number.' });

export const refreshTokenSchema = Joi.object({
  refreshToken: Joi.string().required().messages({ 'any.required': 'Refresh token is required' }),
});

export const logoutSchema = Joi.object({
  refreshToken: Joi.string().required().messages({ 'any.required': 'Refresh token is required' }),
});

export const forgotPasswordSchema = Joi.object({
  email: Joi.string().email().required().max(255).lowercase().trim().messages({
    'string.email': 'Please provide a valid email address',
    'any.required': 'Email is required',
  }),
});

export const resetPasswordSchema = Joi.object({
  token: Joi.string().length(64).hex().required().messages({
    'string.length': 'Invalid or malformed reset token',
    'string.hex': 'Invalid or malformed reset token',
    'any.required': 'Reset token is required',
  }),
  newPassword: newPasswordRule('New password is required'),
});

// Change password (CPW-002): the current one (checked in PasswordChangeService, never here) and the new one under the one rule.
export const changePasswordSchema = Joi.object({
  currentPassword: Joi.string().max(256).required().messages({
    'any.required': 'Type your current password.', 'string.empty': 'Type your current password.',
  }),
  newPassword: newPasswordRule('Choose a new password.'),
  confirmPassword: Joi.any().strip(),
});

// FRM-024: the Register page's anonymous measuring events (RegistrationFunnelService). Field NAMES only, never values.
export const registrationEventSchema = Joi.object({
  visitKey: Joi.string().pattern(/^[A-Za-z0-9-]{8,40}$/).required(),
  event: Joi.string().valid('start', 'refused', 'finished').required(),
  role: Joi.string().max(32).allow(null, '').optional(),
  fields: Joi.array().items(Joi.string().max(32)).max(12).default([]),
  source: Joi.string().valid('form', 'server').default('form'),
});
