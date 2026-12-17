/**
 * Form rules - the ONE place that decides whether a typed value is acceptable (FRM-003, FRM-012).
 *
 * A rule gets the value and returns `null` (fine) or the i18n key of the sentence to show. The sentence says what is wrong
 * and how to fix it, in the person's language (locales `forms.json`). A rule never throws and never returns raw text.
 * Values are checked AFTER being cleaned the way a person expects (spaces trimmed, a phone with dashes accepted), so a
 * harmless typing habit is never an error.
 */

/** What a rule answers: nothing wrong, or the i18n key + values for the sentence. */
export type FieldError = null | { key: string; params?: Record<string, string | number> }
export type Rule = (value: string, values: Record<string, unknown>) => FieldError

const ok: FieldError = null

/** A value the person would call empty: nothing, or only spaces. */
export const isBlank = (v: unknown): boolean => v === undefined || v === null || String(v).trim() === ''

/** Must be filled in. The sentence names the field by its label so it is never a generic "all fields required". */
export const required = (label: string): Rule => v => (isBlank(v) ? { key: 'forms.required', params: { field: label } } : ok)

/** A choice (select, radio) that must be made. */
export const chosen = (label: string): Rule => v => (isBlank(v) ? { key: 'forms.choose', params: { field: label } } : ok)

/** A box that must be ticked; the value is 'true' when ticked. */
export const ticked = (key: string): Rule => v => (v === 'true' ? ok : { key })

export const minLength = (label: string, min: number): Rule => v =>
  (isBlank(v) || v.trim().length >= min ? ok : { key: 'forms.minLength', params: { field: label, min } })

/** Letters of ANY script (Hindi, Tamil, Kannada ...), spaces, dots, hyphens and apostrophes - a name is never rejected for its script. */
export const personName = (label: string, min = 2): Rule => (v): FieldError => {
  if (isBlank(v)) return ok
  const s = v.trim()
  if (s.length < min) return { key: 'forms.minLength', params: { field: label, min } }
  return /^[\p{L}\p{M}\s'.-]+$/u.test(s) ? ok : { key: 'forms.nameLetters', params: { field: label } }
}

/** An email address: something@something.tld. Case and surrounding spaces do not matter. */
export const email: Rule = v => (isBlank(v) || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim()) ? ok : { key: 'forms.email' })

/**
 * A mobile number the way people type it: "98765 43210", "+91-98765-43210", "09876543210", "919876543210".
 * Mirrors `normalizePhone` in backend/src/services/sms/phone.ts (India default; another country needs the +).
 */
export function normalizeMobile(input: string): string | null {
  let s = (input || '').trim()
  if (!s) return null
  const plus = s.startsWith('+') || s.startsWith('00')
  s = s.replace(/^00/, '').replace(/[^\d]/g, '')
  if (!s) return null
  let full: string
  if (plus) full = s
  else if (s.length === 12 && s.startsWith('91')) full = s
  else if (s.length === 11 && s.startsWith('0')) full = `91${s.slice(1)}`
  else if (s.length === 10) full = `91${s}`
  else return null
  if (full.length < 8 || full.length > 15) return null
  if (full.startsWith('91') && !/^91[6-9]\d{9}$/.test(full)) return null
  return `+${full}`
}
export const mobile: Rule = v => (isBlank(v) || normalizeMobile(v) ? ok : { key: 'forms.mobile' })

/** The password rules, one by one - shown as a live checklist (FRM-005) and checked on submit. Same rules as the server (auth.ts registerSchema). */
export const PASSWORD_RULES = [
  { id: 'length', key: 'forms.pw.length', test: (v: string) => v.length >= 8 },
  { id: 'upper', key: 'forms.pw.upper', test: (v: string) => /[A-Z]/.test(v) },
  { id: 'lower', key: 'forms.pw.lower', test: (v: string) => /[a-z]/.test(v) },
  { id: 'digit', key: 'forms.pw.digit', test: (v: string) => /\d/.test(v) },
] as const

export const passwordRules = (label: string): Rule => v => {
  if (isBlank(v)) return { key: 'forms.required', params: { field: label } }
  return PASSWORD_RULES.every(r => r.test(v)) ? ok : { key: 'forms.passwordWeak' }
}

/** Must equal another field (confirm password). */
export const sameAs = (otherName: string, key = 'forms.passwordMismatch'): Rule => (v, values) =>
  (v === String(values[otherName] ?? '') ? ok : { key })

/** A number between two limits (empty is fine - pair with `required` when it must be given). */
export const numberBetween = (label: string, min: number, max: number): Rule => v => {
  if (isBlank(v)) return ok
  const n = Number(v)
  return Number.isFinite(n) && n >= min && n <= max ? ok : { key: 'forms.numberBetween', params: { field: label, min, max } }
}

/** Run rules in order; the first complaint wins (one thing to fix at a time). */
export function firstError(rules: Rule[], value: string, values: Record<string, unknown>): FieldError {
  for (const rule of rules) {
    const e = rule(value, values)
    if (e) return e
  }
  return ok
}

/** Clean a value the way a person means it, before it is sent: trimmed; email lower-cased; phone left as typed (the server stores E.164). */
export const cleanText = (v: string): string => v.trim().replace(/\s{2,}/g, ' ')
export const cleanEmail = (v: string): string => v.trim().toLowerCase()

/** Must be filled in, with the screen's own sentence (sign-in says "Enter your password." rather than naming a field). */
export const requiredMsg = (key: string): Rule => v => (isBlank(v) ? { key } : ok)

/** The sign-in box takes an email OR a mobile number; anything with an @ is judged as an email, the rest as a mobile number. */
export const emailOrMobile = (key: string): Rule => v => {
  if (isBlank(v)) return ok
  const s = v.trim()
  return (s.includes('@') ? /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) : normalizeMobile(s)) ? ok : { key }
}

/** A date that must not come before another field's date (end after start). Empty passes; "required" is a separate rule. */
export const notBefore = (otherName: string, key = 'forms.endBeforeStart'): Rule => (v, values) =>
  isBlank(v) || isBlank(values[otherName]) || String(v) >= String(values[otherName]) ? ok : { key }

/** A number greater than zero. Empty passes; "required" is a separate rule. */
export const positiveNumber = (label: string): Rule => v => {
  if (isBlank(v)) return ok
  const n = Number(String(v).trim())
  return Number.isFinite(n) && n > 0 ? ok : { key: 'forms.positiveNumber', params: { field: label } }
}
