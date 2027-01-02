/**
 * The one answer a rejected form gets (TEC-02). A request that fails its schema is told which fields to fix, by their
 * keys; the screen says those names in the person's language (frontend locales `formFields`). Where a schema has its own
 * rule sentence (password strength, a mobile number) that sentence has a code and is said instead.
 * Joi's technical text (`"name" is required`) is never sent.
 */

interface JoiDetail {
  message: string;
  type: string;
  path: (string | number)[];
}

export interface FormRefusal {
  code: string;
  message: string;
  params?: { fields: string };
}

/** A schema's own sentence -> its translation code. */
export const RULE_CODES: Record<string, string> = {
  'Please provide a valid email address': 'VAL_EMAIL',
  'First name must be at least 2 characters': 'VAL_FIRST_NAME_SHORT',
  'First name can only contain letters, spaces, hyphens, and apostrophes': 'VAL_FIRST_NAME_LETTERS',
  'Last name can only contain letters, spaces, hyphens, and apostrophes': 'VAL_LAST_NAME_LETTERS',
  'Please provide a valid mobile number': 'VAL_PHONE',
  'Please enter a valid mobile number, for example 98765 43210.': 'VAL_PHONE',
  'Password must be at least 8 characters': 'VAL_PASSWORD_SHORT',
  'Password must contain at least one uppercase letter, one lowercase letter, and one number': 'VAL_PASSWORD_MIX',
  'Password must be at least 8 characters.': 'VAL_PASSWORD_SHORT',
  'Password must contain at least one uppercase letter, one lowercase letter, and one number.': 'VAL_PASSWORD_MIX',
  'That password is published with the software, so anyone could know it. Choose a different password.': 'VAL_PASSWORD_STARTER',
  'Type your current password.': 'AU_PW_CURRENT_MISSING',
  'Role must be one of: pet_owner, farmer, veterinarian, corporate_admin, groomer': 'VAL_ROLE',
  'You must accept the Terms of Service and Privacy Policy to register': 'VAL_TERMS',
  'You must accept the Terms of Service and Privacy Policy to create your account': 'VAL_TERMS',
  'Enter your email or mobile number.': 'VAL_LOGIN_MISSING',
  'Enter a valid email address or a 10-digit mobile number.': 'VAL_LOGIN_FORMAT',
  'Invalid or malformed reset token': 'VAL_RESET_LINK',
  'Reset token is required': 'VAL_RESET_LINK',
  'Refresh token is required': 'VAL_SIGN_IN_AGAIN',
  'Symptom description must be at least 10 characters': 'VAL_SYMPTOMS_SHORT',
  'Scheduled date must be in the future': 'VAL_FUTURE_DATE',
  'At least one field must be provided for update': 'VAL_NOTHING_CHANGED',
  'Date must be YYYY-MM-DD': 'VAL_DATE',
  'Time must be HH:MM format': 'VAL_TIME',
  'Code may contain only lower-case letters, digits and underscores (for example "lactating").': 'VAL_CODE_FORMAT',
};

const humanize = (key: string) => key.replace(/Id$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_.]/g, ' ').toLowerCase();

export function formRefusal(details: JoiDetail[]): FormRefusal {
  const ruled = details.find(d => RULE_CODES[d.message]);
  if (ruled) return { code: RULE_CODES[ruled.message], message: ruled.message };

  // The deepest named step of each path (a list position is not a name).
  const fields = [...new Set(details.map(d => [...d.path].reverse().find(p => typeof p === 'string') as string | undefined)
    .filter((f): f is string => !!f))].slice(0, 5);
  if (!fields.length) return { code: 'FORM_INVALID', message: 'Some details are missing or not valid. Check the form and try again.' };

  const missing = details.every(d => d.type === 'any.required' || d.type === 'string.empty');
  const names = fields.map(humanize).join(', ');
  return {
    code: missing ? 'FORM_MISSING' : 'FORM_CHECK',
    message: missing ? `Please fill in: ${names}.` : `Please check: ${names}.`,
    params: { fields: fields.join('|') },
  };
}
