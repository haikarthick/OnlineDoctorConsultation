# Animal nutrition module

**What it is.** Food plans, feeding records, weight and body condition for every animal a person looks
after - pets, farm animals, flocks, ponds - with one shared panel for every role. Plan and research:
`docs/NUTRITION_PLAN.md` (owner decisions in its §12). Phase 1 (foundation for all species + pet
calculator) is built; farm calculators plug into the same tables and screens.

**Switch.** System setting `nutrition.enabled` (default `false`, migration 056). While off, every
`/nutrition/*` route except `GET /nutrition/enabled` answers 404 and every entry point is hidden.
runtime-verify switches it on (PHASE 6e API journey, PHASE 7 sweep).

## Where things are

| Layer | File |
|---|---|
| Schema | `backend/migrations/056_nutrition_foundation.sql`, mirrored at the end of `docker/init.sql` |
| Routes | `backend/src/routes/nutrition.routes.ts` (mounted last in `routes/index.ts`) |
| Validation | `backend/src/middleware/validation/nutrition.ts` |
| Who may see/change | `backend/src/services/nutrition/NutritionAccess.ts` - the ONE gate |
| Business logic | `backend/src/services/nutrition/NutritionService.ts`, admin: `NutritionAdminService.ts` |
| Engine (pure, versioned) | `backend/src/services/nutrition/engine/` - `models`, `facts`, `condition`, `companionEnergy`, `portions`, `rules` |
| Body measurements | `backend/src/services/BodyMeasurementService.ts` - the ONE writer of weight / condition for every module |
| Switch + entitlement seam | `backend/src/services/nutrition/NutritionConfig.ts` (`isEntitled` returns true: free for all) |
| Frontend panel | `frontend/src/components/nutrition/NutritionPanel.tsx` (+ Today / Plan / Body / Safe food tabs) |
| Pages | `frontend/src/pages/nutrition/Nutrition.tsx` (`/nutrition`), `frontend/src/pages/admin/NutritionAdmin.tsx` (`/admin/nutrition`) |
| API client | `frontend/src/services/api/modules/nutrition.ts` |
| Texts | `frontend/src/locales/<lang>/modules/nutrition.json` x 6, `nav.nutrition*` in `common.json` |
| Styles | `nutri-*` classes in `frontend/src/styles/modules.css` (shared layer) |
| Tests | `backend/tests/unit/nutritionEngine.test.ts`, `NutritionAccess.test.ts`, `frontend/src/components/nutrition/nutritionPanel.test.tsx` |

Mounted in: the animal detail (pet owners, farmers, vets - `AnimalDetailModal`), the vet consultation
room (`MedicalHistoryPanel`), and the `/nutrition` page. Compact mode = one-line summary that expands in place.

## Rules that must not be broken

1. **Numbers come only from `engine/`** - deterministic, versioned (`ENGINE_VERSION`, `RULE_VERSION`), stored on
   every plan / flag. No AI computes a nutrient, a portion or a ration.
2. **Single source of truth.** Missing facts are asked in the panel and saved THROUGH the owning module:
   `AnimalService.updateAnimal` for date of birth, sex, neutered, `activity_level`, `housing`;
   `BodyMeasurementService` for weight and condition. Never a nutrition-only copy.
3. **One body history.** `weight_history` holds weight, body condition score (`bcs_scale` 5 or 9), muscle
   condition and `source`. `weight` is nullable (a score can be taken alone); readers that list weights filter
   `weight IS NOT NULL`. `BodyMeasurementService.record` also keeps BOTH `animals.weight` and
   `animals.current_weight` in step (two columns, both read by existing screens). Medical records' weight and
   farm health observations write through it.
4. **Branch on the model, never on a species name.** `master_species.nutrition_model` (class override in
   `master_animal_classes.nutrition_model`). Unknown / admin-added species are `guidance_only`.
5. **Reference data carries source, licence and status.** Everything starts `unvalidated`; the owner's vet flips
   rows to `vet_validated` in the admin screen. Plans stay "Suggested" until a vet reviews them. Load a licensed
   table (FEDIAF/AAFCO/NRC/NASEM/Feedipedia/ICAR) only when the right to use it exists. Which source allows what, and
   what is loaded: `docs/modules/nutrition-licence-register.md` (NUT-140); a new seeded source needs a row there or
   runtime-verify fails.
6. **Network hospitals untouched.** Hospital-private animals go through the existing `checkAnimalAccess`
   unchanged. Vets get in only with an appointment (`FarmAccessService.consultingVetMayRead`) and every such read
   is logged to `clinical_data_access_log`.
7. **Free for everyone** (owner, 2026-11-22). Usage is recorded in `nutrition_usage_events` (admin -> Usage) so the
   later pricing decision rests on real use; paid plans change `isEntitled` only.

## Farm rations (Phase 2, migration 057)

- `ruminant_dm` (cattle, buffalo, goats, sheep, camels): least-cost ration from the feeds the farmer has.
  Method `engine/ruminantRation.ts` (NEL maintenance x BW^0.75 + NRC 2001 milk-energy equation + late-pregnancy
  allowance; protein / Ca / P / NDF / forage as % of dry matter; intake as % of body weight), solved by
  `engine/leastCost.ts` (own two-phase simplex, no dependency). Service `FarmRationService.ts`, routes
  `POST /nutrition/animals/:id/ration[/preview]`, UI `RationBuilderSheet.tsx` + the ration view in `PlanTab.tsx`.
- Requirement sets (cattle / buffalo / small ruminants x in milk / dry) and 13 common Indian feeds are seeded
  `unvalidated` - typical values for the owner's vet to confirm; a farm's bag label or lab report wins.
- Milk yield typed in the ration is saved on the animal profile (`avg_daily_milk_litres`) via AnimalService.
  Feed actually given is recorded once, in farm Daily records - the ration screen keeps no second copy.
- Feed price is prefilled from the farm's `feed_inventory.cost_per_unit` when the stock row links the library feed
  (`feed_inventory.ingredient_id`).

## Group feeding (Phase 2, migration 059)

- Flocks, pig batches and ponds: `engine/groupFeeding.ts` (per head per day by age, or % of biomass by average weight
  x water-temperature factor) + FCR (feed / weight gained, or feed / kg eggs). Data: `nutrition_feeding_curves` and
  `nutrition_temperature_factors`, matched by species and optionally group type. Service `GroupFeedingService.ts`
  reads head count (cycle / group), age (cycle start), sample weight, water temperature, feed and eggs LIVE from
  Daily records - nothing entered twice. Route `GET /nutrition/groups/:groupId/feeding`; gate
  `AnimalAccessService.checkGroup`. UI `GroupFeedingCard.tsx` in the group health sheet and the vet's group
  consultation.
- Admin -> Nutrition data: "Feeding tables" tab, and "Approve all pending" (owner decision: approve now, vet later).

## Horses, donkeys and herd rations (Phase 2, migration 060)

- `equine_dm` (horses, ponies, mules; donkeys have their own set): `engine/equineRation.ts` - DE = maintenance x body
  weight x work factor (the animal's `activity_level`), protein per Mcal DE, Ca / P per kg body weight, FORAGE FIRST
  (forage DM >= % of body weight) and a cap on concentrate % of DM (colic / laminitis). Same least-cost solver.
  Feeds need `de_mcal_kg_dm` in their composition; only feeds listed for `equine_dm` are offered (compound cattle
  feed is not - it may carry urea / ionophores, which are on the horse unsafe list).
- Herd rations: `FarmRationService.groupSubject` - one solve for the herd's AVERAGE animal (members' recorded weights and
  milk, or an average weight typed on the sheet), shown per animal and x head count. Plan row has `group_id`. Routes
  `GET /nutrition/groups/:groupId/ration`, `POST .../ration[/preview]`; gate `AnimalAccessService.checkGroup`.
  The group feed card (`GroupFeedingCard`) hands over to `HerdRationCard` when the group's species is
  `ruminant_dm` / `equine_dm` (`status: 'herd_ration'`), so farmer and vet see it in the same places as flocks.
- One sheet for all of it: `RationBuilderSheet` takes a `RationTarget` (animal or group); `RationPlanCard` shows a saved
  ration for both.

## Vet workflow (Phase 3, migration 061)

- Review works for every plan (pet, animal ration, herd ration); a kcal override only for pet plans.
- "Prescribe as diet": `POST /nutrition/plans/:planId/prescribe` - the plan becomes an ORDINARY prescription through
  `PrescriptionService.createPrescription` (its own who-may-prescribe rule applies; linked to the vet's latest
  consultation for that animal / herd). Owner, vet, print and network pharmacy see it with other prescriptions;
  `nutrition_plans.prescription_id` stops a second prescription. The plan counts as vet-reviewed.
- Allergy override: active `allergy_records` (medical records own them) are matched against every food; a plan with
  such a food is refused in words, and any active allergy marks the plan "a vet should check this".
- Review queue: `/nutrition` filter "Not checked by a vet" (`filter=to_review`).
- Share: plain-text plan via the phone share sheet (WhatsApp / SMS), else copied (`PlanVetActions`).

## Alerts and outcome labels (Phase 4, migration 062)

- New rules (`RULE_VERSION` 1.1.0): `transition_condition_loss` (body condition lost since giving birth, the negative
  energy balance sign), `feed_below_need` / `feed_above_need` for flocks / batches / ponds (recorded feed vs the
  feeding table over a week, >= 4 days recorded; raised by `GroupFeedingService`, only from recorded inputs).
- Every alert closure is a label in `nutrition_outcomes`: "Seen" = confirmed, "Not right" = false alarm, rules closing
  it = resolved. Admin -> Usage -> Alert quality shows each rule's hit rate. These labels are what any later
  prediction model must be trained and judged on; no model is built until enough exist.

## Milk test alerts (NUT-251..254, migration 150, owner 2026-12-24)

- The milk entry has four optional fields, folded under "Milk test results (optional)": `fatPct`, `proteinPct` (at most 6.5%,
  so an SNF figure typed there is refused), `snfPct` (what a dairy society slip prints) and `cellCount` (thousand cells per mL,
  as test slips give it; a full count such as 3,50,000 is told to write 350). They are record-type fields in master data (`master_record_types.fields`,
  with `min` / `max` / `section`), stored in `farm_daily_records.detail`. A milk entry without them saves exactly as before;
  correcting an entry keeps the results already written. Out of range is refused in words (`FM_FIELD_RANGE`) on the phone and
  on the server.
- Rules (`RULE_VERSION` 1.2.0, `engine/rules.ts evaluateMilkTests`), per animal, from the last 90 days of entries:
  `milk_cell_count_high` when the latest cell count (last 30 days, not the first 5 days after giving birth - colostrum) is
  above the species' limit ('act' when an earlier test 14-60 days before it was high too; one slip copied onto both milkings
  is one test); `milk_fat_protein_high` when fat / protein on the latest test is above the limit and the test was taken 7-60
  days after the last birth (the first week's milk is rich by nature). Refreshed when a milk entry is saved or deleted
  (`NutritionService.syncMilkTests`) and in every full re-check.
- Limits are data per species (`master_species.milk_scc_limit_k`, `milk_fpr_limit`), set in Admin > Nutrition > Species; empty
  = no alert for that species. A breed's own ratio limit (`master_breeds.milk_fpr_limit`, same admin tab, "Fat:protein limit per
  breed") wins over the species': healthy zebu milk runs at about 1.45-1.65, so the 17 indigenous cattle breeds start at 1.7
  (domain review 2026-12-24). Defaults: cattle 200 and 1.5 (exotic and cross breeds), buffalo 200 and none. Sources: National Mastitis Council 200,000
  cells/mL cut-point; Castiglioni 2006 and the IDF criterion for buffalo; test-day fat:protein above 1.5 (Heuer et al. 1999, 75%
  sensitivity / 78% specificity against blood BHB). Goats and sheep have naturally higher counts, so no default. All four
  values await the owner's vet.
- A ration with the fat box left blank uses the average tested fat of the last 30 days (`FarmRationService`, `fatSource`).
- Herd milk (NUT-255, migration 151, owner 2026-12-24: "build the herd milk alert with 400,000"): a cell count written on a
  herd's OWN milk entry is the herd's pooled milk - a test of this farm's own milk, not the whole society cooler (the entry hint says so). `herd_milk_cells_high`
  (`RULE_VERSION` 1.3.0, `engine/rules.ts evaluateHerdMilkTests`) when the latest pooled count of the last 90 days (pooled milk is often tested quarterly) is above the
  species' bulk limit (`master_species.milk_bulk_scc_limit_k`, Admin > Nutrition > Species, "Herd milk cell count warning
  above"); 'act' when an earlier pooled test 14-60 days before it was high too, or one test is 2.5 times the limit or more; no colostrum window (first milk is kept out of
  pooled milk). Defaults: cattle and buffalo 400 (EU Regulation (EC) No 853/2004 raw cows' milk limit, applied to buffalo as a
  lenient platform default - healthy buffalo counts run lower; vet to confirm, about 250-300 suggested in domain review), goats and sheep empty (the EU sets none). Refreshed when a herd's milk entry is saved, corrected or
  deleted (`GroupFeedingService.syncHerdMilkTests`) and each time the herd's feed card is opened. The herd's open alerts -
  this one and the feed-against-ration ones (NUT-179), which before reached people only as a notification - now show under
  the herd ration on the herd's feed card (`GroupFeedingCard`), with Seen / Not right for those who may record.
  The EU limit is a rolling three-month geometric mean; the alert reads single tests, so it is a warning to look, not a
  compliance verdict.
- The farmer's next steps never diagnose or treat: mastitis - CMT test, milk last, ask the vet, no antibiotics on their own;
  energy - raise concentrate slowly over a week, ask the vet before any drench.
- The vet's "Recorded on the farm" card shows the latest test; the farmer's entry list shows it as a tag. A herd's own milk
  entry can carry test results too (stored and shown) but raises no herd alert yet (NUT-255).

## Explain in simple words (AI, migration 062)

- `POST /nutrition/plans/:planId/explain` -> `NutritionExplainService`. Sends ANIMAL FACTS ONLY (species, age, weight,
  condition, goal, the plan's lines and numbers) - never owner, place, animal name or the vet's free-text note.
  Provider: `AiCopilotService.completeOnce` (Groq / OpenAI keys, same model fallback).
- Output guard `engine/explainGuard.ts`: every number in the text (any of the six scripts' digits) must be one of the
  plan's numbers, else the text is discarded. The screen then shows its own translated summary - never an error.
- Switch `nutrition.ai_assist.enabled` (default on; does nothing without a key). runtime-verify turns it OFF.

## Known gaps

- Herd rations use the average animal; a herd with very different animals (fresh and late-lactation cows) is better
  split into groups.
- Voice / label-photo entry (AI draft that the user confirms) and trained prediction models are not built; the
  outcome labels they need are being collected.
- Horse / donkey starting values (migration 060) and the new alert thresholds await the owner's vet.
- Risk-rule thresholds for weight-change speed and drift are conservative platform defaults pending vet
  validation (`engine/rules.ts` `RULE_LIMITS`).
- Translations in hi/kn/ml/ta/te were written without a native-speaker review (same open item as the tab labels).
- Pet feeding dates use the browser's local day; server-side "today" totals use the database day.
- Found while building, NOT fixed here (pre-existing): `/weight-history` (and other medical-record routes guarded only by
  `requireAnimalAccess`) let any signed-in user read or add data for a non-hospital animal they do not own.

## Stored feed mould caution and milk limits that stay off (NUT-256..258, migrations 152 / 153, 2026-12-24)

- A library feed can carry aflatoxin (`nutrition_ingredients.aflatoxin_risk`, Admin > Nutrition > Foods, "Can carry aflatoxin";
  NULL = never decided, only NULL is filled at boot). Defaults: groundnut cake, cottonseed cake, maize grain, compound cattle
  feed. A farm's stock of one, still in stock and held over 30 days (14 days in June to December, the south-west monsoon and the
  north-east monsoon in the south; month read in India time; per state since NUT-259, set in Admin > Farm advice & rules) shows a caution on the Feed stock card and when it is picked on a feed entry
  (`engine/rules.ts aflatoxinStorageRisk`, `FeedInventoryService.storageCaution`). Held time is the OLDEST feed's (`feed_inventory.held_since`: set when stock comes into an
  empty store, kept across top-ups). Stock not linked to a library feed is asked to pick what it is. A toxin binder is not recorded anywhere, so it is asked about, not
  checked. No alert or notification: it is shown where the feed is handled. Values pending the owner's vet (register L19).
- Milk test limits (migrations 150 / 151): an admin's empty is stored as 0 (migration 153) - 0 = off for a species, the
  species' limit for a breed - so init.sql's boot-time default fill (only NULL) never switches it back on. Reads show 0 as empty.
- A herd's pooled milk test with no herd limit for its species (goats, sheep, a herd left without one) is not silent: the herd
  card says the result is saved and should be shown to the vet (`milkTestNoLimit`).

### Mould caution: state months, "dry, no mould" and admin options (NUT-259..261, migration 154)
- Each state has its own set of damp months for stored feed (`master_states.damp_months`; NULL = June to December).
  Defaults, pending the owner's vet: all year for Kerala, Goa, Lakshadweep, Andaman and Nicobar and the eight north-eastern
  states; June to January for Tamil Nadu and Puducherry (north-east monsoon); April to December for West Bengal and Odisha.
  Only NULL is filled at boot, so an admin's months (even none) are kept. Months are set per state, never per district
  (coastal Karnataka and Konkan are damp longer than their state - a district-level follow-up).
- The farmer taps "I checked the oldest bags: dry, no mould" on the Feed stock card (`POST /feed/:id/mould-checked`, the
  item's own farm decides access). The caution rests for `farm.feed.mould_check_pause_days` (7; in the damp months never
  longer than the damp days), shows when it will ask again and says the poison cannot be seen; the feed entry keeps its
  one-line reminder without the warning colour. A check made before the current bags came in does not count.
- Days in store before the caution: `farm.feed.mould_days` (30, 7-60) and `farm.feed.mould_damp_days` (14, 3-60; read as no
  more than the dry days), edited in Admin > Farm advice & rules; `FarmRules.ts` refuses values outside the limits in words.
- Not built, by choice: new library feeds (rice bran, DDGS, whole cottonseed, jowar, bajra) - adding them changes
  existing farms' suggested rations and needs a vet's numbers; a herd pooling cattle and buffalo milk - herds are one species.
