# Phase 2 - user journeys (for approval before anything is built)

Status: **DRAFT, awaiting the owner**. Nothing here is built unless it says "Exists today".
Scope and status of the packages live in `master-plan.md`; requirement rows live in the ledgers. This file only says how each one is used.

## 1. Rules every journey follows

The test for every screen: would a first-time farmer on a cheap phone understand it without training?

| # | Rule |
|---|---|
| R1 | No new menu entry if an existing screen already owns the task. One task, one place, one record. |
| R2 | At most 3 steps for a daily task, one question per step, big buttons, choices as chips, no typing where a pick will do. |
| R3 | Fill in everything the app already knows. Never ask twice. |
| R4 | The app suggests, the person confirms. Nothing from AI, photo or voice is saved without a tap. |
| R5 | Always say where you stand: saved, waiting for signal, blocked, and what to do next. Blocked is not shown as an error. |
| R6 | Works at 360 / 768 / 1024 / 1440 px, in en, hi, kn, ml, ta, te, using `components/mobile` blocks (`docs/DESIGN_SYSTEM.md`). |
| R7 | An estimate is labelled as an estimate and says what it was worked out from. If data is missing, say which and link to where it is entered. No made-up number. |
| R8 | Every farm type and species, driven by data, never by a species name in code. |
| R9 | Optional extras are switched off until an admin turns them on. The basic journey never depends on them. |
| R10 | No one sees another person's data. A public page shows only what its owner chose to publish. |

Each journey below gives: who, where it starts, steps, what is shown when it cannot work, safety, and what is needed first.

---

## EN-01 Farm to fork (ORPH-136)

**Needed first:** the withdrawal check on batches (TEC-13). Without it a public page could show produce that was under a medicine withdrawal.

### J1.1 Farmer makes a batch - Supply Chain screen
1. Tap **New batch**. Choose what (milk, eggs, meat, other) from chips; the herd or animals it came from.
2. Quantity and date (today is pre-filled). Batch number is generated.
3. **Save.** If a source animal is under withdrawal, say which, until when, and what to do (same wording as the sale and milk-entry warnings).

Steps such as collected, chilled and dispatched are one tap each from a short list; date filled in, place and note optional.

### J1.2 Farmer shares it - batch row
1. Tap **Share with buyer**.
2. Preview exactly what the buyer will see. Tap **Publish**.
3. Get a QR to print and a link to send. **Stop sharing** is on the same sheet.

### J1.3 Buyer or consumer - scans the QR
No app, no sign-in, one page in the phone's language (with a language switch):
- product, batch number, production and use-by dates;
- farm name and district;
- the steps as a simple timeline, marked **"Recorded by the farm"**.

Stopped sharing: "The farm is no longer sharing this batch." Unknown code: "We could not find this batch. Check the code."

**Never shown:** staff names, exact location, animal health records, quantities, prices, phone numbers.
**Not claimed:** "verified", "certified" or "safe".

---

## EN-02 Photo, voice and early warnings

### J2.1 Body condition from a photo (NUT-079, 064, 116) - Animal > Nutrition > Body
1. **Take photo**, with an outline showing how to stand to the animal.
2. "Looks like 3 out of 5. Fairly sure." with example pictures to compare.
3. Tap **Accept** or choose another score. Only the tap saves.

Poor photo: say what to change (light, side view). No signal or switched off: pick the score by hand, as today.

### J2.2 Photo of a feed label, or speak (NUT-081, 151 voice) - the existing feed entry
1. In the normal feed entry tap **Scan label** or **Speak**.
2. The form is filled in; unsure fields are highlighted.
3. Check, correct, **Save**. It is the same feed record as typing it.

Not understood: keep what was understood and ask only for the rest.

### J2.3 Early warnings (NUT-078, 148) - herd card and existing alerts
One line: what may be happening, which animals, why ("milk fell and body score fell"), one action (check, or book a vet). Never a diagnosis.
**Needs first:** enough real recorded outcomes. Until the offline evaluation passes, no learned score is shown to farmers. Admins see how much data is collected.

### J2.4 Summary for the vet (NUT-082) - consultation
The vet opens the consultation and sees a short feeding summary with links to the records behind each line. Labelled "Written by AI, check the records". It is never added to the medical record unless the vet writes it.

### J2.5 Feed recalls (NUT-089) - pet owner
Only owners whose pet eats that product are told: what, which batch, "stop feeding and contact the shop or vet".
**Needs first:** a source for India. This is not identified yet, so the journey cannot be built.

---

## EN-03 Reports and speed

### J3.1 Methane and feed waste (NUT-022, 185) - Sustainability screen
Open the screen; the figures are already there, each marked **Estimate** or **Measured**, with "worked out from 28 days of feed and milk". Nothing to type. Missing data: "Add milk entries to see this" with a button.
**Needs first:** an approved published formula for the estimate (vet or nutrition expert).

### J3.2 Feeding plan as PDF (NUT-146) - plan screen
Tap **Download** or **Share**. One page, large print, owner's language, animal, quantities, times, vet's name and date.

### J3.3 Faster screens (NUT-096, 098) - no new screen
Summaries are prepared overnight; screens show "Updated this morning". A change made today still appears at once. Build only after measuring that screens are slow.

---

## EN-04 Ecosystem ideas (NUT-150, 151)

Status 2026-12-08: the owner decided the sources and scope, and these were built (ledger NUT-229 to NUT-245): feed prices
from farms near you (district farm purchases, middle price, at least 3 other farms, 60 days), barcode learnt on the first
scan, fodder calendar and disease advice entered by the admin with an official source, devices that send milk, feed and
pond water temperature into Daily records with a key. The rules behind them are in ONE place: Admin > Farm advice & rules.
FPO dashboard and insurance or lender sharing: owner said not now. Government animal ID, digital twin and shared learning:
kept as ideas (NUT-246 to 248, OG-05). Voice entry is EN-02.

The table below is the original idea list, kept for the record.

| Idea | Simple journey | Needed first |
|---|---|---|
| Feed prices | While making a ration: "Price near you: ..." with date and source | A reliable price source |
| Government animal ID systems | Farmer enters the ear tag once; details fill in after consent | Proof that an interface is available |
| FPO (farmer group) dashboard | Farmer accepts an invite; the FPO sees totals only | An interested FPO |
| Insurance or lender sharing | Farmer chooses what, to whom, for how long; can withdraw | A partner, legal review |
| Voice daily entry | See J2.2 | Accuracy test in each language |
| Barcode scan | Scan the bag; the feed is selected | Feeds that carry usable codes |
| Fodder calendar | Month view: what to sow or buy and when | Regional data approved by an expert |
| Disease and outbreak advice | Short alert for the farm's district with one action | A trusted official source |
| Automated feeders, sensors | Pair once; readings appear in existing records | A device to test with |
| Digital twin, shared learning across farms, live-price re-planning | Not designed: no clear user task yet | A real user need |

---

## EN-05 Marketplace and farm

| Item | State |
|---|---|
| Map view and "near me" (TEC-09) | **Exists today** on the public and signed-in marketplace; pins are about 1 km approximate. |
| Shrink video before upload (TEC-10) | **Exists today** when listing an animal; if the phone cannot, the original is used. |
| Automated video moderation (TEC-10) | Not built. Journey below. |

### J5.1 Video check
Seller uploads as today. A clean video shows with no extra step. A doubtful one says "Your video is being checked. Your listing is visible without it." The admin approves or rejects with a reason chosen from a list; the seller is told what to change. The software never rejects on its own.
**Needs first:** a decision on a paid checking service and its cost. Is the number of videos high enough to need it?

---

## EN-06 Nutrition at scale

| Journey | Who | Where | Steps and what is seen |
|---|---|---|---|
| J6.1 All my farms (NUT-021) | farmer with several farms, corporate admin | existing analytics | One card per farm: feed cost, cost per litre / egg / kg gain, animals by weight band. Tap a farm to open it. Colour plus words. Missing data is named. |
| J6.2 Pet feeding offline (NUT-102) | pet owner | same quick feed button | Tap as usual. "Saved on this phone, will send when you have signal", then "Sent". Never counted twice. |
| J6.3 History (NUT-116) | all | Body tab, not a new screen | Weight and body score as one timeline with the photos from J2.1. Built with EN-02. |
| J6.4 Vet reviews plans (NUT-120) | vet | existing review queue | Filter chips: risk, species, age. Open a plan: only what changed, old and new side by side. **Approve** or **Decline** with a reason; the owner is told what to do next. |
| J6.5 Pet cards (NUT-121) | pet owner | dashboard | One card per pet: today's food ring, weight arrow, one next action. This replaces the shared feeding card; both are never shown. |

---

## Suggested order

1. TEC-13 withdrawal check on batches (a safety gap, not an enhancement).
2. J6.5, J6.2, J6.4 - daily use.
3. J3.2, J1.1 to J1.3 - sharing with others.
4. J6.1, J3.1.
5. J2.1, J2.2 - need an accuracy test in each language and a cost decision.
6. J2.3 to J2.5, J3.3, J5.1, EN-04 - wait for data, a source or a real need.

## Decisions needed from the owner

| # | Question | My recommendation |
|---|---|---|
| D1 | Build the batch withdrawal check now? | Yes |
| D2 | Public batch page: opt in per batch, "Recorded by the farm", district only? | Yes |
| D3 | Photo body condition, label photo, speak-to-fill and the vet summary (J2.1, J2.2, J2.4) send a photo, voice or records to an outside AI service. The AI Copilot already uses one (Groq free tier, or OpenAI if that key is set). May these features use it too, asking the person first? | Yes, free tier first; test accuracy before switching on |
| D4 | Is Phase 2 allowed to start before the Android phone hand-test (WP-09)? | **Decided 2026-12-04: yes, do not wait.** The hand-test stays open. |
| D5 | Approve the order above? | Yes |

## Before any journey is built
Requirements and domain review by the project agents, a ledger row per requirement, then the usual gates and the full runtime check. These journeys have not yet had that independent review.
