# Digital Twin (farm "what if" planner)

Screen `/digital-twin` (`frontend/src/pages/DigitalTwin.tsx`, `DigitalTwin.css`, i18n `locales/<lang>/modules/digitalTwin.json`).
Backend `services/DigitalTwinService.ts` + `services/digitalTwin/snapshot.ts` (the farm in numbers) + `services/digitalTwin/engines.ts`
(the four plans), routes in `routes/network-permissions-and-workflow.routes.ts` (Tier4Controller). Tables `digital_twins`, `simulation_runs` (008).

## The one rule
A number about **the farm** comes from the farm's own records or from what the person typed, never from a default. When the
records do not hold it the overview says "Not recorded yet" with where to record it, and a plan that needs it asks for it
(`DT_NEEDS_INPUT`). A number about **the scenario** (spread per sick animal per day, days to recover, months ahead) is a labelled
starting guess the person can change. Every plan result lists each input it used and whether it came from records, was typed, or
was a starting guess. No `Math.random` anywhere (unit test).

## Where each farm number comes from (`snapshot.ts`)
| Number | Source |
|---|---|
| Animals | active `animals` on the farm + `current_count` of active batch groups (same rule as the farm dashboard) |
| Vaccination cover | animals / batch groups with a valid, not-entered-by-mistake vaccination still in date (or given within a year when no due date), over the head count |
| Open health problems | unresolved `health_observations` of medium/high/critical severity |
| Milk / feed per day | `farm_daily_records` `milk` (L) / `feed` (kg), last 30 days, over the days recorded |
| Feed stock, days left | `feed_inventory` active kg stock / feed per day |
| Weight gain per day | `weight_history`, animals weighed at least twice 7+ days apart in 90 days |
| Income / costs per month | `financial_records` income / expense, last 90 days, per month covered |
| Space | sum of `locations.capacity` |
| Change per month | births (date of birth in 12 months) - animals that left in 12 months + batch `group_population_events`, / 12 |
| Team / workers | active `enterprise_members` + owner; workers = owner, manager, supervisor, worker |

The twin's `current_state` is refreshed from this when it is made and every time a plan runs; a request can never set it
(validation strips `currentState` / `modelData`). The overview reads the live snapshot.

## Who may do what
Farm access decides (`FarmAccessService`): any farm role reads; owner, manager, supervisor, worker and farm vet make twins and run
plans; a viewer only looks (the screen says so instead of showing a button). The menu shows the screen to farmers, admins and
vets who are on a farm team (`VET_FARM_ONLY` in `useNavMenuItems.ts`). A stranger is refused in words on every route; a twin of
another farm named in a request is refused by the farm gate (`FARM_REFERENCE_DENIED`).

## No feature switch
The twin reads tables that always exist. If an optional module is off (e.g. `farm.records.enabled`), its numbers are simply
"not recorded yet"; nothing breaks.

## Tests
`backend/tests/unit/DigitalTwinService.test.ts`, `frontend/src/pages/digitalTwin.test.tsx`, runtime-verify PHASE 6dt (real
Postgres: records -> overview numbers, plans, farm roles, stranger refusals, every write path).
