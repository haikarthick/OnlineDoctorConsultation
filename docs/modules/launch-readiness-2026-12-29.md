# Launch readiness sweep (2026-12-29)

Owner, 2026-12-29: "i want to publish this application to public to use.. before that, i want this entire application to
100 percent defect free and best usability standards across the users personas and modules.. verify this application
overall and fix any gaps in this without stopping".

Six independent read-only reviews ran on 2026-12-29 (security and isolation, backend logic and money, error messages,
usability per persona, translations, phone layout and visual). Each finding below was read in the code by the reviewer.
Status: **Fixed** (commit named), **Open** (being worked), **Owner** (change-protected or needs the owner's decision).
No automated check can prove "defect free"; this list is what a full read of the code found, and what the harness
(H1-H18) and runtime-verify already prove is not repeated here.

## Security (S)
| ID | Finding | Status |
|---|---|---|
| S0 | Platform admin seeded with the published password `Admin@123`; nothing forces a change in production | Fixed 441ee722 (live site refuses starter passwords; `npm run admin:password`) |
| S1 | Farm invitation taken over by typing the invitee's number on one's own profile | Fixed 441ee722 |
| S2 | `POST /dispensing` takes another network's prescription and any inventory row; no pharmacist check | Fixed 2026-12-29 (owner approved the network zone items): pharmacist or admin only; the prescription must be this network's and approved, and is claimed once; each line must be this pharmacy's own stock and never goes below zero (PH_* refusals, runtime-verify) |
| S3 | Stock adjustment updates any inventory row by id | Fixed 2026-12-29 (owner approved the network zone items): only this pharmacy's row of a product in its own network, never below zero |
| S4 | Vet personal email and phone readable by any signed-in user | Fixed 441ee722 |
| S5 | Marketplace buyer sets own unit price and quantity; unlimited reservations | Fixed |
| S6 | Clinic KYC documents served from `/uploads` without sign-in | Fixed 2026-12-29 (owner approved the network zone items): papers are stored private (Cloudinary authenticated), `/uploads/hospital-docs` answers not-found, and they open only through `GET /vet-hospitals/:id/documents/:docId/file` for the practice's people and the admin |
| S7 | Any network member edits or deactivates a network pharmacy; attaches another network's hospital | Fixed 2026-12-29 (owner approved the network zone items): creating, switching off, primary and licence need network-settings rights; the pharmacist edits only contact details; a hospital outside the network is refused; the settings screen shows what each person may change |
| S8 | Dispensing status edit has no role check | Fixed 2026-12-29 (owner approved the network zone items): pharmacist or admin; delivered and cancelled records stay closed |
| S9 | Grooming owner adds any user as staff by email without consent; reveals whether an email has an account | Fixed |
| S10 | Approved marketplace listing edited without re-review | Fixed |
| S11 | Public listing shows the auction reserve price | Fixed |
| S12 | Hospital director moves their own branch scope | Fixed 2026-12-29 (owner approved the network zone items): nobody changes their own role or branch (HN_SELF_SCOPE); a director places people only in their own branch |
| S13 | Socket role room taken from the token's role claim | Fixed |
| S14 | Staff vet search filters on email (account enumeration) | Fixed 2026-12-29 (owner approved the network zone items): the search matches names and specialisation only |
| S15 | Prescription and certificate letterhead defaults are placeholders ("123 Veterinary Avenue", "VET-REG-2024-001", vetcareplatform.com) printed on real documents until an admin replaces them in Admin > Settings | Fixed 2026-12-29 (owner: everything from the Admin template): one builder `templateFromSettings` for every paper; code and seed defaults no longer invent an address, phone, e-mail, website or number; migration 162 clears the old seeded values (an admin's own text is kept); empty fields are left off the paper; a clinic's own letterhead still wins. The admin fills the real details in Admin > Prescription / Certificate settings |

## Backend logic and money (L)
| ID | Finding | Status |
|---|---|---|
| L1 | Grooming orders can never be created (Joi date becomes a Date, slot check wants YYYY-MM-DD) | Fixed |
| L2 | Slot unique index frees only cancelled/missed; rescheduled, payment_expired, referred slots blocked forever; reschedule not in a transaction | Fixed |
| L3 | A slot already past today can be booked, then auto-refunded in full plus a bonus | Fixed |
| L4 | Booking can be cancelled from any state (double refund, refund after completion) | Fixed |
| L5 | Cancellation policy follows the account role, not the person's role on the booking | Fixed |
| L6 | Gateway refund sent before the payment row is locked (double refund on retry) | Fixed |
| L7 | Payment captured after expiry or cancellation is kept and never refunded | Fixed |
| L8 | Bonus credits come back as withdrawable balance on refund | Fixed |
| L9 | Grooming cancel and discretionary refunds can pay twice under concurrency | Fixed |
| L10 | Appointment times computed on the server clock (UTC), not India time | Fixed (businessInstant / calendarDay in utils/businessDate.ts; invoice financial years) |
| L11 | No-show marked before the appointment; English-only reply without message | Fixed |
| L12 | Doctor earning created twice when video end and complete arrive together | Fixed |
| L13 | Grooming slots can be overbooked (check then insert, no lock) | Fixed |
| L14 | Doctor withdrawal locks rows it did not sum | Fixed |
| L15 | Restarting checkout loses a payment made on the earlier order | Fixed |
| L16 | Daily alerts re-sent on every restart | Fixed for vaccine reminders (overdue at most once a day). Weekly network digest and pharmacy stock alerts fixed 2026-12-29: one per person per network-week / pharmacy-day (`dedupeKey`), and both now read in the person's language (NOTIF_DIGEST_*, NOTIF_PH_STOCK_*) |
| L17 | Rescheduled doctor-missed booking ends unpaid and cannot start | Fixed |
| L18 | Booking list runs the missed-booking sweep inside every request | Fixed |
| L19 | Page sizes not capped (`limit=-1` gives a server error) | Fixed |
| L20 | Legacy wallet path (payments off) credits twice on double cancel | Fixed (by the L4 cancel status guard) |
| L21 | Grooming add-on prices come from the customer | Fixed |

## Errors shown to people (E)
| ID | Finding | Status |
|---|---|---|
| E1 | Consultation room: failed allergy/vaccination/record load shows "No known allergies" | Fixed |
| E2 | Network leave request sends snake_case fields, always refused, silent | Fixed 2026-12-29 (owner approved the network zone items): the form sends the fields the server reads and offers exactly the leave kinds it accepts; dates checked; refusals and success shown in the form and tab |
| E3 | Leave approve/reject silent; hard-coded English reason | Fixed 2026-12-29 (owner approved the network zone items): the decider types their own reason; nobody decides their own leave; a decided request stays decided; results shown; buttons labelled |
| E4 | Settings: failed vet profile load leaves a blank form whose Save wipes the profile | Fixed |
| E5 | Pending policy modal accept fails silently and blocks the app | Fixed |
| E6 | Wallet: failed load shows a 0 balance | Fixed |
| E7 | Payments history: failed load shows "no payments"; receipt tap does nothing | Fixed |
| E8-E9 | Vet earnings: withdrawal cancel silent; failed payout load shows "not saved" | Fixed |
| E10 | Manage schedule: failed load shows an empty schedule | Fixed |
| E11 | Inpatient status change silent | Fixed |
| E12 | Hospital workflow cases/referrals load silent | Fixed |
| E13 | Hospital booking: failed pet list hides the picker, books with no animal | Fixed |
| E14 | Book consultation: farm groups load silent | Fixed |
| E15 | Eight farm intelligence pages fail silently to empty | Fixed |
| E16 | Video call stays "Connecting" forever on offer failure | Fixed |
| E17 | Wrong file type or oversized upload answered as a server fault | Fixed |
| E18 | Tier4 controller blames the user for server faults | Fixed |
| E19-E20 | Developer field lists as refusal text (network routes) | Fixed 2026-12-29 (owner approved the network zone items): 52 refusals on the network, pharmacy, invite and subscription routes now carry a plain sentence and a code, translated in six languages |
| E21-E22 | Settings: role-change cancel and data summary silent | Fixed |
| E23 | Animal timeline failed load shows "no history" | Fixed |
| E24 | Withdrawal banner / antibiotic history render nothing when the check fails | Fixed |
| E25-E27 | Admin screens: System Settings, Payment Management, Staff Settings saves silent | Fixed |
| E28 | Animals: hard-coded English pop-up alert | Fixed |
| E29 | Grooming, nutrition and farm-records answer a bare "Not found" when switched off or the groomer has no access | Fixed (GEN_FEATURE_OFF, GR_PROVIDER_NOT_FOUND) |
| E30 | Marketplace reservation refusals were server faults in English only | Fixed (MP_* codes) |

## Usability (U)
| ID | Finding | Status |
|---|---|---|
| U1 | Unpaid booking (payment_pending) shows in no list; cannot pay later | Fixed |
| U3 | Animals list shows only the first 20 | Fixed |
| U4 | Animals: failed load looks like "no animals" | Fixed |
| U6 | Account closure "fix" links go to pages that do not exist | Fixed |
| U7 | Forgot password says "email sent" when the request failed | Fixed |
| U8-U9 | Booking: failed slot or farm load looks like "no slots" | Fixed |
| U10, U25, U29 | Consultations, payments, prescriptions capped with no paging | Fixed |
| U11-U12 | Dashboard counts wrong past 50; staff dashboard shows zeros on failure | Fixed |
| U14 | Discharge is one tap with no confirmation | Fixed |
| U16-U17 | Marketplace publish/reserve/deal no busy state; bid fails silently | Fixed |
| U18 | Marketplace auto-fill copies private medical notes into a public ad | Fixed |
| U19 | Remove/delete without confirmation (groomer, vet schedule) | Fixed |
| U20 | Printed health passport all English, raw species codes | Fixed |
| U22-U23 | Health record dates accept the future; next-due before given | Fixed |
| U24 | Herd medical tables on phones | Fixed |
| U27 | Grooming service price/duration/tax unchecked | Fixed |
| U28 | Prescription patient picker without search | Fixed |
| U30-U31 | Saved-search delete unlabeled; grooming schedule accepts past dates | Fixed |

## Translations (I) and visual (V)
| ID | Finding | Status |
|---|---|---|
| I1 | Maintenance screen always English | Fixed |
| I2-I40 | ~517 hard-coded English strings on non-admin screens in ~80 files (list: reviewer scan) | Fixed 2026-12-29: every non-admin screen outside the network zone now reads from the six locale files (certificate writer, maps, disease forecast, hospital visits, vet search/cards/profile, certificates, booking steps, reports, referral/triage/check-in/admit dialogs, sustainability, genomics, timeline, chat, IoT, wallet, wellness, sign-in fallback). Left by rule: admin-only screens (English, owner decision 2026-12-10), brand name, example IDs. Waiting for the owner: strings inside the network-hospital, clinic-management and pharmacy screens (protected zone). |
| I19 | Cancel reason presets English in kn and ml | Fixed |
| I-TEST | Public home page shows invented testimonials with Western names | Fixed 2026-12-29 in the home redesign (home-page-ledger HP-010/011): invented testimonials and numbers removed; real ones only from Admin > Home page and brand with the person's consent, off by default (owner decision 2026-12-29) |
| V1-V7 | Login/register contrast, form below the fold on phones, role picker cramped, card slide-in, focus ring removed | Fixed |
| V8-V10 | Unscoped `.section-title`, `.stat-label`, `.empty-text` restyle other pages | Fixed (the pharmacy page's own `.stat-label` scoped 2026-12-29) |
| V11-V17 | Tables clipped on phones, 100vh under the tab bar, chat button covered, modals not scrollable | Fixed |
| V18-V25 | Menu labels cut, low-contrast greys, status colours inconsistent | Fixed (network and pharmacy greys darkened 2026-12-29) |
| V26-V28 | 45 icon-only buttons without labels; English aria-labels | Fixed (the 18 close buttons on network, clinic-management and pharmacy dialogs labelled 2026-12-29; those screens' remaining English text translated) |
| V29 | Hospital workflow stage names untranslated | Fixed |
| V30-V34 | Primary button colours differ; sticky hover on touch; letter-spacing on Indic scripts | Fixed, except V31 (card corner radii differ slightly, cosmetic): Open, low |
