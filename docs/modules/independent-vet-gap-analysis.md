# Independent vet and small clinic: capabilities, gaps, industry comparison (2026-12-16)

Status: **analysis only, nothing built.** Owner decisions IV-D1 to IV-D7 at the end are open.
Scope: a veterinarian who is NOT part of a hospital network: a tele-vet working alone, a solo clinic,
a small clinic (2-5 vets plus a receptionist), and the ambulatory farm vet who visits farms.
Every claim about our product cites the code. Claims about other products come from vendor listings
(sources at the end) and are marked as such.

---

## 1. Who we are designing for

| Persona | A normal day | What they need most |
|---|---|---|
| **P1 Tele-vet (solo, no premises)** | Video/phone/chat consults from home, prescribes, follows up | Discovery, slots, video, e-prescription, payment, follow-ups |
| **P2 Solo clinic vet** | 15-40 walk-ins and appointments, one room, vet does everything incl. billing and dispensing | Fast desk: find patient, open visit, notes, bill, dispense, take cash/UPI, remind next visit |
| **P3 Small clinic (2-5 vets + receptionist)** | Receptionist books and checks in, vets see cases, owner-vet looks at day's takings | Shared calendar, roles (receptionist cannot see money/notes they should not), one patient file for the clinic, stock |
| **P4 Ambulatory farm vet** | Drives village to village, treats herds, AI (insemination), vaccination camps | Phone-first, offline, visit charges, herd treatment, withdrawal periods, farm history |

Today the product serves **P1 well, P4 partly (via farm modules), P2 and P3 poorly.**

---

## 2. What an independent vet has today (verified)

| Area | What exists | Evidence |
|---|---|---|
| Profile | License, specializations, qualifications, experience, bio, photo, languages, fee, emergency flag, free-text clinic name/address | `docker/init.sql:90` (`vet_profiles`), `components/settings/VetProfessionalSection.tsx`, `ClinicAvailabilitySection.tsx`, `ConsultationFeeSection.tsx` |
| Discovery | Find-a-vet with specialty, language, emergency, rating, fee filters and day/slot search | `pages/petowner/FindDoctor.tsx:41-120` |
| Schedule | Weekly slots, date overrides (leave, custom hours), blocked slots | `vet_schedules` `init.sql:398`, `vet_date_overrides` `:1195`, `vet_blocked_slots` `:1213`, `pages/doctor/ManageSchedule.tsx` |
| Bookings and consults | video / chat / phone / in-person, reschedule, no-show, priority | `bookings` `init.sql:363`, `consultations` `:179`, `pages/doctor/ConsultationRoom.tsx` |
| Prescriptions, certificates | Prescription writer, certificate writer | `pages/doctor/PrescriptionWriter.tsx`, `CertificateWriter.tsx` |
| Money | Online consultation payment, commission, earnings, wallet, withdrawals, GST invoices for consultations | `payments` `init.sql:617`, `invoices` `:2708`, `pages/doctor/VetEarnings.tsx` |
| Reviews | Owner reviews, vet sees them | `pages/doctor/MyReviews.tsx` |
| Own clinic as an entity | Create a clinic (`vet_hospitals`), add doctors, departments, services with price ranges, documents for verification, invites | `routes/catalog-and-roles.routes.ts:34-71`, `pages/VetHospitalManage.tsx` |
| Clinic desk (standalone clinics included) | Queue/check-in, triage, case workflow, inpatient admit + vitals, walk-in registration with a placeholder owner | `routes/network-permissions-and-workflow.routes.ts:288-449`, `standaloneHospitalPeople` `:354`, `VetHospitalService.registerWalkInStandalone` `:1100` |
| Clinical extras | Medical records, lab results table, vaccination schedules with reminder flag, nutrition panel, AI copilot | `lab_results` `init.sql:576`, `VaccineScheduleService.ts:492` |

So the building blocks are there. The gaps are in **how they join up for a clinic**, not in raw features.

---

## 3. Gaps, ranked

Severity: **P0** = a real clinic cannot run its day on us; **P1** = they will use us but keep a second tool;
**P2** = needed to win against specialist products.

### P0-1 The clinic does not own its patient list (access model gap)
- A vet reaches an animal only with a live booking, or a completed one in the last **30 days**
  (`services/vetClientRule.ts:10,16`). A vet's own consultation never extends access (`:22-31`).
- The platform access rule (`services/AnimalAccessService.ts:12-20`) knows owner, farm team, vet-with-booking,
  network, consent, admin. It does **not** know a standalone clinic's patients: `hospital_patients`
  (walk-ins the clinic registered, `init.sql:7276`) is read only by the desk rule `services/hospitalPatients.ts`.
- Result: a walk-in registered at a solo clinic is the clinic's patient at the **desk** (queue, case, admission)
  but not on the vet's **own** screens: the prescription patient picker uses `vetClientSql`
  (`vetClientRule.ts:33-40`), and medical-record routes go through `requireAnimal`. A returning patient seen
  6 weeks ago has disappeared from the vet's list.
- Industry norm (every PIMS listed in the sources): the patient file belongs to the practice and stays open to
  the practice's own team for as long as the records must be kept. The owner can see and share it, but the
  clinic does not lose it.
- Affected: vet (all screens), clinic receptionist, pet owner/farmer (whose consent model must still hold),
  hospital network (must not change; network zone is change-protected).
- **Needs an owner decision (IV-D1)**, because it changes the H15 privacy rule. Static code reading only;
  confirm with a runtime journey (walk-in -> prescribe) before building.

### P0-2 Two sources of truth for "my clinic" and "my hours"
- `vet_profiles.clinic_name / clinic_address` (free text, `init.sql:90`) versus the real clinic entity
  `vet_hospitals` (`:956`). Ten services read the free-text name (invoices, prescriptions, certificates,
  reviews, schedule...), none of them read the entity.
- `vet_profiles.available_days / available_hours_*` versus `vet_schedules` + overrides. Both are still read
  by `ScheduleService.ts` and `VetProfileService.ts`.
- Breaks the owner rule "one place per fact". A vet who creates a clinic ends up with a prescription header
  that shows a different name from the clinic page.

### P0-3 No bill for what happens inside a clinic
- `invoices.invoice_type` allows only `consultation, commission, pharmacy, grooming, grooming_credit_note`
  (`init.sql:2708`). `payments.payment_source` has no clinic visit (`:636`).
- `hospital_services` holds only `price_min/price_max` (`:1323`). There are no line items for a visit
  (consult + injection + dressing + medicine), no estimate, no discount, no part payment or credit.
- No counter payment (cash/UPI/card at the desk) for a consultation. Cash appears only in pharmacy
  (`routes/pharmacy.routes.ts:728`) and marketplace.
- Indian clinic tools sell on exactly this: GST-ready bills shared on WhatsApp, with cash, UPI and card
  (ClinicDesq, Pemilyy, PetAladdin listings). Vet services are GST-exempt (SAC 998351/998352, already
  seeded at `init.sql:2700`) but medicines dispensed are not, so one bill has mixed tax lines.

### P0-4 A standalone clinic cannot hold stock or dispense
- `hospital_pharmacies.network_id` is `NOT NULL` (`init.sql:2323`), and `pharmacy_inventory` hangs off it.
  A clinic outside a network has nowhere to record its vaccines and medicines, batch, or expiry.
- Small clinics dispense most of what they prescribe. Without stock: no expiry alerts, no vaccine batch
  on the vaccination record, no medicine lines on the bill.

### P0-5 A small clinic cannot give its receptionist a login
- The invite-only `hospital_staff` role is invited through `hospital_staff_invites`, whose `network_id` is
  `NOT NULL` (`init.sql:1932`) and is seat-limited by the network subscription.
- A standalone clinic can add vets (`hospital_doctors`) and staff positions for people who already have an
  account, but there is no way to invite a receptionist into the clinic.

### P1-6 Client reminders and communication
- Vaccination due reminders exist (`VaccineScheduleService.ts:492`). No appointment reminder (day before,
  hour before), no follow-up/recheck recall, no "lapsed patient" list, no WhatsApp channel (WhatsApp code
  exists only in marketplace).
- Industry (all India listings): WhatsApp reminders with confirm/reschedule buttons are the most-sold
  feature; no-shows are the clinic's main revenue leak.

### P1-7 Clinical notes are free text
- Consultation keeps `diagnosis / prescription / notes` text (`init.sql:179`). No structured SOAP, vitals
  (temperature, heart rate, respiration, weight, body condition) in the consultation itself, no templates
  for common cases (vaccination visit, deworming, skin, GI), no problem list, no attachments flow from the
  consult screen.
- Industry: SOAP templates plus AI-assisted notes are now standard in cloud PIMS (Digitail and others).

### P1-8 No public page for an independent vet or clinic
- `/vet-profile/:userId` and `/vet-hospitals/:id` are behind `ProtectedRoute` (`App.tsx:315,353`); only
  networks have a public page (`/network/:id`, `App.tsx:291`). A solo vet cannot share a link to their own
  profile or booking page on WhatsApp or Google. Ties directly to `docs/GROWTH_PLAN.md` (organic growth).

### P1-9 The vet's menu is built for farms and enterprises
- A vet sees about 37 menu items (`navigation/menuItems.ts`), including genomic lineage, supply chain,
  digital twin style innovation pages, grooming provider pages, and "My Pets" as the label for their own
  patient list (`menuItems.ts:65`). A clinic vet needs: Today, Calendar, Patients, Bills, Stock, Reports.

### P1-10 Reports a clinic owner looks at
- Only earnings (`VetEarnings.tsx`). Missing: day-end summary (visits, takings by cash/UPI/card, dues),
  GST summary, top services, stock expiring, no-show rate, new versus returning clients.

### P1-11 Fresh-install defaults say USA
- `vet_profiles.currency` defaults to `USD` in `init.sql:90` though migration 012 changed it to `INR`
  (`backend/migrations/012_payment_module.sql:72`). `vet_hospitals.country` defaults `US`,
  `hospital_services.currency` `USD`. Deployed DBs are fine; a new database is not. (Small fix, separate.)

### P2 items (competitive)
- Consent forms and estimates signed by the owner (surgery, anaesthesia).
- Surgery and anaesthesia record, treatment sheet for day patients.
- Controlled and scheduled drug register.
- Prescription and certificate letterhead with registration number and signature.
- Ambulatory vet: visit charge and travel, farm-visit route for the day, offline capture (see
  `mobile-farmer-ux` rules), herd treatment with withdrawal periods (we already have the withdrawal module).
- Boarding and day care (overlaps grooming; owner rule: keep modules separate).
- Clinic subscription plan (today plans exist only for networks, `network_subscription_plans` `init.sql:1879`).
- Data import from Excel or the vet's old software, so a clinic can switch.

---

## 4. How the industry does it (summary)

Global cloud practice-management systems (PIMS: Digitail, ezyVet, Provet Cloud, Shepherd, Vetspire,
Covetrus, IDEXX) are built around **the practice**, not the individual vet:

1. **Patient file owned by the practice**, shared with the owner through a pet-parent app.
2. **Calendar per room/vet**, online booking widget on the clinic's own website.
3. **Visit = invoice**: every procedure, medicine and consumable becomes a bill line automatically.
4. **Inventory tied to dispensing**, with batch and expiry, reorder points.
5. **Reminders and recalls** (vaccines, rechecks, dental) by SMS/email/app.
6. **Structured notes** with templates, and now AI dictation.
7. **Roles inside the practice**: owner, vet, nurse, receptionist.
8. Pricing: roughly per month per clinic or per vet (one listing shows Digitail from about USD 289/month).

India-focused tools (Pemilyy, ClinicDesq, PetAladdin, Zuvet, Horaly Vet, VetPMS) lead with:
**GST bills on WhatsApp, WhatsApp reminders with confirm buttons, vaccine protocols, cash/UPI/card**, and
a simple phone-friendly desk. None of them, from their listings, combine this with a marketplace, farm
records, tele-consults and a hospital network the way we do.

**Our edge** is what they lack: tele-consult + discovery + farm/herd records + networks + marketplace in one
place, and the owner's animal history follows the animal between vets. **Our gap** is the clinic's own
daily desk: bill, stock, reminders, and a patient list that does not expire.

---

## 5. Suggested shape of the fix (for discussion, not approved)

One idea keeps everything seamless across modules: **every independent vet has a "practice", even if it is
just themselves.** The existing `vet_hospitals` entity becomes that practice (a solo vet gets one created
with their profile); the free-text clinic fields are read from it. Then:

| Step | What | Reuses |
|---|---|---|
| S1 | Practice = `vet_hospitals` row for every vet; clinic name, address, hours read from one place | `vet_hospitals`, `vet_schedules` |
| S2 | Practice patients: the platform access rule learns "patient of a practice you work in" (after IV-D1) | `hospital_patients`, `AnimalAccessService` |
| S3 | Practice team: invite receptionist / vet into a standalone practice | `hospital_doctors`, `staff_positions` |
| S4 | Visit bill: line items from services and dispensed stock, mixed GST, counter payment, share on WhatsApp | `invoices`, `InvoiceService`, `PaymentOrchestrator` |
| S5 | Practice stock: allow a pharmacy/stock store without a network | `hospital_pharmacies`, pharmacy inventory |
| S6 | Reminders: appointment, recheck, vaccine; WhatsApp channel | `VaccineScheduleService`, notifications, SMS settings |
| S7 | Clinic home: Today / Calendar / Patients / Bills / Stock / Reports menu for vets | `menuItems.ts`, `components/mobile/` |
| S8 | Public vet and clinic page + booking link | Growth plan |
| S9 | SOAP + vitals + templates in the consultation | `ConsultationRoom`, `lab_results` |

Order suggested: S1, S2, S3 first (correctness and one source of truth), then S4 + S5 (money), then
S6, S7, S8, S9. Each goes through `feature-delivery` with its own ledger rows, per H16/H17. Under the
master plan these are Phase 2 enhancements, except P0-1 and P0-2, which the owner may want to treat as
Phase 1 correctness work.

---

## 6. Owner decisions needed

- **IV-D1 Patient ownership.** May a practice keep seeing the records of an animal it treated, beyond 30
  days? Options: (a) yes, read-only for the practice team, owner can revoke; (b) yes, until the owner
  revokes, with a notice to the owner at first visit; (c) no, keep 30 days. Industry default is (a)/(b).
- **IV-D2 Practice for every vet.** Create a practice automatically for every independent vet, or only
  when they choose "I have a clinic"?
- **IV-D3 Billing scope.** Bills for clinic visits through the platform (GST lines, counter cash/UPI)?
  Does the platform take commission on counter payments (industry: no)?
- **IV-D4 Stock.** Standalone practice stock as a light version of the pharmacy module, or the full one?
- **IV-D5 WhatsApp.** Which provider and who pays per message (clinic subscription or platform)?
- **IV-D6 Clinic subscription.** Free for solo vets? Paid plan for multi-vet practices, like networks?
- **IV-D7 Public pages.** Public vet and clinic pages without login (needed for growth and sharing)?

---

## Sources (industry)
- [G2: veterinary practice management](https://www.g2.com/categories/veterinary-practice-management)
- [cal.com: best veterinary PMS 2026](https://cal.com/blog/best-veterinary-practice-management-software)
- [Software Advice: veterinary software](https://www.softwareadvice.com/veterinary/)
- [Capterra: veterinary software pricing guide](https://www.capterra.com/veterinary-software/pricing-guide/)
- [Provet: best veterinary PMS](https://www.provet.com/blog/best-veterinary-practice-management-software)
- [CoVet: cloud veterinary software 2026](https://co.vet/post/best-cloud-veterinary-software/)
- [FitGap: small-business veterinary PMS](https://us.fitgap.com/search/veterinary-practice-management-software/small-business?page=2)
- [Capterra India: Pemilyy](https://www.capterra.in/software/1077389/Pemilyy)
- [Capterra: ClinicDesq](https://www.capterra.com/p/10043736/ClinicDesq/)
- [SourceForge: PetAladdin](https://www.sourceforge.net/software/product/PetAladdin)
- [Capterra India: Zuvet](https://www.capterra.in/software/1103139/Zuvet)
- [Capterra India: Horaly Vet](https://www.capterra.in/software/1096100/Horaly-Vet)
- [VetPMS](https://vetpms.com/vetpms-demo.php)

Vendor listings are marketing; feature claims were not tested in a demo.
