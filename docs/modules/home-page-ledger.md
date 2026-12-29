# Public home page redesign - requirements ledger

Owner request 2026-12-29: "we have so many features and modules that are not advertised or published in home page for the end
users to search and land to our site. do the complete redesign of the home page for this purpose". Context: `docs/GROWTH_PLAN.md`
v2 (organic search, social, AI assistants; no paid ads, no doorway pages, no made-up numbers, vet-reviewed health content only),
launch tracker `docs/modules/launch-readiness-2026-12-29.md` rows I-TEST (invented testimonials, deferred to this redesign) and
V31 (card radii), growth plan D8 ("Trusted by 3,000+"). The UI is hosted on Vercel (owner correction 2026-12-29), the API on Render.
Rules (harness H16, `frontend/src/guards/requirementsLedger.guard.test.ts`): a row never disappears - it changes status; `Built` only
with checked evidence; `Deferred` names the owner and the date; unsure means `Planned`. Written by the requirements-analyst before
any code; line numbers are as of 2026-12-29.

Trace (facts found 2026-12-29):
- Home today: `frontend/src/pages/Home.tsx` (185 lines, eagerly imported at `frontend/src/App.tsx:25`, mounted at `App.tsx:275-279`
  inside `PublicOnlyRoute`, which sends a signed-in person on to their return path or the dashboard,
  `frontend/src/components/routing/RouteGuards.tsx:81-87`), ten components in `frontend/src/components/home/`, `frontend/src/pages/Home.css`
  (1,804 lines), locale module `home.json` x 6 (en, hi, kn, ml, ta, te).
- `home.*` keys are read ONLY by `components/home/*` and `pages/Home.tsx` (grep 2026-12-29). The home also reads `common.trustBadge`,
  `common.brand`, `common.enterprise`, `register.alreadyMember` and `publicMarketplace.homeCta.*`.
- Made-up numbers: `components/home/homeContent.ts:25-29` (50K+ owners, 3K+ enterprises, 500+ hospitals, 2K+ vets, 2M+ animals, 4.9),
  `components/home/HospitalsSection.tsx:16-19` (500+, 2,000+, 50+, 4.8), `common.trustBadge` (HeroSection.tsx:22),
  `login.trust` (`frontend/src/pages/Login.tsx:122`), `register.trust` (`frontend/src/pages/Register.tsx:240`).
- Invented testimonials: `components/home/ClosingSections.tsx:16-33` + `home.testimonials.0-5` (Western names, "2,400 head", HIPAA quote).
- Footer links `#privacy`, `#terms`, `#contact` point to no element (`ClosingSections.tsx:75-81`); real pages exist at `/policies/:docType`
  (`App.tsx:306`, doc types `terms, privacy, refund_policy, wallet_terms, doctor_agreement, grievance_policy, disclaimer`,
  `docker/init.sql:2742-2743`).
- Every role CTA except grooming goes to plain `/register` (`App.tsx:277`, `HeroSection.tsx:30-40`), which preselects pet_owner;
  Register accepts `?role=pet_owner|farmer|veterinarian|corporate_admin|groomer` (`frontend/src/pages/Register.tsx:44-60`).
- Feature switches (`backend/src/services/AdminOptions.ts:29-58`): only `grooming.enabled` has a public probe (`GET /grooming/status`,
  `backend/src/routes/grooming.routes.ts:37`); `nutrition.enabled` (`/nutrition/enabled`) and `farm.records.enabled`
  (`/farm-records/enabled`) need sign-in (`frontend/src/services/api/modules/nutrition.ts:18-21`,
  `frontend/src/services/api/modules/farmRecords.ts:5-7`); `public_pages.enabled` is only visible as a refusal from `/public/vets`
  (`backend/src/routes/public-pages.routes.ts:17-20`); `practice.enabled`, `payment.enabled`, `sms.enabled`, `whatsapp.enabled` have no
  public read. No marketplace switch exists.
- Real public counts: `GET /public/marketplace/stats` (`backend/src/routes/marketplace.routes.ts:137` ->
  `backend/src/services/MarketplaceService.ts:1021-1046`: active listings, species, categories, sellers); `GET /public/vets` with no city
  (`public-pages.routes.ts:42` -> `backend/src/services/PublicPagesService.ts:161-177`: vets per city, only cities with 3+ vets,
  `MIN_DIRECTORY` at :19). Per-page ratings only (`PublicPagesService.ts:114,150`). `GET /health` returns `userCount`
  (`marketplace.routes.ts:140-165`) - an operations endpoint, never a source for the home page.
- Company facts: migration `backend/migrations/163_platform_company_details.sql` fills letterhead keys (`prescription.*`, `cert.*`) and
  `tax.platformLegalName`, `tax.platformGstin`; `/settings/public` returns `prescription.%` and `cert.%` keys
  (`backend/src/services/AdminService.ts:427-434`) but there is no single brand / company record for the footer and JSON-LD (GR-72).
- Global CSS leak: `Home.css` defines unscoped `.hero-title` (:715), `.hero-subtitle` (:728), `.hero-content` (:690), `.hero-text` (:703),
  `.cta-section` (:1178) and, because Home is eagerly imported, they apply app-wide; the same class names are used by
  `frontend/src/pages/PublicMarketplace.tsx`, `frontend/src/pages/public/PublicVetPage.tsx`, `frontend/src/pages/public/PublicClinicPage.tsx`,
  `frontend/src/pages/admin/NetworkSubscriptions.tsx`.
- Tests touching the home: `frontend/e2e/auth.spec.ts:163-167` (signed-out `/` stays on `/`), `frontend/e2e/global-setup.ts:9`
  (`/` loads); no test asserts home text or selectors; `backend/scripts/runtime-verify.js` never opens `/`; the browser sweep
  (`frontend/e2e/app-sweep.spec.ts:43-54`) visits `/` only signed in, where it redirects. `frontend/src/i18n/localeParity.test.ts` and
  `frontend/src/guards/i18nKeysUsed.guard.test.ts` will check every new key.
- Index head: one static title/description for every page (`frontend/index.html:7,21`); no robots.txt, sitemap, canonical, hreflang,
  Open Graph or JSON-LD (`frontend/public/` listing 2026-12-29).

| ID | Requirement | Who | Modules | Status | Evidence / decision |
|---|---|---|---|---|---|
| HP-001 | One plain-words hero that says what waytovet is (online vet care and records for pets and every kind of farm, for vets and clinics), one `h1`, three doors (pet owner, farm, vet or clinic) plus Sign in; no made-up numbers, no compliance badges. | public visitor | home, auth | Planned | Replaces `HeroSection.tsx` hero tag, badges and the stats strip. |
| HP-002 | Pet owner section from capabilities that exist: find a vet and book (`/find-doctor`, `/book-consultation`), video consultation, prescriptions, health records and timeline, vaccination passport with due/overdue reminders (SMS/WhatsApp when on), nutrition plan, travel/health certificates, nearby hospitals; CTA `/register?role=pet_owner`. | pet_owner | home, consultations, medicalRecords, animals, nutrition, notifications | Planned | Routes `App.tsx:312-333,316-318`; reminders `backend/src/services/VaccineScheduleService.ts:503`, `backend/src/services/whatsapp/templates.ts:12-13`. |
| HP-003 | Farm section for every farm type and life stage, driven by master data (never species names in code): herds/flocks/ponds and groups, daily records (milk, eggs, feed), vaccination and treatment campaigns, medicine withdrawal alerts, breeding, feed stock, nutrition, invite-only farm team, product batch QR; CTA `/register?role=farmer`. | farmer, farm team | home, enterprise, nutrition, farm records, withdrawal | Planned | Routes `App.tsx:336-350`; public `/master-data/species` and `/master-data/animal-classes` (`backend/src/routes/catalog-and-roles.routes.ts:186,192`) replace the hard-coded list at `components/home/homeContent.ts:16-21`. |
| HP-004 | Vet and independent clinic section: own clinic (when `practice.enabled`), schedule, consultations, prescriptions, certificates anyone can verify, own public page and directory listing, earnings, clinic plans; CTA `/register?role=veterinarian`. | veterinarian | home, practice, publicPages, payments | Planned | Routes `App.tsx:318-320,380-386`; clinic plans `backend/src/services/ClinicPlanService.ts:61-83,271`. |
| HP-005 | Hospital network section (copy only): register a network (`/register?role=corporate_admin`), branches, invite-only staff, workflow and inpatient, referrals, owner consent, network public profile. Network-hospital code is change-protected: the home links to it, nothing in the network zone changes. | corporate_admin, hospital_staff | home, hospitalNetwork | Planned | Routes `App.tsx:416-432`; public profile `App.tsx:308` -> `backend/src/routes/hospital-network.routes.ts:127`. |
| HP-006 | Pharmacist: say plainly that pharmacy accounts come by invitation from a hospital network; no self-register button. | pharmacist | home, pharmacy | Planned | Pharmacy route `App.tsx:435`; Register has no pharmacist option (`Register.tsx:44`). |
| HP-007 | Grooming section (families and groomers) shown only while `grooming.enabled` is on, read from the public probe; groomer CTA `/register?role=groomer`. | pet_owner, farmer, groomer | home, grooming | Planned | Existing gating `pages/Home.tsx:47-56`, probe `backend/src/routes/grooming.routes.ts:37`. Keep. |
| HP-008 | Buy & Sell section linking the public `/browse-marketplace`, with real live counts from `/public/marketplace/stats` (hidden when zero). Wording "Buy & Sell", never "Rehoming". | public visitor, buyer, seller | home, marketplace | Planned | `backend/src/routes/marketplace.routes.ts:137`, `backend/src/services/MarketplaceService.ts:1021-1046`. |
| HP-009 | Every public entry point reachable from the home in real links (crawlable `<a href>`): `/vets`, `/verify`, `/browse-marketplace`, `/policies/terms`, `/policies/privacy`, `/policies/refund_policy`, `/policies/grievance_policy`; `/vet/:slug`, `/clinic/:slug` via the directory; `/b/:code` and `/network/:id` explained (they need a code or id). | public visitor | home, publicPages, marketplace, legal | Planned | Routes `App.tsx:300-308`. Today the home links none of them except the marketplace (`pages/Home.tsx:123`). |
| HP-010 | Honest social proof only: real live counts from existing public endpoints, shown only above a floor; remove `statsData`, hospital stats, `common.trustBadge`, `login.trust`, `register.trust` (growth plan D8). One source per number. | public visitor, every role on Login/Register | home, auth, common | Planned | `components/home/homeContent.ts:25-29`, `components/home/HospitalsSection.tsx:16-19`, `Login.tsx:122`, `Register.tsx:240`. |
| HP-011 | Testimonials: remove the six invented ones; show real quotes only with the person's written consent and their real role, collected through the existing reviews where possible (launch tracker I-TEST). | public visitor | home, reviews | Planned | `components/home/ClosingSections.tsx:16-33`. Owner decision HP-D2. |
| HP-012 | Remove claims the product cannot back: HIPAA-aligned, end-to-end encrypted, PHI, "30-day enterprise trial", "40% more affordable", "under 5 min wait", "available 24/7", "predict outbreaks before they happen", "blockchain", "global network". | public visitor | home | Planned | `home.heroBadge1-3`, `home.guarantees`, `home.ownerBenefits.0/4/5`, `home.compliance*`, `home.innovation*`; disease prediction stores entered scores (`backend/src/services/DiseasePredictionService.ts:32-38`), no model found. |
| HP-013 | Larger-farm tools described truthfully in one block (assistant chat that needs an AI key or falls back, device readings, carbon/methane estimate, maps and zones, report builder, workforce), each only if its switch is on. | farmer, veterinarian, admin | home, ai copilot, sustainability, geospatial | Planned | `backend/src/services/AiCopilotService.ts:6-9`; `AdminOptions.ts:45-47`. |
| HP-014 | One public read of the feature switches the home needs (grooming, practice, public pages, payments, nutrition, farm records, WhatsApp) so a signed-out visitor never sees a section for a module that is off; fails closed. | public visitor, admin | home, admin options | Planned | Only grooming has a public probe today (trace above). Owner decision HP-D4. |
| HP-015 | All home text in six locales (en, hi, kn, ml, ta, te) through `home.json`, language picker kept; no English left in other locales; long-word wrapping in every script. | public visitor | home, i18n | Planned | `frontend/src/i18n/localeParity.test.ts`, `frontend/src/guards/i18nKeysUsed.guard.test.ts`. |
| HP-016 | Phone-first: designed at 390 px first, no horizontal scroll, tap targets 44 px+, cards not tables, primary door visible without scrolling, works on a low-end Android over 3G. | public visitor | home, mobile-ui | Planned | `docs/modules/mobile-ui.md`. |
| HP-017 | Search basics on the home: unique title and description per language, canonical, `hreflang` for six languages, Open Graph and X card, prerendered HTML for the home (GR-04), robots.txt and sitemap listing the home and public pages. | public visitor, search engines, AI assistants | home, routing, Vercel | Planned | `frontend/index.html:7,21` one static title today; `docs/GROWTH_PLAN.md` GR-03..06, GR-04. |
| HP-018 | `Organization` + `WebSite` JSON-LD on the home from one brand record: name waytovet, legal name Treasure Mount, Chennai, Tamil Nadu, India, CIN U46101TN2025OPC176006, GSTIN 33AALCT5038P1ZS, contacttreasuremount@gmail.com, https://waytovet.com, logo, `sameAs` official profiles. | search engines, AI assistants | home, admin settings | Planned | GR-71/GR-72 in `docs/GROWTH_PLAN.md`; data from migration 163. Owner decision HP-D3. |
| HP-019 | Footer with the same company facts (legal name, city, CIN, GSTIN, contact e-mail, website), real policy links, grievance contact, official social profiles; read from the one brand record, never typed into the page. | public visitor | home, admin settings, legal | Planned | Replaces `ClosingSections.tsx:63-87` (dead anchors, "HIPAA-Aligned"). |
| HP-020 | Accessibility: landmarks (header, nav, main, footer), skip link, one `h1` and ordered headings, AA contrast, visible focus, keyboard menu and language picker, `prefers-reduced-motion`, emoji icons `aria-hidden` with text labels. | public visitor | home | Planned | |
| HP-021 | Performance: Home lazy-loaded so its CSS and code are not in every signed-in page; LCP under 2.5 s on 4G, CLS under 0.1; no scroll-driven state on every frame; no large images without size. | public visitor, every role | home, App routing | Planned | Eager import `App.tsx:25`; scroll handler `pages/Home.tsx:76-82`. |
| HP-022 | Home CSS scoped under the page root (`:where(.home-page)`) without changing the public marketplace, vet page, clinic page or network subscriptions screens that reuse `.hero-*` / `.cta-section`. | every role | home, marketplace, publicPages, admin | Planned | `pages/Home.css:690,703,715,728,1178`; readers listed in the trace. |
| HP-023 | One card corner radius token on the home and the shared cards (launch tracker V31). | public visitor | home, design system | Planned | `docs/DESIGN_SYSTEM.md`; `Home.css` uses 5-50px radii today. |
| HP-024 | Every door lands on Register with the right role chosen (pet owner, farmer, veterinarian, network, groomer); "Register hospital" splits into clinic (vet) and network. | public visitor | home, auth | Planned | `App.tsx:277`, `Register.tsx:44-60`. |
| HP-025 | Signed-in person opening `/` keeps going to their dashboard (PublicOnlyRoute); the logo inside the app still opens the dashboard; the public pages link back to the home. | every role | home, routing | Planned | `components/routing/RouteGuards.tsx:81-87`. |
| HP-026 | Browser journey for the home signed out, phone and desktop: one `h1`, no number that is not from an endpoint, every link opens a working page, grooming hidden when off, six languages switch; plus a guard that fails on digits-with-plus or star ratings typed into `home.json`. | public visitor | home, e2e, guards | Planned | Today only `frontend/e2e/auth.spec.ts:163-167` and `frontend/e2e/global-setup.ts:9` open `/`. |
| HP-027 | No health advice on the home; guides and articles are separate pages, vet-reviewed and dated, per the growth plan. | public visitor | home, content | Planned | `docs/GROWTH_PLAN.md` (no AI health text without a named vet's review). |
| HP-028 | Each advertised capability maps to a route and a switch in one content list (persona, benefit, route, switch), so the home never advertises a screen that is gone; checked by a test against `App.tsx`. | public visitor | home, routing | Planned | One source of truth for the home's claims. |
| HP-029 | `GET /health` exposes the total user count to anyone; it must not be used for social proof and should stop returning it publicly. | admin | backend ops | Planned | `backend/src/routes/marketplace.routes.ts:140-165`. Owner decision HP-D5. |
