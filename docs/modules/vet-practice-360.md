# Independent vet practice - 360 degree view (personas, journeys, admin, module links, edge cases)

Status: **requirements only, nothing built** (2026-12-16). Requirements ledger: `docs/modules/vet-practice-ledger.md` (VPR-001 to
VPR-194). Analysis, ranked gaps, industry comparison and the owner's answers: `docs/modules/independent-vet-gap-analysis.md` (not
repeated here; section numbers below point into it as "GA §n"). Plan packages: `docs/modules/master-plan.md` WP-13, EN-07 to EN-15,
OG-07 to OG-09.

Owner decisions treated as final are listed at the top of the ledger. Lead's assumption (owner intent): "no pharmacy in Free" means
no **stock module**; the medicines a vet gives or prescribes are recorded on every plan (VPR-061, VPR-085).

Every claim about our code cites `file:line`; "unverified" marks what was not run.

---

## 1. Words used here
- **Practice**: the vet's own clinic entity. Technically a `vet_hospitals` row (`docker/init.sql:956`) owned by the vet. Every vet has
  one (VPR-020). Types: tele, solo clinic, clinic, hospital (VPR-021).
- **Practice team**: owner-vet, vets (`hospital_doctors`, `init.sql:1292`), receptionist, nurse, pharmacist (`staff_positions`,
  `init.sql:1014`).
- **Layer 1 / layer 2** (owner approved 2026-12-16, GA §7.1): layer 1 = the records the practice itself wrote, readable by its active
  team for good; layer 2 = the animal's full history, open only during an open visit plus 30 days.
- **Open visit**: a booking with a practice doctor, a desk check-in or an admission.
- **Visit record**: the practice's note of what was done and paid (record only, no platform billing, GA §9).
- **Family number**: the one mobile number that is the family's waytovet account (VPR-045).

---

## 2. Personas

| # | Persona | Role in the system | A normal day | What must work for them | Ledger |
|---|---|---|---|---|---|
| V1 | Solo tele-vet (no premises) | `veterinarian`, own practice type tele, Free plan | Video/phone consults, prescriptions, follow-ups | Practice exists without an address; consult records stay theirs (layer 1); public page shows districts only | VPR-020, 026, 126 |
| V2 | Solo clinic owner-vet | `veterinarian`, practice owner, Free or Clinic | 15-40 walk-ins, does desk, notes, medicines, cash | Code-free desk search, visit record + receipt, medicines with withdrawal, day-end; stock only on Clinic | VPR-040-066, 085, 107 |
| V3 | Employed vet in a small clinic | `veterinarian`, `hospital_doctors` row at the clinic | Sees cases the receptionist checks in | Practice patient list, notes, prescribing under the clinic's name; loses access on leaving | VPR-024, 029, 032 |
| V4 | Visiting vet at two clinics | `veterinarian`, two `hospital_doctors` rows (`employment_type` visiting, `init.sql:1308-1309`) | Mon/Wed clinic A, Fri clinic B, plus own tele work | Chooses the practice they work in; each practice sees only its own records | VPR-024 |
| V5 | Ambulatory farm vet | `veterinarian`, own practice type `mobile_vet` (`middleware/validation/hospital.ts:5`), often farm vet on farm teams | Village rounds, herd treatment, insemination, camps | Offline visit capture, per-household charge, herd and withdrawal, breeding into farm records, camps without a farm account | VPR-131, 137-139 |
| R1 | Practice receptionist | system role to decide (VPR-192), `staff_positions.position` receptionist | Books, searches, checks in, takes payment, prints receipt | Search by exact identifier, check-in, receipt, dues; no clinical notes unless allowed | VPR-034-036, 040-052, 064, 066 |
| R2 | Practice nurse / pharmacist | same open role decision; position nurse or pharmacist | Vitals, injections, dispensing, stock in | Stock module (Clinic+), controlled-drug register, expiry | VPR-071, 080-089 |
| O1 | Pet owner | `pet_owner` | Brings the dog, books online, gets reminders | One account per family number, claim desk-registered animals, sees visits and who can see the animal | VPR-030, 045-048, 069 |
| O2 | Farmer (smallholder, 2 cows) | `farmer`, maybe no farm entity | Walks the cow to the roadside clinic or calls the vet | Cow found by ear tag or family number, withdrawal days on the receipt, farm due list updated | VPR-053, 054, 063, 175 |
| O3 | Farm team member | farm role (manager...viewer, `init.sql:5769`) | Takes a herd animal to the clinic | Desk finds the farm's animal; clinic's notes reach the farm (layer rules); team sees withdrawal | VPR-053, 174 |
| O4 | Family member on a shared phone | no account of their own, or a second account by mistake | Brings the animal with a phone that is not the family number | "Brought by" on the visit; extra contact number finds the family; merge if two accounts exist | VPR-045, 050, 051 |
| A1 | Platform admin | `admin` | Approves vets, verifies clinics, manages plans, support | Admin map in section 5 | VPR-150-165 |
| N1 | corporate_admin, hospital_staff, network pharmacist, network roles | network roles | Network desk, enrolment, network pharmacy | **Nothing changes.** Proven at runtime (VPR-170). Network code is change-protected; items touching it are in OG-07 | VPR-012, 013, 033, 115, 170 |
| G1 | Groomer | `groomer` | Grooming bookings | No change; a clinic's grooming or boarding line is a clinic visit line, never a grooming booking (VPR-171) | VPR-171 |
| P1 | Public visitor (not signed in) | none | Finds a vet near them | Factual, verified pages; book or call (after the VCI legal read, OG-08) | VPR-120-129 |

---

## 3. End-to-end journeys (each ends in something a person can see)

J1 **Vet signs up and gets a practice.** Vet registers -> account `pending_approval` (`backend/src/services/UserService.ts:24-26`) ->
admin opens Users > Pending approvals, sees registration number, state council, practice type (VPR-150) -> admin records the check and
approves (VPR-009) -> practice created for the vet with clinic details from the sign-up form (VPR-020, 022) -> vet sees "My clinic"
with type, documents needed for that type (VPR-008). Today: approval only flips `is_verified` (`AdminService.ts:136-149`), no practice is
created, clinic name stays free text in `vet_profiles` (`init.sql:98-99`).

J2 **Clinic verification.** Owner-vet uploads the documents the practice type needs (VPR-008) -> admin reviews each in Vet hospitals
(VPR-151) -> one rule sets "verified" (VPR-007) -> verified badge on the profile and, after OG-08, the public page.

J3 **Team invite.** Owner-vet invites a receptionist by phone (VPR-034) -> SMS or WhatsApp link in the invitee's language -> invitee sets
a password -> joins the practice with the receptionist matrix (VPR-035) -> seat counted (VPR-037). An invite never changes an existing
farmer's or pet owner's role (VPR-001; today it does, `VetHospitalService.ts:1037-1044`).

J4 **Schedule and hours.** Vet sets weekly slots and leave in Manage schedule (`vet_schedules`, one source) -> clinic opening hours on the
practice -> Find a vet and the booking page read the same slots (VPR-023). Old `vet_profiles.available_*` fields gone.

J5 **Public page (after the legal read).** Page live when verified (VPR-121, 122) -> owner taps "Book" -> signs up at booking (VPR-123)
-> booking lands in the practice calendar.

J6 **Walk-in, first time, animal already on the platform (farmer's cow).** Farmer's son arrives with the cow -> receptionist types the
ear tag (digits only, 4-4-4 shown, VPR-054) -> one match card with photo, colour, owner's first name and village, no records (VPR-041)
-> receptionist taps Check in -> the cow becomes a practice patient and layer 2 opens (VPR-042) -> vet sees the farm's history and
current withdrawal -> family number gets "Lakshmi was checked in at Dr Meena's clinic today. Not you? Tap here." (VPR-043). Today: a
second cow is created (`VetHospitalService.ts:1135-1163`) and the farm never sees the visit (VPR-003).

J7 **Walk-in, new family, shared phone.** No match -> registration asks "Which number is the family's waytovet number?" (VPR-045),
up to two extra contact numbers, village -> species picker from master data decides pet or farm animal (VPR-005) -> one platform animal
ID from the one generator (VPR-004) -> receipt and card print the family number and a family QR (VPR-046).

J8 **Consultation, notes, medicines.** Vet opens the visit -> structured notes and vitals (VPR-130) -> medicine lines from master list or
typed, dose, route, days, milk/egg and meat withdrawal enforced for food animals (VPR-061, `PrescriptionService.ts:105-118`) -> banned
drug for the species refused in plain words (VPR-070) -> controlled drug writes the register (VPR-071) -> lines are prescription lines
(one table, VPR-062) so the farmer's withdrawal list updates (VPR-174).

J9 **Dispense from own stock (Clinic plan and up).** Practice store owned by the practice (VPR-080) -> vet or pharmacist dispenses ->
batch and expiry taken, quantity in base units with decimals (VPR-087) -> sale written on the visit record, no platform invoice
(VPR-084; today `pharmacy.routes.ts:715-735` writes a cash payment and a platform invoice) -> low stock and expiry alerts to the
owner-vet (VPR-089). On Free: same medicine lines, no stock deduction (VPR-085).

J10 **Visit record and receipt.** Services from the practice list, discount, total, paid by cash/UPI/card or due (VPR-060) -> receipt in
the practice's name, optional GSTIN, per-practice number, withdrawal dates in big type, next visit, family number (VPR-063, 064) ->
print, PDF or WhatsApp -> dues added to the family's balance (VPR-066).

J11 **Reminders.** Next visit date and vaccine due dates -> one reminder source (VPR-014, 097) -> day-before and hour-before appointment
reminders (VPR-095) -> WhatsApp within the plan allowance, else in-app + SMS (VPR-098) -> the family taps confirm or reschedule.

J12 **Returning after 6 months.** Family shows the QR card -> scan finds the family and animals (VPR-046) -> practice already sees its own
earlier visits (layer 1, VPR-026) -> check-in reopens layer 2 (VPR-027) -> vet compares with the earlier visit. Today: the vet's own
screens lost the animal after 30 days (`vetClientRule.ts:10,16-17`), only the desk kept it (`hospitalPatients.ts:19-21`).

J13 **Owner looks at who can see the animal.** Owner opens the animal -> "Who can see my animal" lists practices, networks, consents, farm
team (VPR-030) -> owner stops layer 2 for a practice -> practice keeps only its own records, told in plain words -> access log entries
visible (VPR-031).

J14 **Owner claims desk-registered animals.** Owner signs up with the family number -> "A clinic registered your animals: these are
yours" -> proves the number on their own phone (VPR-048, decision VPR-194) -> one account, full history. Today: refused as "number
already registered" (`UserService.ts:98-99`) with no way to reset (email-only reset, `core-clinical.routes.ts:56-75`), VPR-002.

J15 **Duplicates and merges.** Same tag on two animals, or the same family number with the same name and species -> merge suggestion to
the owner (VPR-049) -> owner merges with one tap; every record follows. Two family accounts -> owner proves both numbers, or admin
merges with a reason (VPR-050, 157).

J16 **Subscription.** Free on approval -> owner-vet starts a 30-day Clinic trial (VPR-110) -> invites receptionist, turns on stock ->
pays through the platform payment flow, platform invoice (VPR-112) -> admin sees it in Subscriptions (VPR-152) -> on lapse: read-only
plus export, a visit already open can be finished that day (VPR-111), families unaffected.

J17 **Vet leaves the clinic.** Owner-vet ends the vet's membership -> `hospital_doctors.is_active` false (`init.sql:1314-1315`) ->
practice records stay, leaving vet loses them (VPR-029), their own Free practice and tele work continue (VPR-116).

J18 **Clinic closes or is sold.** Owner-vet closes -> read-only, export, public page off, records kept (VPR-117); a sale needs an owner
decision (VPR-118).

J19 **Ambulatory village round.** Vet plans a round -> offline visits per household with travel charge, herd or flock record (VPR-138,
139) -> insemination and pregnancy diagnosis go into the farm breeding records (VPR-137) -> sync later, nothing lost.

J20 **Notifiable disease.** Vet records a suspected FMD/LSD case -> prompt "report to the Block or District Veterinary Officer" with a
prefilled report and family safety advice (VPR-134) -> never shown on a public page or in a review (VPR-129).

---

## 4. Who sees what (target)

| Data | Owner / farm team | Practice team (layer 1) | Practice during open visit (layer 2) | Other practices | Networks | Admin |
|---|---|---|---|---|---|---|
| Practice's own notes, prescriptions, vaccinations | Yes | Yes, forever | Yes | No (unless their own open visit: then clinical yes) | Only by consent or enrolment (unchanged) | Yes, logged (VPR-165) |
| Animal's full history (other vets, farm records) | Yes | No | Yes, + 30 days | Only in their own open visit | Unchanged | Yes |
| Visit money (amount, mode, dues) | Yes | Yes | Yes | No (VPR-069, decision VPR-193) | No | Yes |
| Practice stock, suppliers, prices | No | Yes (by role) | - | Never | Never | Yes |
| Receptionist's view | - | Patients, contacts, appointments, payments; clinical notes only if allowed (VPR-035) | same | - | - | - |

---

## 5. Admin connection map

All of these are admin-only screens, so they stay English-only (`docs/modules/admin-language.md`); every message an admin action sends to a
vet or a family is in the recipient's language (VPR-164). Routes are in `frontend/src/App.tsx`, menu in
`frontend/src/navigation/menuItems.ts:168-236`.

| Admin screen | Exists today | For practices | Rows |
|---|---|---|---|
| Users > Pending approvals | `pages/admin/UserManagement.tsx:441-455`, `components/userManagement/PendingApprovalsTab.tsx`; service `AdminService.ts:120-150`; route `App.tsx:372` | **Change**: show registration number, state council, practice type; record the check; approval creates the practice | VPR-009, 020, 150 |
| Users > role change, vet profile modal | `components/userManagement/RoleChangeModal.tsx`, `VetProfileModal.tsx`; writes `vet_profiles.clinic_name` (`catalog-and-roles.routes.ts:535-553`, `AdminService.ts:250-259`) | **Change**: clinic details move to the practice; role change into vet creates the practice | VPR-022 |
| Vet hospitals | `pages/admin/VetHospitalAdmin.tsx` (verify toggle `:67-74`, documents `:235-236`); route `App.tsx:355` | **Change**: every practice incl. solo, filters type/plan/status, one verification rule, documents by type, take a page down | VPR-007, 008, 128, 151 |
| Network subscriptions | `pages/admin/NetworkSubscriptions.tsx`; routes `network-subscriptions.routes.ts:55-70`; route `App.tsx:403` | **Change** (rename Subscriptions): practice plans and per-practice subscription in the same screen | VPR-109, 152 |
| Staff settings | `pages/admin/StaffSettings.tsx` (lists hospitals, network user search); `App.tsx:384` | **Check**: shows practice team members; no second team screen | VPR-034 |
| System settings | `pages/admin/SystemSettings.tsx`; flags in `system_settings` (`init.sql:7382-7384`) | **Change**: `practice.enabled`, WhatsApp allowance per plan | VPR-038, 153 |
| SMS settings | `pages/admin/SmsSettings.tsx` (msg91 and Twilio, `:11-18,55`); `App.tsx:376` | **Change**: WhatsApp provider, templates, usage by practice | VPR-098, 154 |
| Master data | `pages/admin/MasterDataManagement.tsx`; `App.tsx:392` | **Change**: practice types, documents per type, banned drugs per species, antimicrobial classes, notifiable diseases, species food segment | VPR-016, 021, 070, 072, 134, 158 |
| Vaccine protocols | `pages/admin/VaccineProtocolAdmin.tsx`; `App.tsx:391` | **Change**: starter protocols for production, missing diseases, duplicates cleaned | VPR-015, 135 |
| Prescription settings / Certificate settings | `pages/admin/PrescriptionSettings.tsx`, `CertificateSettings.tsx` (read clinic name) | **Change**: header from the practice record, council field, death certificate type | VPR-022, 073, 133 |
| Compliance | `pages/admin/ComplianceDashboard.tsx` reads `audit_logs` phi rows (`AuditService.ts:215-250`) | **Change** (network zone, OG-07): one access log incl. desk searches, check-ins, "Not you" | VPR-013, 031, 044, 156 |
| Audit logs | `pages/admin/AuditLogs.tsx` (`audit_logs`) | **No change**: admin actions (merge, takedown, verification) are written here as today | VPR-157 |
| Medical records | `pages/admin/MedicalRecordManagement.tsx` (stats + medical audit) | **Change**: practice-stamped records and visit records counted | VPR-161 |
| Review moderation | `pages/admin/ReviewModeration.tsx`; `reviews` (`init.sql:664`) | **Change**: visit-based reviews, vet reply, notifiable-disease text kept off | VPR-125, 129, 159 |
| Disputes | `pages/admin/DisputeManagement.tsx` (`/disputes`) | **Change**: "Not you" check-in cases, merge requests | VPR-043, 157 |
| Admin dashboard | `pages/admin/AdminDashboard.tsx` (dashboard, revenue trends, pharmacy overview) | **Change**: practices by plan and status, trials ending, lapsed, WhatsApp spend | VPR-160 |
| Finance reports, Payments, Commission, Settlements, Payables | `pages/admin/FinanceReports.tsx`, `PaymentManagement.tsx`, `CommissionSettings.tsx`, `Settlements.tsx`, `Payables.tsx` | **Change only** in Finance: subscription revenue. Desk visit records are never in GMV, commission, settlements or payables | VPR-068, 155 |
| Consultations, Cancellation dashboard | `pages/admin/ConsultationManagement.tsx`, `CancellationDashboard.tsx` | **No change**: in-person bookings of practices appear as they do today | - |
| Permissions | `pages/admin/PermissionManagement.tsx` | **No change**: practice role matrix fixed in code first | VPR-162 |
| Holidays, Legal policies, Nutrition, Farm advice, Grooming providers, Wallet withdrawals | existing pages | **No change** (Legal policies may later carry the public-page terms after the VCI read) | VPR-120 |
| Support: open a practice read-only | **New** action from Vet hospitals | Read-only view, every opening logged | VPR-165 |
| Support: merge animals / accounts | **New** action in Users | Reason required, family told in their language | VPR-050, 157 |

---

## 6. Module link map and trace (table or field -> readers -> writers -> what changes)

| Table / field | Writers today | Readers today | Duplicate or orphan found | Change |
|---|---|---|---|---|
| `vet_profiles.clinic_name / clinic_address` (`init.sql:98-99`) | `UserService.ts:48-57`, `AdminService.ts:250-259`, `catalog-and-roles.routes.ts:535-553`, `VetProfileService.ts:251` | invoices `InvoiceService.ts:81,117`, prescriptions `PrescriptionService.ts:287`, certificates `CertificateService.ts:225`, reviews `ReviewService.ts:63`, schedule `ScheduleService.ts:386,430`, staff search `StaffWorkflowService.ts:57,71`, vet profile `VetProfileService.ts:70,119,196,275`, admin `AdminService.ts:127`; frontend: `components/bookConsultation/DoctorInfoPanel.tsx`, `components/certificates/CertificateFooter.tsx`, `CertificateHeader.tsx`, `certificatePrintShared.tsx`, `components/findDoctor/VetCard.tsx`, `components/PrescriptionPrintView.tsx`, `components/settings/ClinicAvailabilitySection.tsx`, `settingsShared.ts`, `components/userManagement/PendingApprovalsTab.tsx`, `RoleChangeRequestsTab.tsx`, `userManagementShared.tsx`, `VetProfileModal.tsx`, `components/VetSearchPicker.tsx`, `pages/admin/CertificateSettings.tsx`, `HolidayManagement.tsx`, `PrescriptionSettings.tsx`, `UserManagement.tsx`, `pages/doctor/CertificateWriter.tsx`, `Prescriptions.tsx`, `pages/petowner/VetProfilePage.tsx` | **Two sources** with `vet_hospitals.name/address` | Retire; every reader moves to the practice (VPR-022) |
| `vet_profiles.available_days / hours` (`init.sql:105-107`) | vet settings | `ScheduleService.ts`, `VetProfileService.ts` | **Two sources** with `vet_schedules` | Retire (VPR-023) |
| `vet_profiles.is_verified` | `AdminService.ts:146-149` (on approval) | `VetProfileService.ts:72,121`, `ScheduleService.ts:388`, `StaffWorkflowService.ts:72,76` | Means "approved", not "registration checked" | Recorded check (VPR-009) |
| `vet_hospitals` (`init.sql:956`) | `VetHospitalController`/`VetHospitalService` (create gate `VetHospitalController.ts:13-14`), verify `VetHospitalService.ts:563`, documents `HospitalDocumentService.ts:247-254` | `/vet-hospitals` pages (`App.tsx:351-354`), admin `VetHospitalAdmin.tsx`, desk `HospitalWorkflow.tsx` | `is_verified` has **two writers**; `rating/total_reviews` **read, never written** (`VetHospitalService.ts:481`) | One practice per vet; one verification rule; rating from reviews (VPR-006, 007, 020) |
| `hospital_doctors` (`init.sql:1292`) | `VetHospitalService.addDoctor`, invite accept `:1069-1074` | desk gate `network-permissions-and-workflow.routes.ts:353-363`, `hospitalPatients.ts:24-27` | Invite accept overwrites roles (`:1037-1044`) | Practice team source of truth; VPR-001, 029 |
| `staff_positions` (`init.sql:1014`) | `StaffWorkflowService.ts:137`, `hospital-staff-invites.routes.ts:86` | desk gate `network-permissions-and-workflow.routes.ts:358` | Standalone clinics cannot invite into it (network invite only) | Practice invite (VPR-034) |
| `hospital_invites` (`init.sql:1343`) vs `hospital_staff_invites` (`init.sql:1932`) | `VetHospitalService.ts:959`; `hospital-staff-invites.routes.ts` | accept pages `AcceptHospitalInvite.tsx` | **Two invite tables**; first is email-only and vet-only, second needs a network | Practice uses the first (gains position and phone); network keeps the second (VPR-034) |
| `hospital_patients` (`init.sql:7276`) | only `VetHospitalService.ts:1163` via `hospitalPatients.ts:41-45` | desk rule `hospitalPatients.ts:19-35`, `StaffWorkflowService.ts:35-41` | Not read by `AnimalAccessService` (vet's own screens) | Becomes the practice-patient link for layer 1 and check-in (VPR-026, 042) |
| `bookings.hospital_id` (`init.sql:371`) | hospital booking | `hospitalPatients.ts:25` | none | Open visit source (VPR-027) |
| `consultations`, `prescriptions`, `medical_records`, `vaccination_records` (`network_id` at `init.sql:205,462,493,517`), `lab_results` (`:576`), `vet_certificates` (`:1520`) | vet screens, desk | owner, farm, withdrawal, nutrition, copilot, admin | No practice stamp | Practice id on each (VPR-025) |
| `animals.unique_id / ear_tag_id / microchip_id` (`init.sql:130-131,139`) | `AnimalService.ts:199-202` (sequence), walk-in `VetHospitalService.ts:1133` (base36) | desk search `StaffWorkflowService.ts:22`, nutrition search `NutritionService.ts:1112`, network duplicate check `hospital-network.routes.ts:645-656` | **Two ID generators**; identifiers not normalised | One generator, digits-only identifiers, exact search (VPR-004, 040, 054) |
| `users.phone / phone_e164` (`init.sql:35,5673,5704`) | `UserService.ts:30-39`, trigger `init.sql:5708-5739`, walk-in placeholder `VetHospitalService.ts:1124-1128` | sign-in `UserService.ts:103-115`, farm invites | Placeholder takes the family's login number | Family number rule, extra contact numbers, claim (VPR-002, 045, 048) |
| `farm_invitations` (`init.sql:5750`) | farm invite flow | `JoinFarm.tsx` | none | No change; farm team members are found through the family number's farm (VPR-053) |
| `patient_data_consent` (`init.sql:1698`), `animal_care_contexts` (`:1676`) | `PatientConsent.tsx`, network enrolment | `hospitalPatients.ts:28-34`, `AnimalAccessService` | Network zone | No change; read by the one "Who can see" view (VPR-030) |
| `clinical_data_access_log` (`init.sql:1733`) vs `audit_logs` phi rows (`:684`) | `hospitalDataIsolation.ts:182`, `hospitalNetwork/dashboard.ts:187` vs audit middleware | `hospital-staff-invites.routes.ts:280` vs admin Compliance `AuditService.ts:215-250` | **Two access logs** | One log (VPR-013, OG-07) |
| `hospital_pharmacies` + `pharmacy_*` (`init.sql:2323-2530`) | `pharmacy.routes.ts` | `PharmacyDashboard` (`App.tsx:417`), admin pharmacy overview | Network-only owner (`network_id NOT NULL`, `:2325`); dispensing writes a platform payment (`pharmacy.routes.ts:715-735`); quantity integer (`:2424`) | Practice as second owner, visit-record sale, units (VPR-080-087) |
| `pharmacy_medications.withdrawal_*` (`init.sql:7077-7085`), `is_controlled` (`:2385`) | pharmacy | dispensing | No register, no banned list, no antimicrobial class | VPR-063, 070-072 |
| `invoices` (`init.sql:2708`), `payments` (`:617`) | `PaymentOrchestrator`, `InvoiceService`, pharmacy | finance, wallet, earnings | none for desk visits (correct) | Visit records stay out; subscription uses `payment_source` 'subscription' (VPR-060, 112) |
| `network_subscription_plans / network_subscriptions` (`init.sql:1879-1920`) | `network-subscriptions.routes.ts` | admin `NetworkSubscriptions.tsx`, seat check `:55-62` | Network-only (UNIQUE network_id) | One plan table for all owners (VPR-109) |
| `vaccine_schedule` (`init.sql:1461`) vs `vaccination_records.next_due_date` | `VaccineScheduleService`, vaccination screens | `VaccineScheduleService.ts:429-495` (`index.ts:130`), `FarmDueService.ts:53-66` | **Two reminder paths** (runtime unverified) | One source (VPR-014) |
| `notifications` (`init.sql:649`), `sms_log` (`:5652`) | `NotificationService`, SMS service | Notifications page, admin SMS log | No WhatsApp outside marketplace | Reminders and check-in notices (VPR-043, 095-101) |
| `reviews` (`init.sql:664`) | `ReviewService` (consultation-based) | `MyReviews.tsx`, admin moderation, vet totals `ReviewService.ts:132` | No visit link; no clinic rating writer | VPR-006, 125 |
| `hospital_services` (`init.sql:1323`) | `VetHospitalService` | clinic page, hospital booking | price range only; currency USD default | Visit lines (VPR-060, 011) |
| `treatment_campaigns` (`init.sql:330`) | campaigns page | `TreatmentCampaigns.tsx` | needs a farm (`enterprise_id NOT NULL`, `:331`) | Village round without a farm (VPR-138) |

Modules with no table change but a behaviour to keep right: **withdrawal** (reads prescriptions; practice medicine lines are prescription
lines, VPR-174), **farm records / FarmDueService** (VPR-175), **nutrition** (VPR-173), **AI copilot** (animal gate on the route,
`network-permissions-and-workflow.routes.ts:465`, VPR-176), **report builder** (farm-only, `ReportBuilderService.ts:8-11`, VPR-177),
**referrals** (VPR-178), **wallet and earnings** (online only, VPR-179), **dashboards** (VPR-180), **marketplace** (VPR-172),
**grooming** (VPR-171), **hospital networks** (VPR-170).

---

## 7. Feature switch
`practice.enabled` in `system_settings`, same pattern as `grooming.enabled` (`init.sql:4157`, `GroomingModuleConfig.ts:50`) and the
nutrition menu hook (`navigation/useNavMenuItems.ts:55`). Seeded **off** while EN-07 is built (so half-built screens never show), then
switched **on** for everyone, which follows the owner's 2026-12-08 rule that every feature is on unless the admin turns it off
(`init.sql:7379-7384`). Admin turns it on in System Settings (VPR-038, 153). When off, vets keep today's screens exactly. WP-13 defects
are fixed without the switch.

---

## 8. Edge cases (each has a row)

| Case | Expected behaviour | Row |
|---|---|---|
| Shared family phone, person bringing the animal has another phone | Search by tag, name + village or QR; "brought by" kept; family number told | VPR-040, 046, 051 |
| No phone at all | Name + village + printed card number/QR; reminders on the card | VPR-052 |
| Two accounts for one family | Merge suggestion; owner proves both numbers, or admin merges with a reason | VPR-050, 157 |
| Two records for one animal | Merge suggestion on same tag/microchip or same family number + name + species | VPR-049 |
| Wrong animal checked in / clinic misuse | "Not you" stops layer 2, opens an admin case; searches rate-limited and logged | VPR-043, 044 |
| Animal sold | Practice keeps its own records; layer 2 follows the new owner | VPR-056 |
| Animal deceased | Read-only, reminders stop, death certificate sets status | VPR-057, 133 |
| Emergency at night, owner unreachable | Minimal registration, treat, link later | VPR-055 |
| Tamil / Kannada / Malayalam long names | Wrap on cards, receipts, print; tested | VPR-183 |
| 5,000 patients | Exact search plus paging; no full lists | VPR-040, 183 |
| Clinic with 0 stock (or Free plan) | Medicine lines still recorded, no deduction; stock screen says what to do next | VPR-061, 085 |
| Plan lapses during an open visit | Visit can be finished and receipted that day, then read-only | VPR-111 |
| Vet works at two clinics | Picks the practice; each sees only its own | VPR-024 |
| Vet leaves | Loses practice records; records stay | VPR-029, 116 |
| Network-private animal walks into a practice | Practice sees only its own records; network rule final | VPR-033 |
| Food animal given a banned drug | Refused in plain words, with what to use instead | VPR-070 |
| Family deletes its account | Owner decision (erasure vs retention) | VPR-017, 190 |
| Offline in a village | Entry kept and synced later | VPR-139 |
| Vet's own family's pet | Same rules; a vet's own booking never grants access (`vetClientRule.ts:5-8`) | VPR-026 |

---

## 9. Corrections to the gap analysis found while tracing
- GA P1-11: `vet_profiles.currency` is already INR on a fresh install (`init.sql:2612`); `vet_hospitals.country`, `hospital_services.currency`
  and `payments.currency` still default to US/USD (`init.sql:969,1336,625`).
- GA U9: the placeholder does get `phone_e164` from the trigger (`init.sql:5708-5739`) when the number is free, which is worse than stated:
  the real owner's sign-up is then refused and reset is email-only (VPR-002).
- GA P0-5: a standalone clinic can invite, but only vets, only by email, and acceptance overwrites the invitee's role and skips approval
  (`VetHospitalService.ts:1037-1074`, VPR-001).
- New: clinic verification requires seven documents including GST and drug licence for every practice (`HospitalDocumentService.ts:23-25`,
  VPR-008); vaccine protocols exist only in the demo seed (VPR-015).

---

## 10. Owner decisions still needed (short), with recommendations
1. **Erasure versus retention (VPR-190).** Recommend: a family can close its account and hide its animals from everyone except the
   practices that treated them; those practices keep their own records (layer 1) as a legal medical record, de-linked from the account,
   with no further reminders. Needs a legal read under the DPDP Act alongside the VCI read.
2. **Prices and WhatsApp allowance (VPR-191).** Recommend getting the provider's per-message cost first; the plan shape is settled.
3. **Role of the practice receptionist, nurse, pharmacist (VPR-192).** Recommend reusing `hospital_staff` and `pharmacist` with a practice
   position and no network membership, so no new system role and the four-file permission sync stays as is.
4. **Money visible to other practices (VPR-193).** Recommend no: amounts are for the family and the practice that recorded them.
5. **Claim proof at the owner's own sign-up (VPR-194).** Recommend a one-time code to the person's own phone at sign-up only (never at the
   desk, so the desk stays code-free as decided).
6. **Earn the plan down (VPR-114)** and **clinic sale (VPR-118)**: recommend yes to the first (credit online-consult commission against the
   plan) and admin-assisted transfer with every family told for the second.
7. **Network zone (OG-07)**: approve looking at the network walk-in email leak (VPR-012) and one access log (VPR-013).

Not yet verified at runtime (static reading only): the cascade paths (VPR-017), the two ID formats in search (VPR-004), what a farm-visit
booking turns into (VPR-131), and double vaccine reminders (VPR-014).
