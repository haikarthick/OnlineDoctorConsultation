# Practice defaults and admin options (2026-12-23)

Owner, 2026-12-23: "use defaults for everything and provide relevant options in the admin module to change it later ... build
everything end to end". This closes the last open vet-practice rows (VPR-112, 114, 118, 135, 238). Every default below can be changed
later in **Admin > Settings > Clinics and privacy** (one card, one place), except the vaccine checks, which live in the admin vaccine
plans screen where the values themselves are edited. Admin screens are English-only; everything another person reads is in six
languages.

## The admin options (VPR-246)

| Key | Default | What it changes |
|---|---|---|
| `clinicPlan.payOnline` | on | The clinic owner can pay for a plan in the app (Plan tab). Off: they ask, and the admin records the payment, as before. Needs payments switched on. |
| `clinicPlan.earnDown` | on | Platform commission on a clinic's paid online consults becomes plan credit. |
| `clinicPlan.earnDownPercent` | 100 | Share of that commission that becomes credit (0-100). Applies to credit not used yet. |
| `clinicPlan.earnDownSince` | the day migration 146 ran | Only consults paid on or after this day earn credit, so switching it on never hands out old history. |
| `clinicPlan.invoicePrefix` | `SUB` | Invoice series for plan payments: `SUB/2026-27/00001`, its own lock, never COUNT+1. |
| `clinic.transfer.adminApproval` | on | A clinic sale waits for an admin before it happens. |
| `clinic.transfer.tellFamilies` | on | Families seen at the clinic in the last two years are told the clinic has a new owner. |
| `privacy.erasure.selfRequest` | on | A person can ask for erasure from their own account page. Off: only support can start it. |
| `privacy.erasure.waitDays` | 30 | Days between the request and the earliest erasure, so a person can change their mind and a lawyer can check. |

## VPR-112 - paying the plan in the app

The owner taps "Pay now" on a plan. The server works out the amount from the plan (never from the request): price for the cycle, minus
credit (VPR-114), plus GST at the rate of tax code 998599 (admin-editable; prices are shown without GST). A `payments` row with
`payment_source = 'subscription'` and a `clinic_plan_checkouts` row hold it; the same gateway as consultations and grooming takes it
(demo now, Razorpay when live keys are set in Admin > Settings > Payment). Completion is idempotent and runs from the browser callback,
the Razorpay webhook or the reconciliation sweep (all route by `payment_source`). It starts the plan the same way an admin-recorded
payment does (one shared function), writes `clinic_subscription_payments` (mode `online`, or `credit` when credit covers all), and
issues a platform invoice (`invoice_type = 'subscription'`). Admin-recorded payments get the same invoice. The owner sees every plan
payment and prints its invoice on the Plan tab. Desk receipts are never mixed in.

## VPR-114 - earning the plan down

Credit earned = commission the platform kept on completed (not refunded) consultation payments, for bookings made at the clinic, or
the owner-vet's own bookings with no hospital, paid on or after `earnDownSince`, times the percent. Available = earned - used by plan
payments - reserved by a checkout waiting (30 minutes). It is worked out when read, so a refund takes its credit back by itself; it
never goes below zero on screen. The Plan tab shows it; the admin clinic list shows it and the admin can apply it when recording a
payment.

## VPR-118 - a clinic changes hands

Default rule: the clinic and everything it wrote stay with the clinic (owner decision IV-D1: the practice keeps its history). Only
the owner changes. The owner makes a one-time code (7 days, hashed, like an animal handover); the buyer, a veterinarian whose
registration the platform has checked, outside any network, with no clinic of their own that holds work (one practice per vet; an empty
own practice is retired at the change), types it under Vet Hospitals and accepts. With `adminApproval` on, the admin sees it in Admin >
Clinics and approves or refuses with a reason; otherwise it happens on acceptance. At the change (as built): owner_id moves; the plan,
credit not used, team, records, receipts and public page stay with the clinic; money already earned stays with whoever earned it; the
seller leaves the team and their upcoming appointments there go to the new owner, whose families are told (the VPR-116 hand-over); the
new owner can invite the seller back like anyone else; the team and (if `tellFamilies` is on) the families of the last two years are
told; an audit line is written. Refused in words while the clinic is closed or in a network (network clinics have their own rules;
network code is not touched). Built: `backend/src/services/ClinicSaleService.ts`, migration 147.

## VPR-238 - legal erasure

Archive is not erasure. Default route, documented: the person asks (account page, if `selfRequest` is on; or the admin starts it for a
written request). It waits `waitDays`; the person can withdraw it. The admin then records the legal check (who checked, a reference) and
erases. Erasing never deletes a row (43 cascade rules would remove other people's records): it replaces the person's name, email,
phone, address and photo with neutral text, removes their sign-in, ends their sessions and sharing, and leaves animal health records
that clinics must keep, without the person's identity. Their own export stays available until erasure. Every step is in the audit log.

As built: the request needs the person's password and nothing open with another person or money (the same list as closing); only pet
owner and farmer accounts (a vet's signed prescriptions and a clinic's records must keep who wrote them; those go to support). Erasing
archives the account first (its farm and clinic seats pause), then replaces name, email, phone, village and photo, drops sign-in and
sessions, ends sharing (consents, group share codes, published batches), takes the person's listings down and clears their contact
phone, clears their farm's phone, email, address and map point, empties their AI chats and notifications, and mails the old address one
last time. Clinic consent forms a person signed stay as the clinic's legal record. Admin queue: Admin > Users > Erasure requests; a
written request is recorded there and waits the same days.

## VPR-135 - a vet's check of the vaccine values

The values are a vet's call, not the platform's. The admin vaccine plans screen records, per plan, which vet checked it (name,
registration number), when, and a note. A plan edited after its check shows "changed since the check". Nothing changes for families or
vets until the admin edits a value; the row is Built when the recording is built, and each check is the admin's to record.

## Who is affected (cross-module trace)

- Clinic owner-vet: Plan tab (pay now, credit, invoices), clinic settings (hand over the clinic).
- Buyer vet: accept a clinic code (Practice setup).
- Clinic team: told of the new owner; nothing else changes.
- Families (pet owner, farmer): told of a new clinic owner (if on); their records are unchanged; erasure request on their account page.
- Admin: Settings card (all options), clinic list (credit, approvals), erasure queue, vaccine checks.
- Hospital networks: not touched (network clinics are refused for sale; network subscriptions keep their own flow).
- Payments: webhook and reconciliation route `subscription` to the clinic plan; GST export includes the new invoices.
