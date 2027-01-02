# waytovet (repo name: OnlineDoctorConsultation)

Enterprise veterinary SaaS platform — **not** a human-doctor app. "Patient" = animal, "owner" = human.
Roles: pet_owner, farmer, veterinarian, admin, corporate_admin, hospital_staff (invite-only),
pharmacist (invite-only). Full role/network-role detail: ask for it, it's covered in persistent memory.

This file is intentionally short. It's the always-loaded root of a **progressive-disclosure**
context model — don't grow it; add detail to `docs/modules/<module>.md` instead and link it below.

## Mandatory: seamless across modules
Data, functionality, look and feel and usability must be the same across every module, role and
screen, admin through every user role. Before planning any functional change, trace every module
and persona that reads or writes the data it touches and say what changes for each (the
`feature-delivery` skill's Phase 1 cross-module trace). Shared UI patterns go in the shared
layer, never as a one-role special.

## Mandatory: users never see error codes
No user, in any role or scenario, may see an HTTP code (404, 403, 500), "Request failed with status
code ...", a stack trace, a raw `err.message`, or a blank/redirected screen with no explanation. Every
refusal or failure says in plain words, in the user's language, **what happened, why, and what they
can do next** (the `feedback-usability-standards` §0 rule, `docs/DESIGN_SYSTEM.md` §5a). The server
sends a user-readable `message`; the client shows it, else a translated, specific fallback - never
`err.message`. Status codes are for APIs and logs only. A case where the right wording or behaviour
needs the owner's decision (e.g. whether to reveal that a farm exists to someone with no access) must be
raised to the owner explicitly, not decided silently.

## Mandatory: no one reaches another person's data (H15)
Every route that takes an animal id (path, query or body) names its gate ON THE ROUTE: `requireAnimal(...)`
(the platform rule in `services/AnimalAccessService.ts`: owner, farm team, connected vet, network, consent,
admin) or, for one record addressed by its own id, `requireRecordAccess(table)` - the record's own animal decides,
never an id from the request body. A role check is not an ownership check; "any vet" or "any signed-in user"
is never enough. `backend/tests/unit/routeAccess.guard.test.ts` fails the build on an ungated route (its
allowlist may only shrink) and runtime-verify PHASE 6f probes every animal endpoint as a stranger and an
unbooked vet. New resource types follow the same pattern: one service decides, every route names it.

## Admin screens are English-only (owner decision 2026-12-10)
A screen only the platform `admin` can open is written in English and gets no locale keys; do not translate admin screens and
do not revert translations already there. Everything else stays in all six locales: any screen another role can open, and
anything an admin triggers that a person reads (email, SMS, notification, refusal). Error-code, forms, access and design rules
are unchanged for admin screens. Detail and the exact boundary: `docs/modules/admin-language.md`.

## Tech stack
Backend: Node 18 + Express + TypeScript, PostgreSQL (`gen_random_uuid()`), Redis, Socket.IO, JWT.
Frontend: React 18 + TypeScript + Vite, CSS modules are **global** (no scoping — see
`docs/DESIGN_SYSTEM.md` §5a), i18n across 6 locales. DB: Render Postgres (dev) / Neon (demo).

## Key directories
```
backend/src/controllers/   HTTP layer
backend/src/services/      business logic + DB queries (76 files, well split; the two that
                            weren't — database.ts, HospitalNetworkService.ts — are now class
                            skeletons delegating to utils/database/ and services/hospitalNetwork/)
backend/src/routes/index.ts  pure aggregator, 36 lines — mounts every routes/<module>.routes.ts
backend/src/routes/<module>.routes.ts  one module's routes per file, 15 files total
backend/src/middleware/     auth, validation, upload, hospitalDataIsolation
docker/init.sql            canonical schema, ONE transaction (any error wipes the schema)
backend/migrations/        numbered SQL migrations for existing DBs — never hardcode `public.`
frontend/src/pages/<role-or-module>/   one subdirectory per role/module
frontend/src/services/api.ts   the class-based API client every page uses (there's also
                                services/api/ — a second, modular set; update BOTH when relevant)
frontend/src/locales/<lang>/modules/<module>.json  i18n per module per locale, 16 files x 6
                                locales (was one ~8,400-line file per locale until 2026-11-13);
                                public/locales is generated from these, never edit it directly
docs/modules/              per-module deep-dive docs (load only the one you're touching)
```

## Branches
`develop` → Render `vetcare-dev`. `demo` → Render `vetcare-demo` (Neon). `main` is archive only.
Never push directly to `demo`/`main`; promote via the GitHub Actions workflow.

## Before shipping anything that touches DB, routes, or auth
Static checks (`tsc`, `vitest`, `npm run build`) cannot see SQL or runtime behavior — only
`npm run verify:runtime` (backend) does. Since 2026-11-13 it runs in CI on every push rather than
locally by default (it's heavy and, on Windows, flashes console windows — see
`docs/VERIFICATION.md`), and `vetcare-dev` deploys only after CI checks pass, so a broken change
still can't reach Render undetected. Run it locally yourself (`RUN_RUNTIME_VERIFY=1`) when you
want confidence before waiting on CI, or when working offline.

## Route split (done, 2025-11-13)
`backend/src/routes/index.ts` was a single ~5,800-line file holding every module's routes — the
main scalability and editor-performance risk as new modules got added. Now fully split into 15
files under `routes/`, each a self-contained `Router()` mounted with `router.use(...)` in
`index.ts` in the exact original position (route match order matters — nothing was reordered).
`index.ts` itself is now a 36-line aggregator. Each extraction was verified with `npm run build`
+ `npm run verify:runtime` (real Postgres, real server boot, browser journeys) before the next.

- `pharmacy.routes.ts`, `grooming.routes.ts`
- `core-clinical.routes.ts` — auth, consultations, bookings, video, schedules, prescriptions,
  animal/vet-profile CRUD (imports `ensureGroupAccess` from `enterprise-farm.routes.ts`)
- `enterprise-farm.routes.ts` — enterprise/farm, animal groups, batch/herd management (defines
  and exports `ensureGroupAccess`)
- `medical-records.routes.ts` — medical records, vaccinations, weight/allergy/lab, notifications
- `payments-and-reviews.routes.ts` — payments, referrals, withdrawals, legal docs, wallet, reviews
- `admin-and-permissions.routes.ts` — admin user/content management, system-role permissions
- `marketplace.routes.ts` — marketplace/auctions/wellness/sustainability/geospatial (Tier4Controller)
- `catalog-and-roles.routes.ts` — vet hospital CRUD, vaccine protocols, master data, role-change
  requests
- `hospital-network.routes.ts` — hospital network CRUD, patient enrollment/consent, referrals
  ([[feedback-network-hospital-change-approval]] zone — extracted with explicit owner approval,
  zero logic changes, mechanical move only)
- `network-permissions-and-workflow.routes.ts` — network role permissions + custom roles CRUD,
  PLUS interleaved unrelated content found while mapping dependencies: staff workflow/inpatient
  queue (`StaffWorkflowController`), Tier2/3/4 AI-copilot & sustainability routes, and the
  enterprise-medical-records cross-tenant fix. Its banner name undersells what's actually in it.
- `network-subscriptions.routes.ts` — network subscription plans + admin management (exports
  `checkSeatLimit`, imported by `hospital-staff-invites.routes.ts`)
- `hospital-staff-invites.routes.ts` — invite-only `hospital_staff` registration flow
- `network-financial-summary.routes.ts` — G11 network financial summary

The `/repair-schema` + `/debug/db-state` endpoints (now in `marketplace.routes.ts`, inherited
from where they sat in the monolith) were checked during this split and are NOT a vulnerability:
`emergencyGate` requires a 16+ char `EMERGENCY_DIAGNOSTIC_TOKEN`, constant-time compared, fails
closed if unset, responds 404 not 401/403. This matches the 2026-08-03 fix recorded in
[[codebase-audit-2026-08-03]] — confirmed still in place, not regressed.

New modules should be feature-flagged (pattern: `grooming.enabled`, `payment.enabled`) and ship
as their own `routes/<module>.routes.ts` from the start.

## i18n split (done, 2026-11-13)
Same debt pattern as the route split, same fix shape. Each locale was a single ~8,400-line
`translation.json` (143 flat top-level keys) — one stray comma broke every feature's translations
for that whole language. Split into `frontend/src/locales/<lang>/modules/<module>.json` (16 files
per locale: common, auth, home, dashboard, consultations, medicalRecords, animals, enterprise,
analytics, hospital, hospitalNetwork, pharmacy, grooming, marketplace, payments, admin), grouped
by the same module boundaries as the route split. Runtime is unchanged — `copy-locales.cjs` now
merges the module files into the one `translation.json` per locale that `i18next-http-backend`
already fetched, and `src/i18n/index.ts` merges English's modules the same way via
`import.meta.glob` instead of one static import — no `t()` call site anywhere changed. Verified
by deep-equality against the original files before deleting them, plus `localeParity.test.ts`
(updated to read the split files), a full `vitest run` (74 tests), and the frontend build.

Along the way, `localeParity.test.ts` surfaced a real pre-existing bug (not caused by the split —
proven by the deep-equality check): `VaccinationPassport.tsx`'s `tabs.passport/compliance/history`
had never been defined in any locale, only `tabs.group` existed. Fixed by reusing real existing
translations from the same file (`vaccinationPassport.compliance`, the transliterated "Passport"
word already inside `vaccinationPassport.title`) rather than inventing fresh ones; `history` uses
the English word in every locale, matching every other `tabs.history` label in the codebase
(`pharmacy.tabs.history` etc.), which is untranslated everywhere too — a known, deliberately
deferred gap (see `codebase-audit-2026-08-03` in memory), not something to paper over silently.

Adding a new module's translations: add a new module file per locale (don't grow an existing
one), per the `add-module` skill.

## Project agents (`.claude/agents/`) and requirement ledgers (H16)
`requirements-analyst` (before code) → `domain-reviewer` → `journey-tester` → `completeness-auditor` (verdict) run
inside `feature-delivery`; the builder never marks their own work done. Every planned module keeps
`docs/modules/<module>-ledger.md`; rows never disappear (guard `frontend/src/guards/requirementsLedger.guard.test.ts`).

## Project skills (`.claude/skills/`)
Invoke these for the workflows they cover rather than improvising each time:
- `feature-delivery` — **the default pipeline for any new feature/enhancement/module request**:
  requirements clarification → design → build → review (chains the skills below) → ship. Starts
  automatically when the user describes new functionality; don't skip its phases.
- `add-module` — scaffolding a new module (route file, controller/service layering, DB,
  frontend page, i18n, feature flag)
- `ui-review` — DESIGN_SYSTEM.md gates + an Apple-HIG-style polish pass for any screen
- `ui-resilience-review` — animation performance discipline + real-world edge-case data
  (long names in every locale, huge lists, missing fields) for any public-facing screen
- `farm-domain-review` — functional gate for any farm feature: species-correct terms, life-stage
  groups, the farmer's daily record-keeping loop, NBAGR breeds, vet-sees-what-farmer-recorded
- `mobile-farmer-ux` — phone-first rules for any farmer screen: tap counts, bottom tab bar,
  cards not tables, tap-not-type entry, never lose an entry offline
- `tenant-isolation-review` — the cross-tenant/IDOR checklist for any route taking a
  network/enterprise/pharmacy/group id
- `deploy-parity-and-write-paths` — any new column/migration/Save button or reported server error: the DEPLOYED database must match the code and every write path must run against it (H13)
- `pre-ship` — what "done" actually requires, beyond a green `tsc`

## Mandatory: the harness
Every change must pass the whole-app harness in `docs/HARNESS.md` (rules H1-H12): types, lint, all
frontend tests and guards on every push and in CI, plus a browser sweep that opens **every route**
as every gate role on a phone and a desktop and taps every tab. Never bypass, loosen or
allow-list a failing check to get green; ratchet files only shrink. Design a screen's sub-views and
its 40-item case **before** coding it (feature-delivery Phase 2).

## Module docs
- `docs/HARNESS.md` — the rulebook: what runs where, what enforces each rule, what it cannot see.
- `docs/modules/mobile-ui.md` — phone tab bar + shared building blocks for every role; the table
  there says which single file to edit for any UI/UX change.
- `docs/modules/marketplace-ux-plan.md` - marketplace UX overhaul (2026-11-18): decisions, phases done, open items.
- `docs/modules/forms.md` - forms tell people what to fix (H18, DESIGN_SYSTEM 5c): shared `frontend/src/forms/`, never a dead submit button, per-field messages in 6 locales, phone rules; ledger `forms-ledger.md`, rollout WP-12.
- `docs/modules/admin-language.md` - admin-only screens are English-only; what counts as admin-only, and what stays translated.
- `docs/modules/routing.md` - route guards, deep links, session expiry, unknown addresses; one place decides access.
- `docs/modules/nutrition.md` - animal nutrition (plan: `docs/NUTRITION_PLAN.md`): one panel for every role,
  engine-only numbers, `weight_history` is the one body-measurement history, flag `nutrition.enabled`.
- **`docs/modules/master-plan.md` - THE resume point (H17).** Every open ledger row sits in exactly one package with a status and next step; after any restart open it, take the first Phase 1 package that is not Done, follow its Definition of Done, update status + Resume log in the same commit. Guard: `frontend/src/guards/masterPlan.guard.test.ts`. Enhancements (Phase 2) only after Phase 1.
- `docs/modules/orphans-ledger.md` + `orphans-fix-plan.md` - routes, client methods and columns with no screen or reader (2026-11-24 audit, 193 rows) and the order to fix them; nothing ships without its screen and a reader.
- `docs/modules/independent-vet-gap-analysis.md` - solo vet / small clinic outside a network (2026-12-16): capabilities, ranked gaps, industry comparison; analysis only; owner answered IV-D1..D7 2026-12-16, follow-ups IV-D8..D12 open (patient two-layer rule, linking existing animals, practice-owned stock, subscription shape, VCI legal check).
- `docs/GROWTH_PLAN.md` - organic growth (SEO, AI answers, WhatsApp sharing, engagement), v2 2026-12-29 (search, social, AI assistants, legal-before-promotion): plan only, owner decisions D3-D16 open; no paid ads, no doorway/mass pages, vet-reviewed health content only.
- `docs/LEARN_PLAN.md` - Learn (blog + vet-reviewed guides as ONE content system, `/learn`), plan 2027-01-02: ledger `blog-ledger.md`, packages WP-25..30, owner decisions OG-12; needs GR-04 (server-rendered public pages) first.
- `docs/modules/learn.md` - Learn as built (first build 2027-01-02): where each part lives, the health rule's three ways, safe blocks, tests.
- `docs/modules/digital-twin.md` - farm Digital Twin: every farm number from real records or "not recorded yet", plans say where each input came from.
- `docs/modules/farm-profile.md` — farm profile engine: one resolver decides which fields, records
  and events apply per species/class/group type; never branch on a species name in code.
- **Active initiative:** `docs/FARM_MANAGEMENT_PLAN.md` — farm management realignment (all farm
  types incl. aquaculture, phone-first, parent-drives-children field visibility). Phase 1 (engine
  + master data, migration 043) shipped 2026-11-15; resume at its §11 (Phase 0 mock-ups next).

## Where the rest of the context lives
This repo's full history of bugs, fixes, architectural decisions, and domain rules lives in
Claude's persistent memory for this project — not duplicated here to avoid two sources of truth.
