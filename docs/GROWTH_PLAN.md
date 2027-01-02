# Organic growth plan: search, social, AI assistants (v2, 2026-12-29)

Goal (owner, 2026-12-10, restated 2026-12-29): people who need a vet, want to buy or sell an animal, or keep farm records should
**find waytovet on their own** - on Google and Bing, on Facebook, Instagram, YouTube and WhatsApp, and in the answers of
ChatGPT, Gemini, Copilot, Perplexity and Claude - **understand it in seconds**, and **keep coming back**. No paid agency, no paid
ads: growth comes from the product, real expert content and sharing.

Version 2 replaces the 2026-12-10 plan. Item IDs (GR-xx, HS-xx, Dx) are kept, because the master plan and the ledgers cite them;
new items are added, none are renumbered. Status: **plan; Phase 0 is ready to build on approval.** Each phase goes through
`feature-delivery` with its own rows in `docs/modules/growth-ledger.md` (created when the first phase is approved).

Who runs waytovet: **Treasure Mount**, Chennai, Tamil Nadu, India. CIN U46101TN2025OPC176006, GSTIN 33AALCT5038P1ZS,
contacttreasuremount@gmail.com, https://waytovet.com (owner, 2026-12-29; stored in the admin settings by migration 163).

---

## 0. Summary for the owner (one page)

1. **Today the public pages are invisible to most machines.** The site sends the same empty page with one title to everyone,
   and the page fills in only after JavaScript runs. WhatsApp, Facebook, Instagram, LinkedIn and X link previews, and most AI
   crawlers, do not run JavaScript. There is no `robots.txt`, no `sitemap.xml`, no structured data, no per-language addresses and no
   analytics. **Fix this first (Phase 0, about 2-3 weeks of build).** Nothing else works until it is done.
2. **Hosting must be awake and current before any promotion.** The website (UI) is on **Vercel** and the API on **Render**
   (owner, 2026-12-29). Vercel's free Hobby plan is for non-commercial use only, so a commercial site needs **Vercel Pro**. Every
   Render service in `render.yaml` is on the free plan, which sleeps after 15 minutes. `staging`, the branch Vercel builds, is 180
   commits behind `develop`. A sleeping or old site loses Google, link previews and first visitors.
3. **One name, everywhere.** Claim `waytovet` on every platform this month (§6), with the same logo, description, address and
   link. Search engines and AI assistants recognise a business that looks the same in many trusted places.
4. **Win with what we already have.** Public vet and clinic pages, the vet directory and the certificate check are already built.
   Next come free tools (vaccine schedule, milk-safe date, calving date, ration, fair price) and vet-reviewed guides in six
   languages. Very little good Tamil, Kannada, Malayalam or Telugu animal-health content exists online.
5. **AI assistants quote what search engines can read.** There is no separate trick. Google says AI Overviews and AI Mode have no
   extra requirement beyond normal indexing. ChatGPT search uses its own crawler (OAI-SearchBot) plus partner indexes, Copilot uses
   Bing, and Gemini uses Google Search. So: be indexed, be clear, be expert, be cited elsewhere.
6. **Sharing is our fastest channel.** Every listing, vet profile, certificate and tool result gets a WhatsApp-first share with a
   proper preview card.
7. **Measure from day one**: Search Console, Bing Webmaster Tools, cookie-free visitor counting, and an AI-answer check every month.
8. **Legal before promotion**: company details on the site and on papers (Companies Act s.12), an e-commerce grievance officer
   (Consumer Protection (E-Commerce) Rules 2020), privacy notice and consent ready for the DPDP Rules (core duties apply from
   13 May 2027), and the VCI advertising check for vet profiles.

Expected timing: sharing loops can show results in weeks; organic search usually needs **3 to 6 months** after Phase 0 to give
steady traffic; AI-assistant citations follow search visibility. Nothing here guarantees a ranking.

---

## 1. How discovery works on each surface

### 1.1 Search engines: Google and Bing (SEO)
They **crawl** (find the page), **index** (read and store it) and **rank** (choose the order). Ranking weighs:

| What they weigh | What it means for waytovet |
|---|---|
| **Relevance**: does the page answer the words searched, in the searcher's language and place? | A page per real question ("cow not eating after calving", "goat vet near Erode"), in Tamil when searched in Tamil. |
| **Quality and trust (E-E-A-T)**: experience, expertise, authority, trust. Animal health is "Your Money or Your Life", so the bar is high. | Content written or reviewed by a named, registered vet, with sources and a review date. Never mass-generated text. |
| **Usability**: fast, stable, works on phones (Core Web Vitals: LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1). A tie-breaker. | A cheap Android on 4G must load a public page quickly. |
| **Context**: location, language, past behaviour. | Pages per district and language, only where real vets or listings exist. |

Since March 2024 Google's helpful-content judgement applies **site-wide**: many thin pages pull down the good ones. Google's spam
rules punish **scaled content** (many pages made only to rank, by people or AI) and **doorway pages** (near-identical city pages).

Bing matters more than its share suggests: **Microsoft Copilot answers from Bing's index**, and ChatGPT search also draws on
search partners. Bing supports **IndexNow**, an instant "this page changed" ping, which suits listings that change daily.

### 1.2 AI assistants: ChatGPT, Gemini, Copilot, Perplexity, Claude (AEO/GEO)
- **Google AI Overviews / AI Mode / Gemini**: Google says there is no special requirement; a page must be indexed and eligible
  for a normal snippet. The `Google-Extended` robots.txt token controls only whether Gemini may *train on or ground answers in*
  our pages; it **does not affect Google Search** or AI Overviews.
- **ChatGPT**: `OAI-SearchBot` decides whether a site can appear in ChatGPT search answers (OpenAI says a robots.txt change takes
  about 24 hours). `GPTBot` is the training crawler and is a separate choice. `ChatGPT-User` fetches a page when a person asks;
  OpenAI says robots.txt may not apply to it.
- **Claude**: `Claude-SearchBot` (search index), `ClaudeBot` (training), `Claude-User` (fetch on request).
- **Perplexity**: `PerplexityBot` (search index), `Perplexity-User` (fetch on request).
- **Copilot**: Bing's index (`bingbot`).
- What gets quoted: a short direct answer near the top, then specific numbers (dose, days, schedule, price range), a named
  expert, sources, a "last reviewed" date, and the same facts confirmed on other trusted sites. The GEO study (Aggarwal et al.,
  KDD 2024) found that statistics, quotations and cited sources raised visibility in AI answers by up to 40% in a test; later
  2026 studies show platforms differ a lot, so we measure instead of guessing (§11).
- **`llms.txt`**: cheap to add, but no shown effect, and Google says it does not use it. Optional, low priority (GR-79).
- **Brand mentions** matter: assistants trust a business that independent sites (news, universities, government schemes, vet
  associations, farmer groups) mention by name. That is PR and partnerships (§8), not markup.

### 1.3 Social platforms: Facebook, Instagram, YouTube, WhatsApp, X, LinkedIn, ShareChat
Search answers people who are **looking**; social apps decide what to **show** people who are scrolling. Instagram's head
(2025) named the strongest signals: **watch time, likes and sends** (shares by message), and sends matter most for reaching new
people. **YouTube is also a search engine**, and Google shows its videos in results; for rural India it is the most important
social surface. **WhatsApp** is where Indian families and farmers actually pass things on. Social shares do not raise Google
rankings directly; they bring visitors, links and brand searches ("waytovet"), which search engines and assistants do notice.

### 1.4 Engagement: why people come back
- **Hook loop** (Nir Eyal): trigger → action → reward → investment.
- **Fogg behaviour model**: action happens when motivation, ability (ease) and a prompt meet; making the action easier is cheapest.
- **Personalisation**, **social proof** (real reviews, verified badges, real counts) and **network effects** (every seller who
  shares a listing brings buyers who later sell).

**Our ethical line:** use these loops only for things that help the animal and the owner (a vaccine is due, a buyer is
interested, a record is missing). No fake urgency, no endless feeds, no dark patterns, a daily cap on notifications, and an easy
way to stop them. Trust is our main asset in a health product.

---

## 2. Where waytovet stands today (verified in code, 2026-12-29)

| # | Finding | Evidence | Effect |
|---|---|---|---|
| G1 | Pure client-rendered app: every address returns the same HTML with **one title and one description**. Public pages set the title only from JavaScript. | `frontend/index.html`; `frontend/src/pages/public/publicShared.tsx:91`; `backend/src/app.ts:247-250` and `frontend/vercel.json` send `index.html` for every path | Link previews (WhatsApp, Facebook, Instagram, LinkedIn, X) and most AI crawlers see one generic page. Google must render JavaScript, which is slower and less reliable. |
| G2 | No `robots.txt`, no `sitemap.xml`. | `frontend/public/` has neither; no route serves them | Crawlers cannot find the public pages efficiently and get no rules. |
| G3 | Unknown addresses return **HTTP 200** with the app ("soft 404"). | `app.ts:247-250`, `vercel.json` catch-all | Google may index junk addresses; removed vets or listings never drop out. |
| G4 | **Done since v1:** public vet profile `/vet/:slug`, clinic page `/clinic/:slug`, vet directory `/vets`, certificate check `/verify/:number`, public batch `/b/:code`, network profile `/network/:id`. | `frontend/src/App.tsx:301-308`; OG-08 Done in `docs/modules/master-plan.md` | Real public content exists, but G1-G3 hide it. |
| G5 | A marketplace listing has **no address of its own**; it opens in a popup on `/browse-marketplace`. | `App.tsx:300`; no `/listing/` route | A listing cannot be indexed, bookmarked or shared as a page. |
| G6 | WhatsApp share exists only for animal handover and clinic receipts, not for listings, vet profiles or certificates. | `components/animals/AnimalHandover.tsx:96`, `components/clinicVisits/ReceiptView.tsx:65` | The most natural free distribution in India is unused for growth. |
| G7 | Language is chosen per browser; there is no address per language. | `frontend/src/i18n/index.ts` | Search engines see only English; the six-language work is invisible to search. |
| G8 | **No analytics.** | no gtag, Plausible, Umami, PostHog or Clarity in `frontend/src` or `index.html` | We cannot tell which channel, page or step works. |
| G9 | No structured data (JSON-LD), no Open Graph or X card tags, no `hreflang`, no canonical tags. | none in `backend/src`, `frontend/index.html` | No rich results, no preview cards, and search engines can't tell which language version is which. |
| G10 | ~~`index.html` printed raw script errors with file and line to every user.~~ **Fixed 2026-12-29** (bar removed; errors go to the console and the app's error screen). | `frontend/index.html` | Rule breach closed. |
| G12 | waytovet.com's UI is on **Vercel** (owner, 2026-12-29), and Vercel Hobby is for **non-commercial use only**. `/api`, `/uploads` and `/ws` are passed to Render. | `frontend/vercel.json`; Vercel fair-use guidelines | A SaaS with payments on Hobby breaks Vercel's terms: move to **Vercel Pro** before launch. |
| G13 | Every Render service in `render.yaml` is `plan: free`; a free service **sleeps after 15 minutes** and the first visit then waits about a minute. Scheduled jobs stop while it sleeps. | `render.yaml:20`, `:70`; Render free-tier docs | Google, previews and first visitors wait or time out; reminders are late. (Plan of `onlinedoctorconsultation` is not in the repo; owner to check.) |
| G14 | `staging` (served by `vercel.json`) is **180 commits behind `develop`** (last commit 2026-12-23); `demo` is 600 behind. | `git rev-list --count origin/staging..origin/develop` | The public site runs old code without the launch fixes. |
| G15 | Backend can run as **only one copy**: scheduled jobs on `setInterval` in every copy, no Socket.IO Redis adapter. | `backend/src/utils/scheduler.ts`; no `createAdapter` in `backend/src` | With two copies, reminders repeat and live chat or video breaks. |
| G16 | The company's details (Treasure Mount, CIN, GSTIN) are on the papers and invoices (migration 163) but **nowhere on the public site**; there is no About or Contact page and no grievance officer. | no such route in `App.tsx`; policies at `/policies/:docType` | Required for an e-commerce entity and a company (§9), and a basic trust signal for people and assistants. |
| G17 | The app is a PWA (`manifest.json`, `sw.js`) but **not in the Google Play Store**. | `frontend/public/manifest.json` | Play Store search is a major discovery channel in India. |

What already helps a lot: six languages; real master data (species, NBAGR breeds, vaccine protocols, withdrawal periods, the
nutrition engine, district prices from EN-04); public vet, clinic, directory and certificate pages; reviews; a phone-first UI;
SMS and notifications; and a backend that serves the app, so it can add page-specific tags without changing framework.

---

## 3. The growth model: every useful action leaves a public, shareable page

```
  search / AI answer / social post / WhatsApp forward / Play Store
            |
            v
  PUBLIC PAGE (listing, vet, clinic, guide, tool, certificate check) ---- share ----+
            |                                                                       |
            v                                                                       |
  uses it without signing up (reads the answer, runs the tool, sees the animal)     |
            |                                                                       |
            v                                                                       |
  signs up to save / book / contact  --->  habit loop (reminders, records, alerts)  |
            |                                                                       |
            v                                                                       |
  creates something public (listing, review, profile, certificate) -----------------+
```

Five engines: **be readable** (Phase 0), **be one recognisable brand** (Phase 0b), **be worth finding** (Phases 1-2), **be shared**
(Phase 3), **be worth returning to** (Phase 4). Speed (Phase 5) and measurement (Phase 6) run alongside.

---

## 4. Phase 0: Foundations, machine-readable site (size M, about 2-3 weeks; prerequisite for everything)

| ID | Work | Notes |
|---|---|---|
| GR-01 | **waytovet.com is the one public address**: HTTPS; `www` redirects to the bare domain; the Render and Vercel preview addresses send `noindex` and a canonical to waytovet.com | Stops duplicate sites in Google. |
| GR-02 | Verify **Google Search Console** and **Bing Webmaster Tools** (domain property via DNS), submit the sitemap; add **IndexNow** pings when a listing, vet or clinic page is published, changed or removed | Free. Bing feeds Copilot and helps ChatGPT search. |
| GR-03 | `robots.txt` (allow public pages, block `/api`, `/uploads`, signed-in screens) and `sitemap.xml` **generated from the database** (listings, vets, clinics, guides, tools, each language), with `lastmod` | Sitemap index split by type; cached; only pages that pass the "real content" rule.  **Built 2026-12-30** (HP-017, `SeoService.ts`): home, vets, Buy & Sell, certificate check, policies, vet and clinic pages; languages as `?lang=xx` alternates; per-type index split comes when the count needs it. |
| GR-04 | **Public pages arrive as full HTML** (decision record §5a): the backend (or a Vercel Function) fills in title, description, canonical, Open Graph and X card, `hreflang`, JSON-LD and the main text for each public page, then the normal app takes over. Cached at the edge. | Same HTML for people and bots (no bot-only rendering). The signed-in app is unchanged. |
| GR-05 | A real **404** (with the friendly "page not found" screen) for unknown public addresses, **410 Gone** for removed listings and vets | Ends soft 404s. |
| GR-06 | **Address per language**: `/ta/...`, `/hi/...`, `/kn/...`, `/ml/...`, `/te/...` for public pages, `hreflang` between them, `x-default` English; signed-in users keep their saved choice | Makes the six-language work visible to search. |
| GR-07 | Analytics (§4b): Search Console and Bing on day one; **cookie-free** visitor counting on public pages; in-app event counts only (no personal data) | D3. |
| GR-08 | ~~Remove the raw error overlay~~ **Done 2026-12-29.** | |
| GR-70 | **AI crawler policy in `robots.txt`** (D11): allow the search and answer crawlers (Googlebot, bingbot, OAI-SearchBot, ChatGPT-User, Claude-SearchBot, Claude-User, PerplexityBot, Perplexity-User, Applebot, DuckDuckBot); decide training crawlers separately (GPTBot, ClaudeBot, Google-Extended, Applebot-Extended, CCBot, meta-externalagent) | Recommendation: allow all on public pages. Being in training data helps the brand be known; nothing private is public. Signed-in screens are blocked for every bot. |
| GR-71 | **Structured data (JSON-LD)**, generated from real data only: `Organization` (waytovet, legal name Treasure Mount, logo, contact, `sameAs` to every official profile from §6) and `WebSite` on the home page; `VeterinaryCare` + `LocalBusiness` fields on clinic pages; `Person` (vet) with `worksFor` on vet pages; `BreadcrumbList` everywhere; `Article` with `author`/`reviewedBy`/`dateModified` on guides; `ItemList` on directories; `AggregateRating` only from real reviews | Validated in CI against Google's Rich Results rules (§10). |
| GR-72 | **Admin "Brand and listings" settings** (English-only admin screen): official profile links (Facebook, Instagram, YouTube, X, LinkedIn, WhatsApp Channel, ShareChat, Play Store), default share image, Search Console / Bing verification codes | One place; `sameAs`, footer icons and share cards all read it, so a new profile needs no code change. Keys go in `AdminOptions.ts` like other switches. |
| GR-73 | **Public About and Contact pages** in six languages: who runs waytovet (Treasure Mount, Chennai, CIN, GSTIN), contact e-mail, grievance officer (§9), how vets are verified, editorial policy for health content | Needed for the law (G16), and a top trust signal for people, Google's quality raters and AI assistants. Reads the same admin settings as the letterhead. |

**Done when:** Search Console and Bing show the public pages indexed with no errors; a vet, clinic or listing link shared on
WhatsApp and Facebook shows its own title, picture and description; a Tamil page is found by a Tamil search; Google's Rich Results
test passes for the home, vet, clinic and guide pages; analytics shows visits by channel.

## 4a. Hosting before promotion (Vercel UI + Render API now, Azure when the numbers say so)

Google, link previews and first-time visitors all judge the site in its **first second**. Being **awake, current and close to India**
matters now; scaling comes later.

**Hosting as it is (owner correction 2026-12-29):** the website (React UI) is served by **Vercel** at waytovet.com, built from the
branch set in the Vercel project; `frontend/vercel.json` passes `/api`, `/uploads` and `/ws` to the Render backend. The API and
Postgres stay on **Render** (paid plans, decision 2026-12-10). This supersedes the earlier note that the backend would serve the
website and Vercel would be dropped. Azure later, only on the Stage C triggers.

**Host-neutral rule (owner, 2026-12-29: "I don't want to redo everything once it's moved"):** nothing we build may depend on
which company hosts the site.
- Every public address, link, sitemap entry, canonical tag and social profile uses **waytovet.com**, never a host name. Moving host
  is then a DNS change: Google rankings, shared WhatsApp links and profile links keep working with no redirects, as long as page
  paths stay the same.
- The frontend already calls the API through the relative `/api/v1` (`frontend/src/services/api/core.ts:5`); keep it that way.
- Logic (page HTML, sitemap, structured data) lives in the **backend as plain code**. A host-specific piece (a Vercel Function,
  an Azure Function) is only a thin forwarder that can be replaced in an hour.
- Host names live in **settings, not code**. Today they are in `frontend/vercel.json` (3 rewrites to `onlinedoctorconsultation.onrender.com`),
  `RENDER_EXTERNAL_URL` in `backend/src/config/index.ts`, `backend/src/index.ts`, `EmailService.ts` and `FarmInvitationService.ts`
  (HS-07: one `APP_PUBLIC_URL`, **done 2026-12-30**), and the GitHub workflows' deploy hooks and uptime addresses (HS-09, **done 2026-12-30**: repository variables `DEV_API_URL` / `DEMO_API_URL`, hooks are secrets). Do HS-07 and HS-09 before the
  first move.
- Files stay on Cloudinary and the database is standard Postgres (`pg_dump`/`pg_restore`), so neither is tied to Render.

How the Phase 0 work fits Vercel:
- GR-04 public pages as full HTML: a **Vercel Function** (or Edge Middleware) answers the public paths (`/vet/*`, `/clinic/*`,
  `/listing/*`, `/verify/*`, `/breeds/*`, guides, tools, each language prefix). It reads the page data from a small public Render
  endpoint, fills the head tags, JSON-LD and main text into the built `index.html`, and is cached at Vercel's edge, so Render's
  speed does not reach Google. Static public pages are pre-rendered at build time.
- `robots.txt` is a static file in `frontend/public`; `sitemap.xml` is a rewrite in `vercel.json` to a cached sitemap endpoint.
- GR-05 real 404/410: the same function returns the status for public paths; the catch-all rewrite stays for signed-in screens.
- GR-01: `www` redirect and `noindex` on `*.vercel.app` preview addresses and on `*.onrender.com` are set in Vercel and in the backend.

**Stage A: before any promotion (small monthly cost)**
1. **Vercel Pro** for the waytovet.com project (G12).
2. Render backend on a **paid always-on instance** (no sleep, G13), region Singapore (closest to India), database in the same region;
   point `vercel.json`'s rewrites at that service.
3. Decide which branch Vercel and Render build for production (G14) and promote through the existing GitHub Actions workflow,
   never by hand.
4. Uptime check (free monitor) with an alert to the owner's phone; daily database backup kept off Render.
5. HS-07: one `APP_PUBLIC_URL` setting instead of `RENDER_EXTERNAL_URL`, so e-mail and invite links say waytovet.com. **Built 2026-12-30**: set `APP_PUBLIC_URL=https://waytovet.com` on the Render service behind waytovet.com (robots.txt and the sitemap also list pages only when this matches `brand.website`).

**Stage B: safe to run as several copies (needed for any autoscaling)**

| ID | Work | Why |
|---|---|---|
| HS-01 | Scheduled jobs run in one copy only (Postgres advisory lock per job, or a worker) | Reminders and charges would repeat (G15). |
| HS-02 | Socket.IO Redis adapter + sticky sessions | Chat and video signalling across copies. |
| HS-03 | Uploads only in object storage (Cloudinary today) | Local files vanish between copies. |
| HS-04 | Connection pooling (PgBouncer) and pool size per copy | Copies × pool can exceed the database limit. |
| HS-05 | Ready-only-after-start health check, graceful shutdown | Traffic goes only to ready copies. |
| HS-06 | Load test of the main journeys | Decide on numbers. |
| HS-08 | Keep `docker/Dockerfile.backend` building in CI | The move to Azure stays a configuration change. |
| HS-09 | Workflows read host and deploy hook from settings | Same. **Built 2026-12-30** (`vars.DEV_API_URL`, `vars.DEMO_API_URL`, hook secrets). |

**Stage C: move to Azure Central India** when, for 2+ weeks, API p95 exceeds 800 ms or CPU exceeds 70% at peak on the largest
affordable Render instance, the database nears its limits, or hospital customers ask for an SLA or data kept in India. Container
Apps (minimum 1 copy), PostgreSQL Flexible Server, Cache for Redis, Blob + Front Door (or keep Cloudinary), Application Insights.
Rehearse the database copy first; keep Render a week as the way back; check Microsoft for Startups credits.

## 4b. Analytics, in plain words

Analytics means **counting what visitors do**, so we know what works instead of guessing:

| Question | Example answer |
|---|---|
| How many came, and from where? | 1,200 this week: 600 Google, 400 WhatsApp, 80 YouTube, 50 ChatGPT, 70 typed the address. |
| What did they search before coming? | "cow vaccine schedule tamil nadu" brought 90 people. |
| Where do they give up? | 500 opened Register, 200 finished; most stopped at the phone step. |
| Which pages and tools work? | The milk-safe-date tool brought 30 sign-ups; the goat guide none. |
| Do they come back? | 35% of new farmers came back within 7 days. |

| Tool | What it tells you | Privacy |
|---|---|---|
| Google Search Console + Bing Webmaster Tools | Searches, appearances, clicks, indexing errors | No cookies, nothing added to pages. |
| **Umami or Plausible** (recommended; self-host Umami on the same server) or GA4 | Visitors, sources, pages, sign-up funnel, returns | Umami/Plausible use no cookies. GA4 needs a consent banner. |
| Microsoft Clarity (optional) | Heatmaps of where people tap | **Public pages only**, never on signed-in screens. |
| AI referrals | Visits from chatgpt.com, gemini.google.com, perplexity.ai, copilot.microsoft.com, claude.ai | Read from the referrer; no extra tool. |
| Link tags | `?utm_source=whatsapp&utm_medium=share&utm_campaign=listing` on every share link the app makes | Shows which loop works. |

Inside the app: count events only ("booking made", "listing published"), never names, phones or animal data.

---

## 5. Phase 1: Pages worth finding (size L)

Build only pages with **real, unique data** behind them.

| ID | Page | Contents | Structured data | Status |
|---|---|---|---|---|
| GR-10 | **Listing page** `/listing/<id>-<slug>` | photos, species, breed, age, district, price, seller rating; phone masked; sold or expired shown clearly; removed = 410 | `Product`/`Offer` where policy allows; `BreadcrumbList` | To build |
| GR-11 | **Vet profile** `/vet/<slug>` | qualification, verified registration, languages, species, districts, fees, rating, "Book" | `Person`, `worksFor`, real `AggregateRating` | **Built** (OG-08); needs GR-04 tags |
| GR-12 | **Clinic page** `/clinic/<slug>` | address, map, hours, services, vets, reviews | `VeterinaryCare` | **Built** (OG-08); needs GR-04 tags |
| GR-13 | **Directory pages** `/vets/<state>/<district>/<species>` and `/buy/<species>/<district>` | **only when at least N real vets or listings exist**, else no page | `ItemList` | `/vets` built; district addresses to build |
| GR-14 | **Certificate check** `/verify/<code>` | confirms a certificate is real without private details | none | **Built** for vet certificates; vaccination passport to build |
| GR-15 | **Breed pages** `/breeds/<species>/<breed>` from NBAGR master data: origin, traits, typical milk or weight, care notes, current listings and vets for it | `Article` + `ItemList` | New. Real, unique data we already hold; strong for "Kangayam bull", "Gir cow price" searches. |

Vet profiles are public by default (D2), factual only; read the VCI 1992 advertising clause before promotion (§9).
Privacy (H15): a public page shows only what its owner chose to publish. No medical records, no phone numbers, no farm
location below district.

## 5a. Next.js or not? (decision record, 2026-12-10, unchanged)

Search engines and preview bots need **public pages that arrive as complete HTML**. Next.js is one way, but the gain comes
from the HTML, not the framework. **Decision: keep Vite**, pre-render static public pages at build time, and fill dynamic public
pages (listing, vet, clinic, verify, breed, guide) on the server (GR-04). One codebase; the 100+ signed-in screens are untouched.
Revisit only if public content grows to many hundreds of frequently changing pages and Search Console shows rendering problems.

## 6. Phase 0b: One brand everywhere (size S, start this week; mostly owner work, no code)

Search engines and AI assistants build a picture of a business from **consistent facts in many trusted places** (Google's
Knowledge Graph, Bing's entity index). Same name, logo, one-line description, address, e-mail and link everywhere.

| ID | Platform | What to do | Why |
|---|---|---|---|
| GR-80 | **Handles** | Claim `waytovet` (or `waytovet.in` / `waytovetindia` if taken) on Facebook, Instagram, YouTube, X, LinkedIn (company page), Threads, WhatsApp Business + **WhatsApp Channel**, ShareChat/Moj, Pinterest; same logo and bio; bio link to waytovet.com | Stops impersonation; every profile becomes a `sameAs` link (GR-71). |
| GR-81 | **Google Business Profile** for waytovet (Treasure Mount, Chennai) as a service-area business | Knowledge panel, Maps, reviews of the company. Use only a real address that can be verified. |
| GR-82 | **Bing Places** and **Apple Business Connect** | Same data; Copilot and Siri/Apple Maps read them. |
| GR-83 | **Google Play** listing via a Trusted Web Activity (the existing PWA wrapped, about a day of work with Bubblewrap); later the App Store | Play Store search is a major discovery channel in India (G17); app reviews are social proof. Needs the Digital Asset Links file on waytovet.com. |
| GR-84 | **Startup and business directories**: Startup India (DPIIT recognition), Udyam, Crunchbase, LinkedIn, IndiaMART/JustDial (company listing only), agritech and veterinary directories | Trusted mentions of the same facts; DPIIT recognition also helps with government schemes and credits. |
| GR-85 | **Wikidata / Wikipedia**: only once independent news coverage exists (Wikipedia's notability rule); never write our own article | A strong knowledge-graph signal, but only when earned. |
| GR-86 | **Brand style kit**: logo files, colours, a one-line description in six languages, standard bio, the share-card template | Everything above uses the same kit. |

## 7. Phase 2: Answers people search for (expertise content, size L, ongoing)

| ID | Work | Why it wins |
|---|---|---|
| GR-20 | **Free public tools** (no login): vaccination schedule by species and state, withdrawal-period calculator (milk and meat safe date), calving/kidding due date, ration calculator, fair price check (EN-04 district medians), body-condition guide. "Save to my farm" → sign up. | Tools earn links, AI citations and repeat visits, and use engines **we already built**. Strongest magnet. |
| GR-21 | **Vet-reviewed guide library**: conditions by species (FMD, lumpy skin, mastitis, milk fever, parvo, tick fever...), vaccination, deworming, feeding, buying a healthy animal, government schemes (Pashu Kisan Credit Card, NADCP vaccination drives, livestock insurance) | Answers the questions farmers and pet owners actually ask. **2027-01-02: the guide library and the owner's blog are ONE content system, "Learn" (`docs/modules/blog-ledger.md`, BLG-002); no separate guide table.** |
| GR-22 | **Answer-first format**: question as heading; 40-60 word direct answer; a table of numbers; when to call a vet; sources (ICAR, DAHD, WOAH, state animal husbandry); "Reviewed by Dr ..., Reg. No ..., on <date>" | The format answer engines quote. |
| GR-23 | **Six languages, written for the reader**, each reviewed by a native-speaking vet; regional terms people actually type | Little competition in Tamil, Kannada, Malayalam, Telugu. |
| GR-24 | Every guide links to its tool, the vet directory and the marketplace; every vet profile links to the guides that vet reviewed | Trust flows and readers become users. |
| GR-25 | One-page guide for clinic owners: list the clinic on Google Business Profile with the waytovet booking link | How a clinic reaches "vet near me" map results. |
| GR-26 | **Editorial policy page** (part of GR-73): who writes, who reviews, how often, how to report an error | Shows E-E-A-T to people, raters and assistants. |
| GR-27 | **Original data reports** each quarter from anonymised platform data (district price trends, seasonal disease questions, vaccination coverage), with charts | News sites, researchers and assistants cite unique statistics; this earns real links (§8). |

Rule: **quality over count.** Start with about 30 strong pages for the top questions (from Search Console and vets' consultation
reasons), not 3,000 thin ones. No AI-written health text is published without a named vet's review.

## 7a. Phase 3: Sharing loops, WhatsApp first (size M)

| ID | Loop | Who shares, and why |
|---|---|---|
| GR-30 | "Share" on listings, vet profiles, clinic pages, tools and guides: WhatsApp first, then the phone's own share sheet (`navigator.share`), with a proper preview card (needs GR-04) | The seller wants buyers, the vet wants patients. Free distribution. |
| GR-31 | Vet's "book me" link + printable **QR poster** for the clinic wall and visiting card (in six languages) | Each poster becomes a sign-up point. |
| GR-32 | Vaccination passport / certificate share link with `/verify` | Seller proves health; buyer meets waytovet. |
| GR-33 | Consultation summary or prescription by SMS/WhatsApp with a link back | Brings people back. |
| GR-34 | Invite a farmer friend or team member (team invite exists) | D7: non-monetary reward only. |
| GR-35 | **Share images** made per listing, vet and guide (photo + name + district + logo) | Shared links with a picture get more taps. |

## 7b. Social channels (owner's team runs them; the app makes the content)

| ID | Work | Detail |
|---|---|---|
| GR-60 | Preview cards | Open Graph + X card from GR-04; one picture per page (GR-35). Read by WhatsApp, Facebook, Instagram link stickers, X, LinkedIn. |
| GR-61 | **"Share as post"** | On a listing: a square image or a 10-second slideshow (photos, breed, age, price, district, link) for Instagram, Facebook, WhatsApp Status and farmer groups. The seller posts; the app makes it one tap. |
| GR-62 | **Vet tip videos** | A vet records a 30-60 second tip in their language; captions and the vet's profile link added. Out as YouTube Shorts and Reels. Credits the vet (they share it too). |
| GR-63 | **waytovet's own channels** | Rhythm: 3 short videos a week, 1 longer YouTube explainer a fortnight (titles and descriptions written as the questions people search, with chapters and a waytovet.com link), district listing highlights, seasonal alerts (monsoon diseases, vaccination drives), WhatsApp Channel updates twice a week. |
| GR-64 | **Farmer communities** | Helpful presence in farmer Facebook groups and WhatsApp communities; answer questions, link the free tools. No spam. |
| GR-65 | Later: **auto-post** new listings to the Facebook page and Instagram through Meta's official API | Needs Meta app review; only after GR-61 shows engagement. |
| GR-66 | LinkedIn for **vets, clinics and hospital networks** (B2B): case studies, feature posts, founder posts | Brings clinics and networks, which bring their patients. |
| GR-67 | **Content calendar** in the admin "Growth" screen (§11): what goes out where, linked to the guide or tool it promotes | One plan, not ad-hoc posting. |

## 8. Phase 3b: Earned mentions and partnerships (PR without an agency)

| ID | Work | Why |
|---|---|---|
| GR-90 | **Veterinary colleges** (TANUVAS, KVAFSU, KVASU, SVVU, GADVASU...) and state animal husbandry departments: free tools for their students and extension workers; joint vaccination-awareness content | `.ac.in` / `.gov.in` mentions are the most trusted signal there is for health content. |
| GR-91 | **Dairy cooperatives and FPOs** (Aavin and other milk unions, farmer producer organisations): farm records and vet access for their members | Bulk real users; their sites and newsletters mention us. |
| GR-92 | **Vet associations** (IVA, state vet councils): verified-vet programme, CPD-style content | Vets bring their clients. |
| GR-93 | **Agri and startup press** (The Hindu BusinessLine agri, Krishi Jagran, Rural Voice, YourStory, Inc42), regional newspapers in six languages: pitch the quarterly data report (GR-27) and real farmer stories (with consent) | Independent coverage is what assistants and Wikipedia rely on. |
| GR-94 | Expert quote services (journalist requests) answered by our reviewing vets | Named-expert mentions. |
| GR-95 | Animal-welfare NGOs and shelters: free adoption listings and clinic pages | Goodwill, real links, pet-owner reach. |

Never buy links, swap links, or pay for reviews (§12).

## 8a. Phase 4: Reasons to come back (engagement, size M)

| ID | Hook stage | Work |
|---|---|---|
| GR-40 | Trigger | Reminders that matter: vaccine or deworming due, milk safe again, calving due, follow-up, listing interest. One tap to mark done. Daily cap; easy off switch. |
| GR-41 | Action | A **"Today" card** on each role's home: the 1-3 next things for this person. Shared component in the mobile layer. |
| GR-42 | Reward | New matching listings in my district; district price trend; "milk up 6% this month"; a vet answered. |
| GR-43 | Investment | Every record builds the animal's history and passport, which raises its sale value; show that. |
| GR-44 | Onboarding | Value before sign-up (tools, browsing); sign-up asks for the phone only; first useful result under 2 minutes. |
| GR-45 | Trust | Verified vet badge, real review counts, real platform numbers only; "Trusted by 3,000+" stays off until true (D8; part of the home-page redesign). |
| GR-46 | **Review requests** | After a completed consultation or sale, ask for a review on waytovet; separately invite happy clinics and users to review waytovet on Google Business Profile and the Play Store. Never reward reviews. |

## 9. Legal and trust before promotion (must be done before any public push)

| ID | Requirement | Source | Status / action |
|---|---|---|---|
| GR-100 | **Company details on letterheads, bills and "official publications"**: name, registered office address, CIN, telephone, e-mail and website | Companies Act 2013 s.12(3)(c); Registrars of Companies have fined companies for missing CIN or contacts | Papers and invoices carry Treasure Mount, CIN, GSTIN, e-mail and website (migration 163). **Still missing: the full registered office address and a telephone number**; the owner fills them in Admin > Prescription and Certificate settings. Also shown on About/Contact (GR-73). Confirm the exact registered name with the CA (an OPC's name normally ends "(OPC) Private Limited"). |
| GR-101 | **E-commerce disclosures**: legal name, address, contact details, a named **grievance officer** with contact, acknowledgement within 48 hours and resolution within one month; seller details on listings | Consumer Protection (E-Commerce) Rules 2020 (the marketplace and paid consultations make waytovet an e-commerce entity) | To build in GR-73; owner names the grievance officer (D12). |
| GR-102 | **Intermediary grievance mechanism** and terms for user content (listings, reviews) | IT (Intermediary Guidelines) Rules 2021 | Same grievance officer; report-content flow exists in marketplace moderation; publish it. |
| GR-103 | **Privacy notice and consent** in six languages; consent before cookies or analytics that need it; data-erasure path (built) | DPDP Act 2023 and DPDP Rules 2025 (notified November 2025; consent-manager rule from November 2026; core notice, consent, security and breach duties from 13 May 2027) | Cookie-free analytics avoids a banner; review the privacy policy with a lawyer before promotion. |
| GR-104 | **Vet advertising**: public vet profiles are factual (no "best vet", no discounts that solicit) | VCI Code of Ethics 1992 advertising clause (not yet read; scanned copy) | Lawyer or council read before promoting vet profiles (VPR-120). |
| GR-105 | **Health content disclaimer** and "see a vet" guidance on every guide and tool | E-E-A-T and duty of care | In the GR-22 template. |
| GR-106 | Placeholder legal texts (terms, wallet terms, doctor agreement) replaced with lawyer-approved text | `ensurePaymentModuleSchema.ts` seeds placeholders | Before taking real payments. |
| GR-107 | **Trademark** for "waytovet" (word + logo), classes 44 (veterinary services), 42 (SaaS), 35 (online marketplace) | Trade Marks Act 1999 | Protects the brand that all this growth builds; file before heavy promotion. |

## 10. Phase 5: Speed, quality and technical health (runs alongside, enforced by the harness)

- GR-50: public-page budgets on a mid-range Android over 4G: LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1, checked with Lighthouse in
  CI as a ratchet (a page that gets slower fails).
- GR-51: public pages load no signed-in code; images sized, WebP/AVIF, lazy below the fold; fonts don't block text.
- GR-52: the landing page says in one line who it is for and what to do next, with three entry points: *Find a vet*, *Buy or sell
  an animal*, *Keep farm records* (with the home-page redesign).
- GR-53: **SEO guard in CI**: every public route has a unique title and description in six languages, a canonical, `hreflang`,
  valid JSON-LD (schema check), an OG image, one `h1`, and is in the sitemap; signed-in routes are `noindex`. Same pattern as the
  other harness guards.
- GR-54: accessibility on public pages (headings, alt text, contrast) is already guarded; keep it, because assistants and screen
  readers read the same structure.
- GR-55: monitoring: uptime, server errors, Search Console coverage errors e-mailed weekly to the owner.

## 11. Phase 6: Measure and improve (monthly, ongoing)

- North-star metric: **weekly active households that did one useful action** (record, booking, listing, enquiry).
- Funnel: visit → tool or listing view → sign-up → first useful action → back within 7 days → back within 30 days.
- By channel: Google, Bing, AI assistants (by referrer), YouTube, Instagram, Facebook, WhatsApp (link tags), Play Store, direct.
- Monthly: Search Console queries where we appear but get few clicks → improve that page; questions with no page → new guide.
- **Monthly AI-answer check** (GR-74): ask ChatGPT, Gemini, Copilot, Perplexity and Claude the same 25 target questions in English
  and Tamil (then the other languages), e.g. "vet near Salem for goats", "cow vaccination schedule Tamil Nadu", "how many days
  before selling milk after oxytetracycline". Record whether waytovet is named or linked, and which page. Track the share over time.
- **Admin "Growth" screen** (English-only): traffic by channel, funnel, top pages, AI-check results, social posting calendar.

| KPI (targets are proposals for the owner) | Month 3 | Month 6 | Month 12 |
|---|---|---|---|
| Public pages indexed (Search Console) | 300 | 1,500 | 5,000 |
| Organic visits per month (Google + Bing) | 2,000 | 15,000 | 60,000 |
| AI-assistant referrals per month | 50 | 500 | 3,000 |
| Target questions where an assistant names waytovet | 2 of 25 | 6 of 25 | 12 of 25 |
| WhatsApp/social share visits per month | 1,000 | 8,000 | 30,000 |
| Verified vets with a public profile | 50 | 250 | 1,000 |
| Weekly active households | 300 | 2,000 | 10,000 |

## 12. What we will NOT do

- Buy links, exchange links, guest-post schemes, fake or rewarded reviews, bought followers.
- Mass-generate city, species or breed pages without real data (doorway and scaled-content spam can remove the whole site).
- Publish AI-written health advice without a named vet's review.
- Expect FAQ rich results: since August 2023 Google shows them only for well-known government and health sites.
- Show search engines different content from what people see (cloaking), or bot-only rendering.
- Dark patterns, fake urgency, fake counters, or spam in farmer groups.
- Treat `llms.txt` or any "AI SEO trick" as a substitute for real, readable, expert pages.

## 13. Cross-module trace (mandatory rule)

| Workstream | Modules and roles touched | What changes for them |
|---|---|---|
| GR-03/04/05/06/70/71 (tags, sitemap, robots, 404, languages, JSON-LD) | backend `app.ts`, routing (`docs/modules/routing.md`), i18n (6 locales), every public page | Public addresses get correct tags and status; signed-in screens unchanged and `noindex`. |
| GR-72 Brand settings | admin (English-only), footer, share cards, `Organization` JSON-LD | One admin place; no code change for a new profile. |
| GR-73 About / Contact / grievance | public pages, legal policies, admin settings (same keys as the letterhead, migration 163) | Company details shown once, read from settings. |
| GR-10 listing page | marketplace (seller, buyer, admin moderation) | Popup becomes an address; moderation removes it (410). |
| GR-11/12/13 vet and clinic pages | vet profile, vet hospitals, hospital network (**change-protected zone, owner approval needed**), reviews, booking | Tags and share only; data rules unchanged. |
| GR-14/32 verify | certificates, vaccination passport | Share action; public view without private data. |
| GR-15 breed pages | master data (species, NBAGR breeds), marketplace, vet directory | Read-only public view of master data. |
| GR-20 tools | nutrition engine, vaccine protocols, withdrawal service, EN-04 prices | Same engines on public input; nothing stored unless signed up. |
| GR-30/35/61 sharing | marketplace, vet profile, clinic, certificates, tools | One shared share component in the shared layer. |
| GR-40/41 Today card, reminders | notifications, SMS settings, every role's dashboard | One shared component in the mobile layer. |
| GR-83 Play Store | PWA manifest, service worker, `/.well-known/assetlinks.json` | Same web app inside a Play Store shell. |
| Analytics | every public page; privacy policy | Cookie-free counting; policy text updated in 6 languages. |

## 14. Roadmap

| When | Work | Who |
|---|---|---|
| **Week 1** | Stage A hosting (Vercel Pro, paid always-on Render API, production branch decided, waytovet.com on current code); claim all handles (GR-80); Google Business Profile, Bing Places (GR-81/82); Search Console + Bing verified (GR-02); registered office address + phone entered in Admin | Owner (accounts, payments), Claude (config) |
| **Weeks 1-3** | Phase 0 build: GR-01, 03, 04, 05, 06, 07, 70, 71, 72, 73, 53 | Claude, via `feature-delivery` |
| **Weeks 3-4** | Sharing: GR-30, 31, 35; Play Store TWA (GR-83); legal texts reviewed (GR-101..106) | Claude; owner + lawyer |
| **Month 2** | Listing pages (GR-10), district directories (GR-13), breed pages (GR-15), first 3 free tools (GR-20) | Claude |
| **Months 2-3** | First 30 guides in English + Tamil, vet-reviewed (GR-21..24, 26); YouTube + Instagram + WhatsApp Channel rhythm (GR-62, 63) | Owner's vets + content person; Claude builds the guide system |
| **Months 3-6** | Remaining languages; remaining tools; engagement (GR-40..46); partnerships and press (GR-90..95); first data report (GR-27); admin Growth screen | All |
| **Monthly from month 1** | Search Console review, AI-answer check (GR-74), KPI table, content calendar | Owner + Claude |
| **When numbers say so** | Stage B/C hosting (HS-01..09, Azure) | Claude |

Budget, besides people's time: Vercel Pro, Render paid instance and database, domain e-mail (a `@waytovet.com` address
looks more trustworthy than Gmail on the site and in stores), Google Play developer account (one-time fee), trademark filing
fees, a lawyer's review of the legal texts. Every tool in this plan otherwise has a free tier.

## 15. Owner decisions needed

| ID | Question | Recommendation |
|---|---|---|
| D1 | ~~Domain~~ **waytovet.com on Vercel (UI) + Render (API)** (2026-12-10, corrected 2026-12-29). Still open: production branch and Stage A paid plans | Vercel Pro + paid always-on Render in Singapore; production = the branch CI promotes after `develop` passes. |
| D2 | ~~Vet profiles public?~~ **Public by default, factual, off switch (2026-12-10).** | VCI clause read before promotion. |
| D3 | Analytics tool | Umami self-hosted (no cookies, no banner) + Search Console + Bing. |
| D4 | What a signed-out visitor sees on a listing | As on browse today; phone masked. |
| D5 | Who writes and reviews the guides, and how they are credited | Named reviewer on each page, linking to their vet profile. |
| D6 | Priority against the master plan | Start Phase 0 and 0b now (small, mostly fixes and setup); the rest after. |
| D7 | Referral reward | Non-monetary (extra or highlighted listing). |
| D8 | "Trusted by 3,000+" on Register | Real live count or remove (with the home-page redesign). |
| D9 | ~~Next.js?~~ Keep Vite + server-filled public pages. | |
| D10 | Who runs the social channels, which vets record the first tip videos | Start with YouTube + Instagram + WhatsApp Channel. |
| D11 | **AI crawlers**: allow training crawlers (GPTBot, ClaudeBot, Google-Extended...) as well as search crawlers? | Allow both on public pages; block every bot from signed-in screens. |
| D12 | **Grievance officer**: name and contact to publish | A named person at Treasure Mount with a dedicated e-mail. |
| D13 | **Registered office address and phone** for papers, invoices and the Contact page; exact registered company name | Enter in Admin; confirm with the CA. |
| D14 | **Domain e-mail** (e.g. contact@waytovet.com) instead of Gmail on public pages and stores | Yes, before the Play Store listing and Google Business Profile. |
| D15 | Play Store listing now (TWA) or later | Now; small effort, large channel. |
| D16 | Trademark filing for "waytovet" | File before heavy promotion. |

## 16. Sources

- Google Search Central, AI features and your website: https://developers.google.com/search/docs/appearance/ai-features
- Google, succeeding in AI search (2025-05): https://developers.google.com/search/blog/2025/05/succeeding-in-ai-search
- Google, JavaScript SEO and dynamic rendering: https://developers.google.com/search/docs/crawling-indexing/javascript/dynamic-rendering
- Google spam policies (scaled content, doorways): https://developers.google.com/search/docs/essentials/spam-policies
- Google, March 2024 core update: https://developers.google.com/search/blog/2024/03/core-update-spam-policies
- Google, HowTo and FAQ rich results changes (2023-08): https://developers.google.com/search/blog/2023/08/howto-faq-changes
- Google-Extended does not affect Search: https://www.seroundtable.com/google-extended-seo-36865.html
- OpenAI crawlers (OAI-SearchBot, GPTBot, ChatGPT-User): https://developers.openai.com/api/docs/bots ; robots.txt and ChatGPT-User: https://www.searchenginejournal.com/openai-says-robots-txt-may-not-apply-to-chatgpts-fetch-bot/585864/
- AI crawler overview (Claude-SearchBot, PerplexityBot): https://searchlab.nl/en/guides/ai-crawlers-robots-txt
- E-E-A-T overview: https://searchengineland.com/library/platforms/google/e-e-a-t
- Core Web Vitals: https://addyosmani.com/blog/core-web-vitals/
- GEO, Aggarwal et al. KDD 2024 (summary): https://arxiv.org/html/2509.08919v1 ; citation differences across AI platforms (2026): https://arxiv.org/html/2604.25707v2 ; https://arxiv.org/html/2610.15033v1
- llms.txt usage study: https://ahrefs.com/blog/llmstxt-study/ ; Google position: https://www.seroundtable.com/google-llms-txt-39607.html
- Instagram ranking: https://about.instagram.com/blog/announcements/instagram-ranking-explained ; 2025 signals: https://www.socialmediatoday.com/news/instagram-shares-algorithm-2025/738034/
- Hook model: https://amplitude.com/blog/the-hook-model
- Vercel Hobby (non-commercial): https://vercel.com/docs/plans/hobby ; Render free tier: https://render.com/docs/free
- Companies Act s.12(3)(c) letterhead contents: https://taxguru.in/company-law/contents-letter-head-companies-act-2013.html ; ROC penalty example: https://taxguru.in/company-law/company-letterhead-without-phone-email-website-roc-cuttack-penalises-true-infradevelop-inr-2-lakh.html
- DPDP Rules 2025 (PIB): https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/nov/doc20251117695301.pdf ; 18-month rollout: https://yourstory.com/2025/11/digital-personal-data-protection-dpdp-rules-2025-rollout-over-18-months
- VCI Code of Ethics 1992 (scanned): https://www.vci.dahd.gov.in/sites/default/files/IVPR/VCI-Code-of-Ethics-Regulations-1992%20%281%29.pdf
- Vernacular and voice in India: https://www.thinkwithgoogle.com/intl/en-apac/country/india/ok-google-how-is-voice-making-technology-more-accessible-in-india
