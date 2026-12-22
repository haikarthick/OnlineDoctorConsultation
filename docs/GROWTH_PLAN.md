# Organic growth plan: SEO, AEO, GEO, engagement (2026-12-10)

Goal (owner, 2026-12-10): people who need a vet, want to buy or sell an animal, or keep farm records should **find waytovet on
their own** (Google, AI assistants, WhatsApp forwards), **understand it in seconds**, and **keep coming back**. No paid agency,
no paid ads. Growth has to come from the product itself.

Status: **plan only, nothing built.** Each phase goes through `feature-delivery` with its own ledger rows
(`docs/modules/growth-ledger.md`, created when the owner approves a phase). Owner decisions needed are listed in §14.

---

## 1. How the big platforms actually do it (no secret algorithm)

There is no hidden trick to copy. Google, Facebook and Amazon all use the same few principles, and those principles are public.

### 1.1 Google Search (SEO)
Google works in three steps: **crawl** (find the page), **index** (read and store it), **rank** (choose the order for a search).
Ranking weighs four things:

| What Google weighs | What it means for waytovet |
|---|---|
| **Relevance**: does the page answer the words searched, in the searcher's language and place? | A page per real question ("cow not eating after calving", "vet near Erode for goats"), in Tamil when searched in Tamil. |
| **Quality and trust (E-E-A-T)**: experience, expertise, authority, trust. Animal health counts as "Your Money or Your Life" (YMYL), so the bar is high. | Content written or reviewed by a named, registered vet, with sources and a review date. Never mass-generated text. |
| **Usability**: fast, stable, works on phones (Core Web Vitals: LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1). It works as a tie-breaker, not a main factor. | A cheap Android on 4G must load a public page quickly. |
| **Context**: location, language, past behaviour. | Pages per district and language, but only where real vets or listings exist (see §8). |

Since March 2024 the "helpful content" judgement is part of Google's core ranking and applies **site-wide**: many thin pages pull
down the good ones. Google's spam rules now explicitly punish **scaled content** (many pages made to rank, whether written by
people or AI) and **doorway pages** (near-identical city pages that funnel to one page).

### 1.2 Answer engines (AEO) and generative engines (GEO): Google AI Overviews, ChatGPT, Gemini, Perplexity, Copilot
- Google says there is **no special requirement** for AI Overviews or AI Mode: a page must be indexed and eligible for a normal
  search snippet. So **SEO is the foundation of AEO/GEO**. A page Google cannot read cannot be quoted.
- AI search splits one question into many sub-searches ("query fan-out") and quotes the pages that answer a sub-question **clearly
  and specifically**.
- The original GEO study (Aggarwal et al., KDD 2024) found that adding **statistics, quotations and cited sources** raised a
  page's visibility in AI answers by up to 40% in a controlled test. Later work (2026 preprints) finds that platforms cite very
  differently, and that turning every page into Q&A is weaker than people claim.
- `llms.txt` is cheap to add but has **no shown effect**: Google says it is not used for Search, and crawler logs show most
  files are never read. It is optional and not a priority.

What answer engines quote: a short direct answer near the top, followed by specific numbers (dose, days, schedule, price
range), a named expert, sources, and a "last reviewed" date.

### 1.3 Engagement (how Facebook and Amazon keep people coming back)
- **Hook loop** (Nir Eyal): *trigger → action → reward → investment*. A notification (trigger) leads to an easy tap (action),
  which shows something new and useful (variable reward). The person adds data (investment), which makes the next trigger
  more relevant.
- **Fogg behaviour model**: an action happens when **motivation**, **ability** (how easy it is) and a **prompt** meet at the
  same moment. Making the action easier is usually cheaper than raising motivation.
- **Personalisation**: the home screen shows what matters to *this* person now (Amazon "for you", Facebook feed).
- **Social proof and trust**: reviews, ratings, verified badges, real counts.
- **Network effects and sharing**: every seller who shares a listing brings in buyers, who later become sellers.

**Our ethical line:** use these loops only for things that help the animal and the owner (a vaccine is due, a buyer is
interested, a record is missing). No fake urgency, no endless feeds, no dark patterns, a cap on notification frequency, and an
easy way to stop them. Using these loops to manipulate people breaks trust, and trust is our main asset in a health product.

---

## 2. Where waytovet stands today (verified in code, 2026-12-10)

| # | Finding | Evidence | Effect |
|---|---|---|---|
| G1 | Pure client-rendered app: every address returns the same HTML with **one title and one description**. | `frontend/index.html` (single `<title>`, single meta description); `backend/src/app.ts:225-228` sends `index.html` for every non-API path | Google must run JavaScript to see anything. WhatsApp, Facebook and LinkedIn link previews **do not run JavaScript**, so every shared link shows the same generic card. |
| G2 | No `robots.txt` and no `sitemap.xml`. A request for either gets a JSON "Route not found" 404. | `frontend/public/` has neither; `app.ts:221` treats `.txt`/`.xml` as assets | Google cannot find the public pages efficiently. |
| G3 | Unknown addresses return **HTTP 200** with the app ("soft 404"). | `app.ts:227` | Google may index junk addresses. |
| G4 | Few public pages: `/`, `/browse-marketplace`, `/policies/:docType`, `/b/:code`, `/network/:id`. Vet profiles, clinic profiles and Find a Vet all need login. | `frontend/src/App.tsx:263-291` (public), `:307`, `:315`, `:353` (behind login); API `backend/src/routes/catalog-and-roles.routes.ts:35-41` (`authMiddleware`) | Nothing about vets or clinics can be found from search. This is the biggest gap. |
| G5 | A marketplace listing has **no address of its own**. It opens in a popup on the browse page. | `frontend/src/pages/PublicMarketplace.tsx:119` | A listing cannot be indexed, bookmarked or shared. |
| G6 | WhatsApp is used only to **message the seller**, not to share a listing with others. | `frontend/src/components/marketplace/ListingDetail.tsx:51`, `:144` | We miss the most natural free distribution in India. |
| G7 | The language is chosen per browser (saved choice, then phone language). There is no address per language. | `frontend/src/i18n/index.ts:63` | Search engines only ever see English. The Tamil, Hindi, Kannada, Malayalam and Telugu work is invisible to search. |
| G8 | **No analytics** of any kind. | no gtag, Plausible, Umami, PostHog or similar in `frontend/src` or `index.html` | We cannot tell which channel, page or step works. |
| G9 | Domain is **waytovet.com** (owner, 2026-12-10). The frontend is on **Vercel's free Hobby plan**, built from the `staging` branch; `/api`, `/uploads` and `/ws` are passed to `onlinedoctorconsultation.onrender.com`. | `frontend/vercel.json` | See §4a for hosting risks. |
| G12 | Vercel Hobby is for **non-commercial personal use only**; commercial use needs Pro. | Vercel fair use guidelines | A SaaS with payments on Hobby breaks Vercel's terms; the account could be stopped. |
| G13 | Every Render service in `render.yaml` is `plan: free`. A free Render service **sleeps after 15 minutes** with no traffic, and the first visit then waits about a minute. | `render.yaml:17`, `:26`, `:76`; Render free-tier docs | First visitors, Google and link previews wait or time out. The scheduler's timers (reminders, expiry checks) do not run while it sleeps. (Which plan the `onlinedoctorconsultation` service is on is not in the repo; owner to check.) |
| G14 | `staging` is **52 commits behind `develop`** (last commit 2026-11-28). | `git rev-list origin/staging..origin/develop` | The public site runs old code without recent fixes and translations. |
| G15 | The backend can run as **only one copy**: 14 scheduled jobs run on `setInterval` in every copy with no single-runner lock, and Socket.IO has no Redis adapter. | `backend/src/utils/scheduler.ts:39-69`; no `createAdapter` in `backend/src` | With two copies (autoscaling), SMS reminders go out twice, auctions close twice, and live chat or video signalling breaks between copies. |
| G10 | **Rule breach found:** `index.html` prints the raw error message with file and line number to every user. | `frontend/index.html` (`#error-overlay`, `window.onerror`) | Breaks the "users never see error codes" rule. Fix in Phase 0. |
| G11 | No public "verify this certificate" page. Only batch traceability is public. | only `/public/batches/:code` (`network-permissions-and-workflow.routes.ts:234`) | Buyers cannot check a vet certificate. We miss both trust and incoming links. |

What we already have that helps a lot: six languages, real master data (species, NBAGR breeds, vaccine protocols, withdrawal
periods, nutrition engine, district prices from EN-04), a public marketplace, reviews, a phone-first UI, SMS and notifications,
and a server that serves the app (so it can add page-specific tags without a framework change).

---

## 3. The growth model: every useful action leaves a public, shareable page

```
  search / AI answer / WhatsApp forward
            |
            v
  PUBLIC PAGE (listing, vet, clinic, guide, tool, certificate check) ---- share ----+
            |                                                                       |
            v                                                                       |
  uses it without signing up (reads the answer, runs the calculator, sees the animal)
            |                                                                       |
            v                                                                       |
  signs up to save / book / contact  --->  habit loop (reminders, records, alerts)  |
            |                                                                       |
            v                                                                       |
  creates something public (listing, review, profile, certificate) -----------------+
```

There are four engines, each a phase below: **be readable** (Phase 0), **be worth finding** (Phases 1-2), **be shared** (Phase 3),
and **be worth returning to** (Phase 4). Phase 5 (speed) and Phase 6 (measurement) run alongside.

---

## 4. Phase 0: Foundations (size M, prerequisite for everything)

| ID | Work | Notes |
|---|---|---|
| GR-01 | waytovet.com is the one public address: HTTPS, `www` redirects to the bare domain (or the reverse, one choice), the Render and Vercel preview addresses carry `noindex` so Google does not see duplicates | D1 decided: waytovet.com. |
| GR-02 | Google Search Console + Bing Webmaster Tools verified, sitemap submitted | Free. Bing also powers Copilot. |
| GR-03 | `robots.txt` (allow public pages, block `/api`, signed-in screens) and `sitemap.xml` **generated from the database** (listings, vets, clinics, guides, languages) | `robots.txt` as a static file in `frontend/public`; the sitemap from a cached Vercel Function (or a backend endpoint) rewritten to `/sitemap.xml`. |
| GR-04 | **Public pages arrive as full HTML** (see §5a): static public pages (home, tools, guides, policies) are pre-rendered at build time; dynamic public pages (listing, vet, clinic, verify) come from a Vercel Function that fills in title, description, canonical, Open Graph/Twitter card, `hreflang`, JSON-LD and the main text, then the normal app takes over. Cached at Vercel's edge so Render's speed does not matter to Google. | Same HTML for people and bots (no bot-only rendering, which Google deprecated). The signed-in app is unchanged. |
| GR-05 | A real 404 status (with the friendly "page not found" screen) for unknown public addresses and for removed listings or vets (410 Gone) | Ends the soft-404 problem. |
| GR-06 | Address per language: `/ta/...`, `/hi/...`, etc. for public pages, plus `hreflang`; the saved choice still wins for signed-in users | Makes the six-language work visible to search. |
| GR-07 | Analytics (explained in §4b): Search Console + Bing on day one; a visitor-counting tool on public pages; event counts (not personal data) inside the app | Owner decision D3. |
| GR-08 | Remove the raw error overlay from `index.html` (G10); errors go to the log, the user sees the friendly screen | Rule fix; do it first. |

**Done when:** Search Console shows the public pages indexed; a link shared on WhatsApp shows the right title, picture and
description; a Tamil page is found by a Tamil search; the funnel shows in analytics.

## 4a. Hosting and scaling plan (Vercel + Render now, Azure when the numbers say so)

The point: Google, link previews and first-time visitors all judge the site in its **first second**. A sleeping server loses
them. Scaling is a later problem; being **awake, current and in-country** is the problem now.

**Owner decision 2026-12-10: initial production on Render paid plans (web service + Postgres); the backend serves the
website, so Vercel is dropped. Azure later, only on the Stage C triggers.**

Keep the move to Azure a configuration change, not a rewrite:
- HS-07: replace `RENDER_EXTERNAL_URL` with one `APP_PUBLIC_URL` setting (`backend/src/config/index.ts:68`, `:101`, `:117`,
  `backend/src/index.ts:32`, `services/EmailService.ts:23`, `services/FarmInvitationService.ts:35`). Without it, links in emails
  and invites point at localhost on any host other than Render.
- HS-08: keep `docker/Dockerfile.backend` building and starting the same way as `render-build.sh`/`render-start.sh` (migrations
  included), and build it in CI so it stays current.
- HS-09: GitHub workflows (`ci-cd.yml`, `setup-demo-env.yml`, `uptime-monitor.yml`) read the host address and deploy hook from
  settings, not hard-coded Render names.
- Move day (Stage C): create Azure resources in Central India; restore a test copy of the database (`pg_dump`/`pg_restore`)
  and run the journeys against it; lower the DNS cache time a day ahead; take a short maintenance window for the final database
  copy; switch waytovet.com; keep Render running for a week as the way back. Files stay on Cloudinary, so nothing moves there.

**Stage A: before any promotion (small monthly cost, no code change)**
1. Vercel **Pro** for waytovet.com (Hobby is non-commercial only, G12).
2. Render backend on a **paid always-on instance** (no sleep, G13), region **Singapore** (Render's closest to India), and the
   database in the same region.
3. Decide which branch is production. Today `staging` serves the public site but is 52 commits behind (G14). Promote through
   the existing GitHub Actions workflow, never by hand.
4. Uptime check (free tier of any uptime monitor) plus a status alert to the owner's phone.

**Stage B: make the backend safe to run as several copies (code work; needed for Azure or any autoscaling)**

| ID | Work | Why |
|---|---|---|
| HS-01 | Scheduled jobs run in **one copy only**: a Postgres advisory lock per job, or a separate worker process | Otherwise reminders and charges repeat with two copies (G15). |
| HS-02 | Socket.IO **Redis adapter** + sticky sessions | Live chat and video signalling work across copies. |
| HS-03 | Uploads only in object storage (Cloudinary today, `STORAGE_DRIVER`; Azure Blob later), never local disk | Copies come and go; local files vanish. |
| HS-04 | Database connection pooling (PgBouncer or the provider's pooler) and pool size per copy | Many copies × pool size can exceed the database's connection limit. |
| HS-05 | Health endpoint that reports ready only after start-up, plus graceful shutdown | The scaler sends traffic only to ready copies. |
| HS-06 | Load test of the main journeys (book, list, search) to know the real limit of one copy | Move on numbers, not guesses. |

**Stage C: move to Azure when any trigger holds for 2+ weeks**
- API p95 response time over 800 ms, or CPU over 70% at daily peak on the largest affordable Render instance.
- Database near its connection or storage limit.
- Hospital or enterprise customers ask for an uptime SLA or data kept in India.

| Part | Azure service | Note |
|---|---|---|
| Backend | **Azure Container Apps** (scales on HTTP load and CPU; minimum 1 copy so it never sleeps) or App Service with autoscale | Region **Central India** (Pune). The same Docker image runs locally and in CI. |
| Database | Azure Database for PostgreSQL Flexible Server, with its built-in PgBouncer | `gen_random_uuid()` and migrations work unchanged. |
| Redis | Azure Cache for Redis | Socket.IO adapter (HS-02) and caching. |
| Files | Azure Blob Storage + Azure Front Door CDN | Or keep Cloudinary. |
| Frontend | Keep Vercel Pro, or Azure Static Web Apps | Either works; Vercel Functions from GR-04 would move to Azure Functions if the frontend moves. |
| Monitoring | Application Insights | Response times and errors, so Stage C triggers are measured. |

Before moving, check Microsoft for Startups credits (terms change; check the current offer). Move order: database copy and
cut-over rehearsal on a Saturday night, then backend, then files. Each step has a tested way back.

## 4b. Analytics, in plain words

Analytics means **counting what visitors do**, so we know what works instead of guessing. It answers questions like these:

| Question | Example answer |
|---|---|
| How many people came, and from where? | 1,200 this week: 600 from Google, 400 from WhatsApp links, 50 from ChatGPT, 150 typed the address. |
| What did they search on Google before they came? | "cow vaccine schedule tamil nadu" brought 90 people. |
| Where do they give up? | 500 opened Register, 200 finished it; most stopped at the phone-number step. |
| Which pages and tools work? | The milk-safe-date tool brought 30 sign-ups; the goat guide brought none. |
| Do they come back? | 35% of new farmers came back within 7 days. |

Tools (all free):

| Tool | What it tells you | Privacy |
|---|---|---|
| **Google Search Console** (+ Bing Webmaster Tools) | What people searched, how often we appeared, how often they clicked, and indexing errors. Adds nothing to our pages. | No cookies, no consent needed. |
| **Visitor counter**: Google Analytics 4, or Umami/Plausible (privacy-friendly, can be self-hosted) | Visitors, sources, pages, sign-up funnel, returning visitors. | GA4 uses cookies, so it needs a consent banner (India's DPDP Act 2023). Umami/Plausible use no cookies. |
| **Microsoft Clarity** (optional) | Heatmaps and recordings of where people tap and get stuck. | **Public pages only.** Never on signed-in screens, which show animal records and phone numbers. |

Recommendation: Search Console + Bing now; Umami (or GA4 with a banner) on public pages; inside the app, count events only
(for example "booking made", "listing published"), never names, phones or animal data.

## 5. Phase 1: Pages worth finding (size L)

Build only pages with **real, unique data behind them**.

| ID | Page | What it contains | Structured data |
|---|---|---|---|
| GR-10 | **Listing page** `/listing/<id>-<slug>` | photos, species, breed, age, district, price, seller rating; phone stays masked (marketplace rule); clearly shown sold or expired state | `Offer`-style data where policy allows; `BreadcrumbList` |
| GR-11 | **Vet public profile** `/vet/<slug>` (vet opts in, D2) | qualification, **registration number verified**, languages, species treated, districts, fees, rating and reviews, "Book" button | `Person` with `jobTitle` and `worksFor` (clinic); `AggregateRating` only from real reviews |
| GR-12 | **Clinic/hospital page** `/clinic/<slug>` (extends `/network/:id`) | address, map, hours, services, vets, reviews | `VeterinaryCare` (schema.org) |
| GR-13 | **Directory pages** `/vets/<state>/<district>/<species>` and `/buy/<species>/<district>` | **only when at least N real vets or listings exist** (rule like EN-04's "≥ 3 farms"); otherwise no page | `ItemList` |
| GR-14 | **Certificate check** `/verify/<code>` (G11) | confirms a vet certificate or vaccination passport is real, without private details. **Vet certificates built 2026-12-22** (`/verify/<number>?c=<check code>`, migration 136, `backend/src/services/CertificateCheckService.ts`, QR on the print); the vaccination passport check is not built yet | none needed |

**Vet profiles (D2, owner 2026-12-10): public**, as free advertising for the vet. Every vet profile is public by default with
professional details only (name, qualification, verified registration number, languages, species, districts, fees, rating). The
vet sees a preview of the public page and can switch it off in Settings. Personal phone and email are never shown. **Check
first:** the Veterinary Council of India's 1992 code of ethics has a section on advertising and solicitation of clients. The
published copies are scanned images, so the clause could not be read for this plan. Read it (or ask the council) before
launch, and keep the profile factual: no "best vet" claims and no discounts that solicit clients.

Privacy (H15 spirit): a public page shows only what its owner chose to publish. No animal medical records, no phone numbers,
and no farm location below district level. Every public endpoint names its rule in the route, like `requireAnimal`.

## 5a. Next.js or not? (decision record, 2026-12-10)

The suggestion is half right. Search engines need **public pages that arrive as complete HTML**, not an empty page that fills
in after JavaScript runs. Next.js is one popular way to get that, and Vercel (its maker) hosts it well. But the gain comes from
the HTML, not from the framework name.

| Option | Effort and risk | SEO result |
|---|---|---|
| Rewrite the whole app in Next.js | Very high: 100+ signed-in screens, global CSS rules, six-locale loading, the harness and guards all reworked | Same SEO gain as below; signed-in screens gain nothing, because Google never sees them. |
| Separate Next.js "public site" next to the Vite app | Medium. Two front-ends to keep in step: design, translations and components duplicated, which breaks the "one place per fact" rule | Good. |
| **Keep Vite; pre-render static public pages at build time; a Vercel Function returns full HTML for listing, vet and clinic pages** (GR-04) | Low to medium. One codebase; signed-in app untouched | Good: Google, WhatsApp, Facebook and X all get full HTML and preview cards. |

**Decision (recommended):** option 3 now. Revisit a Next.js public section only if public content grows to many hundreds of
pages with frequent updates, and judge it then by Search Console numbers, not by fashion. The home page is pre-rendered in
every language, so it reaches search engines as the suggestion intends.

## 6. Phase 2: Answers people search for (AEO/GEO and E-E-A-T, size L, ongoing)

| ID | Work | Why it wins |
|---|---|---|
| GR-20 | **Free public tools** (no login): vaccination schedule by species and state, withdrawal-period calculator (milk and meat safe date), calving/kidding due date, ration calculator, fair price check (EN-04 district medians). Result offers "Save to my farm" → sign up. | Tools earn links, AI citations and repeat visits, and they use engines we **already built**. This is the strongest acquisition magnet. |
| GR-21 | **Vet-reviewed guide library**: diseases and conditions by species (FMD, lumpy skin, mastitis, milk fever, parvo, tick fever, ...), vaccination, deworming, feeding, buying a healthy animal | Answers the questions farmers and pet owners ask. |
| GR-22 | **Answer-first page format**: question as heading, 40-60 word direct answer, then a table of numbers, when to call a vet, sources (ICAR, DAHD, WOAH, state animal husbandry), "Reviewed by Dr ..., Reg. No ..., on <date>" | This is the format answer engines quote. |
| GR-23 | **Six languages, written for the reader** (not machine-only), each reviewed by a native-speaking vet | Very little good Tamil, Kannada, Malayalam or Telugu veterinary content exists online, so there is less competition. |
| GR-24 | Every guide links to the matching tool, the "Find a vet" directory and the marketplace; every vet profile links to guides that vet reviewed | Internal links pass trust and help people move from reading to acting. |
| GR-25 | Clinic owners get a one-page guide: list the clinic on Google Business Profile and add the waytovet booking link | This is how a clinic appears in the "near me" map results. The clinic owns its listing; we only help. |

Rule: **quality over count.** Start with about 30 strong pages for the top questions (from Search Console and from vets'
consultation reasons), not 3,000 thin ones. No AI-generated health text is published without a vet's review.

## 7. Phase 3: Sharing loops, WhatsApp first (size M)

| ID | Loop | Who shares, and why they want to |
|---|---|---|
| GR-30 | "Share listing" on WhatsApp/Facebook with a proper preview card (needs GR-04) | The seller wants buyers. This is free distribution. |
| GR-31 | Vet's "my profile / book me" link + printable **QR poster** for the clinic wall and visiting card | The vet wants patients; each poster becomes a sign-up point. |
| GR-32 | Vaccination passport / certificate share link with a `/verify` page (GR-14) | The seller proves the animal is healthy, and the buyer sees waytovet. |
| GR-33 | Consultation summary or prescription by SMS/WhatsApp with a link back to the record | Brings the person back and shows them the app. |
| GR-34 | Invite a farmer friend or farm team member (team invite already exists) | Owner decision D7 on any reward (no money for live animals; possibly a free extra listing or priority support). |
| GR-35 | Open Graph images generated per listing, vet and guide (photo + name + district + logo) | Shared links get more taps when they have a picture. |

## 7a. Instagram, Facebook, YouTube, X: a different game from Google

Google answers people who are **searching**. Social apps decide what to **put in front of** people who are scrolling. Instagram's
head (Mosseri, 2025) named the three strongest signals: **watch time, likes, and sends** (shares by message). Sends matter most
for reaching people who don't follow you yet. Each surface (feed, Reels, Stories, Explore) has its own ranking. A post that
people watch to the end and forward to a friend travels; a link post that nobody watches does not.

What this means for us, without an agency:

| ID | Work | Detail |
|---|---|---|
| GR-60 | **Preview cards** | The same Open Graph tags (GR-04) plus X/Twitter card tags; one picture per listing, vet and guide (GR-35). Facebook, Instagram link stickers, X, LinkedIn and WhatsApp all read them. |
| GR-61 | **Ready-to-post content made by the app** | "Share as post" on a listing creates a square image or a 10-second slideshow (photos, breed, age, price, district, waytovet.com link) to put on Instagram, Facebook, WhatsApp Status or Facebook groups. The seller does the posting; the app just makes it a one-tap job. |
| GR-62 | **Vet tip cards and short videos** | A vet records a 30-60 second tip in their language (when to deworm, signs of milk fever). The app adds captions and the vet's profile link. These go out as YouTube Shorts, Instagram and Facebook Reels. **YouTube matters most for rural India**: it is a search engine too, and Google shows its videos in results. |
| GR-63 | **waytovet's own channels** | One Instagram, Facebook page, YouTube channel and WhatsApp Channel, with the same name and logo. A steady rhythm: 3 short videos a week (from GR-62), new-listing highlights per district, seasonal alerts (monsoon diseases, vaccination drives). |
| GR-64 | **Farmer communities** | Active, helpful presence in farmer Facebook groups and WhatsApp communities: answer questions and link to the free tools. No spam posting. |
| GR-65 | Later: **auto-post** new listings to waytovet's Facebook page and Instagram via Meta's official API | Needs Meta app review; do this only after GR-61 shows that people engage. |
| GR-66 | X and LinkedIn: low priority for farmers; LinkedIn is useful for reaching **vets, clinics and hospital networks** (B2B) | A post per new feature or partner clinic. |

Social shares do not raise Google rankings directly. They bring visitors and links, and some of those visitors become users
who search for "waytovet" later, which Google does notice. Measure with link tags (`?utm_source=instagram` and similar), which
the analytics in §4b shows.

## 8. Phase 4: Reasons to come back (engagement, size M)

| ID | Hook stage | Work in waytovet |
|---|---|---|
| GR-40 | Trigger | Reminders that matter: vaccine or deworming due, withdrawal ends (milk safe again), calving due, follow-up visit, listing got interest. One tap to mark done. Frequency cap per day; easy off switch. |
| GR-41 | Action | A **"Today" card** on each role's home screen: the 1-3 next things for *this* person (farmer: tasks; vet: queue; seller: enquiries). Tap, not type (`mobile-farmer-ux`). |
| GR-42 | Reward (useful novelty) | New matching listings in my district; district price trend; "your herd's milk is up 6% this month"; a vet answered. |
| GR-43 | Investment | Every record adds to the animal's history and passport, which raises its sale value. Show that value ("complete passport, buyers trust it"). |
| GR-44 | Onboarding | Value before sign-up (tools, browsing); sign-up asks for the minimum (phone); time to first useful result under 2 minutes; profile completed over time, not upfront. |
| GR-45 | Trust | Verified vet badge, real review counts, real platform numbers only. The "Trusted by 3,000+" line on Register stays until the owner confirms it (D8). |

## 9. Phase 5: Speed and ease (runs alongside)

- GR-50: budgets for public pages on a mid-range Android over 4G: LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1. Add a Lighthouse check
  to the harness (H-rule) so a page that gets slower fails CI, the same way other ratchets work.
- GR-51: the landing page loads no signed-in code; images are sized and in WebP/AVIF; fonts don't block text.
- GR-52: the landing page says in one line who it is for and what to do next, in the visitor's language, with three entry
  points: *Find a vet*, *Buy or sell an animal*, *Keep farm records*.

## 10. Phase 6: Measure and improve (monthly, ongoing)

- North-star metric (proposal): **weekly active households that did one useful action** (record, booking, listing, enquiry).
- Funnel: visit → tool or listing view → sign-up → first useful action → back within 7 days → back within 30 days.
- By channel: Google, AI assistants (referrers such as chatgpt.com, perplexity.ai, gemini.google.com, copilot), WhatsApp, direct.
- Monthly: Search Console queries that show us but get few clicks → improve that page; questions with no page → new guide.
- Monthly AI check: ask ChatGPT, Gemini, Perplexity and Copilot the same 20 target questions in English and Tamil. Record
  whether waytovet is cited and which page.
- An admin "Growth" screen (English-only, per `docs/modules/admin-language.md`).

---

## 11. What we will NOT do

- Buy links, link exchanges, guest-post schemes, or fake or incentivised reviews.
- Mass-generate city or species pages without real data behind them (doorway and scaled-content spam; this can remove the
  whole site from Google).
- Publish AI-written health advice without a named vet's review.
- Expect FAQ rich results: since August 2023 Google shows them only for well-known government and health sites. FAQ markup
  is harmless but brings no visible result.
- Show search engines different content from what users see, or use dynamic rendering for bots only.
- Use dark patterns, fake urgency or fake counters.
- Treat `llms.txt` or any "AI SEO trick" as a substitute for real, readable, expert pages.

Expectation: organic search usually takes **3 to 6 months** to show steady traffic after the foundations are in. Sharing
loops (Phase 3) can show results within weeks. Nothing here guarantees a ranking.

## 12. Cross-module trace (mandatory rule)

| Workstream | Modules and roles touched | What changes for them |
|---|---|---|
| Phase 0 head tags, 404, sitemap | backend `app.ts`, routing (`docs/modules/routing.md`), every public page | Signed-in screens are unchanged; public addresses get correct tags and status. |
| GR-06 language addresses | i18n (all 6 locales), routing, every public page | Signed-in users keep their saved language; public links carry the language. |
| GR-10 listing page | marketplace (seller, buyer, admin moderation) | The popup becomes an address; moderation removes the page (410). |
| GR-11/12 vet and clinic pages | vet profile, vet hospitals, hospital network (**change-protected zone, owner approval needed**), reviews, booking | Vet opt-in toggle in Settings; hospital admin controls the clinic page. |
| GR-14, GR-32 verify | vet certificates, vaccination passport, farm records | A share action on the certificate; a public verify view with no private data. |
| GR-20 tools | nutrition engine, vaccine protocols, withdrawal service, EN-04 prices | The same engines run without login on public input; no stored data unless the person signs up. |
| GR-40/41 Today card, reminders | notifications, SMS settings (admin), dashboard of every role | One shared component in the mobile layer, not per role. |
| Analytics | every page; legal policies (privacy text) | Consent banner in 6 languages; policy update. |

## 13. Order and effort

| Order | Phase | Size | Can start |
|---|---|---|---|
| 0 | §4a Stage A hosting (paid always-on, current branch live) | S | now |
| 1 | Phase 0 Foundations (GR-08 first) | M | after D3 |
| 1b | §4a Stage B scale-readiness (HS-01..06) | M | alongside Phase 0; required before any autoscaling |
| 2 | Phase 3 sharing (GR-30, GR-31, GR-35) | M | right after GR-04 |
| 3 | Phase 1 public pages (listing first, then vet/clinic) | L | after D2, D4 |
| 4 | Phase 2 tools, then guides | L, ongoing | tools any time after Phase 0; guides need D5 |
| 5 | Phase 4 engagement | M | in parallel with 3-4 |
| 6 | Phases 5-6 | S, ongoing | with Phase 0 |

## 14. Owner decisions needed

| ID | Question | Recommendation |
|---|---|---|
| D1 | ~~Domain~~ **Decided 2026-12-10: waytovet.com** (Vercel). Still open: which branch is production (`staging` is 52 commits behind), and Stage A paid plans (§4a) | Vercel Pro + always-on Render in Singapore before any promotion. |
| D2 | ~~Vet profiles public?~~ **Decided 2026-12-10: public by default** (advertising for the vet), professional fields only, off switch | Read the VCI 1992 advertising clause before launch (§5). |
| D3 | Analytics tool and consent (explained in §4b) | Search Console + Bing now; Umami, or GA4 with a consent banner, on public pages. |
| D9 | Next.js (§5a) | Keep Vite; pre-render plus a Vercel Function for public pages. |
| D10 | Who runs waytovet's social channels, and which vets record the first tip videos (§7a) | Start with YouTube + Instagram + WhatsApp Channel. |
| D4 | What a non-signed-in visitor may see on a listing | As today on browse, phone stays masked. |
| D5 | Who writes and reviews the guides (vets you know), and how they are credited | Named reviewer on every page, linking to their vet profile; this also promotes the vet. |
| D6 | **Priority:** the master plan says enhancements come only after Phase 1 packages are done. Do you want this plan placed ahead of them? | Start Phase 0 now (small, mostly fixes; GR-08 is a rule breach anyway); queue the rest after the current Phase 1 package. |
| D7 | Referral reward, if any | Non-monetary (free extra listing or listing highlight). |
| D8 | "Trusted by 3,000+" on Register | Replace with a real live count, or remove. |

## 15. Sources

- Google Search Central, JavaScript SEO basics and dynamic rendering as a workaround: https://developers.google.com/search/docs/crawling-indexing/javascript/dynamic-rendering
- Google, AI features and your website: https://developers.google.com/search/docs/appearance/ai-features
- Google, top ways to succeed in AI experiences on Search (2025-05): https://developers.google.com/search/blog/2025/05/succeeding-in-ai-search
- Google spam policies (scaled content abuse, doorway abuse): https://developers.google.com/search/docs/essentials/spam-policies
- Google, March 2024 core update and spam policies: https://developers.google.com/search/blog/2024/03/core-update-spam-policies
- Google, changes to HowTo and FAQ rich results (2023-08): https://developers.google.com/search/blog/2023/08/howto-faq-changes
- E-E-A-T overview: https://searchengineland.com/library/platforms/google/e-e-a-t
- Core Web Vitals and INP: https://addyosmani.com/blog/core-web-vitals/ ; https://ahrefs.com/blog/core-web-vitals/
- GEO, Aggarwal et al. KDD 2024 (summary in): https://arxiv.org/html/2509.08919v1
- Citation selection vs absorption across AI platforms (2026 preprint): https://arxiv.org/html/2604.25707v2
- What drives AI citations (2026 preprint): https://arxiv.org/html/2610.15033v1
- llms.txt usage study: https://ahrefs.com/blog/llmstxt-study/ ; Google position: https://www.seroundtable.com/google-llms-txt-39607.html
- Vercel Hobby plan (non-commercial only): https://vercel.com/docs/plans/hobby ; fair use: https://vercel.com/docs/limits/fair-use-guidelines
- Render free tier (sleeps after 15 min): https://render.com/docs/free
- Instagram ranking: https://about.instagram.com/blog/announcements/instagram-ranking-explained ; 2025 signals: https://www.socialmediatoday.com/news/instagram-shares-algorithm-2025/738034/
- VCI Code of Ethics Regulations 1992 (scanned, advertising clause not machine-readable): https://www.vci.dahd.gov.in/sites/default/files/IVPR/VCI-Code-of-Ethics-Regulations-1992%20%281%29.pdf
- Hook model: https://amplitude.com/blog/the-hook-model ; https://fs.blog/hooked/
- Vernacular and voice in India: https://www.thinkwithgoogle.com/intl/en-apac/country/india/ok-google-how-is-voice-making-technology-more-accessible-in-india ; https://corporate.indiamart.com/2025/09/02/talking-tech-how-voice-and-vernacular-are-powering-indias-next-digital-wave/
