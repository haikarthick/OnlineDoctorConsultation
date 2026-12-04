# Master plan - every open item, in the order it will be done

> **RESUME PROTOCOL (read this first after any restart, timeout or token expiry).**
> 1. This file is the ONLY plan. Statuses here are the truth; chat history is not.
> 2. Find the first package in Phase 1 whose Status is not `Done`. If one is `In progress`, continue it; the Resume log at the bottom says where it stopped.
> 3. Before touching code: re-read the package's ledger rows in `docs/modules/*-ledger.md`, trace every consumer (all modules, roles, screens, farm types) and write the finding in the Resume log.
> 4. After the work: follow the Definition of Done below, set the row(s) to Built with file and test evidence, set the package Status here, add a Resume log line, commit and push to `origin/develop` - in ONE commit.
> 5. Never start Phase 2 until every Phase 1 package is `Done`. Phase 3 items wait for the owner.
> 6. `frontend/src/guards/masterPlan.guard.test.ts` fails the build if an open ledger row is missing from this plan, a package says `Done` while a row is still Planned, or a package has no next step. A row cannot be forgotten.

Owner rule (2026-12-03): first finish every open item, defect, issue and must-have; only then enhancements and nice-to-haves.
Classification below is proposed by the team and can be changed by the owner; move a row between phases by editing this file.

## Definition of Done (every package)
1. Cross-module trace first: every consumer, role, screen and farm type (no species branches); one place per fact, no duplicate screens (first-time farmer, no training).
2. Backend, frontend and i18n in all six locales (`frontend/src/locales`, never `public/locales`); no inline styles; page CSS scoped; refusals carry a code with a sentence in all six languages (add the code to `serverMessages.guard.test.ts`); no raw error text, no HTTP codes shown.
3. Security: no cross-account access (H15), role matrix respected, network-hospital code untouched without owner approval.
4. Tests: unit tests; a runtime journey in `backend/scripts/runtime-verify.js` (real database and server) with the refusal and nothing-changed checks; browser journeys at 390 px phone and desktop including empty, loading and error states.
5. Gates, run alone: `tsc --noEmit` (backend and frontend), `eslint`, backend `jest`, frontend `vitest`, `npm run build`, then `node scripts/runtime-verify.js`; `--full` at the end of each package group (TEC-03).
6. Ledger rows set to Built with evidence; this plan and the Resume log updated; one commit with the Co-Authored-By footer; push to `origin/develop`.

## Phase 1 - Must have (defects, safety, gaps) - do in this order
| WP | Title | Ledger rows | Status | Next step / acceptance | Depends on |
|---|---|---|---|---|---|
| WP-01 | Withdrawal data is always right (safety) | WDR-008, WDR-019, WDR-022, WDR-023, WDR-024, WDR-056, WDR-062, WDR-064 | Done | Built 2026-12-03: cancel asks last dose, leaver/joiner, sold animals, herd lists animals, unusual-days confirm, no second medicines list; WDR-056 and WDR-062 decided and recorded. | - |
| WP-02 | Withdrawal is shown where people decide | WDR-015, WDR-031, WDR-035, WDR-037, WDR-070, WDR-071, WDR-072 | Done | Built 2026-12-03: shared banner (animal, herd, consultation), once-per-course ends-tomorrow reminder, one prescription line component (list, pharmacist, herd sheet, print), history rows, admin counts. Runtime and browser sweep passed alone. | WP-01 |
| WP-03 | Withdrawal rollout and verification | WDR-081, WDR-084, WDR-087, WDR-090 | Done | Built 2026-12-03: long-name wrapping + guard, no feature flag (D9 decided), sweep evidence, lazy Register guard. | WP-02 |
| WP-04 | Nutrition safety rails | NUT-039, NUT-088, NUT-191, NUT-193, NUT-196, NUT-201, NUT-211, NUT-217, NUT-228 | Done | Medicines and withdrawal read by nutrition from the one withdrawal service; sheep never offered copper feed and unsafe checks never depend on a feed name; group age from hatch/birth and age at placement end to end; per-species body-condition thresholds; withdrawal shown beside rations; update the NUT-039/088/201 rows to say what is built. | WP-01 |
| WP-05 | Nutrition: one source of truth per fact | NUT-042, NUT-047, NUT-049, NUT-058, NUT-166, NUT-179, NUT-183, NUT-200, NUT-203, NUT-226 | Done | No duplicate entry screens; weight always through BodyMeasurementService; milk yield from recorded milk; ration adherence for animals and herds; suggested amount prefilled in Daily records; every write keeps the owning module audit trail; region read from the real address columns; non-ruminant farm animals recorded only in Daily records. | WP-04 |
| WP-06 | Nutrition calculations and edge cases | NUT-071, NUT-077, NUT-126, NUT-127, NUT-129, NUT-132, NUT-143, NUT-204, NUT-205, NUT-206, NUT-207 | Done | Plan self-corrects within bounds; growing-animal and allergy rules; lb and quintal; two people disagreeing on a plan; unknown adult weight; missing ingredient price; ration and cost per unit for ANY species; vet confirms sow, backyard flock and egg-mass values; horse stages and work levels; one basis per card; wording fixes. | WP-04 |
| WP-07 | Nutrition screens, loops and integrations | NUT-004, NUT-005, NUT-006, NUT-012, NUT-014, NUT-020, NUT-023, NUT-107, NUT-175, NUT-176 | Done | Every arrow of the closed loop works (profile to outcome); admin and corporate-admin loop; pharmacy diets and stock; nutrition consult on the booking state machine; alerts through AlertService; analytics and dashboard cards; copilot calls the engine (add the missing test); offline feeding log; phone quick entry; History tab and photo input; vet plan diff, decline and filters; pet-owner home card; health observation link. | WP-05, WP-06 |
| WP-08 | Everything said in the person's language | NUT-214, NUT-227 | In progress | Nutrition messages, notifications and flag wording translated (about 50 sentences); diet prescription text in the user's language; native-speaker review of hi, kn, ml, ta, te (also the 113 refusal codes); audit and code every non-403 server message (TEC-02); Indic-script marketplace search (TEC-08). | - |
| WP-09 | Technical hardening and verification | - | Blocked (owner) | TEC-03 to TEC-07 (no ledger rows). Closes Phase 1: all gates green, full browser suite clean, plan rows all Done. | WP-01 to WP-08 |

## Phase 2 - Enhancements (only after Phase 1 is Done)
| WP | Title | Ledger rows | Status | Next step / acceptance | Depends on |
|---|---|---|---|---|---|
| EN-01 | Buyer view of batch traceability | ORPH-136 | Enhancement | Not critical and does not affect users' functions today (owner decision 2026-12-03). Plan purpose, pros and cons for end users first. | Phase 1 done |
| EN-02 | Nutrition AI, photo, voice and risk models | NUT-064, NUT-078, NUT-079, NUT-081, NUT-082, NUT-089, NUT-148 | Enhancement | Photo body-condition assist, label/voice extraction, vet summary, risk scorers after enough labels, recalls feed; flags nutrition.photo_bcs and nutrition.risk_ml. | Phase 1 done |
| EN-03 | Nutrition outputs and performance | NUT-022, NUT-096, NUT-098, NUT-146, NUT-185 | Enhancement | Methane per kg milk (labelled estimate), cache by version, nightly summaries, plan PDF, derived feed waste. | Phase 1 done |
| EN-04 | Ecosystem and research bets | NUT-150, NUT-151 | Enhancement | Price discovery, Bharat Pashudhan/INAPH interop, FPO dashboards, voice logging, digital twin, IoT feeders, barcode, fodder calendar. | Phase 1 done |
| EN-05 | Marketplace and farm enhancements | - | Enhancement | Map view and near-me search (TEC-09); on-device video transcode and automated video moderation (TEC-10). | Phase 1 done |
| EN-06 | Nutrition screens at scale | NUT-021, NUT-102, NUT-116, NUT-120, NUT-121 | Enhancement | Cross-farm analytics page and weight-band distribution; offline pet feeding log; History sub-view and photo input; vet plan diff, decline and risk / species / age filters; per-pet home card with calorie ring and weight trend. | Phase 1 done |

## Phase 3 - Waiting for the owner
| WP | Title | Ledger rows | Status | Next step / acceptance | Depends on |
|---|---|---|---|---|---|
| OG-01 | Licensed nutrient data and permissioned sources | NUT-072, NUT-074, NUT-140, NUT-141, NUT-158, NUT-163, NUT-199 | Blocked (owner) | Waits for the owner's permission letters (WSAVA, FEDIAF, AAFCO, NRC, NASEM, Feedipedia, ICAR). NUT-199: the owner's vet confirms the sow, backyard flock, egg mass, old-horse and horse work values. Team may prepare the licence register (NUT-140) from open sources. | Owner |
| OG-02 | Commercial and network-hospital scope | NUT-018, NUT-019, NUT-024, NUT-149, NUT-161, WDR-055, NUT-209 | Blocked (owner) | Owner decided free for everyone and no network-hospital changes for now; WDR-055 (network prescriptions on the same service) needs the owner's approval first (change-protected zone). | Owner |
| OG-03 | Parked by the owner | - | Blocked (owner) | TEC-11: set the Render deploy-hook secret only if auto-deploy of the dev service stalls (owner parked it). | Owner |
| OG-04 | Native-speaker language review | NUT-134 | Blocked (owner) | Needs people who speak Hindi, Kannada, Tamil, Telugu and Malayalam to review the sentences (TEC-01). | Owner |

## Items that are not ledger rows
| ID | Package | Item | Status |
|---|---|---|---|
| TEC-01 | OG-04 | Native-speaker review of the Hindi, Tamil, Telugu, Malayalam and Kannada sentences (refusals, nutrition, import) - I wrote them without one. | Not started |
| TEC-02 | WP-08 | Audit every non-403 server message (validation, not found, conflict, 500 text) and give each a code and a 6-language sentence; extend the guard test. | Not started |
| TEC-03 | WP-09 | Re-run the complete browser suite (`node scripts/runtime-verify.js --full`) at the end of each Phase 1 package and once more at the end of Phase 1. Result 2026-12-03: full run 508 of 511 passed; it found a raw status key and the silent pending-registration defect, both fixed, and the one-hour cut-off; the failed and two unrun tests passed in the critical run. | Done |
| TEC-04 | WP-09 | Real Android phone hand-test checklist (camera, video, offline, long Tamil/Malayalam/Kannada words) - written and run with the owner. Checklist written: docs/PHONE_HANDTEST.md. Next step: the owner or a tester runs it on an Android phone. | Blocked (owner) |
| TEC-05 | WP-09 | ORPH-243 upload clean-up: add a runtime journey (it is unit-tested only) or record the decision to keep it unit-only. Decision 2026-12-03 under owner delegation: unit-only (backend/tests/unit/UploadedFileService.sweep.test.ts); the sweep is a timed file job with no screen or route to journey through. | Done |
| TEC-06 | WP-09 | Confirm CI runs the real-database runtime check on every push to develop and that it gates the deploy; the local pre-push skips it. Verified 2026-12-03: .github/workflows/ci-cd.yml runs runtime-verify on push to develop and demo, and deploy depends on it. | Done |
| TEC-07 | WP-09 | Farm management leftovers (due items through notifications, calf on birth, pregnancy-check and dry-off reminders): re-verify the current state first - the notes may be out of date - then build what is really missing. Verified 2026-12-03: newborns are created on a birth entry and due items are notified daily. Only pregnancy-check and dry-off reminders are absent, deliberately: they need vet-confirmed values (OG-01). | Done |
| TEC-08 | WP-08 | Marketplace search for Indic scripts (it uses the English text-search configuration). Verified 2026-12-03: part of a Tamil and a Hindi word is found, signed-in and public (backend/scripts/runtime-verify.js PHASE 6d). | Done |
| TEC-09 | EN-05 | Marketplace map view and near-me search. | Not started |
| TEC-12 | WP-09 | 'Today' is taken from the UTC date in many backend and frontend places, so between 00:00 and 05:30 IST an entry, withdrawal date or due item can be one day behind (found 2026-12-04: the runtime check fails on an India-time machine after midnight and passes on UTC). Use one business-date helper everywhere, make the check independent of the machine's time zone, and verify at an early-morning clock. Done 2026-12-04, owner decision: one business date, India time by default, changeable at Admin > System Settings (display.businessTimezone); app_today() in SQL (migration 083), businessDate.ts on both sides; runtime PHASE 6u and fixed 00:30 IST unit tests. | Done |
| TEC-10 | EN-05 | Marketplace video: transcode on the device and automated moderation. | Not started |
| TEC-11 | OG-03 | RENDER_DEPLOY_HOOK_DEV secret: owner parked it; set it only if Render auto-deploy of the dev service stalls. | Not started |

## Resume log (append one line per work session; newest last)
- 2026-12-03: plan created from 96 open ledger rows (nutrition, withdrawal, orphans) plus 11 technical items. Orphan plan itself is complete (ORPH-136 moved to EN-01 by owner decision). Nothing in Phase 1 has been started; first package is WP-01.

- 2026-12-03: WP-01 built and verified (unit, guards, runtime PHASE 6s passed; the sweep failed once while other test runs shared the machine - re-run alone). WP-02 code complete; next: static gates, run `node scripts/runtime-verify.js` ALONE, then mark WP-02 Done and start WP-03.
- 2026-12-03: WP-01 and WP-02 Done: tsc, eslint, jest 1089, vitest 457, runtime-verify (incl. PHASE 6s and the browser sweep) all green when run alone. Next: WP-03 (withdrawal rollout and verification).
- 2026-12-03: WP-03 Done (WDR-081/084/087/090). All withdrawal rows closed. Next: WP-04 nutrition safety rails.
- 2026-12-03: WP-03 committed locally; WP-04 code complete (model-aware body condition, half-point picker, medicated feed beside the ration, herd withdrawal in consultation, feed-safety tests, runtime 6e/6t). Next: run all gates alone, mark WP-04 Done, commit, start WP-05.- 2026-12-03: WP-04 Done (NUT-039/088/191/193/196/201/211/217/228): tsc, eslint, jest, vitest, runtime-verify incl. 6e/6t all green. Next: WP-05 nutrition one source of truth, starting NUT-226.
- 2026-12-03: WP-05 code, tests and ledger done (NUT-042/047 decided N/A, 049/058/166/179/183/200/203/226 Built; new ration adherence for animals and herds). Waiting for the full gates and runtime check, then mark Done and start WP-06.
- 2026-12-03: WP-05 Done (NUT-042/047 N/A by decision; 049/058/166/179/183/200/203/226 Built): tsc, eslint, jest 1106, vitest guards and all DB runtime phases green; the browser sweep showed one phone session-lost flake (it passed on rerun earlier). Next: WP-06 nutrition calculations.
- 2026-12-03: WP-06 code, tests and ledger done (071 N/A; 077/126/127/129/132/143/204/205/206/207 Built; 199 moved to OG-01 as owner-vet gated). Waiting for gates and runtime check, then mark Done and start WP-07.

- 2026-12-03: WP-06 Done: tsc, eslint, jest 1113, vitest 467 and the full runtime check (all phases and browser sweep) green. Next: WP-07 screens, loops and integrations (NUT-004, 005, 006, 012, 014, 020, 021, 023, 102, 107, 116, 120, 121, 175, 176).
- 2026-12-03: WP-07 code, tests and ledger done (004/005/006/014/023/107/175/176 Built; 012/020 N/A by decision; 021/102/116/120/121 moved to EN-06 as Phase 2 enhancements). Waiting for gates and runtime check, then mark Done and start WP-08.
- 2026-12-03: WP-07 Done: tsc, eslint, jest 1117, vitest 469 and the full runtime check green (browser sweep now waits for the /login redirect, fixing a timing flake). Next: WP-08 language (NUT-134, 209, 214, 227, TEC-01/02/08).
- 2026-12-03: WP-08 part done: feed, record, event and weight refusals coded and translated (NUT-214). Open: NUT-227 remainder = admin nutrition messages, and TEC-02 (about 300 further uncoded server messages across other modules) - scope question put to the owner; TEC-08 (marketplace search) looks covered by the existing ILIKE match, not yet checked with real Indic text. NUT-134 to OG-04, NUT-209 to OG-02.- 2026-12-03: WP-09 checks done (TEC-03, 05, 06, 07, 08); only TEC-04 (hand test on a real phone) is open and needs the owner. Fixed: raw status words, vet / corporate admin registration silently dropped to sign-in. Next: WP-08 (NUT-227, TEC-02) for farmer and pet-owner messages first.
- 2026-12-04: WP-08 batch 1 (booking, sign-up, sign-in, animals: 31 refusals coded in 6 languages). Delegated decision: farmer and pet-owner messages first, admin-only screens stay English for now; about 430 uncoded refusals remain (TEC-02). New defect TEC-12 (business date). Next: TEC-12, then payments, wallet and referral messages.
- 2026-12-04: TEC-12 Done (one business date, India time, setting; runtime check passed). Next: WP-08 payments, wallet and referral messages (TEC-02).
- 2026-12-04: WP-08 batch 2 (payments, referrals, doctor payouts, wallet withdrawals: 56 refusal sites coded in 6 languages; admin queue messages stay English). Next: grooming customer messages, then farm invitations.
- 2026-12-04: WP-08 batch 3 (farm invitations, grooming customer refusals and closed-day reasons: 54 sites plus join-page and calendar reasons). Next: medical records, farm management, hospital and reviews/schedule messages; groomer console messages after those.
- 2026-12-04: WP-08 batch 4 (medical records, farm management, certificates, reviews, schedule, video, prescriptions: 94 sites). Next: hospital and network, groomer console, then the rest outside admin screens.
- 2026-12-04: WP-08 batch 5 (hospital, network, group sharing, groomer console: 126 sites). Found: Tier2/3/4 handlers answer every refusal as HTTP 500 without its code; fixing next. Admin-only refusals stay English (delegated decision).
