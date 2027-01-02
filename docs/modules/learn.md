# Learn (articles and guides) - module guide

Plan: `docs/LEARN_PLAN.md`. Requirements and status: `docs/modules/blog-ledger.md` (BLG rows). Packages WP-25..WP-30 in
`docs/modules/master-plan.md`. Owner decisions 2027-01-02: address `/learn`; anyone signed in writes after the writer terms (no
invitation); a second vet review is optional; the admin may publish anything with "Publish without vet review" and the post then
says so; videos are uploaded to and played on waytovet only; every post appears in all six languages, translated automatically.

## One content system
Blog posts and the growth plan's guide library are the same thing: one table `learn_posts` (post types article, guide, how_to,
photo_story, video, story), one editor, one workflow, one public area. Never add a second guide table.

## Where things live
| Part | File |
|---|---|
| Schema | `backend/migrations/173_learn.sql`, mirrored at the end of `docker/init.sql` |
| Routes | `backend/src/routes/learn.routes.ts` (public `/public/learn/*`, desk `/learn/*`, admin `/learn/admin/*`) |
| Who may do what | `backend/src/services/learn/LearnAccessService.ts` - the one place; every desk route goes through it |
| Posts, workflow, health rule | `backend/src/services/learn/LearnPostService.ts` (`healthRule()`, `readiness()`, `goLive()`) |
| Public reading, search, votes, reports | `backend/src/services/learn/LearnPublicService.ts` |
| Categories, topics, reports, numbers | `backend/src/services/learn/LearnAdminService.ts` |
| Body parts (blocks), links, slugs, health words | `backend/src/services/learn/blocks.ts` |
| Automatic translation | `backend/src/services/learn/LearnTranslationService.ts` (AI service; held when numbers differ) |
| Switch and options | `backend/src/services/learn/learnSettings.ts`; `blog.enabled` in `AdminOptions.ts` (cache cleared on save) |
| Scheduled publish | `runLearnScheduled` in `backend/src/utils/scheduler.ts` |
| Video upload | `POST /files/upload-learn-video` (100 MB, `learn.videoMaxMinutes`) in `marketplace.routes.ts` |
| Client | `frontend/src/services/api/modules/learn.ts` (spread into `services/api.ts`) |
| Pages | `frontend/src/pages/learn/` (LearnHome, LearnPost, LearnSaved, LearnDesk, LearnEditor, BlockEditor, learnShared, Learn.css) |
| Admin (English only) | `frontend/src/pages/admin/LearnAdmin.tsx` at `/admin/learn`, permission `admin_learn` |
| Words | `frontend/src/locales/<lang>/modules/learn.json`; refusals `serverMessages.LRN_*`; notices `NOTIF_LEARN_*` |

## Rules that must not break
- **Health posts** go live only by one of three ways, checked on the server: a checked vet reviewed THIS revision; the author is a
  checked vet; or the admin ticked "Publish without vet review" (the post shows "not reviewed by a vet"). Any save after a review
  needs a fresh review.
- **Body** is typed blocks only, validated by Joi. Links are http(s) or a clean internal path (no `javascript:`, `//host`, `/\host`);
  the renderer draws nothing else as a link. Media must be files uploaded to waytovet (`LRN_MEDIA_NOT_OURS`).
- **Species tags store the `master_species` code**, never a species name in code.
- **Public endpoints return only published posts**; a draft is never public. Strangers get a worded refusal, never 401.
- **Automatic translations** are `noindex` until a person checks them; one whose numbers (doses, days) differ from the original is
  held, not published.
- **CSS** is scoped with `:where(.learn-page)`; the bottom sheets render inside the page (no portal), so the scope reaches them.
- Admin screens are English only; every other Learn screen, refusal and notice is in all six locales.

## Tests
- `backend/tests/unit/learn.test.ts` - blocks, links, slugs, health words, the three ways, translation (AI mocked).
- `backend/scripts/runtime-verify.js` PHASE 6lrn - the real-database journey (terms, write, publish, read signed out, refusals,
  health rule, versions, switch off). Translation is not run there: no AI key.
- Guards: `serverMessages` (LRN codes), locale parity, orphan client methods, forms, requirements ledger.

## Not built yet (see the ledger)
Server-rendered public HTML, sitemap, hreflang, 301/410 (WP-27, needs GR-04); the shared grievance register (WP-29); For-you
rail, contextual "Read more", home section, retiring Pro tips (WP-30); series, print, offline, per-block diff, simple phone
story mode.

## Review fixes (2027-01-02, domain review + completeness audit)
- **Health words** come from `blocks.ts` (`healthReason`: doses with units in six scripts, whole English words, Indian-language words)
  plus every reportable disease and every admin medicine rule (`services/learn/healthNames.ts`, 5-minute cache). Tag names of species,
  breed or topic never count. The editor says which word made a post health content, and warns when a post names a banned medicine.
- **Every health post** needs a "See a vet" box; guides and health how-tos need a source.
- **The vet stamp** belongs to the live version: `live_reviewed_by` / `live_reviewed_at`, shown only while the vet is still checked.
  Translations never copy the review; they show "original checked by". A past `review_due_at` shows "due for a fresh vet check".
- **Translations** compare numbers with units per text (`sameNumbers`); checked translations are re-made when the original changes;
  an old one is hidden (`translation_stale`) when no new one can be made. A held translation sends readers to the original.
- **Scheduled posts** cannot be changed (`LRN_SCHEDULED_LOCKED`); `publishDue` asks the health rule and readiness again.
- **Media**: only the writer's own uploads (`LRN_MEDIA_NOT_YOURS`). **People search**: email only for the admin.
- **Not-found refusals** are worded once in `services/learn/learnErrors.ts`, never "X with id Y not found".
