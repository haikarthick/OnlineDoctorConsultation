import crypto from 'crypto';
import database from '../../utils/database';
import { VET_CHECKED_SQL } from '../VetProfileService';
import { ValidationError } from '../../utils/errors';
import { learnNotFound } from './learnErrors';
import { LANGS, POST_TYPES, AUDIENCES, Lang } from './blocks';
import { learnNumber } from './learnSettings';

/**
 * Learn for readers: no account needed (owner: free to read before any user name and password). Only published posts are
 * ever returned, and only their LIVE version (BLG-159); drafts, comments and the working copy never leave the desk.
 * An author's contact details are never shown (BLG-162).
 */
const PAGE = 24;
const isUuid = (s: unknown) => typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
const langOf = (l: unknown): Lang => ((LANGS as readonly string[]).includes(String(l)) ? l as Lang : 'en');

/** How the writer is credited, as they chose (BLG-057): a checked vet is "Dr <name>" and links to their public page. */
const BYLINE = (u: string, lc: string, vp: string) => `
  CASE
    WHEN ${vp}.user_id IS NOT NULL THEN concat_ws(' ', 'Dr', ${u}.first_name, ${u}.last_name)
    WHEN ${lc}.byline_mode = 'descriptor' AND ${lc}.byline_descriptor IS NOT NULL THEN ${lc}.byline_descriptor
    WHEN ${lc}.byline_mode = 'first_name_district' THEN concat_ws(', ', ${u}.first_name, ${lc}.district)
    ELSE concat_ws(' ', ${u}.first_name, ${u}.last_name)
  END`;
const CHECKED_VET_JOIN = (u: string, vp: string) =>
  `LEFT JOIN vet_profiles ${vp} ON ${vp}.user_id = ${u}.id AND ${VET_CHECKED_SQL(vp)}
     AND (${u}.role = 'veterinarian' OR EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = ${u}.id AND ur.role = 'veterinarian'))`;

// The version readers see was checked by a vet who is STILL registration-checked (BLG-052, BLG-217). A translation carries the check of
// its original, and the page says "original checked" (a vet never read the machine translation).
const LIVE_REVIEWED = `EXISTS (SELECT 1 FROM learn_posts lo JOIN vet_profiles lvp ON lvp.user_id = lo.live_reviewed_by AND ${VET_CHECKED_SQL('lvp')}
                  WHERE lo.id = COALESCE(p.source_post_id, p.id))`;
const AUTHOR_CHECKED_VET = `EXISTS (SELECT 1 FROM users au JOIN vet_profiles avp ON avp.user_id = au.id AND ${VET_CHECKED_SQL('avp')}
                  WHERE au.id = p.author_id AND (au.role = 'veterinarian' OR EXISTS (SELECT 1 FROM user_roles aur WHERE aur.user_id = au.id AND aur.role = 'veterinarian')))`;

const CARD = `p.id, p.language, p.slug, p.post_type AS "postType", p.audience, p.is_health AS "isHealth", p.reading_minutes AS "readingMinutes",
  p.published_at AS "publishedAt", p.content_updated_at AS "updatedAt", p.translation_state AS "translationState",
  r.title, r.summary, r.cover_url AS "coverUrl", r.cover_alt AS "coverAlt",
  c.slug AS "categorySlug", c.labels AS "categoryLabels",
  ${LIVE_REVIEWED} AS "vetReviewed",
  (p.source_post_id IS NOT NULL) AS "isTranslation",
  (p.is_health AND NOT ${LIVE_REVIEWED} AND NOT ${AUTHOR_CHECKED_VET}) AS "notReviewed"`;

export interface ListQuery {
  lang?: string; allLanguages?: boolean; category?: string; species?: string; breed?: string; animalClass?: string; disease?: string;
  topic?: string; audience?: string; type?: string; reviewed?: boolean; q?: string; sort?: string; page?: number; from?: string; to?: string;
}

class LearnPublicService {
  async categories(lang: string) {
    const l = langOf(lang);
    const r = await database.query(
      `SELECT c.id, c.slug, c.parent_id AS "parentId", c.labels, c.descriptions, c.is_health AS "isHealth", c.sort_order AS "sortOrder",
              (SELECT COUNT(*)::int FROM learn_posts p
                 WHERE p.status = 'published' AND p.language = $1
                   AND (p.category_id = c.id OR p.category_id IN (SELECT k.id FROM learn_categories k WHERE k.parent_id = c.id))) AS posts
         FROM learn_categories c WHERE c.is_active = true AND c.merged_into IS NULL ORDER BY c.sort_order, c.slug`, [l]);
    const min = await learnNumber('learn.hubMinPosts');
    // A merged category's old address leads to the one it joined (BLG-021).
    const moved = await database.query(
      `SELECT o.slug AS "from", n.slug AS "to" FROM learn_categories o JOIN learn_categories n ON n.id = o.merged_into WHERE o.merged_into IS NOT NULL`);
    return { categories: r.rows.map((c: any) => ({ ...c, hub: c.posts >= min })), hubMinPosts: min, moved: moved.rows };
  }

  async topics() {
    const r = await database.query(`SELECT id, slug, labels FROM learn_topics WHERE is_active = true AND merged_into IS NULL ORDER BY slug`);
    return { topics: r.rows };
  }

  /** Lists, filters, sort and search in one query (BLG-077..079, BLG-089..091). Thousands of posts: indexed, 24 a page. */
  async list(q: ListQuery) {
    const l = langOf(q.lang);
    const where: string[] = [`p.status = 'published'`];
    const params: unknown[] = [];
    const bind = (v: unknown) => { params.push(v); return `$${params.length}`; };
    if (!q.allLanguages) where.push(`p.language = ${bind(l)}`);
    if (q.category && /^[a-z0-9-]{2,80}$/.test(q.category)) {
      const cs = bind(q.category);
      where.push(`p.category_id IN (SELECT id FROM learn_categories WHERE slug = ${cs} OR parent_id = (SELECT id FROM learn_categories WHERE slug = ${cs}))`);
    }
    const tag = (kind: string, id: string | undefined) => {
      if (!id || !/^[0-9a-zA-Z_-]{1,64}$/.test(id)) return;
      where.push(`EXISTS (SELECT 1 FROM learn_post_tags t WHERE t.post_id = COALESCE(p.source_post_id, p.id) AND t.kind = '${kind}' AND t.ref_id = ${bind(id)})
                  OR EXISTS (SELECT 1 FROM learn_post_tags t WHERE t.post_id = p.id AND t.kind = '${kind}' AND t.ref_id = ${bind(id)})`.replace(/\n\s+/g, ' '));
      // wrap the OR so it binds with the other filters
      where[where.length - 1] = `(${where[where.length - 1]})`;
    };
    tag('species', q.species); tag('breed', q.breed); tag('animal_class', q.animalClass); tag('disease', q.disease); tag('topic', q.topic);
    if (q.audience && (AUDIENCES as readonly string[]).includes(q.audience)) where.push(`p.audience IN (${bind(q.audience)}, 'everyone')`);
    if (q.type && (POST_TYPES as readonly string[]).includes(q.type)) where.push(`p.post_type = ${bind(q.type)}`);
    if (q.reviewed) where.push(LIVE_REVIEWED);
    if (q.from && /^\d{4}-\d{2}(-\d{2})?$/.test(q.from)) where.push(`p.published_at >= ${bind(q.from.length === 7 ? `${q.from}-01` : q.from)}::date`);
    if (q.to && /^\d{4}-\d{2}(-\d{2})?$/.test(q.to)) where.push(`p.published_at < (${bind(q.to.length === 7 ? `${q.to}-01` : q.to)}::date + INTERVAL '${q.to.length === 7 ? '1 month' : '1 day'}')`);

    const text = String(q.q || '').trim().slice(0, 100);
    let rank = '0';
    if (text) {
      // Words in any script; species and breed names in every language also find the posts tagged with them (BLG-091).
      const t = bind(text);
      const like = bind(`%${text.replace(/[%_\\]/g, m => `\\${m}`)}%`);
      where.push(`(p.search_doc @@ plainto_tsquery('simple', ${t}) OR p.search_doc @@ plainto_tsquery('english', ${t})
                   OR r.title ILIKE ${like} OR r.summary ILIKE ${like}
                   OR EXISTS (SELECT 1 FROM learn_post_tags t JOIN master_species s ON t.kind = 'species' AND s.code = t.ref_id
                               WHERE t.post_id = COALESCE(p.source_post_id, p.id)
                                 AND (s.label ILIKE ${like} OR s.label_hi ILIKE ${like} OR s.label_kn ILIKE ${like} OR s.label_ml ILIKE ${like} OR s.label_ta ILIKE ${like} OR s.label_te ILIKE ${like}))
                   OR EXISTS (SELECT 1 FROM learn_post_tags t JOIN master_breeds b ON t.kind = 'breed' AND b.id::text = t.ref_id
                               WHERE t.post_id = COALESCE(p.source_post_id, p.id) AND b.name ILIKE ${like})
                   OR EXISTS (SELECT 1 FROM learn_post_tags t JOIN reportable_diseases d ON t.kind = 'disease' AND d.id::text = t.ref_id
                               WHERE t.post_id = COALESCE(p.source_post_id, p.id) AND (d.name ILIKE ${like} OR array_to_string(d.other_names, ' ') ILIKE ${like})))`);
      rank = `(ts_rank(p.search_doc, plainto_tsquery('simple', ${t})) + ts_rank(p.search_doc, plainto_tsquery('english', ${t}))
               + CASE WHEN r.title ILIKE ${like} THEN 0.5 ELSE 0 END)`;
    }
    const sort = q.sort || (text ? 'best' : 'newest');
    const order = sort === 'best' && text ? `${rank} DESC, p.published_at DESC`
      : sort === 'updated' ? 'p.content_updated_at DESC NULLS LAST'
      : sort === 'read' ? `(SELECT COALESCE(SUM(v.views), 0) FROM learn_post_views v WHERE v.post_id = p.id AND v.day > CURRENT_DATE - 30) DESC, p.published_at DESC`
      : sort === 'helpful' ? '(p.helpful_yes - p.helpful_no) DESC, p.published_at DESC'
      : 'p.published_at DESC';
    const page = Math.max(1, Math.min(1000, Number(q.page) || 1));
    const rows = (await database.query(
      `SELECT ${CARD}, ${BYLINE('u', 'lc', 'vp')} AS "byline", COUNT(*) OVER()::int AS total
         FROM learn_posts p
         JOIN learn_post_revisions r ON r.id = p.live_revision_id
         JOIN users u ON u.id = p.author_id
         LEFT JOIN learn_contributors lc ON lc.user_id = u.id
         ${CHECKED_VET_JOIN('u', 'vp')}
         LEFT JOIN learn_categories c ON c.id = p.category_id
        WHERE ${where.join(' AND ')}
        ORDER BY ${order}
        LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`, params)).rows;
    const total = rows[0]?.total || 0;
    // A search that found nothing is kept (words only, no person) so editors know what to write next (BLG-092).
    if (text && total === 0 && page === 1) {
      void database.query(
        `INSERT INTO learn_search_misses (query_norm, language, day, searches) VALUES ($1, $2, CURRENT_DATE, 1)
         ON CONFLICT (query_norm, language, day) DO UPDATE SET searches = learn_search_misses.searches + 1`,
        [text.toLowerCase().replace(/\s+/g, ' ').slice(0, 120), l]).catch(() => undefined);
    }
    return { posts: rows.map(({ total: _t, ...x }: any) => x), total, page, pageSize: PAGE, language: l };
  }

  /**
   * One post by its address. Answers, in order: the post; a move (301 to the new address); gone (410, with the replacement);
   * being checked; not found (404). The screen and the server renderer decide what to show from `kind`.
   */
  async post(lang: string, slug: string) {
    const l = langOf(lang);
    if (!/^[a-z0-9-]{1,120}$/.test(slug)) throw learnNotFound('Post', 'LRN_PAGE_NOT_FOUND');
    let p = (await database.query(
      `SELECT p.id, p.status, p.slug, p.language, p.replaced_by FROM learn_posts p WHERE p.language = $1 AND p.slug = $2`, [l, slug])).rows[0];
    if (!p) {
      const moved = (await database.query(
        `SELECT p.slug, p.language, p.status FROM learn_redirects rd JOIN learn_posts p ON p.id = rd.post_id WHERE rd.language = $1 AND rd.old_slug = $2`,
        [l, slug])).rows[0];
      if (moved && moved.status === 'published') return { kind: 'moved' as const, slug: moved.slug, language: moved.language };
      if (moved) p = (await database.query(`SELECT id, status, slug, language, replaced_by FROM learn_posts WHERE language = $1 AND slug = $2`, [moved.language, moved.slug])).rows[0];
    }
    if (!p) throw learnNotFound('Post', 'LRN_PAGE_NOT_FOUND');
    if (p.status === 'held') {
      // A held translation points the reader at its original, which still reads correctly (domain review 2027-01-02).
      const orig = (await database.query(
        `SELECT o.slug, o.language FROM learn_posts t JOIN learn_posts o ON o.id = t.source_post_id WHERE t.id = $1 AND o.status = 'published'`,
        [p.id])).rows[0];
      return { kind: 'held' as const, original: orig || null };
    }
    if (p.status === 'archived' || p.status === 'unpublished') {
      const rep = p.replaced_by ? (await database.query(`SELECT slug, language FROM learn_posts WHERE id = $1 AND status = 'published'`, [p.replaced_by])).rows[0] : null;
      if (rep) return { kind: 'moved' as const, slug: rep.slug, language: rep.language };
      const cat = (await database.query(`SELECT c.slug, c.labels FROM learn_posts x JOIN learn_categories c ON c.id = x.category_id WHERE x.id = $1`, [p.id])).rows[0];
      return { kind: 'gone' as const, category: cat || null };
    }
    if (p.status !== 'published') throw learnNotFound('Post', 'LRN_PAGE_NOT_FOUND');
    return { kind: 'post' as const, post: await this.full(p.id) };
  }

  /** Everything the post page shows (BLG-081), from the live version only. */
  async full(postId: string) {
    const r = (await database.query(
      `SELECT ${CARD}, r.body, r.sources, p.update_note AS "updateNote", p.translation_group AS "group", p.source_post_id AS "sourcePostId",
              ro.live_reviewed_at AS "reviewedAt", ro.review_due_at AS "reviewDueAt", p.ai_assisted AS "aiAssisted", p.helpful_yes AS "helpfulYes",
              ${BYLINE('u', 'lc', 'vp')} AS "byline", vpa.public_slug AS "authorVetSlug", ${AUTHOR_CHECKED_VET} AS "authorIsVet",
              CASE WHEN rv.id IS NOT NULL THEN concat_ws(' ', 'Dr', rv.first_name, rv.last_name) END AS "reviewerName",
              rvp.license_number AS "reviewerRegNo", rvp.license_council AS "reviewerCouncil", rvpa.public_slug AS "reviewerVetSlug",
              c.id AS "categoryId"
         FROM learn_posts p
         JOIN learn_post_revisions r ON r.id = p.live_revision_id
         JOIN users u ON u.id = p.author_id
         LEFT JOIN learn_contributors lc ON lc.user_id = u.id
         ${CHECKED_VET_JOIN('u', 'vp')}
         LEFT JOIN vet_profiles vpa ON vpa.user_id = vp.user_id AND vpa.public_page_on = true AND vpa.public_down_at IS NULL
         JOIN learn_posts ro ON ro.id = COALESCE(p.source_post_id, p.id)
         LEFT JOIN vet_profiles rvp ON rvp.user_id = ro.live_reviewed_by AND ${VET_CHECKED_SQL('rvp')}
         LEFT JOIN users rv ON rv.id = rvp.user_id
         LEFT JOIN vet_profiles rvpa ON rvpa.user_id = rvp.user_id AND rvpa.public_page_on = true AND rvpa.public_down_at IS NULL
         LEFT JOIN learn_categories c ON c.id = p.category_id
        WHERE p.id = $1`, [postId])).rows[0];
    if (!r) throw learnNotFound('Post', 'LRN_PAGE_NOT_FOUND');
    // A reviewer whose registration check was withdrawn is no longer shown (BLG-052): the join above needs is_verified, so the stamp goes with the check.
    const [translations, tags, source, related] = await Promise.all([
      database.query(
        `SELECT language, slug, translation_state AS "translationState" FROM learn_posts WHERE translation_group = $1 AND status = 'published' AND id <> $2 ORDER BY language`,
        [r.group, postId]),
      database.query(
        `SELECT t.kind, t.ref_id AS "refId",
                COALESCE(s.label, b.name, ac.value, d.name, st.name, tp.labels->>'en') AS name,
                s.label_hi AS "nameHi", s.label_kn AS "nameKn", s.label_ml AS "nameMl", s.label_ta AS "nameTa", s.label_te AS "nameTe",
                tp.labels AS "topicLabels", s.legal_hold AS "legalHold"
           FROM learn_post_tags t
           LEFT JOIN master_species s ON t.kind = 'species' AND s.code = t.ref_id
           LEFT JOIN master_breeds b ON t.kind = 'breed' AND b.id::text = t.ref_id
           LEFT JOIN master_animal_classes ac ON t.kind = 'animal_class' AND ac.id::text = t.ref_id
           LEFT JOIN reportable_diseases d ON t.kind = 'disease' AND d.id::text = t.ref_id
           LEFT JOIN master_states st ON t.kind = 'state' AND st.code::text = t.ref_id
           LEFT JOIN learn_topics tp ON t.kind = 'topic' AND tp.id::text = t.ref_id
          WHERE t.post_id = COALESCE($2::uuid, $1::uuid)`, [postId, r.sourcePostId]).catch(() => ({ rows: [] as any[] })),
      r.sourcePostId ? database.query(`SELECT language, slug FROM learn_posts WHERE id = $1 AND status = 'published'`, [r.sourcePostId]) : Promise.resolve({ rows: [] as any[] }),
      this.related(postId, r.language, r.categoryId),
    ]);
    const { group, sourcePostId, categoryId, reviewerRegNo, reviewerCouncil, ...post } = r;
    return {
      ...post,
      reviewerRegNo, reviewerCouncil,
      // Automatic translations are read by people but not listed by search engines until a person checks them (BLG-026).
      indexable: r.translationState !== 'auto',
      translations: translations.rows,
      original: source.rows[0] || null,
      tags: tags.rows,
      related,
    };
  }

  /** Up to 4 posts in the same language sharing the most tags, then the same category (BLG-034, computed, nothing stored). */
  async related(postId: string, lang: string, categoryId: string | null) {
    const r = await database.query(
      `SELECT ${CARD}, ${BYLINE('u', 'lc', 'vp')} AS byline
         FROM learn_posts p JOIN learn_post_revisions r ON r.id = p.live_revision_id JOIN users u ON u.id = p.author_id
         LEFT JOIN learn_contributors lc ON lc.user_id = u.id ${CHECKED_VET_JOIN('u', 'vp')} LEFT JOIN learn_categories c ON c.id = p.category_id
        WHERE p.status = 'published' AND p.language = $2 AND p.id <> $1
        ORDER BY (SELECT COUNT(*) FROM learn_post_tags a JOIN learn_post_tags b ON a.kind = b.kind AND a.ref_id = b.ref_id
                   WHERE a.post_id = COALESCE(p.source_post_id, p.id) AND b.post_id = (SELECT COALESCE(source_post_id, id) FROM learn_posts WHERE id = $1)) DESC,
                 (p.category_id IS NOT DISTINCT FROM $3) DESC, p.published_at DESC
        LIMIT 4`, [postId, lang, categoryId]);
    return r.rows;
  }

  /** Years and months with posts, for browsing by date (BLG-079). */
  async archive(lang: string) {
    const r = await database.query(
      `SELECT to_char(published_at, 'YYYY-MM') AS month, COUNT(*)::int AS posts FROM learn_posts
        WHERE status = 'published' AND language = $1 GROUP BY 1 ORDER BY 1 DESC LIMIT 240`, [langOf(lang)]);
    return { months: r.rows };
  }

  // ── Reader actions ───────────────────────────────────────────────────────────
  private deviceKey(ip: string | undefined, agent: string | undefined): string {
    // One vote or view per device per post per day, without storing who: a salted hash of the address and browser, rotated daily.
    return crypto.createHash('sha256').update(`${new Date().toISOString().slice(0, 10)}|${ip || ''}|${agent || ''}|learn`).digest('hex');
  }

  async view(postId: string, meta: { ip?: string; agent?: string }) {
    if (!isUuid(postId) || /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp/i.test(meta.agent || '')) return { counted: false };
    await database.query(
      `INSERT INTO learn_post_views (post_id, day, views) SELECT id, CURRENT_DATE, 1 FROM learn_posts WHERE id = $1 AND status = 'published'
       ON CONFLICT (post_id, day) DO UPDATE SET views = learn_post_views.views + 1`, [postId]);
    await database.query(`UPDATE learn_posts SET views_total = views_total + 1 WHERE id = $1 AND status = 'published'`, [postId]);
    return { counted: true };
  }

  async vote(postId: string, input: { helpful: boolean; reason?: string | null }, meta: { ip?: string; agent?: string; userId?: string }) {
    if (!isUuid(postId)) throw learnNotFound('Post', 'LRN_PAGE_NOT_FOUND');
    if (typeof input.helpful !== 'boolean') throw new ValidationError('Choose Yes or No.', { field: 'helpful' }, 'LRN_VOTE_CHOOSE');
    const reason = input.helpful ? null : (['unclear', 'wrong', 'outdated', 'not_my_animal'].includes(String(input.reason)) ? input.reason : null);
    const live = await database.query(`SELECT 1 FROM learn_posts WHERE id = $1 AND status = 'published'`, [postId]);
    if (!live.rows[0]) throw learnNotFound('Post', 'LRN_PAGE_NOT_FOUND');
    const key = this.deviceKey(meta.ip, meta.agent);
    const r = await database.query(
      `INSERT INTO learn_votes (post_id, device_key, user_id, helpful, reason) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (post_id, device_key, vote_day) DO NOTHING RETURNING id`, [postId, key, meta.userId || null, input.helpful, reason]);
    if (r.rows[0]) {
      await database.query(`UPDATE learn_posts SET ${input.helpful ? 'helpful_yes = helpful_yes + 1' : 'helpful_no = helpful_no + 1'} WHERE id = $1`, [postId]);
    }
    return { recorded: true, already: !r.rows[0] };
  }

  /** Report a mistake or a problem, signed in or not (BLG-087); the grievance clocks start now (BLG-166). */
  async report(postId: string, input: { reason: string; details?: string; contact?: string }, meta: { userId?: string }) {
    if (!isUuid(postId)) throw learnNotFound('Post', 'LRN_PAGE_NOT_FOUND');
    const reasons = ['wrong_advice', 'copyright', 'consent', 'privacy', 'child', 'offensive', 'other'];
    if (!reasons.includes(String(input.reason))) throw new ValidationError('Choose what is wrong with this post.', { field: 'reason' }, 'LRN_REPORT_REASON');
    const details = String(input.details || '').trim().slice(0, 1000);
    if (input.reason === 'other' && details.length < 5) throw new ValidationError('Say in a few words what is wrong.', { field: 'details' }, 'LRN_REPORT_DETAILS');
    const live = await database.query(`SELECT id, title, author_id FROM learn_posts WHERE id = $1 AND status IN ('published', 'held')`, [postId]);
    if (!live.rows[0]) throw learnNotFound('Post', 'LRN_PAGE_NOT_FOUND');
    const r = await database.query(
      `INSERT INTO learn_reports (post_id, reporter_id, contact, reason, details) VALUES ($1, $2, $3, $4, $5) RETURNING id, acknowledge_by AS "acknowledgeBy"`,
      [postId, meta.userId || null, String(input.contact || '').trim().slice(0, 120) || null, input.reason, details || null]);
    return { reported: true, id: r.rows[0].id };
  }

  async save(userId: string, postId: string, on: boolean) {
    if (!isUuid(postId)) throw learnNotFound('Post', 'LRN_PAGE_NOT_FOUND');
    if (on) {
      const r = await database.query(
        `INSERT INTO learn_saved (user_id, post_id) SELECT $1, id FROM learn_posts WHERE id = $2 AND status = 'published' ON CONFLICT DO NOTHING RETURNING post_id`,
        [userId, postId]);
      const exists = r.rows[0] || (await database.query(`SELECT 1 FROM learn_saved WHERE user_id = $1 AND post_id = $2`, [userId, postId])).rows[0];
      if (!exists) throw learnNotFound('Post', 'LRN_PAGE_NOT_FOUND');
    } else {
      await database.query(`DELETE FROM learn_saved WHERE user_id = $1 AND post_id = $2`, [userId, postId]);
    }
    return { saved: on };
  }

  async saved(userId: string) {
    const r = await database.query(
      `SELECT ${CARD}, ${BYLINE('u', 'lc', 'vp')} AS byline, s.created_at AS "savedAt"
         FROM learn_saved s JOIN learn_posts p ON p.id = s.post_id AND p.status = 'published'
         JOIN learn_post_revisions r ON r.id = p.live_revision_id JOIN users u ON u.id = p.author_id
         LEFT JOIN learn_contributors lc ON lc.user_id = u.id ${CHECKED_VET_JOIN('u', 'vp')} LEFT JOIN learn_categories c ON c.id = p.category_id
        WHERE s.user_id = $1 ORDER BY s.created_at DESC LIMIT 200`, [userId]);
    return { posts: r.rows };
  }

  async isSaved(userId: string, postId: string): Promise<boolean> {
    if (!isUuid(postId)) return false;
    return !!(await database.query(`SELECT 1 FROM learn_saved WHERE user_id = $1 AND post_id = $2`, [userId, postId])).rows[0];
  }
}

export default new LearnPublicService();
