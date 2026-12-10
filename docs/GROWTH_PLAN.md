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
| G9 | No custom domain found in the repo; services are `vetcare-dev`/`vetcare-demo` on Render. | `render.yaml:24`, `:74` | Search reputation builds on a domain. It must be our own before any SEO work counts. **Owner to confirm.** |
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
| GR-01 | Own domain + HTTPS + permanent redirect from the Render address | Owner decision D1. |
| GR-02 | Google Search Console + Bing Webmaster Tools verified, sitemap submitted | Free. Bing also powers Copilot. |
| GR-03 | `robots.txt` (allow public pages, block `/api`, signed-in screens) and `sitemap.xml` **generated from the database** (listings, vets, clinics, guides, languages) | Served before the asset rule in `app.ts`. |
| GR-04 | **Server-side head tags** for public addresses: the server fills in title, description, canonical, Open Graph/WhatsApp card, `hreflang` and JSON-LD before sending `index.html`, plus a plain-HTML copy of the main text inside `#root` that React replaces | Cheaper than moving to Next.js and fits the current Express setup. Google's guidance favours server rendering; dynamic rendering for bots only is deprecated. |
| GR-05 | A real 404 status (with the friendly "page not found" screen) for unknown public addresses and for removed listings or vets (410 Gone) | Ends the soft-404 problem. |
| GR-06 | Address per language: `/ta/...`, `/hi/...`, etc. for public pages, plus `hreflang`; the saved choice still wins for signed-in users | Makes the six-language work visible to search. |
| GR-07 | Analytics with consent: page views, sign-up funnel, source (Google, WhatsApp, ChatGPT, Perplexity referrers) | Owner decision D3 (tool, consent text under India's DPDP Act 2023). |
| GR-08 | Remove the raw error overlay from `index.html` (G10); errors go to the log, the user sees the friendly screen | Rule fix; do it first. |

**Done when:** Search Console shows the public pages indexed; a link shared on WhatsApp shows the right title, picture and
description; a Tamil page is found by a Tamil search; the funnel shows in analytics.

## 5. Phase 1: Pages worth finding (size L)

Build only pages with **real, unique data behind them**.

| ID | Page | What it contains | Structured data |
|---|---|---|---|
| GR-10 | **Listing page** `/listing/<id>-<slug>` | photos, species, breed, age, district, price, seller rating; phone stays masked (marketplace rule); clearly shown sold or expired state | `Offer`-style data where policy allows; `BreadcrumbList` |
| GR-11 | **Vet public profile** `/vet/<slug>` (vet opts in, D2) | qualification, **registration number verified**, languages, species treated, districts, fees, rating and reviews, "Book" button | `Person` with `jobTitle` and `worksFor` (clinic); `AggregateRating` only from real reviews |
| GR-12 | **Clinic/hospital page** `/clinic/<slug>` (extends `/network/:id`) | address, map, hours, services, vets, reviews | `VeterinaryCare` (schema.org) |
| GR-13 | **Directory pages** `/vets/<state>/<district>/<species>` and `/buy/<species>/<district>` | **only when at least N real vets or listings exist** (rule like EN-04's "≥ 3 farms"); otherwise no page | `ItemList` |
| GR-14 | **Certificate check** `/verify/<code>` (G11) | confirms a vet certificate or vaccination passport is real, without private details | none needed |

Privacy (H15 spirit): a public page shows only what its owner chose to publish. No animal medical records, no phone numbers,
and no farm location below district level. Every public endpoint names its rule in the route, like `requireAnimal`.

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
| 1 | Phase 0 Foundations (GR-08 first) | M | after D1, D3 |
| 2 | Phase 3 sharing (GR-30, GR-31, GR-35) | M | right after GR-04 |
| 3 | Phase 1 public pages (listing first, then vet/clinic) | L | after D2, D4 |
| 4 | Phase 2 tools, then guides | L, ongoing | tools any time after Phase 0; guides need D5 |
| 5 | Phase 4 engagement | M | in parallel with 3-4 |
| 6 | Phases 5-6 | S, ongoing | with Phase 0 |

## 14. Owner decisions needed

| ID | Question | Recommendation |
|---|---|---|
| D1 | Domain name (`.in` or `.com`), and which Render service is the public site | An `.in` domain if the audience is India; the public site is the one real users use, not demo data. |
| D2 | Vet profiles public: opt-in or opt-out, and which fields | Opt-in, with a clear preview of what will be public. |
| D3 | Analytics tool and consent | A free, privacy-friendly tool (self-hosted Umami or Plausible), or GA4 with a consent banner; either is free. |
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
- Hook model: https://amplitude.com/blog/the-hook-model ; https://fs.blog/hooked/
- Vernacular and voice in India: https://www.thinkwithgoogle.com/intl/en-apac/country/india/ok-google-how-is-voice-making-technology-more-accessible-in-india ; https://corporate.indiamart.com/2025/09/02/talking-tech-how-voice-and-vernacular-are-powering-indias-next-digital-wave/
