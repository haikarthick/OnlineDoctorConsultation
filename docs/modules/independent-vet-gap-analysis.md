# Independent vet and small clinic: capabilities, gaps, industry comparison (2026-12-16)

Status: **analysis only, nothing built.** Owner answered IV-D1 to IV-D7 on 2026-12-16 (§6); follow-ups IV-D8 to IV-D12 open.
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
| S4 | Visit record (not a platform bill, IV-D3): services, dispensed stock, amount and payment mode, practice receipt on WhatsApp (§9) | `hospital_services`, pharmacy dispensing |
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

## 6. Owner decisions (answered 2026-12-16)

| # | Question | Owner answer | Detail |
|---|---|---|---|
| IV-D1 | Practice keeps a patient's records beyond 30 days? | **Yes.** A walk-in who returns after 6 months must come with their past history. | Rule proposed in §7, to confirm |
| IV-D2 | Practice for every vet? | **Yes**, every vet can have one | §7 U15 |
| IV-D3 | Bill clinic visits through the platform, commission on desk payments? | **No.** The owner pays the clinic directly in person; the platform only **records** the details for reference. No commission. | §9 |
| IV-D4 | Stock: light or full pharmacy module? | **Use the full module we already have**; integrate it | §8 (one integration issue) |
| IV-D5 | WhatsApp provider and who pays | **The platform pays** | §10 (fair-use cap) |
| IV-D6 | Subscription | **A monthly subscription for a practice's hospital management module**; owner asked whether that is the industry norm and what would be more innovative | §10 |
| IV-D7 | Public vet and clinic pages | Owner unsure; wants the best value for vets and end users. Note: **the growth plan's D2 (owner, 2026-12-10) already made vet profiles public by default with opt-out** (`docs/GROWTH_PLAN.md` GR-11/12) | §11 |

Still open (raised in §7-§11): IV-D8 the two-layer access rule, IV-D9 linking an animal that is already on the platform,
IV-D10 practice stock owned by the practice (option B), IV-D11 the subscription shape, IV-D12 legal check of the VCI clause.

### 6.1 Owner clarifications (2026-12-16, second round)
- **Retention: no end date.** A practice's own records stay as long as the practice uses the system (30 years or more).
- **Each vet is self-contained:** own clinic, own pharmacy and stock, own suppliers and prices, own patients, own workflow.
  No other vet or clinic sees them. Only the prescription leaves the clinic: it goes to the owner and into the animal's own
  record (so the next vet and the farmer know the medicine and its milk/meat withdrawal days).
- **Pharmacy = option B confirmed** in that sense: the existing module, owned by the clinic instead of a network.
- **Desk linking must stay simple** (shared family phones are common): replaced the SMS-code idea with §7.3.
- **VCI legal check before public pages: agreed.**
- **Two-layer rule (§7.1): approved.** **Desk check-in with notice afterwards (§7.3): approved.**
- **Free plan has no pharmacy** (§10.1): stock and dispensing start at the Clinic plan.
- **One family mobile number:** the desk guides the family to keep one waytovet number as the family account so every record
  stays together (asked at check-in, printed on receipts and cards, other family numbers added as extra contact numbers).
- 360 view across every role incl. admin: `docs/modules/vet-practice-360.md`, ledger `docs/modules/vet-practice-ledger.md`.

---

## 7. Patient history in a practice: use cases (IV-D1)

### 7.1 Proposed rule: two layers
Agreeing with the owner, with one refinement that keeps H15 ("no one reaches another person's data") intact:

1. **The practice's own records stay with the practice for good.** Every visit, note, prescription, bill record and
   vaccination the practice wrote can be read by the practice's active team for as long as records must be kept, with no
   30-day limit. This is the owner's "he must know the past history" case, and the industry norm (the practice owns its file).
2. **The animal's full history** (other vets, other clinics, the farm's own records) opens to the practice while there is an
   **open visit**: a booking, a check-in at the desk or an admission, and 30 days after it (the existing
   `VET_ACCESS_DAYS`). When the 6-month walk-in is checked in, the practice sees everything again at once.
3. **Writing** new records needs an open visit, or the 30 days after it (late lab results, follow-up calls).
4. **The owner always sees** which practices hold their animal's records and can stop the full-history layer (layer 2).
   They cannot delete what a practice wrote (retention). Every read outside an open visit is logged in
   `clinical_data_access_log` (exists).

Why not just "the practice sees everything forever": a cow seen once at a roadside clinic would make every later farm record
visible to that clinic forever, which is exactly what H15 forbids. The two layers give the clinic its own history always, and
the rest only when the animal is actually in front of it again.

### 7.2 Use cases checked against the code

| # | Case | Today (verified) | With the proposed rule |
|---|---|---|---|
| U1 | Walk-in returns after 6 months, same vet | Desk finds it (`hospital_patients` is permanent, `services/hospitalPatients.ts:19-21`); the vet's own screens do not (`AnimalAccessService.ts:12-20` ignores `hospital_patients`; prescription picker uses `vetClientSql`, `vetClientRule.ts:38`) | Own records visible straight away; full history at check-in |
| U2 | Same, seen by another vet of the clinic | Same as U1 | Every active practice vet reads the practice's records |
| U3 | Booked online with the vet, comes back after 2 months | 30-day window over (`vetClientRule.ts:16-17`) | The booking made it a practice patient; own records visible; full history at the new booking/check-in |
| U4 | Vet leaves the clinic | Access is personal to the vet (`veterinarian_id`), so the leaving vet keeps 30 days and the clinic keeps nothing extra | Records stay with the practice; the leaving vet loses practice access when `hospital_doctors.is_active` goes false |
| U5 | Vet works at two clinics (visiting / part-time, allowed by `hospital_doctors.employment_type`) | One personal list mixing both | Each practice sees only its own records; the vet chooses which practice they are working in (the desk already has a hospital selector, `HospitalWorkflow.tsx:35`) |
| U6 | Owner moves to another clinic | New clinic sees history only with a booking (correct) | Unchanged; the old clinic keeps only its own records |
| U7 | Owner wants a clinic to stop seeing the animal | No owner screen for this outside networks (only `petowner/NetworkMemberships`) | New "Who can see my animal" list in the owner's animal page: stop layer 2; layer 1 stays (retention), shown in plain words |
| U8 | Animal already on the platform (farmer's cow, pet with history) walks into a clinic for the first time | **Duplicate**: walk-in always INSERTs a new animal, and finds the owner only by **email** (`VetHospitalService.ts:1104-1110,1134`); farmers sign in by phone. History is split, the clinic never sees the earlier records | Desk searches the owner by phone; with the owner's OK (one-time SMS code or tap-to-approve in the app) the clinic links the **existing** animal, so the history follows it (IV-D9) |
| U9 | Walk-in owner without an account signs up later | Placeholder user with `walkin-...@placeholder.local`; `phone` set but not `phone_e164` (the unique login key, `init.sql:5704`), so sign-up creates a **second** account and the owner never sees the clinic's records. No claim flow found | Sign-up with the same phone offers "A clinic registered your animals: add them to your account?"; one owner, one history |
| U10 | Animal sold or transferred | No animal ownership-transfer flow (only enterprise transfer, `EnterpriseService.ts:274`) | Practice keeps its own records; layer 2 follows the new owner's choice. Transfer flow itself is out of scope, logged as a gap |
| U11 | Animal died | Status `deceased` exists | Records read-only, kept |
| U12 | Animal is private to a hospital network | Private rule is final (`middleware/hospitalDataIsolation.ts:52-64`) | Unchanged: the clinic sees its own records only, network history needs owner consent. Network zone untouched |
| U13 | Ambulatory vet treats a herd on a farm | Farm vet rule exists (`AnimalAccessService.ts:16-17`) | Herd visits recorded under the vet's practice; farm vet rule unchanged |
| U14 | Referral to a specialist | Referral gives the two doctors access (`network-permissions-and-workflow.routes.ts:398-401`) | Unchanged; the specialist's practice keeps its own records |
| U15 | Tele-vet with no premises | Same 30-day rule | Their practice (IV-D2) keeps their consult records; full history only during an open consult |
| U16 | Receptionist | No login for standalone clinics (P0-5) | Sees patient list, owner contact, appointments, payment records; clinical notes only if the practice owner allows it (role matrix like the farm role matrix) |
| U17 | Practice stops paying the subscription | Not defined | Read-only, never deleted, export available; the owner's view of their animal is never affected |
| U18 | Emergency at night, owner unreachable for approval | Not defined | Register as walk-in, treat, link to the existing animal later when the owner approves (U8); nothing is lost |

### 7.3 Finding an animal at the desk without codes (replaces the SMS-code idea for U8)
The person bringing the animal often does not have the phone the account is on (shared family phone, a farm worker, a
neighbour). So the desk never asks for a code:
1. Search by **any one exact identifier**: any family phone number, the owner's name plus village/area, the ear-tag number,
   microchip, or the platform animal ID (`animals.unique_id`, `ear_tag_id`, `microchip_id` already exist).
2. The match shows only enough to recognise the animal: photo, name, species, colour, owner's first name and village. **No
   records.** The receptionist confirms by sight and taps "Check in".
3. Check-in links the existing animal, so its history follows it, and opens layer 2 for this visit.
4. The account's phone gets a notice: "Ganga was checked in at Dr Meena's clinic today. Not you? Tap here." The owner can stop
   it, and every check-in is logged.
5. No match: register as new in a few taps. If it later looks like the same animal (same tag, same owner phone), the owner or
   clinic gets a one-tap "merge" suggestion.
6. The visit keeps a "brought by" name and phone, so receipts and reminders can also go to the person who actually came.

This trades an up-front approval for a notice afterwards. Because a clinic could falsely check in an animal, search needs an
exact identifier (no browsing lists), shows no records before check-in, and every check-in is logged and notified. Owner to
confirm this trade-off.

U8 and U9 are new findings and are real bugs today (duplicate animals and split owners), not only enhancements.

---

## 8. Stock: integrating the full pharmacy module (IV-D4)

The module is complete (stock with batch and expiry, suppliers, reorder, dispensing from prescriptions, withdrawal days,
controlled-drug flag, GST invoice) but **it belongs to a network at every level**:
- `hospital_pharmacies.network_id NOT NULL` (`init.sql:2323`); suppliers and the medicine catalogue are per network
  (`routes/pharmacy.routes.ts:225,269,284`); prescriptions reach a pharmacy through `prescriptions.network_id`
  (`:574-579`); who may open a pharmacy is checked against `hospital_network_members` (`:18-34`).

Two ways to integrate:

| | A. Each practice becomes a hidden one-branch network | **B. A pharmacy can belong to a network OR to a practice (recommended)** |
|---|---|---|
| Code reuse | Highest: pharmacy, staff invites, seats, subscriptions all work at once | High: same screens and services; the owner key and the access check gain a second branch |
| Patient privacy | **Wrong for clinics**: network enrolment is consent-pending and **private by default** (`animal_care_contexts.visibility DEFAULT 'private'`, `init.sql:1683-1690`), which would hide the clinic's patients from the owner's other vets and farm vet | Unaffected: the two-layer rule of §7 |
| What the vet sees | Branches, network roles, network patient IDs: heavy for a solo vet | Just "My clinic > Stock" |
| Network zone | Touches change-protected network code; thousands of one-clinic "networks" in admin counts | Network behaviour unchanged |

With B, the integration items are:
1. Practice as a second owner on pharmacy, supplier and medicine tables (exactly one of network / practice).
2. One access check: network member **or** active practice person (`standaloneHospitalPeople` already exists,
   `network-permissions-and-workflow.routes.ts:354`).
3. A practice prescription goes to the practice's own stock.
4. Dispensing at a practice records the sale on the **visit record** (§9), not as a platform pharmacy invoice. Today dispensing
   always writes a platform invoice and sets method `cash` even when unpaid (`pharmacy.routes.ts:718-731`).
5. Same full module, simpler first screen for a solo vet: Stock in, Dispense, Expiring soon. Suppliers and reorders stay one
   tap away (not a separate "light" module, so there is one module and one table per fact).
6. A pharmacist or nurse is invited through the same practice invite as the receptionist (P0-5).

---

## 9. Billing as a record only (IV-D3)

The owner pays the clinic in person; the platform keeps a record, takes no commission, and is not the issuer.
- **Visit record**: services from the practice's service list, medicines dispensed, discount, total, paid amount, mode
  (cash / UPI / card / due), notes.
- **Receipt** in the practice's own name (and GSTIN if they have one), printable or sent on WhatsApp. Its number comes from a
  per-practice sequence, never `COUNT(*)+1` (memory: invoice-numbering collision).
- Not a platform invoice: no new `invoice_type` in the platform series, no row in commission, settlements or TDS.
- Feeds the day-end report (§3 P1-10) and the owner's animal history ("visit on 12 Mar, Rs 650, paid UPI").
- Online consultations keep the existing payment flow and commission. The two never mix.

---

## 10. Subscription and WhatsApp (IV-D5, IV-D6)

**Industry norm:** yes, a monthly or yearly fee per clinic, often with a price per vet seat (one global listing shows about
USD 289 per month). Indian clinic tools sell cheaper plans with WhatsApp included. Human-clinic software in India has also
bundled the clinic software with a paid directory listing, which drew criticism when payment bought prominence.

**Recommended shape (IV-D11):**
1. **Free forever, solo vet**: profile and public page, schedule, consults, practice patient list (§7), notes, prescriptions,
   visit records and receipts. Reason: every clinic that records on us makes the animal's shared history richer, and that is
   our moat. A free solo tier brings vets in and keeps them.
2. **Clinic plan (monthly or yearly per practice, priced by seats)**: more vets, receptionist and pharmacist logins, stock,
   day-end and GST reports, WhatsApp reminder volume, bigger storage. Reuse `network_subscription_plans` and
   `network_subscriptions` (`init.sql:1879-1920`) with the practice as a second owner, as in §8.
3. **WhatsApp fair use**: because the platform pays per message, each plan includes a monthly allowance (free tier small:
   vaccine and appointment reminders only), with top-ups. Without a cap the free tier has an unbounded cost.

### 10.1 Subscription in detail (for the owner to price)
| | **Free (solo vet)** | **Clinic** (one location) | **Hospital** (larger single site) | Network (exists today) |
|---|---|---|---|---|
| Who | One vet, tele or small room | 1-3 vets + front desk | Departments, beds | Several branches |
| Profile + public page, schedule, online consults | Yes | Yes | Yes | Yes |
| Own patients, notes, prescriptions, certificates, visit records + receipts | Yes | Yes | Yes | Yes |
| Logins | The vet only | Included seats (e.g. 3); extra seats per month | More seats | Network seats |
| Front desk: queue, check-in, walk-ins | Basic | Yes | Yes | Yes |
| Pharmacy and stock (full module) | Owner's choice (see note) | Yes | Yes | Yes |
| Inpatient, departments | No | No | Yes | Yes |
| Day-end, GST and stock reports | Simple day total | Yes | Yes + by department | Yes |
| WhatsApp messages / month (platform pays) | Small allowance: vaccine + appointment reminders | Larger | Larger | Per plan |
| Trial | n/a | 30 days (`network_subscriptions.status 'trial'` exists) | 30 days | exists |

- **Billing cycle:** monthly, or yearly at a discount (two months free is common).
- **Seats:** counted as active logins in the clinic (vet, receptionist, pharmacist), the same seat logic networks use.
- **Lapse:** read-only and export, never deleted; patients and owners are never affected (U17).
- **Upgrade path:** Free -> Clinic -> Hospital -> Network with the same data, nothing to move.
- **Note on stock in Free:** most solo clinics dispense; putting stock in Free brings more vets in, putting it in Clinic gives
  a clear reason to pay. Owner's call.
- **Prices:** not set here. Inputs needed: WhatsApp cost per message on the chosen provider, hosting cost per clinic, and 2-3
  quotes from Indian clinic tools (Pemilyy, ClinicDesq and others publish prices only after a demo).

**Ideas that would set us apart:**
- **Paid never buys rank.** "Find a vet" ranks by distance, availability, species and real reviews only, never by plan. That is
  safer under the VCI code (§11) and builds trust with owners.
- **Earn the plan down.** Commission the platform earns on a practice's online consults is credited against its subscription,
  so a clinic that brings online work pays less or nothing.
- **Grow without moving.** A practice can become a network with branches later; same data, nothing to migrate.
- **Data never held hostage.** Lapsed plan = read-only plus export (U17). Records keep following the animal.
- Later: concessions for rural livestock vets, possibly sponsored by a dairy cooperative (the owner parked FPO and partner work
  on 2026-12-08, so not now).

---

## 11. Public vet and clinic pages (IV-D7)

**Already decided (growth plan D2, 2026-12-10):** vet profiles are public by default as free advertising, with professional
details only; the vet previews and can switch it off; personal phone and email are never shown (`GROWTH_PLAN.md` GR-11/12/13).
This section adds what makes it worth it for both sides.

**For the vet:** a shareable link (`/vet/<name>`, `/clinic/<name>`) for WhatsApp, visiting cards and Google; a "Book" and
"Call clinic" button; reviews they can reply to; a verified registration badge competitors cannot fake; a QR poster for the
clinic counter that opens the booking page.
**For the owner/farmer:** who is near me, today, for my species; real fees; hours; languages; verified registration; real
reviews; book or call without signing up first (sign-up at the moment of booking).

**Rules that keep it safe:**
- **VCI code of ethics (1992):** it calls advertising for clients unethical when it projects a position of superiority the vet
  has not achieved, and discourages a vet's name being used in advertising (VCI regulations, sources below). So the page is
  **factual only**: qualifications, registration, services, hours, fees, location, real reviews. No "best vet", no
  discounts used to solicit clients, no paid ranking. A legal read of the actual clause is still needed before launch (IV-D12;
  the growth plan says the same).
- **Correction 2026-12-22 (the regulation text was read, Gazette copy, regulations 7, 8, 10, 11, 39 and 42):** the rule is
  stricter than the summary above. Regulation 7 says a vet "should not make use of or let others make use of" their name in
  any advertising or publicity through lay channels that draws attention to their position or skill, and allows a press
  announcement only for six matters (starting a practice, change of type, address, absence, coming back, taking over a
  practice); publishing cases, operations or letters of thanks from clients in lay papers is not allowed. Regulation 42.8
  limits a board to name, qualifications, titles, speciality and registration number. Regulations 11 and 42.10 forbid paying
  or taking a commission for bringing clients and using touts or agents. So a public directory with reviews, and platform
  commission on consultations, need a written opinion from a veterinary-law lawyer or the State Veterinary Council before
  public pages go live; until then nothing is published (VPR-120).
- **Verified only:** a page goes live after the registration number is verified (`vet_profiles.is_verified`) and the clinic
  after its documents are approved (`vet_hospitals.verification_status`).
- **Reviews only from real visits** (a completed booking or a recorded visit), moderated, and the vet can reply.
- **Clinic phone, never personal phone.** Address and map for a clinic; a tele-vet shows districts served only.
- **Directory pages only where real vets exist** (GR-13's minimum count), so no thin pages.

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
- [VCI Code of Ethics Regulations 1992 (VCI site)](https://www.vci.dahd.gov.in/sites/default/files/IVPR/VCI-Code-of-Ethics-Regulations-1992%20%281%29.pdf)
- [VCI code of ethics (FAOLEX copy)](https://faolex.fao.org/docs/pdf/IND221771.pdf)
- [Disciplinary action for veterinarians (secondary summary)](https://vetscraft.com/disciplinary-action-for-veterinarians)
