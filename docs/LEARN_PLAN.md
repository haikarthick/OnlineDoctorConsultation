# Learn: the waytovet blog and guides - end-to-end plan

Owner request 2027-01-02. Plan only: nothing is built yet. The detailed checklist is the ledger
`docs/modules/blog-ledger.md` (BLG-001..224, 155 rows, every one traced to the code); the build packages are WP-25..30 and the
owner decisions OG-12 in `docs/modules/master-plan.md`. This page explains the plan in plain words and in the order it would be
built. Where a row number appears, the ledger has the detail.

## 1. What it is, in one paragraph

A free reading area on waytovet.com, called **Learn** (address `/learn`), with articles, vet-checked health guides, photo stories,
step-by-step how-tos and videos for farmers, pet parents and everyone who keeps animals. Anyone can read it without an account,
on any phone or computer, in their own language. Search engines, AI assistants and WhatsApp previews see every post as a proper
page, so people searching "cow not eating after calving" or "puppy vaccination schedule in Tamil" land on waytovet. Every post
ends with a useful next step (find a vet for this animal, check the milk-safe date, see healthy animals for sale) - never a wall
that asks for a password. Posts are written by anyone with an account (vets, the content team, experienced farmers and pet parents),
checked by an editor. A health post shows who stands behind it: the vet who wrote it or reviewed it (name and registration
number), or, when the admin publishes without a vet, a plain "This article has not been reviewed by a vet" label below it.

**The blog and the guide library are one system** (BLG-002). The growth plan already planned a "vet-reviewed guide library"
(GROWTH_PLAN GR-21). Building a blog beside it would give two editors, two searches and two sets of rules for the same kind of
page. So there is one content system: a "guide" is simply a kind of post that must pass a vet review.

## 2. What a reader sees

**On a phone (the main case).** The Learn home opens with a search box, then two big doors, "For farmers" and "For pet parents",
then category cards (Animal health, Feeding, Breeding, Housing, Buying and selling, Government schemes, Pet care...), then
"Latest" and "Most read". Text is at least 18 px, buttons are thumb-sized, nothing scrolls sideways, and long Tamil or Malayalam
words wrap cleanly (BLG-075, 181, 184).

**A post page** (BLG-081) shows: where you are (Learn > Animal health > Cattle), the title, what kind of post it is, a
two-line summary, who wrote it, "Reviewed by Dr ..., Reg. No. ..., on <date>" for health posts, the updated date and reading
time, a contents list for long guides, the body, the sources, "when to call a vet", "Was this helpful?", "Report a mistake",
share and save buttons, related posts and the next step.

**Each kind of post has its own layout:**

| Kind | What it is | How it reads |
|---|---|---|
| Guide | Health or care answer, vet-checked | Question as heading, a 40-60 word direct answer first, a table of numbers, when to call a vet, sources |
| Article | Free-form writing | Headings, text, images, quotes |
| How-to | Numbered steps | "What you need", time needed, one photo per step, each step linkable |
| Photo story | Several photos with explanations | Swipe on phone, arrows on desktop, caption under each photo, pinch to zoom |
| Video | A video with a written summary | Its own page: video first, chapters, summary or transcript; the video loads only when tapped |

**Numbers are never typed by hand** (BLG-030). Vaccine schedules, medicine withdrawal days, feeding amounts, district prices and
breed facts already live in the platform's master data; a post shows them as live blocks, so when the admin updates a schedule
every post that shows it is right the same day.

**Low data and no signal** (BLG-127, 128). A "light mode" loads photos only when tapped. Videos never play by themselves. Saved
posts and the last ten posts read stay readable offline.

## 3. How thousands of posts stay easy to find

At 1,000+ posts a blog that is only "newest first" becomes a wall. Six ways to find things, each with one clear job:

| Way | What it is | Rule that keeps it tidy |
|---|---|---|
| **Categories** | A small, fixed, two-level list (about 8 main, 30 sub) | Only the admin adds, renames or merges; a merge redirects old addresses (BLG-021, 141) |
| **Topics** | Controlled tags (mastitis, deworming, summer care...) in six languages | Authors pick from the list, never type new ones, so there is no "Mastitis" / "mastitis" / "mastites" mess (BLG-022) |
| **Animal** | Species, breed, life stage from master data | The same pickers as the rest of the app; a breed name in any language finds its posts (BLG-023, 091) |
| **Series** | An ordered set ("First 90 days of a calf", part 2 of 6) | Previous / next and its own page (BLG-033) |
| **Search** | One box on every Learn page, results as you type | Works in all six scripts; a breed or species typed in any language is understood; spelling slips tolerated (BLG-089..091) |
| **Filters, sort, date archive** | Language, animal, audience, kind, category, topic, vet-reviewed; newest, recently updated, most read, most helpful; year and month | Filtered and archive pages are for people, not for Google, so they are kept out of search results (BLG-077..079, 109) |

When nothing matches, the page says so and offers the nearest way out ("No guides match these filters. Remove a filter or search
all languages."). Editors see the searches that found nothing, which tells them what to write next (BLG-088, 092).

## 4. Who writes, and how a post gets published

**Nobody gets a new account type.** Writing is a permission given to a person who already has an account (BLG-045). A vet stays
a vet, a farmer stays a farmer; they just also hold one of four abilities:

| Ability | Can do | Cannot do |
|---|---|---|
| Writer | Write and edit their own drafts, add photos and videos, send for review | Publish, see other people's drafts |
| Vet reviewer | Comment on and approve the health content of a post (asked for, never required, when the author is a vet) | Review without a current registration check |
| Editor | Edit any post, request changes, approve, schedule, archive, manage the calendar | Publish a non-vet's health post that no vet has checked |
| Publisher (admin) | Everything above, plus categories, topics, contributors and settings; publish any post without any approval (the "Publish without vet review" checkbox) | - |

**The path of a post** (BLG-047): Draft -> In review -> Changes requested (with comments on the exact paragraph) -> Approved ->
Scheduled or Published -> Updated -> Archived.

**Health posts, decided by the owner 2027-01-02** (BLG-225, BLG-226, decisions D18 and D19). A post about diseases, medicines or
doses goes live in one of three ways, and the page always says which one honestly:

| Who wrote it | What happens | What the reader sees |
|---|---|---|
| A registration-checked vet | Editor checks language and photos, then it goes live. A second vet is optional: the author may ask a colleague | "Written by Dr <name>, registration checked"; "Reviewed by Dr <name>" is added if a colleague reviewed it |
| Anyone else (farmer, pet owner, staff) | A checked vet reviews it, or the admin publishes it without review | "Reviewed by Dr <name>", or the not-reviewed label |
| The admin, or any post the admin chooses | The admin ticks "Publish without vet review" and publishes at once; nothing waits | "This article has not been reviewed by a vet." below the article, until a vet reviews it |

The server enforces this (BLG-158), so no screen can publish a non-vet's health post with no vet and no label. Posts not about
health only need the editor; the admin publishes them directly. A video follows the same path, because a video is a block in a post.

**Every change is kept** (BLG-048..050). Each save is a version with who and when; an editor can compare two versions side by
side and restore an old one. Editing a live post makes a working copy; readers keep seeing the approved version until the copy is
approved. If advice changes, the post shows "Updated on <date>: <what changed>" at the top.

**Health posts age** (BLG-053). Each one gets a re-review date (default 12 months); the reviewer is reminded, and an overdue post
is marked for the editor.

**Contributors** (BLG-056..058, owner 2027-01-02). No invitation: every signed-in person sees "Write for Learn", accepts the
contributor terms once, and writes; an editor approves before anything is public, and the admin can stop someone writing. A contributor chooses how they are credited
(full name, first name and district, or "a dairy farmer in Salem"). A simple phone form lets any signed-in person suggest a story
with photos; nothing goes public until an editor approves it, and any health claim goes to a vet.

**The editorial desk** (BLG-140) is one screen for writers, reviewers and editors, in all six languages because vets and farmers
use it: My posts, Waiting for my review, Changes requested, Scheduled, a month calendar, and the post editor. It works on a
low-end Android: a farmer can write a story and add photos straight from the camera; a lost connection never loses the draft.

## 5. Managing it (admin)

Admin screens are English-only, as everywhere else (BLG-141..147):
- categories and topics: add, rename, reorder, merge (old addresses redirect automatically);
- contributors: who holds which ability, their posts, stopping or restoring a person's writing;
- media library: every photo and clip once, with its uploader and licence or consent answer, and where it is used;
- moderation and grievances: reports from readers with the legal clocks (section 8);
- numbers per post: views, read-to-end, "helpful" answers, search clicks and the sign-ups it brought;
- the calendar and the switch that turns Learn on or off (`blog.enabled`, default on).

## 6. Getting found: Google, AI assistants and WhatsApp

This is the part that makes Learn a marketing channel, and it has one hard dependency.

**Today every public page reaches a search engine as an empty shell** that the browser fills in with JavaScript (the growth
plan's GR-04 is not built). Google can often cope; WhatsApp previews, Facebook, and most AI crawlers cannot. So Learn is built
together with **one server renderer for every public page** (BLG-105): it sends the real title, description, picture, text,
language links and structured data in the first response, and the normal app takes over. The vet, clinic, directory and verify
pages move onto it at the same time, so they gain proper previews too. This is why GR-04 needs the owner's approval now (D07).

On top of that:
- structured data from real data only: Article, BlogPosting for stories, VideoObject with chapters, BreadcrumbList (BLG-107);
- a sitemap section for posts, with images and videos, updated on publish; Bing told at once through IndexNow (BLG-108, 114);
- clean addresses (`/learn/cow-not-eating-after-calving`), a permanent redirect when a title changes, and a proper "gone" page
  (or a redirect to the replacement) when a post is archived, so old links never break (BLG-111..113);
- translations linked to each other, so Google shows the Tamil version to a Tamil reader (BLG-110);
- a share card (cover, title, logo) for every post, so a WhatsApp forward shows a picture, not a bare link (BLG-101, 102);
- each video on its own watch page, as Google recommends for video results.

**What we will not do** (GROWTH_PLAN §"do not", Google spam policies): mass-produce near-identical pages ("cow care in every
district"), publish AI text no human checked, or stuff keywords. Google can demote a whole site for that. Every guide must pass a
people-first check before publish: the direct answer, when to call a vet, sources, and a named vet or the honest not-reviewed
label (BLG-116).

## 7. Turning readers into users (no login wall)

- Reading is always free and needs no account. Saving a post asks to sign in and says why ("Sign in to save this. Reading stays
  free.") and brings the reader back to the same place (BLG-100).
- Each post ends with one next step chosen from its tags: "Find a vet for goats near you", "Check the milk-safe date", "Healthy
  Gir cows for sale", "Keep your calf's vaccination record free" (BLG-103, 104).
- The Register page records which post a new user first landed on, so the admin sees which posts bring sign-ups (BLG-145).
- The home page gets a Learn section and the header a Learn link (BLG-199).

## 8. Safety, the law and trust

| Topic | What the plan does |
|---|---|
| Medical trust | Vet-reviewed guides with name, council and registration number read live from the vet's checked profile; a vet whose check is withdrawn loses the stamp and the post goes for re-review (BLG-052, D09) |
| "See a vet" | A short disclaimer and "when to call a vet" on every health post and video (BLG-165) |
| Medicines | Generic names only, no brand promotion, no dose of a prescription medicine for self-treatment (BLG-041) |
| Vets and advertising | The Veterinary Council of India's 1992 code (clause 7) forbids soliciting clients. Bylines stay factual: no fees, offers, "best", phone numbers or "book me" inside an article. A lawyer should read the clause for vet-written articles before promotion (BLG-168, D15) |
| Notifiable diseases | A rule from the vet-practice work says notifiable diseases never appear on a public page, which would rule out FMD and lumpy-skin guides. Recommended: allow them in vet-reviewed guides only (D08) |
| Complaints | Anyone, signed in or not, can report a post. The IT Rules 2021 clocks are tracked: acknowledge within 24 hours, resolve within 15 days; a court or government order within 36 hours. A serious report (privacy, a child, copyright with proof) can hide the post at once while it is checked. One register for all user content is recommended (BLG-166, 167, D10) |
| Photos | The uploader confirms the photo is theirs or gives its source and licence, and that people shown agreed; location data is removed from photos so a farm is never located from a picture; no child's face or name without a parent's consent (BLG-039, 163, 173) |
| Contributors | A short agreement on the first submission: own work, licence to waytovet to publish, credit as chosen (BLG-169) |
| Readers' data | No reading history kept; saved posts and votes are deleted when the person closes or erases their account; authored posts stay, credited "a waytovet contributor" (BLG-171, 172) |
| Security | Posts are built from typed blocks (paragraph, heading, list, image, quote, video...), never raw HTML, checked on the server, so a post cannot carry a script; uploads are size- and type-checked; drafts and previews are never public (BLG-155..163) |

## 9. Inside the app for signed-in people

- A **Learn** entry in every role's menu (BLG-190).
- A **"For you"** row of three posts on each home screen, chosen from the person's own animals (species, life stage, what is
  due); it replaces today's fixed "Pro tips" panel (BLG-005, 191).
- **Read more** at the moment it matters: the withdrawal banner, the alert centre, the vaccination-due reminder, the milk test
  and nutrition warnings link to the right guide (BLG-194).
- A vet can send a guide to an owner in the consultation chat or with a prescription (BLG-195).
- The AI assistant quotes and links reviewed guides instead of its own fixed advice text (BLG-196).
- One **Saved** place for saved posts and saved Buy & Sell listings (BLG-192).

## 10. Speed

Targets on a mid-range Android over 4G: the main content visible within 2.5 s, taps answered within 0.2 s, nothing jumping
while it loads (Google's Core Web Vitals). Images in the right size for the screen, lazy below the fold; pages cached at the edge;
lists paged at 24 with real page links for crawlers; tested with 10,000 posts (BLG-125..131).

## 11. Build order

Each step is usable on its own, runs behind `blog.enabled`, and passes the whole-app harness (every route, every role, phone and
desktop) before the next starts.

| Step | Package | What the owner can use at the end | Needs first |
|---|---|---|---|
| 1 | WP-25 Foundation | Posts, categories, topics, animal tags, versions, the workflow and the vet-review rule on the server; the admin category/topic screens | D01, D02, D05 |
| 2 | WP-28 Desk | Writers, reviewers and editors write, review, schedule and publish; anyone signed in can write; the calendar; the content team can start writing while step 3 is built | Step 1, D11 |
| 3 | WP-26 Public reading | `/learn` home, hubs, post pages of every kind, search in six scripts, filters, sort, archive, offline, light mode | Step 1 |
| 4 | WP-27 Found and shared | The one server renderer for all public pages, structured data, sitemap, redirects, the shared Share button and share cards | D07 |
| 5 | WP-29 Legal and moderation | Report from every post, the grievance register and clocks, takedown, contributor terms, consent, erasure | D10, D15, D16, grievance officer named |
| 6 | WP-30 Inside the app | Learn in the menu, For-you rail, Read more links, consultation sharing, copilot citations, one Saved place, home-page section | Steps 3-4 |

Steps 2 and 3 can run side by side. Each step goes through the same pipeline as everything else: requirements check, design of
every screen on phone and desktop before code, build, independent review, real-database journeys, and the auditor's verdict.

## 12. What the owner and the team provide

Software alone does not make a trusted guide library. Before launch:
- **people**: one content editor (the `support` role can hold the editor ability) and 2-3 registration-checked vets who agree to
  review, with their names shown;
- **the first content**: the category list and the first 30 guide topics (the growth plan suggests FMD, lumpy skin, mastitis,
  milk fever, parvo, tick fever, vaccination, deworming, feeding, buying a healthy animal, government schemes), written in one
  language and translated automatically into the other five;
- **legal**: a lawyer's read of VCI clause 7 for vet articles, medicine-advertising limits, the current IT Rules timelines
  (later amendments were not verified here), and the contributor terms; the named grievance officer (growth plan D12);
- **video** (owner 2027-01-02): every video uploaded to and played on waytovet, never sent to another site; Learn videos up to an
  admin-set length (default 10 minutes). Storage and streaming cost grows with views: check the Cloudinary plan before launch.

## 13. Decisions for the owner

Build proceeds on the recommended default for any decision the owner leaves to defaults (owner rule 2026-12-27), except the ones
marked legal, which need a person outside the software.

| # | Question | Recommended default |
|---|---|---|
| D01 | Address | **Decided 2027-01-02: `/learn`** |
| D02 | Who writes | **Decided 2027-01-02: anyone signed in, no invitation; an editor approves** |
| D03 | Non-vets publishing non-health stories | Yes, after an editor approves; any health claim goes to a vet |
| D04 | Comments, reader newsletter | Neither at launch ("Was this helpful?" and "Report a mistake" instead); revisit after 3 months |
| D05 | Video | **Decided 2027-01-02: all on waytovet (upload, own player), never sent to another site** |
| D06 | Languages | **Decided 2027-01-02: every post in all six, translated automatically, labelled until checked** |
| D07 | The server renderer for public pages (GR-04) | Approve now: Learn cannot be found or shared well without it |
| D08 | Notifiable diseases on public pages | Allowed in vet-reviewed guides only |
| D09 | A reviewer's registration check is withdrawn | Remove the stamp; re-review within 14 days or the post is unpublished |
| D10 | Complaints | One grievance register for all user content, Learn first |
| D11 | AI help in writing | Allowed as a drafting aid, recorded, with a named human author and the vet review |
| D12 | Counting views | Cookie-free counts in our own database |
| D13 | Reading history | Not stored |
| D14 | Launch content and staff | As in section 12 |
| D15 | VCI clause 7 (legal) | Lawyer reads it; meanwhile no "book this vet" inside an article |
| D16 | Other legal checks (legal) | Lawyer confirms medicine advertising, IT Rules timelines, contributor terms, children's data |
| D17 | Hospital networks publishing as a network | Not at launch (change-protected network zone, separate approval) |
| D18 | Second vet review of a vet's own post | **Decided 2027-01-02: optional, never required** |
| D19 | Admin publishing without approval | **Decided 2027-01-02: yes, any content, checkbox + "not reviewed by a vet" label** |

## 14. Risks found while planning

- **Photos would be deleted while still shown**: the nightly clean-up removes uploads not linked anywhere after 30 days; post
  media must be registered with it (BLG-037).
- **The notifiable-disease rule** above conflicts with disease guides until D08 is decided.
- **Photo location data**: no code was found that strips GPS data from uploads (not fully verified); BLG-163 adds it.
- **Search in Indian scripts**: today's search is English-only; the fuzzy-match extension it needs (`pg_trgm`) is not installed
  yet, and whether both databases (Render, Neon) allow it is not verified.
- **Duplicates to retire**: the fixed "Pro tips" panel, the assistant's fixed advice text, two public headers, three hand-written
  WhatsApp links, and three separate moderation queues each become one shared piece (BLG-005, 080, 101, 166, 196).

## Sources

- Google, creating helpful, people-first content (E-E-A-T, YMYL): https://developers.google.com/search/docs/fundamentals/creating-helpful-content
- Google, spam policies (scaled content, doorway pages): https://developers.google.com/search/docs/essentials/spam-policies
- Google, video structured data (VideoObject, Clip, SeekToAction, key moments): https://developers.google.com/search/docs/appearance/structured-data/video
- Google, video SEO best practices (a watch page per video): https://developers.google.com/webmasters/videosearch/
- Categories vs tags, noindexing thin archives and facets: https://yoast.com/wordpress-seo/taxonomy-seo/ ,
  https://www.oncrawl.com/content-marketing/optimise-blog-categories-tags/ , https://searchengineland.com/site-taxonomy-seo-guide-386837
- Editorial roles, least privilege and separating writers from publishers: https://strapi.io/blog/content-governance-headless-cms-roles-workflows-audit-trails ,
  https://dev.classmethod.jp/en/articles/contentful-workflow-prevent-accidental-publish/
- IT (Intermediary Guidelines and Digital Media Ethics Code) Rules 2021, timelines: https://prsindia.org/files/bills_acts/bills_parliament/2021/Rules%20and%20Regulations%20Review-IT%20Rules_2021.pdf
- Veterinary Council of India, Code of Ethics Regulations 1992 (clause 7, advertising): https://www.vci.dahd.gov.in/sites/default/files/IVPR/VCI-Code-of-Ethics-Regulations-1992%20%281%29.pdf
