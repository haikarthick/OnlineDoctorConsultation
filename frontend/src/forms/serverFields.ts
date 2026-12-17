/**
 * A server refusal that is about ONE field is shown on that field (FRM-009), not only in a banner far from it.
 * The server's refusal codes (backend `ValidationError(..., code)` and `formRefusal` RULE_CODES) name the field they are about;
 * this is the one table that says which. A code not listed here stays a banner message. Field names are the form's own.
 */
export const SERVER_CODE_FIELD: Record<string, string> = {
  AU_EMAIL_TAKEN: 'email',
  VAL_EMAIL: 'email',
  AU_PHONE_TAKEN: 'phone',
  AU_PHONE_INVALID: 'phone',
  VAL_PHONE: 'phone',
  VAL_FIRST_NAME_SHORT: 'firstName',
  VAL_FIRST_NAME_LETTERS: 'firstName',
  VAL_LAST_NAME_LETTERS: 'lastName',
  AU_LICENSE_NEEDED: 'licenseNumber',
  VAL_PASSWORD_SHORT: 'password',
  VAL_PASSWORD_MIX: 'password',
}
