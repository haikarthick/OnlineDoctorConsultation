# Forms: telling people what to fix

Owner request 2026-12-09. Rules: `docs/DESIGN_SYSTEM.md` section 5c. Ledger: `docs/modules/forms-ledger.md`.
Plan: work packages WP-11 (shared layer + reference screens, done), WP-12 (every remaining screen), OG-06 (real-user test, owner).

## Build a form
```tsx
const schema: FormSchema = {
  email: { id: 'reg-email', label: t('register.email'), rules: [required(t('register.email')), email] },
}
const form = useFormErrors(schema, { email })             // values by field name, as strings
<form noValidate onSubmit={e => { e.preventDefault(); if (!form.validate()) return; save() }}>
  <FormField form={form} name="email" label={t('register.email')} required>
    {p => <input {...p} type="email" inputMode="email" autoComplete="email" value={email} onChange={...} />}
  </FormField>
  <FormErrorSummary form={form} />        // above the button; shows from 2 problems
  <div className="ff-actions"><button type="submit" disabled={saving}>...</button></div>
</form>
```
A server refusal about one field: `form.setServerError('email', userMessage(err))` (see `forms/serverFields.ts`).
`id` is optional; set it only where a test or link already uses the id.

## I want to change X
| Change | Edit only |
|---|---|
| What counts as a valid email, mobile, name, password | `frontend/src/forms/rules.ts` (mirrors `backend/src/services/sms/phone.ts` and `middleware/validation/auth.ts`) |
| When an error shows, where focus goes, scroll position | `frontend/src/forms/useFormErrors.ts` |
| How a field, its mark, message, checklist or summary look | `frontend/src/forms/FormField.tsx` + `forms.css` (`ff-` classes) |
| The words | `frontend/src/locales/<lang>/modules/forms.json` (6 locales; not reviewed by native speakers, TEC-01) |
| Which server code lands on which field | `frontend/src/forms/serverFields.ts` |
| The 16px floor on phones | the FORMS ON A PHONE block at the end of `styles/modules.css` |

## Moving an old screen over (WP-12)
Convert the form, then run `UPDATE_FORMS_ALLOWLIST=1 npx vitest run src/guards/formsPattern.guard.test.ts` so its
entry leaves `formsPattern.allowlist.json` (the guard fails until you do). Keep existing element ids (tests use them).

## Open decisions for the owner
- The server accepts only English letters in first and last names (`registerSchema`, messages VAL_FIRST_NAME_LETTERS). A farmer
  cannot write their name in Tamil, Hindi or Kannada. The form rules accept any script and show the server's sentence on the
  field. Decide whether the server rule should change (printed documents need a font for each script first).
- The "Trusted by 3,000+ enterprises and 500+ hospitals" line on the register page is a fixed claim; confirm it is true.
