# Admin screens are English-only (owner decision 2026-12-10)

The platform admin is one person, the owner, and works in English. Translating admin screens costs effort and has no reader.
**Admin-only screens are written in English and are not added to the six locales.**

## What counts as an admin-only screen

Decided by **who can open it**, not by folder name: a screen (page, tab, dialog, sheet) that only the platform role `admin`
can reach, behind an admin route guard. Today that is mostly `pages/admin/*`, `components/admin/*`, `components/userManagement/*`,
`components/systemSettings/*` and the admin tabs of master data, settlements, disputes, legal policies and similar.

**Not admin-only, so still translated in all six locales:**
- anything a `corporate_admin`, `hospital_staff`, `pharmacist`, `veterinarian`, `farmer`, `pet_owner` or groomer can open, even if an
  admin can open it too (hospital network modals, referral screens, the vet's own screens, grooming provider screens);
- anything the admin does **to** a person that the person then reads: notifications, emails, SMS, the text a suspended or rejected
  user sees, an approval or refusal message. Those are written for the **recipient**, in the recipient's language.
- a shared component or endpoint used by admin and by another role: it follows the other role (translated).

When unsure whether a screen is admin-only, check its route guard. If any non-admin role can open it, translate it.

## What does NOT change for admin screens

- **No error codes, ever.** Every refusal or failure still says in plain words what happened, why, and what to do next (CLAUDE.md
  "users never see error codes"). Only the language is relaxed, not the clarity. No HTTP codes, no `err.message`, no stack traces.
- **Forms still tell the admin what to fix** (H18, `docs/modules/forms.md`): `FormField`, `useFormErrors`, `noValidate`, no dead
  submit button. English field labels and sentences are fine; the guard still counts them.
- Design system, accessibility, no inline styles, scoped CSS, cross-module seamlessness, access gates (H15), tests: all unchanged.
- Admin screens may use plain English strings in JSX or schema labels. They need no `t()` call and no locale keys.

## What this means for future work

| Situation | Rule |
|---|---|
| New admin-only screen | English text in the component. No new locale keys, no `hi/kn/ml/ta/te` work, no native-review item. |
| Change to an existing admin screen | Keep the existing text as it is. Do not translate it, and do not move English into locale files. |
| Admin screen that already has translated keys | Leave them. Do not revert them and do not extend them. Nothing is removed for this decision. |
| Screen used by admin AND another role | Translate it (the other role needs it). |
| A message the admin triggers that a user reads (email, SMS, notification, refusal shown to the user) | Written for the recipient, in their language, with a code and a translated sentence where the project already does that. |
| Requirement ledger rows and reviews | A missing translation on an admin-only screen is not a gap and is never a blocker for "done". Mark the row `N/A (admin English-only, docs/modules/admin-language.md)`. |
| Reviewers (`ui-review`, `completeness-auditor`, `domain-reviewer`) | Do not report English text on an admin-only screen. Do report it on any screen another role can open. |

## Old open items closed by this decision

- WP-12 leftover "hardcoded English labels in admin, hospital and pharmacy dialogs": the **admin-only** part is closed. The
  hospital network, pharmacy and vet dialogs that non-admin roles open are **not** closed; they still need translating.
