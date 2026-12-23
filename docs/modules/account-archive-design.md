# Account archive, admin view-as and admin act-as - design (EN-16)

Status: DESIGN ONLY, 2026-12-19. No application code is written by this document. Rows: VPR-198 to VPR-201 (owner decisions
2026-12-16, `docs/modules/vet-practice-ledger.md:183-186`) and VPR-219 to VPR-240 (slices and cross-module links, this pass).
Package: EN-16 in `docs/modules/master-plan.md`. Rules applied: single source of truth, seamless across roles, no error codes
shown, H15 (no one reaches another person's data), admin screens English only, first-time user with no training.

Owner decisions this design implements (2026-12-16, verbatim intent):
- Deleting an account only archives it; nothing is physically removed; the admin can restore it.
- Admin "view as": read-only, with export, every view audited with a reason.
- Admin "act as": needs a reason AND the admin's own password again, is time limited, red banner naming the person and the
  admin, every change records both people, can never see or change the person's password or approve money payouts, the person
  is told while it is active. Screens say "entered by admin on behalf of <person>".

---------------------------------------------------------------------------------------------------------------------------
## 1. Current state (grep-verified 2026-12-19)

### 1.1 How an account is created, paused, closed today

| Step | Where | Fact |
|---|---|---|
| Created | `backend/src/services/UserService.ts:32` | `INSERT INTO users (... is_active, account_status ...)`; other writers: `VetHospitalService.ts:1239,1289,1384` (staff, desk walk-in), `hospitalNetwork/enrollment.ts:354` (network walk-in) |
| Table | `docker/init.sql:29-48` | `is_active BOOLEAN DEFAULT true`; `account_status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (... IN ('active','pending_approval','frozen','suspended'))` (lines 37-39); `freeze_reason`, `frozen_at`, `frozen_by` (40-42); later columns `sessions_revoked_at` (7263), `desk_unclaimed`, `desk_hospital_id` (8769-8770), `village`, `language`, `email_notifications` |
| Role CHECK | `docker/init.sql:34` | includes a dead `support` value; rewritten on boot at `backend/src/utils/database/seed/phase3NetworkSubscriptions.ts:111-114` and `phase4Pharmacy.ts:157-159` |
| Approve | `AdminService.ts:139-142` | `pending_approval` -> `active`, `is_active = true` |
| Reject | `AdminService.ts:165-169` | `pending_approval` -> `suspended`, `is_active = false`, reason stored |
| Freeze / unfreeze | `AdminService.ts:180-184`, `194-198` | `active` or `pending_approval` -> `frozen`, `is_active = false`, `freeze_reason`, `frozen_by`, `frozen_at`; unfreeze clears them |
| Suspend / reactivate | `AdminService.ts:208-212`, `222-226` | same fields with `suspended` |
| Routes | `backend/src/routes/admin-and-permissions.routes.ts:35-41` | all `authMiddleware, roleMiddleware(['admin'])`; password reset by admin at `:44-72` (writes an `audit_logs` row `user.password_reset`); secondary roles `:75-108` |
| Deleted | NOT PRESENT | no `DELETE FROM users` anywhere in `backend/src` (grep), no `DELETE /users` or `/admin/users/:id` route (`runtime-verify.js:9066-9067` probes it: "no hard user delete route in the app"); no "delete my account" screen in `frontend/src/pages/Settings.tsx` (grep for delete-account text in `frontend/src` finds only `pages/admin/ComplianceDashboard.tsx:383,409` prose that promises "soft-delete ... deactivation") |
| Existing proof | `backend/scripts/runtime-verify.js:9025-9067` (VPR-017) | rolled-back raw deletes on the deployed schema; check at 9044: deleting a person with clinical records must be refused by the database |
| Boot rewrite | `phase1GeneralSafetyNets.ts:187-193` | on EVERY boot: `DROP CONSTRAINT users_account_status_check` then `ADD CONSTRAINT ... CHECK (account_status IN ('active','pending_approval','frozen','suspended'))`, each `.catch(() => {})`; `:204-207` sets `account_status = 'suspended'` where `is_active = false AND account_status = 'active'` |

DEFECT the design must close (high risk, found in this pass): if the CHECK gets a fifth value in `init.sql` and a migration but
NOT in `phase1GeneralSafetyNets.ts:192`, the next boot drops the good constraint, the re-add fails on existing `archived` rows,
the failure is swallowed, and the table is left with NO constraint at all (this is the memory "legacy-selfheal-clobbers-migrations").
So the value is added in all four places in one slice (VPR-219, VPR-237).

### 1.2 Foreign keys from `users.id` and their delete rule

Counted from `docker/init.sql` (every `REFERENCES users(id)`, table resolved by the nearest `CREATE TABLE` / `ALTER TABLE`):
43 CASCADE, 10 RESTRICT, 132 SET NULL, 43 NO ACTION (228 in all). The deployed rule is the one in `pg_constraint`; the journey at
`runtime-verify.js:9034-9036` already prints the totals.

- CASCADE (a real delete would wipe these): `vet_profiles.user_id`, **`animals.owner_id`**, `enterprise_members.user_id`,
  `movement_records.recorded_by`, `vet_schedules.veterinarian_id`, `vet_date_overrides.veterinarian_id`, `vet_blocked_slots.veterinarian_id`,
  `video_sessions.host_user_id/participant_user_id`, `chat_messages.sender_id`, **`prescriptions.pet_owner_id`**, `sessions.user_id`,
  `notifications.user_id`, `reviews.reviewer_id/veterinarian_id`, `wallets.user_id`, `wallet_withdrawal_requests.user_id`,
  `staff_positions.user_id`, **`inpatient_admissions.owner_id/admitted_by`**, `refresh_tokens.user_id`, `hospital_doctors.doctor_id`,
  `vaccine_certificate_log.generated_by`, `hospital_network_members.user_id`, `patient_data_consent.owner_id/granted_to_user_id`,
  `hospital_patient_invites.invited_by`, `role_change_requests.user_id`, `hospital_staff_invites.invited_by`, `staff_leave_requests.user_id`,
  `marketplace_threads.buyer_id/seller_id`, `marketplace_messages.sender_id`, `marketplace_favorites.user_id`,
  `marketplace_saved_searches.user_id`, `marketplace_reports.reporter_id`, `user_roles.user_id`, `grooming_providers.owner_user_id`,
  `grooming_provider_staff.user_id`, `farm_event_receipts.user_id`, `group_share_codes.created_by`, `nutrition_ingredients.owner_id`,
  `review_reactions.user_id`.
- RESTRICT (a real delete is refused): `consultations.veterinarian_id`, `enterprises.owner_id`, `bookings.veterinarian_id`,
  `prescriptions.veterinarian_id`, `vet_hospitals.owner_id`, `network_security_audit.actor_id`, `prescription_reviews.pharmacist_id`,
  `dispensing_records.pharmacist_id`, `withdrawal_requests.doctor_id`, `doctor_earnings.doctor_id`.
- NO ACTION (refused): `marketplace_listings.seller_id`, `marketplace_bids.bidder_id`, `marketplace_orders.buyer_id/seller_id`,
  `marketplace_inquiries`, `marketplace_transactions`, `vet_certificates.*`, `clinical_data_access_log.accessed_by`, `health_observations.observer_id`,
  `financial_records.recorded_by`, `traceability_events`, `workforce_tasks`, `ai_chat_sessions.user_id`, `wellness_scorecards.owner_id`, and 30 more
  "who made it" columns.
- SET NULL (record survives but its author or owner link is lost): `consultations.user_id`, `bookings.pet_owner_id`, `medical_records.user_id/veterinarian_id`,
  `payments.user_id/payer_id/payee_id`, `audit_logs.user_id`, `grooming_orders.pet_owner_id`, `farm_daily_records.recorded_by`, `appointment_queue.owner_id`,
  `workflow_cases.owner_id`, and about 120 "created_by / approved_by / recorded_by" columns.

Consequence: a physical delete would erase animals and prescriptions (CASCADE) and blank owners and payers (SET NULL).
That is why the owner chose archive; the design adds a CI guard that forbids `DELETE FROM users` in `backend/src` (VPR-219).
Reviews: `reviews.reviewer_id` CASCADE (`init.sql:667`) - an archived reviewer keeps the review; the name is shown as "Former user" (VPR-232).

### 1.3 What the request path does per call (`backend/src/middleware/auth.ts`)

1. `:19-24` bearer token verified, `HS256`. 2. `:31` one query: `SELECT id, role, sessions_revoked_at, account_status FROM users` (falls
back to a two-column query on undefined-column error `42703`, `:32-35`; in that fallback `account_status` is undefined, so a database
without the column treats everyone as active). 3. `:36-39` missing user -> 401 with a plain sentence. 4. `:40-43` token issued before
`sessions_revoked_at` -> 401 "signed out on all devices". 5. `:47-51` `frozen` or `suspended` -> 403 `AU_ACCOUNT_PAUSED` with an
English message (translated by code in `frontend/src/locales/<lang>/modules/serverMessages.json:39`; proven at `runtime-verify.js:8709`).
6. `:53-55` sets `req.userId`, `req.userRole` (database role, not the token claim), `req.token`. 7. `:63-74` `req.userRoles` = primary role plus
`user_roles` rows. `pending_approval` is NOT stopped here (only at sign-in, below) - correct for registration review, noted so archive does not copy it.
Not stopped here: an `is_active = false` row whose status is still `active` (the boot self-heal at `phase1GeneralSafetyNets.ts:204-207`
converts those to `suspended` on next boot).

Sign-in (`backend/src/controllers/AuthController.ts`): messages by status at `:12-26` (`pending_approval`, `frozen`, `suspended`; all English
text, shown as typed by the client - NOT translated, a defect for archive wording, see 2.7); the status gate is after the password check
(`:197-203`, so it does not reveal that the account exists); access token via `SecurityUtils.generateToken` (`:205`), default life `24h`
(`backend/src/config/index.ts:57`, `JWT_EXPIRES_IN`); refresh token from `RefreshTokenService.createToken` (`:211`), 7 days
(`services/RefreshTokenService.ts:58`); refresh refuses a non-`active` status (`:270-274`). Logout all devices and the admin "sign out
everywhere" both write `sessions_revoked_at = NOW()` (`AuthController.ts:307`, `AdminController.ts:326`). The browser keeps the tokens in
`localStorage` keys `authToken`, `authUser`, `refreshToken` (`frontend/src/services/api/core.ts:33,59-76`; `frontend/src/context/AuthContext.tsx`).

Other readers of status or `is_active` today (the list the archive sweep starts from):
vet search `VetProfileService.ts:127,131`; vet schedule list `ScheduleService.ts:395`; staff workflow vet list `StaffWorkflowService.ts:49`
and staff list (returns `account_status`) `:129`; clinic doctor list `VetHospitalService.ts:696-702` (hides paused doctors from everyone but the
clinic owner and admin, VPR-196); booking a paused vet refused `BookingService.ts:552-553`; referral vet check `payment/ReferralService.ts:41`;
practice `PracticeService.ts:24`; network vet lists `hospital-network.routes.ts:269,473` (network zone); prescription patient picker
`core-clinical.routes.ts:334` (`is_active = true`); batch share page `BatchShareService.ts:33`; email gate `NotificationService.ts:54`
(`is_active = true`); password reset and forgot-password refuse frozen or suspended `core-clinical.routes.ts:81,164`; staff invite accept
`VetHospitalService.ts:1311-1316`.

Readers that do NOT look at the owner's status today (gaps archive must close): marketplace list and detail
(`MarketplaceService.ts:139-142` filters only `admin_approved`; seller joined at `:174,199`); desk search (`DeskLookupService.ts:85-92` filters
`a.is_active` of the animal and `u.desk_unclaimed`, not `u.is_active`); owner animal lists (`AnimalService.ts:288,326,335,373,420,429`);
farm lists of members (`EnterpriseService.ts:129,151,172,314,326` join `users`); reviews list (`ReviewService.ts:162`);
`FarmAccessService.ts:91,163-164,184,191` (members, `is_active` of the member row only); `AnimalAccessService.ts:49-119`
(decides on animal, owner id, consent, enrolment; never on the owner's account status).

`animals.is_active` already means "the owner removed this animal" (`AnimalService.ts:518-521`). It must NOT be reused for archive: restore could
not tell an animal the person removed from one hidden by archive. One fact, one place: the owner's account status decides.

### 1.4 Audit and actor columns that exist

`audit_logs` (`init.sql:684-699`): `user_id` (SET NULL), `user_email`, `action`, `entity_type`, `entity_id`, `details JSONB`, `old_values`, `new_values`,
`ip_address`, `user_agent`, timestamps. Writer service `backend/src/services/AuditService.ts:53` (`log`), PHI access log `:215`. The desk search
rate limit counts `audit_logs` rows (`DeskLookupService.ts:76-78`), so an audit table must not be reused for unrelated high-volume rows.
Practice stamp precedent: trigger `set_record_practice()` (`init.sql:8799-8824`) fills `practice_id` from the writer in the database so "every writer is
covered and nothing a screen sends can choose it" - the same shape is recommended for the act-as stamp (section 3.5).
Per-record authors exist already in `medical_records.created_by`, `weight_history.recorded_by`, `farm_daily_records.recorded_by`, `prescriptions.veterinarian_id`,
`bookings.cancelled_by`, `self_treatments.entered_by` (`init.sql:7068`), `vaccination_records.administered_by` (rules in 1.2). None names an admin acting for someone.

### 1.5 H15 gates (what act-as must not break)
`requireAnimal` (`backend/src/middleware/recordAccess.ts:40-48`) reads `req.userId`, and picks read or write by `req.method`; `AnimalAccessService.ts:53` lets
the owner through and `:94-119` decide consent, enrolment and network. `roleMiddleware` (`auth.ts:86-106`) reads `req.userRole` and `req.userRoles`.
Because both read the request's user, setting `req.userId` to the PERSON during act-as makes every gate behave exactly as for the person, and
makes every `/admin/*` route (guarded by `roleMiddleware(['admin'])`) refuse the admin automatically.

---------------------------------------------------------------------------------------------------------------------------
## 2. Archive design (VPR-198, VPR-219 to VPR-225, VPR-227 to VPR-232, VPR-239, VPR-240)

### 2.1 Data model: one status value, one set of metadata columns (no second flag)

- `users.account_status` gains the value `'archived'`. `is_active` is set to `false` at the same time (every `is_active = true` reader above then hides
  the person at once - 12 files - without being edited a second time; the readers listed in 1.3 as "do not look" get the new shared fragment, 2.3).
- New columns on `users`: `archived_at TIMESTAMPTZ`, `archived_by UUID REFERENCES users(id) ON DELETE SET NULL` (NULL = the person themselves),
  `archive_reason TEXT` (the person's words or the admin's reason), `archived_prev_status VARCHAR(20)` (so restore puts a frozen person back to frozen, not
  to active), `archive_pending_until TIMESTAMPTZ` (optional cooling-off, owner question Q3). Existing `freeze_reason/frozen_*` stay for freeze.
  Alternative rejected: a separate `archived_at`-only flag beside `account_status` = two ways to say "this person cannot use the app" (rule 1).
- Constraint: `init.sql:38-39` CHECK gains `'archived'`; migration `112_account_archive.sql` (next number after `111_clinic_invite_position_check.sql`;
  no `public.`); **`phase1GeneralSafetyNets.ts:192` list gains `'archived'`** (1.1 defect); `backend/src/utils/database/schemaContract.ts` lists the columns (H13);
  `UserService.ts:79,110,123` selects `accountStatus` already, so no reader loses it. `users.email` stays UNIQUE (`init.sql:31`): an archived person's
  email is not freed (2.9).
- Guard test (unit, no database): `backend/tests/unit/noUserDelete.guard.test.ts` fails the build when any file under `backend/src` contains `DELETE FROM users`
  (allowlist empty and may only shrink). Runtime: extend VPR-017 journey so an archive leaves counts of animals, prescriptions, medical_records, payments unchanged.

### 2.2 Stopping the account

`auth.ts:47` becomes: `frozen | suspended | archived` -> 403 with code `AU_ACCOUNT_ARCHIVED` for archived (own sentence, 2.7) and the existing code for the others.
Sign-in `AuthController.ts:198-203` gets an `archived` entry in `ACCOUNT_STATUS_MESSAGES` (`:12-26`), after the password check as today. Refresh
(`:270-274`) already refuses non-active. On archive the same transaction deletes the person's `refresh_tokens` rows (`init.sql:1257`, CASCADE column) and writes
`sessions_revoked_at = NOW()` so tokens already issued stop on the next request; Socket.IO rooms: unverified how sockets authenticate (grep of
`backend/src/socket` not done in this pass) - slice VPR-240 must prove a connected socket is dropped.

### 2.3 "Hidden from other users" - per module, exact readers

One shared SQL fragment in one file (`backend/src/services/accountVisibility.ts`, new): `visibleUserSql(alias)` = `alias.is_active = true AND
COALESCE(alias.account_status,'active') = 'active'`. Every reader below uses it; a guard test (`accountVisibility.guard.test.ts`) lists the files that
select people for another person and fails when one does not import it (the list may only grow). Frozen and suspended people become hidden by the same
fragment, which fixes the readers that today hide only `is_active = false` rows.

| Module | Reader (file:line) | Rule when the OWNER of the data is archived |
|---|---|---|
| Marketplace list and detail | `MarketplaceService.ts:139-142,174,199` | listing hidden from everyone but the seller's admin view; status of the listing row is NOT changed (restore brings it back as it was). Open orders, bids, threads: see VPR-229 |
| Marketplace counts and top sellers | `MarketplaceService.ts:706-720` | excluded |
| Vet search and booking | `VetProfileService.ts:127,131`, `ScheduleService.ts:395`, `BookingService.ts:552`, `StaffWorkflowService.ts:49`, `PracticeService.ts:24`, `ReferralService.ts:41` | already hidden through `is_active`; move to the shared fragment so the rule is one |
| Clinic doctor list | `VetHospitalService.ts:696-702` | already hidden except to clinic owner and admin (VPR-196); owner sees "account closed" label (VPR-214 pattern) |
| Desk search and check-in | `DeskLookupService.ts:85-92,104-106` | animals of an archived owner are not found and cannot be checked in; the check-in query joins the same fragment |
| Hospital patients, cases, queue (network or standalone) | `hospitalPatients.ts:21-32,40-53`, `StaffWorkflowService.ts` | **the clinic keeps its own patient and visit records** (practice records stay, section 2.4); the patient row shows a neutral "owner account closed" and no contact detail; no new visit can be opened. Network zone: flag only (VPR-233) |
| Prescription patient picker | `core-clinical.routes.ts:334` | already hidden (`is_active = true`) |
| Owner's animal lists, farm animal lists | `AnimalService.ts:288,326,335,373,420,429`, `EnterpriseService.ts:356` | not shown to anyone else; the animals are NOT flagged; reachable again on restore |
| Farm team | `EnterpriseService.ts:314,326`, `FarmAccessService.ts:91,163-164` | an archived MEMBER is hidden from the team list and loses access at once (auth stops them); an archived OWNER: see 2.5 |
| Network members | `hospital_network_members` rows (`init.sql` CASCADE column) read in `hospitalNetwork/*` | flag only; archived member loses access through the request gate; no change to network code without owner approval |
| Notifications and email | `NotificationService.ts:25,54` | no email to an archived person (`is_active = true` already in the gate); the in-app rows stay (not deleted) |
| Reviews | `ReviewService.ts:131-132,162-171` | review stays and counts in the vet's rating; the reviewer name shows "Former user" |
| Bookings | `BookingService.ts:552` and `vetClientRule.ts:16-17` | see 2.5 (pending bookings) |
| Payments, wallet, withdrawals, invoices | `payments`, `wallets`, `withdrawal_requests`, `doctor_earnings` | never hidden from the practice, the accountant and admin; see 2.6 |
| Directory-style lookups by name or email | `core-clinical.routes.ts:328-351` | excluded for non-admin |
| Admin user list | `AdminService.ts:82-98` | archived shown under its own filter value `archived`, with reason and date; the dashboard counts it (`AdminService.ts:28` pattern) |

### 2.4 What stays (never hidden from the people who need it)
Medical, vaccination, prescription, lab, weight, allergy, consultation and practice records; payments, GST invoices, earnings, wallet and
withdrawal history; audit logs. They stay because (a) the clinic's and the platform's own legal and billing duty needs them, (b) the owner may
come back. The animal's other lawful readers (connected vet through `AnimalAccessService.ts:94-119`) keep their access to EXISTING records but
the owner's contact details are not shown. H15 is unchanged for everyone else.

### 2.5 What happens to what the person owned or was part of

| Case | Result |
|---|---|
| Vet who owns a clinic (`vet_hospitals.owner_id` RESTRICT) | Cannot self-archive while the clinic has other active staff, confirmed bookings or open queue items; the screen says so and offers "Transfer the clinic" (existing owner change flow, unverified) or "Close the clinic". Admin archive of such a vet: the clinic is paused (`vet_hospitals.is_active = false`, existing column), staff access stops with it (VPR-227), staff rows kept so access returns on restore (VPR-214 rule). |
| Vet who is a doctor in someone else's clinic | Doctor row kept (`hospital_doctors`), hidden from lists, clinic owner sees "account closed". |
| Farm owner with a farm team | Same as clinic: blocked while team members exist and the farm has animals unless the owner transfers the farm to a manager or confirms "close farm"; closing sets the farm `enterprises.is_active = false`; members keep their rows; restore reopens it (VPR-228). |
| Pet owner's animals | Stay, hidden from others; not flagged individually (2.1). Animals shared by consent: the consent rows stay but are not usable while archived (the request is stopped for the grantee only if the grantee is archived; a vet with consent keeps read access to records, with owner contact removed). |
| Pending bookings | Cannot self-archive while a confirmed or pending booking in the next 30 days exists, or a consultation is open (`vetClientRule.ts:2,16-20` status lists). Admin archive cancels nothing silently: the screen lists them and the admin chooses "cancel with the vet notified". |
| Marketplace | Active listings hidden; open orders, bids and threads block self-archive (they involve another person's money or animal); sold history stays. |

### 2.6 Money
Self-archive is refused while ANY of: a `withdrawal_requests` row `requested` or `approved` (`WithdrawalService.ts:44,169,183`), a
`wallet_withdrawal_requests` row not final, a wallet balance above zero (`wallets`, `init.sql:718`), `doctor_earnings` unsettled, a `payments` row not final,
a `marketplace_orders` or `grooming_orders` row not final. The refusal names the exact item and the next step ("withdraw or cancel it, then try again").
Admin archive is allowed with money pending but shows the same list and requires the admin to tick that payouts continue to the person's bank on their
request after restore; no payout is made to an archived person (the approve route refuses, VPR-230).

### 2.7 Self-service screen and words (Settings, every role except admin)
Screen: `Settings.tsx` gets one section "Close my account" (one task = one screen = one route: `/settings/close-account`). Steps: (1) what will happen (list below),
(2) any blockers with a button to the screen that clears each, (3) password, (4) optional reason, (5) done page with the sentence "You can ask support to reopen it".
Server: `POST /auth/account/archive` (own account only, route names its gate: password re-check, no id in the body). Admin cannot use it. Copy (English; six
locales in a new `accountArchive.json` per locale, parity test applies; admin screens stay English):
- What: "Your account will be closed and hidden. Your animals, health records, payments and invoices are kept safely and are not deleted."
- Why shown: "People you worked with, such as your vet, still need the records of your animals."
- Next: "To open it again, contact support and say which email you used. You will not be able to sign in until then."
- Blocked: "We could not close your account yet because <item>. Finish or cancel it here: <link>. Nothing was changed."
- Sign-in after: "This account is closed. Contact support to open it again." (new key `AU_ACCOUNT_ARCHIVED`, six languages, replaces the English-only
  paragraphs for the new case; the frozen and suspended paragraphs at `AuthController.ts:18-25` are a separate defect, tracked VPR-236.)
- Email to the person (default channel is email, migration 104): confirmation of the closing, in the person's saved `users.language`.

### 2.8 Restore
Admin screen "Account archive" (English): list filter `archived`, button "Restore" with a reason; sets `account_status = archived_prev_status` (default `active`),
`is_active = true`, clears the four archive columns into an `account_status_history` row (2.10); never restores sessions. Restore refuses when the email is now
used by a newer account (cannot happen: email is UNIQUE and kept). The person gets the email "Your account is open again". Cooling-off (Q3): self-archive may
wait N days before the stop takes effect; recommended default 0.

### 2.9 Re-registration with the same email
Because email stays UNIQUE, registering the same email or phone answers: "An account with these details was closed. Contact support to open it again." (a new,
translated sentence). It is the same safe-reveal question as other duplicates and is owner question Q5 (the sentence reveals that an account existed).

### 2.10 History (single place)
`account_status_history(id, user_id, from_status, to_status, reason, changed_by, acted_via_session_id, created_at)` - one table for freeze, unfreeze, suspend, archive,
restore; the existing columns `freeze_reason/frozen_by/frozen_at` stay as the current state. Written in the same transaction as the change by one function
`AccountStatusService.change()` that `AdminService.ts:139-226` also calls (removes four copies of the UPDATE, one rule).

---------------------------------------------------------------------------------------------------------------------------
## 3. Act-as design (VPR-200, VPR-201, VPR-222, VPR-224, VPR-225)

Use: a person (often a farmer with no phone skills) asks support to enter a record for them; the admin works in the person's account, as the person.

### 3.1 Token model: separate short-lived impersonation JWT + a server-side session row
A flag on the admin's own session was rejected: the admin's token would then act as two people at once and a stolen admin token would carry the person's powers.
Chosen: `POST /admin/access/act-as` returns a NEW access token (HS256, same secret, 30 minutes maximum, no refresh token, never stored in localStorage `authToken`;
kept in `sessionStorage` key `accessToken` of that tab, so closing the tab ends it and the admin's own login in another tab is untouched). Claims:
`{ userId: <person>, role, act: { sid: <session uuid>, admin: <admin id>, mode: 'act' } }`.
`admin_access_sessions(id, admin_id, person_id, mode ('view'|'act'), reason TEXT NOT NULL, started_at, expires_at, ended_at, ended_reason, ip_address,
user_agent, person_notified_at)` is the truth; the token is only a pointer.
`authMiddleware` (`auth.ts:24`): when `decoded.act` exists it (1) loads the session and requires it not ended, not expired, `mode` matching the route class,
(2) re-reads the ADMIN row and requires `role = 'admin'`, `account_status = 'active'` and admin `sessions_revoked_at` older than the token (ending an admin's
sessions ends every act-as session), (3) then runs the normal person checks - except that `view` mode skips the paused/archived stop of `auth.ts:47-51`
(view-as must open archived accounts) while `act` mode requires the person `active`, (4) sets `req.userId = person` (H15 gates see the person), `req.userRole`,
`req.userRoles` from the person, and `req.actor = { adminId, sessionId, mode }`. Everything downstream reads `req.userId` exactly as today.
Admin never gains the person's password hash: no route used under act-as returns `password_hash`; `UserService.ts:110` selects `passwordHash` for sign-in only
and `AuthController.getProfile` strips it (`:318`) - a unit test pins that no response in act-as contains the key.

### 3.2 Starting it: reason + password again, plain screen
Admin "Account access" screen (English): search a person -> choose "View as" or "Act as" -> dialog: reason (required, at least 15 characters; pick from a list +
free text: "farmer asked support by phone", "complaint", "data fix"), the admin's OWN password, expected duration (15, 30 minutes). Server: bcrypt compare of the
admin's own `password_hash` via `SecurityUtils.comparePassword` (`utils/security.ts:11`); five wrong tries lock act-as start for the admin for 15 minutes and
audit the failures; a wrong password says "That password is not right. Nothing was started." (no code). Only role `admin` (not `corporate_admin`, not `support`);
another admin as target is refused ("An administrator account cannot be opened this way"); an `act` session cannot start another session (token carries `act`;
`/admin/access/*` refuses `req.actor`).
Time limit: 30 minutes hard stop for act, 60 minutes for view; a visible countdown; at expiry every request answers 401 with the plain sentence "Your admin access
session ended. Sign in again to continue."; an "End now" button closes the session and returns to the admin screen. A person can have one live session at a time.

### 3.3 The red banner on every screen
One component `frontend/src/components/AccessBanner.tsx` mounted ONCE in `frontend/src/components/Layout.tsx` (phone and desktop; sticky, red, above the tab bar's
safe area, text wraps): "Admin <admin name> is acting as <person name> - ends in 24:12 - End now" (view: "viewing, read only"). Driven by `authUser.act` stored with the session
token. The same words go in the browser tab title. No role gets a special banner (the shared layer, per CLAUDE.md "seamless"). Admin screens only are English; the BANNER is
seen under the person's screens in the person's language: strings in the six locales `accountAccess.json` (admin names are data).

### 3.4 Hard denials (checked in ONE middleware `denyUnderAccess()` mounted right after `authMiddleware`, route table in code, tested)
**As built (2026-12-21): an ALLOW-list, not this deny-list.** `backend/src/services/actAsPolicy.ts` names what an administrator may do inside an account; everything else, including any route added later, is refused. The table below stays as the reasons.
| Denied under act-as | Why | Where |
|---|---|---|
| password change, forgot/reset, set password | admin must never know or change it | `/auth/reset-password`, `/auth/forgot-password`, `PUT /auth/profile` fields other than the allowed list (`core-clinical.routes.ts:188` already limits to name, phone, village, language, avatar) |
| email or phone change, role change, secondary roles, role-change requests | identity | `PUT /auth/profile` phone, `/role-change-requests`, `/users/:id/roles` |
| admin password reset | admin tool | `/admin/*` (blocked by role anyway) |
| payout approve, settle, reject; wallet and earnings withdrawals REQUEST and cancel; bank detail edits; payment capture; refunds | money (owner rule); recommended wider than the owner's wording, see Q2 | `payments-and-reviews.routes.ts:325-332,361-388,546-575`, payment orchestrator routes |
| close account, archive | irreversible for the person | `/auth/account/archive` |
| accepting legal terms, consents the person must give themselves (data-sharing consent, staff invite accept/decline, disclaimers) | consent is personal | `patient_data_consent`, invite accept routes |
| logout-all, token refresh issue | would hijack sessions | `/auth/logout-all`, `/auth/refresh` |
| another admin as target, starting another access session | chain of trust | `/admin/access/*` |
| uploads of identity documents? | unverified | decide in VPR-224 |
Every denial answers 403 with the sentence "This cannot be done while an administrator is acting for you. Ask <person> to do it themselves." (code `AU_ACT_AS_DENIED` in six
languages; the sentence the ADMIN sees under the person's account).

### 3.5 Recording both people ("entered by admin on behalf of <person>")
Minimal way, one table and one trigger, no column on 30 tables:
`act_as_writes(table_name TEXT, row_id UUID, session_id UUID REFERENCES admin_access_sessions, admin_id UUID, person_id UUID, op CHAR(1), at TIMESTAMPTZ, PRIMARY KEY (table_name,row_id,session_id))`.
Function `record_act_as()` (same shape as `set_record_practice()`, `init.sql:8799-8824`) is attached `AFTER INSERT OR UPDATE` to the tables a screen shows an author for:
`medical_records`, `prescriptions`, `vaccination_records`, `weight_history`, `allergy_records`, `bookings`, `consultations`, `farm_daily_records`, `nutrition_feeding_logs`,
`self_treatments`, `animals`, `marketplace_listings`, `group_*` events, `grooming_orders`. It reads `current_setting('app.act_as_session', true)`; when empty it does nothing.
The Node side sets that value per request: a request-scoped wrapper in `backend/src/utils/database.ts` uses `AsyncLocalStorage` and runs act-as requests on a pinned
client (`BEGIN; SELECT set_config('app.act_as_session', $1, true); ...; COMMIT`). Risk: 23 `.connect()` sites and direct `pool.query` calls (grep, e.g.
`MarketplaceService.ts`, `payment/*`) bypass `database.query`; slice VPR-225 starts with a spike that patches the pool itself and a journey that writes through every
write family and proves each row has an `act_as_writes` row. FALLBACK if the spike fails: act-as is allowed only on a named allowlist of write routes
(`ACT_AS_WRITES` in code, tested to match the route table) and each of those calls `recordActAs()` in its service - slower but explicit; an unlisted write answers the
plain denial sentence. Either way the display reads ONE place: a join `act_as_writes` -> "entered by admin <name> on behalf of <person>" in the shared
`frontend/src/components/AuthorLine.tsx` (new, replaces per-screen "recorded by" copies where they exist; list in VPR-225), covering vet view of the farmer's record,
medical history, bookings and farm daily records (VPR-201). Names are shown to the person and to the clinic: the admin's FIRST name and "platform support" is an owner
question (Q4); recommended default is "Platform support (<admin first name>)".

### 3.6 Audit
`admin_access_events(id, session_id, at, method, path, status, entity_type, entity_id, ip)` - one row per request that is not a plain static read, plus every denial and
start/stop. APPEND-ONLY: the application database role gets INSERT and SELECT only (migration `REVOKE UPDATE, DELETE`; also a trigger raising on update/delete); a daily
hash chain row (`prev_hash`) lets a reviewer detect removal; `admin_access_sessions.ended_*` is the only updatable table and it is updated by `AccessSessionService` only.
Admin screen "Access log": filter by admin, person, mode, date; reason shown; export CSV. It does not reuse `audit_logs` (`DeskLookupService.ts:76-78` counts rows there).
Surfaced to the person in Settings: "Times an administrator opened your account" with date, mode, reason category and admin first name (VPR-231; wording is Q4).

### 3.7 Telling the person
At the start: in-app notification (`NotificationService.ts:21`), email (default channel) and SMS if enabled, in the person's `users.language`: "An administrator from platform
support is working in your account to help you (reason: <category>). It ends by <time>. If you did not ask for this, contact support." After: a summary email listing what was
changed (count per record type from `act_as_writes`). If the person has no email or phone on file (desk-created `walkin-*@placeholder.local`, `VetHospitalService.ts:1378`;
`EmailService` skips placeholder addresses), the start is refused unless the admin records the reason "person informed by phone" (field + audit) - Q6.

---------------------------------------------------------------------------------------------------------------------------
## 4. View-as design (VPR-199, VPR-223)

- Token as 3.1 with `mode: 'view'`, up to 60 minutes, may open archived, frozen, suspended and `pending_approval` accounts.
- Read-only enforced in `denyUnderAccess()` BEFORE any route: methods other than `GET`, `HEAD`, `OPTIONS` answer 403 "This is a view-only session. Nothing can be changed here."
  Exceptions allowlisted by exact path and tested: search endpoints implemented as `POST` (list in VPR-223 after a grep of every `router.post` that only reads, unverified count),
  and `POST /admin/access/end`.
- GET routes that write (mark-as-read, view counters such as marketplace `views_count`, desk lookup logs): the journey runs every GET route as a view-as session and
  asserts a table-by-table row-count and `updated_at` diff of zero (except `admin_access_events`); any route that fails is fixed or added to a "no side effects in view mode"
  switch (`req.actor?.mode === 'view'` skips counter increments). Socket.IO: a view-as token cannot join rooms for emitting; unverified how sockets authenticate - VPR-240.
- Also blocked in view: outgoing messages, emails, payments, video join, file uploads.
- Export (button "Export this person's records", needs its own reason line; audited as `export`): one ZIP with JSON and a PDF index: profile (no password hash, no tokens, no
  `sessions_revoked_at`, no `frozen_by` internals), animals, medical records, vaccinations, prescriptions, lab, weights, allergies, consultations and bookings (their own side),
  payments and invoices, wallet and earnings, farm records, marketplace listings and orders, notifications sent to them. Messages and chats with other people are exported as
  counts only (the other person's words are theirs - Q7). Documents of other people (their animals' consent holders) are named by first name and role only. The export file is
  streamed, never stored; a SHA-256 of it goes in the audit row. Same export, under the person's own sign-in, is the self-service "Download my data" (one place, VPR-221).
- Screens in view mode: same screens as the person sees (the person's role layout), banner (3.3), all buttons disabled by the shared `useAccessMode()` hook with the sentence above
  as the reason (never a dead button, H18). No separate "admin copy" of any person screen exists (rule 1).
  Built 2026-12-23 as `frontend/src/hooks/useViewOnly.ts`: spread `{...viewOnlyLock()}` LAST on a change button (a plain function: it reads only this
  tab's session, so no hook placement is needed); in view mode it sets `disabled`, the reason as `title`, and `aria-describedby` pointing at the banner's
  read-only sentence (`#access-view-only-reason`). On every person screen's change buttons, network-hospital screens included (owner
  approval 2026-12-23): about 300 buttons in about 180 files (submit buttons, buttons whose tap saves, deletes, books, pays, sends, checks in or
  marks, and the same actions passed down as props such as `onSave` or `onApprove`). Left usable on purpose: tabs, filters, search, lookups,
  open/close/cancel, and a step form's Next (only its last step's save is locked). Not on: sign-in, sign-up, invite-accept and public pages (no
  account session there) and admin-only screens (never shown in an access tab).
  A new change button carries `{...viewOnlyLock()}` the same way.
- A session that ends on the server while the tab is open (End now elsewhere, the 30 minutes, the person archived) keeps the tab on its screen with the
  typing in place; the banner says the session has ended and nothing more is saved, and "Back to admin" leaves (2026-12-23, case 25).

---------------------------------------------------------------------------------------------------------------------------
## 5. Risks and threats

| Threat | Control |
|---|---|
| A rogue or phished admin abuses act-as | password re-entry each start; reason required; person notified at start; 30-minute cap; one live session; red banner; append-only log; weekly admin review report; act-as on `active` accounts only |
| Stolen impersonation token | 30 minutes, tab-only storage, bound to session row and admin (ending the admin's sessions or deactivating the admin kills it), bound to the IP/user-agent stored at start (mismatch ends it) |
| Stolen admin token starts act-as | needs the admin password again, rate-limited and audited |
| Audit tampering | append-only grants + trigger; hash chain; the database role used by the app cannot delete; copies to the host's log stream (logger already used `auth.ts:37`); review screen shows gaps |
| Admin reads data they should not (privacy) | every view has a reason; export audited with checksum; admin sees what the person sees only, never password hash or tokens; reasons list reviewed monthly |
| Admin changes money | hard denial list 3.4 (wider than the owner's wording) + the approve routes remain role `admin` only for the admin's OWN session |
| Act-as is used to pass H15 | gates read `req.userId = person`, so the admin gets exactly the person's access and no more; admin's own broader access is irrelevant; journey asserts a stranger's animal is refused under act-as |
| Writes not stamped (trigger bypassed) | pool-level wrapper + spike (3.5), journey proving every write family; fallback allowlist |
| Archive ends up physically deleting | CI guard 2.1; database FKs unchanged; VPR-017 proof extended |
| The constraint self-heal drops the archived value | one change in four places; runtime-verify asserts the constraint text contains `archived` AFTER a restart of the server |
| Person locked out by mistake | admin restore; reopening is audited; self-service never final (no data erased) |
| Archived person data legally must be erased | not covered by archive; Q8 asks for the owner's legal route (erasure request handling), never silently decided here |
| Someone uses an archived person's email to impersonate | email stays reserved (2.9); sign-up answers a plain refusal |
| Support abuse: act-as used instead of asking the person | reasons categorised; monthly report of act-as per admin; owner can limit act-as to a named subset of admins (config flag `access.actAsAdmins`) |

---------------------------------------------------------------------------------------------------------------------------
## 6. Cross-module trace (who sees what changes)

| Persona | Archive | View-as | Act-as |
|---|---|---|---|
| Pet owner | "Close my account" in Settings; animals hidden, records kept; blockers explained | sees "Times an admin opened your account" | told at start and end; sees "entered by admin on behalf of me" on records |
| Farmer / farm team | same; farm with team needs transfer or close; team member archived loses access | same as owner | farm daily records, feed, milk entered by admin carry the stamp; vet sees the stamp in consultation (VPR-201) |
| Veterinarian (own practice) | cannot close with staff, open bookings or pending payouts; clinic paused when admin archives; past patients keep records | same | prescription and medical record writes under act-as allowed? only record families on the ACT_AS list; a vet's prescription is a legal act, so recommended denied (Q1) |
| Hospital staff / clinic owner | Team list shows "account closed" (VPR-214 pattern), restored with the account | not applicable | not applicable |
| Pharmacist, groomer | blockers include open orders and pending settlements | same | grooming order status changes allowed on the list; money denied |
| Corporate admin | member of a network hidden; network code flagged only (VPR-233) | cannot use access | cannot use access |
| Admin | Account archive list, restore, status history | Account access screen, access log | same screen, plus banner under the person's role |
| Notifications, email, SMS | none to archived person; confirmations at archive and restore | none | start and end notices |
| Marketplace | listings hidden, orders block | read only | listing edits allowed on the list; payments denied |
| Payments | kept; blocks | read only | all money denied |
| AI copilot / reports / dashboards | aggregates exclude archived people's personal rows but keep anonymised totals (decide, VPR-235) | not applicable | AI chat sessions are the person's; not allowed under act-as (VPR-235) |

---------------------------------------------------------------------------------------------------------------------------
## 7. Build order (slices, each shippable and provable with `npm run verify:runtime`)

| Slice | Ledger | Content | Proof |
|---|---|---|---|
| S1 | VPR-219, VPR-237 | `archived` status in four places, columns, `account_status_history`, `AccountStatusService`, `auth.ts` + sign-in + refresh stop with `AU_ACCOUNT_ARCHIVED`, no-delete guard, admin archive and restore routes (route names its gate), admin English screen filter | unit guard; runtime: archive -> every request and sign-in refused; restore -> works; constraint survives a restart; VPR-017 counts unchanged |
| S2 | VPR-220, VPR-232, VPR-234 | `visibleUserSql` and the reader sweep of 2.3; reviews "Former user"; admin counts | runtime: stranger and unbooked vet probes unchanged; archived seller's listing, vet, animal, desk search not found; restore brings back |
| S3 | VPR-221, VPR-231, VPR-236 | Settings "Close my account", blockers, six-language copy, emails, "Download my data" | journeys per role; blocked cases; refusal copy in six locales; phone screen at 390 px |
| S4 | VPR-227, VPR-228, VPR-229, VPR-230, VPR-239, VPR-240 | clinic, farm, marketplace, money blockers; email reuse; sessions and sockets | journeys: vet owner with staff, farm owner with team, seller with order, wallet balance |
| S5 | VPR-222 | `admin_access_sessions`, `admin_access_events`, append-only grants, Access screen shell, Access log | runtime: update/delete refused for the app role |
| S6 | VPR-223 | view-as token, `denyUnderAccess()` read-only, banner, export | journey: every GET route as view-as, zero data diff; POST refused with the sentence |
| S7 | VPR-224 | act-as start (reason + password), time cap, notice to person, hard denials | journeys: wrong password; denial list route by route; person notified; second session refused; admin on admin refused |
| S8 | VPR-225, VPR-201 | `act_as_writes` + trigger + pool spike, `AuthorLine` on screens | journey: write in every family under act-as, shown on the vet's screen and the person's |
| S9 | VPR-226, VPR-233, VPR-235 | harness: routeAccess guard additions, 40-item case, browser sweep with banner on phone and desktop, network flag and AI decision | CI green both verifications |

Network-hospital code (`hospital-network.routes.ts`, `services/hospitalNetwork/*`, `hospitalPatients.ts` patient rule) is NOT edited by S1-S8; the only change that touches
it is S9's flagged item and needs explicit owner approval first.

---------------------------------------------------------------------------------------------------------------------------
## 8. H10 case list for the new admin screens (English only, phone and desktop)

Screens: A "Accounts" (list with archived filter), B "Archive/Restore dialog", C "Account access" (start dialog), D "Access log", E "Access session" (banner + end), F the
person's "Times an admin opened your account" (translated). 40 items:

1. Account list with 0 archived people. 2. 1 archived. 3. 500 archived (virtual list, filter by name, search). 4. Name 80 characters, no spaces. 5. Name in Kannada script.
6. Archived by the person themselves. 7. Archived by an admin. 8. Archived while frozen (restore returns to frozen). 9. Archived with open money (admin warning list).
10. Archived vet who owns a clinic (shows clinic paused and staff count). 11. Archived farm owner with team. 12. Restore with a reason of 3 characters (field message).
13. Restore of an account already restored in another tab. 14. Restore after the email now belongs to nobody else. 15. Archive an admin (refused). 16. Archive yourself as admin (refused).
17. Start view-as without a reason. 18. Start with 1 character. 19. Start act-as with a wrong password. 20. Fifth wrong password (lockout message, time shown).
21. Start act-as on a frozen account (refused, says restore first). 22. View-as on a frozen and on an archived account (allowed). 23. Start on another admin (refused).
24. Start while already in a session (refused). 25. Session expires while a form is open (plain message, data kept on screen). 26. Admin ends session with "End now".
27. Admin closes the tab (session ends at expiry; log shows it). 28. Admin signs in on a second device. 29. Admin's own account is frozen mid-session (session ends).
30. Person signs out everywhere mid-session (session ends). 31. Person has no email and no phone (start refused unless "informed by phone" recorded). 32. Banner at 390 px with a 60-character
person name and a 40-character admin name. 33. Banner on every route sweep (all 6 locales). 34. Every button in view mode disabled with a reason, none dead. 35. Denied action under act-as shows
the sentence, no code. 36. Export of a person with 300 animals and 2,000 records (streamed, progress). 37. Export of an archived person. 38. Access log with 10,000 rows (filter, page,
CSV). 39. Access log row for a failed password (no password stored). 40. Person's "Times an admin opened your account" with 0, 1, and 30 entries, in each of six languages.

## 9. Journeys (end to end, each ends with an observable result)

J1 Pet owner closes the account: tries with a confirmed booking -> told what to cancel -> cancels -> closes -> signs in -> sees the closed sentence in their language -> admin restores -> signs in -> animals back.
J2 Vet clinic owner with staff archived by admin: staff screens show "account closed" on the owner; staff cannot enter the clinic; restore returns it.
J3 Farm owner with team archived: team members lose farm access; restore returns it; vet who consulted keeps the old records, sees no owner phone.
J4 Seller with an order: self-archive refused with the order named; after the order is done archive succeeds; listing disappears from search; reappears on restore.
J5 Admin view-as a farmer (archived): banner, read-only, export, log row with reason; the farmer later sees the entry in "Times an admin opened your account".
J6 Admin act-as a farmer: wrong password refused; correct start; farmer gets email; admin records a milk entry; vet sees "entered by admin on behalf of <farmer>"; admin tries payout, password change: refused with sentence; session expires.
J7 Stranger and unbooked vet probes under act-as: still refused for animals the farmer does not share (H15 PHASE 6f extended).
J8 Hospital desk search for an animal of an archived owner: not found; the clinic's own patient list shows "owner account closed" (network clinics: flagged, not changed).

---------------------------------------------------------------------------------------------------------------------------
## 10. Questions that genuinely need the owner (max 8, each with a recommended default)

Q1. May an admin acting as a vet write prescriptions or medical records (a legal act under that vet's licence)? Recommended: NO, act-as is refused for prescriptions, medical-record writes, certificates and controlled-drug entries; allowed for farmers, pet owners, groomers and listing edits.
Q2. Money wording: you said "never approve payouts". May act-as also be refused for REQUESTING or cancelling a payout, bank details and payments? Recommended: yes, all money actions refused under act-as.
Q3. Cooling-off: should "Close my account" take effect at once or after 7 days (cancel by signing in)? Recommended: at once, because sign-in after archive is closed and support restores (simpler for an untrained person); revisit if mistakes appear.
Q4. What does the person see about the admin: admin's first name, or only "Platform support"? Recommended: "Platform support (first name)" - the farmer can recognise the voice that called them.
Q5. Sign-up with an email or phone of an archived account: say that an account was closed (reveals existence) or the neutral duplicate sentence? Recommended: the plain "closed, contact support" sentence, because otherwise a farmer thinks the app is broken.
Q6. Person with no email and no phone (desk families): may act-as start with "informed by phone" recorded? Recommended: yes, mandatory recorded call line, and the reason category "person asked by phone".
Q7. Export contents: other people's messages and the owner contact of third parties - counts only? Recommended: counts only, plus first names.
Q8. Legal erasure (a person insists on deletion): archive is not erasure. Does the owner want a documented manual "legal erasure" route, with a lawyer's check, as a later separate decision? Recommended: yes, a later row; not part of this build; nothing physically deleted until then.

## 11. Proof status of the section 8 case list (2026-12-19)

Proved by a journey in `backend/scripts/runtime-verify.js` (PHASE 6y) or a unit test: 12 (short reason, field message), 15 and 16 (archive an admin, archive yourself), 17 and 18 (view-as without or with a one-character reason), 19 and 20 (wrong password, fifth wrong password locks),
22 (view-as on an archived account), 21 (act-as on a closed account refused), 23 (another admin refused), 24 (second session refused), 26 ("End now" then the token stops), 35 (denied action says a sentence and a code only the server logs), 39 (a failed password leaves no password in the log),
40 (the person's access history reads back, translated by `accountAccess` in six languages). The "entered by platform support" line is proved by `backend/tests/unit/actAsStamp.test.ts`.

Not yet proved by a browser run (the whole-app sweep in CI opens every route as every gate role but does not start an access session): 1 to 11, 13, 14, 25, 27 to 34, 36 to 38. They stay open under VPR-226; the next browser slice starts a view-as and an act-as session in the sweep and taps through them on 390 px and desktop.

Decisions recorded: network hospital code is flagged only (VPR-233, owner approval needed before any change); AI chat is refused under act-as (`backend/src/services/AccessSessionService.ts`, denial list); excluding archived people's personal rows from AI and report aggregates is not done and stays open (VPR-235).

Update 2026-12-21: `frontend/e2e/access-session.spec.ts` starts a view-as and an act-as session in a real browser on a phone and a desktop and taps through the banner, a refused action and "End now".
