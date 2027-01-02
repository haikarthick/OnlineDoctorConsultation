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
| Admin-only screens | English-only by owner decision (2026-12-10, `docs/modules/admin-language.md`): plain English labels and sentences, no locale keys; every other rule here still applies |
| The words | `frontend/src/locales/<lang>/modules/forms.json` (6 locales; not reviewed by native speakers, TEC-01) |
| Which server code lands on which field | `frontend/src/forms/serverFields.ts` |
| The 16px floor on phones | the FORMS ON A PHONE block at the end of `styles/modules.css` |

## Two hooks, one behaviour
- `useFormErrors(schema, values)` when the page keeps the values in state (almost every form).
- `useFormDataErrors(schema)` when the inputs are not controlled and the page reads them with `new FormData(form)`:
  `const { form, formProps, submit } = useFormDataErrors(schema)`, then `<form {...formProps} noValidate onSubmit={submit(handler)}>`.
  Write `noValidate` out in the tag as well: the guard looks for the word.
- A control that is not a native input (a list picker, a star rating) gets an anchor: pass the props of `FormField` to
  its search box (`fieldProps` on `SearchSelect`, `NetworkPatientPicker`, `PlacePicker`) or put `id`, `aria-invalid` and
  `aria-describedby` on a `div` with `tabIndex={-1}` around it.
- A field that exists only for one choice (opening hours for a custom-hours day) gets a rule that checks the other value
  and passes when the field is not shown; the check runs for every schema key even when its field is hidden.
- A dialog or sheet without a `<form>` follows the same rule: the main button stays enabled, its click handler calls `form.validate()` first. A button may be disabled only by state (a save running, nothing changed, nothing to send in a chat box); list it in the allowlist with a `why`.

## Moving an old screen over (WP-12)
A new screen starts on the pattern. Never add a file to `formsPattern.allowlist.json`.

## Measuring registration (FRM-024 / FRM-026)
The Register page reports anonymous events to `POST /auth/registration-events` (`RegistrationFunnelService`, migration 155):
`start` (first field typed), `refused` (the field names marked when Create account was pressed; `source: server` for a
server refusal mapped to a field, `other` when it is not about one field) and `finished`. A random id per visit
(sessionStorage) links them; no name, email, number, value or IP is stored, and rows go after 180 days. The admin
dashboard card `RegistrationFunnelCard` shows starts against finishes by role and the fields that stop people most.
A new field on Register must be added to `FUNNEL_FIELDS`, or it is counted as nothing.

## Open decisions for the owner
- The server accepts only English letters in first and last names (`registerSchema`, messages VAL_FIRST_NAME_LETTERS). A farmer
  cannot write their name in Tamil, Hindi or Kannada. The form rules accept any script and show the server's sentence on the
  field. Decide whether the server rule should change (printed documents need a font for each script first).
- The "Trusted by 3,000+ enterprises and 500+ hospitals" line on the register page is a fixed claim; confirm it is true.
