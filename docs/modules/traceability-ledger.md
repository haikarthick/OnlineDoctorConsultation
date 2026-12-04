# Product batches and buyer traceability - requirements ledger

Owner approved on 2026-12-04: TEC-13 (batch withdrawal check, warn-and-confirm) and EN-01 journeys J1.1 to J1.3 of
`phase2-journeys.md` (ORPH-136). Rules of section 1 of that file apply to every row. Rules of this table: harness H16.
Decisions marked "proposed" are the analyst's and domain reviewer's recommendation, not yet confirmed by the owner.

## Trace (verified in code 2026-12-04)
| Fact | Writers | Readers | Finding |
|---|---|---|---|
| `product_batches` (`docker/init.sql:3126`) | `backend/src/services/SupplyChainService.ts:32-68`; `docker/seed-demo-data.sql:671` | list, dashboard, trace, `frontend/src/pages/SupplyChain.tsx`, `frontend/src/components/supplyChain/BatchTraceSheet.tsx` | `source_animal_ids` and `source_group_id` are accepted but the form never sends them (`SupplyChain.tsx:97-103`); no withdrawal check |
| `traceability_events` (`init.sql:3146`) | `SupplyChainService.ts:96-120` | trace sheet, map, dashboard | free title, description, location, GPS, staff id; event types include treatment, vaccination, inspection |
| `qr_codes` (`init.sql:3165`) | `SupplyChainService.ts:124-135`; seed `:691` | QR tab, dashboard count | no image or link is ever produced; every row is `is_active` by default without any consent; seed uses `product_batch`, the page uses `batch`; `incrementScan` has no caller |
| Withdrawal answer | prescriptions, self_treatments | `backend/src/services/withdrawal/WithdrawalService.ts:333` guard | guard answers for today only and for one subject; a herd guard ignores courses of single members (`:58-72`, `:334-337`) |
| Farm district | none | none | `enterprises` has city and state but no district (`init.sql:213-237`) |
| Access | `requireFarm`, `requireFarmRecord`, `backend/src/middleware/farmRefs.ts` | `backend/src/routes/network-permissions-and-workflow.routes.ts:211-221` | any write role including farm vet may POST (`FarmAccessService.actionForMethod`) |
| Public pattern | none for batches | `backend/src/routes/marketplace.routes.ts:129-137`, `frontend/src/App.tsx:284` | `frontend/public/sw.js` caches API answers (network first) |

## Use cases
| Role | Journey and observable result |
|---|---|
| Farmer (owner, manager) | makes a batch from a herd, animals or all milking or laying animals, is warned if any was under withdrawal on that date, previews, publishes, prints the QR, stops sharing |
| Supervisor, worker | makes batches and records steps; sees the share state; cannot publish or stop |
| Farm vet | sees batches; the warning applies the same; cannot publish |
| Viewer | sees only |
| Buyer, consumer | scans, reads one page without signing in, in own language |
| Platform admin | same screens as today; no new screen |
| Vet (consultation), pet owner, pharmacist, groomer, corporate admin, hospital staff | no change: they neither write nor read batches; their prescriptions feed the check automatically |

## Requirements
| ID | Requirement | Who | Modules | Status | Evidence / decision |
|---|---|---|---|---|---|
| TRC-001 | The batch form takes the source with chips: one herd or group, chosen animals, or all milking or laying animals (milk and eggs only); a batch of milk, eggs or meat cannot be saved without a source | farmer, farm team | supply chain, animals, groups | Built | proposed; meat must name the group or animals. Built 2026-12-04: `backend/src/services/SupplyChainService.ts`, `backend/src/services/withdrawal/WithdrawalService.ts`, `frontend/src/components/supplyChain/BatchSourcePicker.tsx`, tests `backend/tests/unit/WithdrawalService.test.ts` and `backend/scripts/runtime-verify.js`. "All milking / laying" is every animal on the farm not recorded as male, plus every herd. |
| TRC-002 | One withdrawal check on batch creation through WithdrawalService.guard, warn-and-confirm, confirmation logged in withdrawal_overrides as product_batch (TEC-13) | farmer, farm team | withdrawal, supply chain | Built | owner 2026-12-04; client `frontend/src/utils/withdrawal.ts`. Built 2026-12-04: `backend/src/services/SupplyChainService.ts`, `backend/src/services/withdrawal/WithdrawalService.ts`, `frontend/src/components/supplyChain/BatchSourcePicker.tsx`, tests `backend/tests/unit/WithdrawalService.test.ts` and `backend/scripts/runtime-verify.js`. |
| TRC-003 | The check is made for the production date (default today, never in the future), counting courses that had started and not ended on that date, including courses now ended | farmer | withdrawal | Built | proposed. Built 2026-12-04: `backend/src/services/SupplyChainService.ts`, `backend/src/services/withdrawal/WithdrawalService.ts`, `frontend/src/components/supplyChain/BatchSourcePicker.tsx`, tests `backend/tests/unit/WithdrawalService.test.ts` and `backend/scripts/runtime-verify.js`. |
| TRC-004 | A herd or multi-animal check counts every source: the herd course and each member's own course for members on that date; the warning names who and until when | farmer | withdrawal, farm records, farm events | Built | proposed; also repairs the existing herd milk, egg, sale and cull warnings. Built 2026-12-04: `backend/src/services/SupplyChainService.ts`, `backend/src/services/withdrawal/WithdrawalService.ts`, `frontend/src/components/supplyChain/BatchSourcePicker.tsx`, tests `backend/tests/unit/WithdrawalService.test.ts` and `backend/scripts/runtime-verify.js`. |
| TRC-005 | Product type decides the figure from one map: milk and dairy and eggs use milk or egg days, meat uses meat days, other and honey check both, wool, semen, embryo, feed and medicine none; no species name in code | farmer | withdrawal, supply chain | Built | proposed; vet to confirm honey and other. Built 2026-12-04: `backend/src/services/SupplyChainService.ts`, `backend/src/services/withdrawal/WithdrawalService.ts`, `frontend/src/components/supplyChain/BatchSourcePicker.tsx`, tests `backend/tests/unit/WithdrawalService.test.ts` and `backend/scripts/runtime-verify.js`. |
| TRC-006 | A batch that fails the check cannot be published, even if saved with confirmation; the check is repeated on every public view, and the page then reads as not shared; the farmer sees why, styled as blocked | farmer, buyer | withdrawal, public page | Planned | proposed, owner to confirm |
| TRC-007 | Share with buyer on the batch row replaces the QR button: exact preview, Publish, QR to print, link to send, Stop sharing; publishing again keeps the same link | farm owner, manager | supply chain | Planned | owner D2; the QR tab becomes the list of shared batches or is removed |
| TRC-008 | Only the farm owner, a manager or an admin may publish or stop; refusals in six languages | farm team | farm access | Planned | proposed, owner to confirm |
| TRC-009 | Nothing is public unless published_at was set by a person; existing and seeded QR rows stay private; one share per batch | all | database | Planned | safety |
| TRC-010 | Public answer is built from an allow list: product, batch number, production and use-by dates, farm name, district, state, step type and date; never title, description, location, GPS, names, quantities, grade, certifications, holder, phone, animal or health data | buyer | public route | Planned | owner D2; state with district is proposed |
| TRC-011 | Steps are one tap from a short list (collected, chilled, processed, packed, dispatched, delivered); other event types, health ones above all, never appear publicly | farmer, buyer | supply chain events | Planned | proposed; map old values shipping and shipment to dispatched, packaging to packed, delivery to delivered |
| TRC-012 | A batch marked recalled shows a clear recall notice on the public page while shared | buyer | public page | Planned | proposed |
| TRC-013 | District is a farm field, asked once at publish if missing; city or address are never used in its place | farm owner, manager | farm profile | Planned | proposed |
| TRC-014 | Public page without sign-in and with a language switch, six languages, phone first, labelled Recorded by the farm, no verified, certified or safe wording; plain messages for stopped and unknown codes | buyer | public page, i18n | Planned | owner D2 |
| TRC-015 | Shared page stops at once when sharing stops, the farm is deactivated or the owner account is not active; the service worker never caches the public answer | buyer | public route, sw | Planned | proposed |
| TRC-016 | The batch number is generated (unique per farm) and can not carry free personal text for new batches | farmer | supply chain | Planned | journey J1.1 |
| TRC-017 | A batch with no recorded source cannot be published; the sheet says to make a new batch with its source | farmer | supply chain | Planned | proposed |
| TRC-018 | Demo seed, unit tests, runtime-verify journey (warning, nothing saved on no, publish refused, public allow list, stop, other farm refused) and phone and desktop browser journeys | all | tests | Planned | `backend/scripts/runtime-verify.js` around line 4168 also posts the old QR route |
