import database from '../../utils/database';
import { VET_CHECKED_SQL } from '../VetProfileService';
import { healthNames } from './healthNames';
import logger from '../../utils/logger';
import { ConflictError, ForbiddenError, ValidationError } from '../../utils/errors';
import { learnNotFound } from './learnErrors';
import LearnAccess, { LearnActor, Capability } from './LearnAccessService';
import {
  Block, Lang, LANGS, POST_TYPES, AUDIENCES, validateBlocks, sourceSchema, blockTexts, mediaUrls, imagesMissingAlt,
  readingMinutes, slugify, looksLikeHealth, healthReason, namesIn, RESERVED_SLUGS,
} from './blocks';
import { learnNumber } from './learnSettings';

/**
 * Learn posts: writing, review, publishing, scheduling, archiving (WP-25, docs/modules/blog-ledger.md).
 * Every permission question goes to LearnAccessService; this file does the work.
 *
 * The working copy is the row itself; readers see live_revision_id. So a published post being corrected stays as it was for
 * readers until the change is published (BLG-049). Every submit, publish and restore also keeps a snapshot (BLG-048).
 */

export const TERMS_VERSION = '2027-01-02';
const POST_COLS = `p.id, p.translation_group AS "translationGroup", p.language, p.source_post_id AS "sourcePostId",
  p.translation_state AS "translationState", p.post_type AS "postType", p.category_id AS "categoryId", p.audience, p.status,
  p.title, p.summary, p.slug, p.slug_draft AS "slugDraft", p.cover_url AS "coverUrl", p.cover_alt AS "coverAlt", p.body, p.sources,
  p.live_revision_id AS "liveRevisionId", p.has_pending_changes AS "hasPendingChanges", p.is_health AS "isHealth",
  p.author_id AS "authorId", p.requested_reviewer_id AS "requestedReviewerId", p.reviewer_id AS "reviewerId",
  p.reviewed_at AS "reviewedAt", p.reviewed_revision AS "reviewedRevision", p.review_due_at AS "reviewDueAt",
  p.submitted_at AS "submittedAt", p.unreviewed_publish_at AS "unreviewedPublishAt", p.ai_assisted AS "aiAssisted",
  p.scheduled_for AS "scheduledFor", p.published_at AS "publishedAt", p.content_updated_at AS "contentUpdatedAt",
  p.update_note AS "updateNote", p.archived_at AS "archivedAt", p.archive_reason AS "archiveReason", p.replaced_by AS "replacedBy",
  p.held_at AS "heldAt", p.held_reason AS "heldReason", p.reading_minutes AS "readingMinutes", p.revision,
  p.editing_by AS "editingBy", p.editing_at AS "editingAt", p.helpful_yes AS "helpfulYes", p.helpful_no AS "helpfulNo",
  p.views_total AS "views", p.created_at AS "createdAt", p.updated_at AS "updatedAt"`;

export interface PostPatch {
  title?: string; summary?: string; slug?: string | null; coverUrl?: string | null; coverAlt?: string | null;
  body?: unknown; sources?: unknown; postType?: string; categoryId?: string | null; audience?: string; language?: string;
  aiAssisted?: boolean; tags?: { kind: string; refId: string }[];
}

const TAG_KINDS = ['species', 'breed', 'animal_class', 'disease', 'state', 'topic'];
const isUuid = (s: unknown) => typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

async function notify(userId: string, titleCode: string, title: string, bodyCode: string, body: string, params: Record<string, string>, link: string): Promise<void> {
  try {
    const NotificationService = (await import('../NotificationService')).default;
    await NotificationService.createNotification(userId, 'system', title, body, 'in_app', {
      link, i18n: { title: { code: titleCode }, body: { code: bodyCode, params } },
    });
  } catch (err: any) {
    logger.warn('Learn notice not sent', { userId, code: bodyCode, error: err?.message });
  }
}

async function audit(userId: string, action: string, postId: string, details: Record<string, unknown> = {}): Promise<void> {
  try {
    await database.query(
      `INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, $2, 'learn_posts', 'learn_post', $3, $4)`,
      [userId, action, postId, JSON.stringify(details)]);
  } catch (err: any) {
    logger.warn('Learn audit row not written', { action, postId, error: err?.message });
  }
}

class LearnPostService {
  // ── Contributor (terms and credit) ──────────────────────────────────────────
  async me(userId: string) {
    const a = await LearnAccess.actor(userId);
    const r = await database.query(
      `SELECT lc.byline_mode AS "bylineMode", lc.byline_descriptor AS "bylineDescriptor", lc.district, lc.bio, lc.author_page AS "authorPage",
              lc.terms_version AS "termsVersion", lc.terms_accepted_at AS "termsAcceptedAt"
         FROM learn_contributors lc WHERE lc.user_id = $1`, [userId]);
    return {
      canWrite: !a.writingStopped,
      writingStopped: a.writingStopped,
      termsAccepted: a.termsAccepted,
      termsVersion: TERMS_VERSION,
      isEditor: LearnAccess.isEditor(a),
      isReviewer: LearnAccess.isReviewer(a),
      isAdmin: a.isAdmin,
      isCheckedVet: a.isCheckedVet,
      capabilities: Array.from(a.caps),
      profile: r.rows[0] || { bylineMode: 'full_name', bylineDescriptor: null, district: null, bio: null, authorPage: false },
    };
  }

  async saveMe(userId: string, input: { acceptTerms?: boolean; bylineMode?: string; bylineDescriptor?: string | null; district?: string | null; bio?: string | null; authorPage?: boolean }) {
    const a = await LearnAccess.actor(userId);
    LearnAccess.assertCanWrite(a);
    if (!a.termsAccepted && input.acceptTerms !== true) {
      throw new ValidationError('Please read and accept the writer terms first. They say what you agree to when you write for Learn.', { field: 'acceptTerms' }, 'LRN_TERMS_NEEDED');
    }
    const mode = ['full_name', 'first_name_district', 'descriptor'].includes(String(input.bylineMode)) ? input.bylineMode : 'full_name';
    if (mode === 'descriptor' && !String(input.bylineDescriptor || '').trim()) {
      throw new ValidationError('Write how you want to be named, for example "a dairy farmer in Salem".', { field: 'bylineDescriptor' }, 'LRN_BYLINE_NEEDED');
    }
    await database.query(
      `INSERT INTO learn_contributors (user_id, terms_version, terms_accepted_at, byline_mode, byline_descriptor, district, bio, author_page)
       VALUES ($1, $2, CASE WHEN $3 THEN NOW() END, $4, $5, $6, $7, $8)
       ON CONFLICT (user_id) DO UPDATE SET
         terms_version = CASE WHEN $3 THEN EXCLUDED.terms_version ELSE learn_contributors.terms_version END,
         terms_accepted_at = CASE WHEN $3 THEN NOW() ELSE learn_contributors.terms_accepted_at END,
         byline_mode = EXCLUDED.byline_mode, byline_descriptor = EXCLUDED.byline_descriptor, district = EXCLUDED.district,
         bio = EXCLUDED.bio, author_page = EXCLUDED.author_page, updated_at = NOW()`,
      [userId, TERMS_VERSION, input.acceptTerms === true, mode, String(input.bylineDescriptor || '').trim().slice(0, 80) || null,
        String(input.district || '').trim().slice(0, 80) || null, String(input.bio || '').trim().slice(0, 400) || null, input.authorPage === true]);
    return this.me(userId);
  }

  // ── Desk lists ───────────────────────────────────────────────────────────────
  async desk(userId: string, q: { box?: string; status?: string; type?: string; language?: string; categoryId?: string; search?: string; sort?: string; page?: number }) {
    const a = await LearnAccess.actor(userId);
    const where: string[] = [];
    const params: unknown[] = [];
    const add = (sql: string, v: unknown) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };
    const box = q.box || 'mine';
    if (box === 'mine') add('p.author_id = ?', userId);
    else if (box === 'review') {
      if (!LearnAccess.isEditor(a) && !LearnAccess.isReviewer(a)) add('p.requested_reviewer_id = ?', userId);
      params.push(userId);
      where.push(`(p.status IN ('in_review', 'approved') OR (p.status = 'published' AND p.submitted_at IS NOT NULL)) AND p.author_id <> $${params.length}`);
      if (!LearnAccess.isEditor(a)) where.push(`p.is_health = true`);
    } else if (box === 'all') {
      LearnAccess.assertEditor(a);
    } else {
      throw new ValidationError('That list does not exist. Choose My posts, Waiting for review or All posts.', undefined, 'LRN_BAD_LIST');
    }
    if (q.status && /^[a-z_]{3,20}$/.test(q.status)) add('p.status = ?', q.status);
    if (q.type && (POST_TYPES as readonly string[]).includes(q.type)) add('p.post_type = ?', q.type);
    if (q.language && (LANGS as readonly string[]).includes(q.language)) add('p.language = ?', q.language);
    if (q.categoryId && isUuid(q.categoryId)) add('p.category_id = ?', q.categoryId);
    if (q.search && q.search.trim()) add(`p.title ILIKE '%' || ? || '%'`, q.search.trim().slice(0, 80));
    // Automatic translations are reached from their original, not listed one by one on the desk.
    if (box !== 'all') where.push(`p.translation_state IN ('original', 'checked')`);
    const order = q.sort === 'created' ? 'p.created_at DESC' : q.sort === 'published' ? 'p.published_at DESC NULLS LAST' : 'p.updated_at DESC';
    const page = Math.max(1, Math.min(500, Number(q.page) || 1));
    const r = await database.query(
      `SELECT p.id, p.title, p.language, p.post_type AS "postType", p.status, p.is_health AS "isHealth", p.updated_at AS "updatedAt",
              p.published_at AS "publishedAt", p.scheduled_for AS "scheduledFor", p.submitted_at AS "submittedAt",
              p.has_pending_changes AS "hasPendingChanges", p.translation_state AS "translationState", p.reviewer_id AS "reviewerId",
              p.review_due_at AS "reviewDueAt", p.cover_url AS "coverUrl", p.author_id AS "authorId",
              concat_ws(' ', u.first_name, u.last_name) AS "authorName",
              (SELECT COUNT(*)::int FROM learn_review_comments c WHERE c.post_id = p.id AND c.resolved_at IS NULL) AS "openComments",
              COUNT(*) OVER()::int AS total
         FROM learn_posts p JOIN users u ON u.id = p.author_id
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY ${order}
        LIMIT 30 OFFSET ${(page - 1) * 30}`, params);
    return { posts: r.rows.map(({ total, ...x }: any) => x), total: r.rows[0]?.total || 0, page, pageSize: 30 };
  }

  // ── One post on the desk ─────────────────────────────────────────────────────
  async get(userId: string, postId: string) {
    const { actor, post } = await LearnAccess.assertView(userId, postId);
    const r = await database.query(`SELECT ${POST_COLS} FROM learn_posts p WHERE p.id = $1`, [postId]);
    const p = r.rows[0];
    const [tags, comments, revisions, group] = await Promise.all([
      database.query(`SELECT kind, ref_id AS "refId" FROM learn_post_tags WHERE post_id = $1 ORDER BY kind, ref_id`, [postId]),
      database.query(
        `SELECT c.id, c.block_id AS "blockId", c.body, c.rev_no AS "revNo", c.created_at AS "createdAt", c.resolved_at AS "resolvedAt",
                concat_ws(' ', u.first_name, u.last_name) AS "authorName", c.author_id AS "authorId"
           FROM learn_review_comments c LEFT JOIN users u ON u.id = c.author_id WHERE c.post_id = $1 ORDER BY c.created_at`, [postId]),
      database.query(`SELECT COUNT(*)::int AS n FROM learn_post_revisions WHERE post_id = $1`, [postId]),
      database.query(
        `SELECT id, language, translation_state AS "translationState", status, slug FROM learn_posts WHERE translation_group = $1 ORDER BY language`,
        [p.translationGroup]),
    ]);
    return {
      post: { ...p, tags: tags.rows },
      comments: comments.rows,
      revisionCount: revisions.rows[0].n,
      translations: group.rows.filter((x: any) => x.id !== postId),
      readiness: await this.readiness(p),
      ...(await this.healthWhy(p)),
      can: {
        edit: LearnAccess.canEdit(actor, post) && !actor.writingStopped,
        submit: post.author_id === userId || LearnAccess.isEditor(actor),
        review: post.is_health && actor.isCheckedVet && post.author_id !== userId && (LearnAccess.isReviewer(actor) || post.requested_reviewer_id === userId),
        publish: LearnAccess.isEditor(actor),
        publishWithoutReview: actor.isAdmin,
        archive: LearnAccess.isEditor(actor),
        checkTranslation: p.translationState === 'auto' && (LearnAccess.isEditor(actor) || LearnAccess.isReviewer(actor) || post.author_id === userId),
      },
      healthRule: await this.healthRule(p, actor, false),
    };
  }

  /** Why the post counts as health content (the word that made it so) and which banned medicines it names, for the editor. */
  async healthWhy(p: any): Promise<{ healthWord: string | null; bannedNamed: { name: string; appliesTo: string; basis: string | null }[] }> {
    const texts = [p.title || '', p.summary || '', ...blockTexts(Array.isArray(p.body) ? p.body : [])];
    const hn = await healthNames();
    const bannedNamed = hn.banned
      .filter(b => namesIn(texts, b.names).length > 0 && (b.appliesTo === 'all' || p.audience !== 'pet_parent'))
      .map(b => ({ name: b.name, appliesTo: b.appliesTo, basis: b.basis }));
    return { healthWord: healthReason(texts, [...hn.diseases, ...hn.banned.flatMap(b => b.names)]), bannedNamed };
  }

  /** What still stops this post from being sent for review (BLG-029, BLG-116): said per item, the screen shows each. */
  async readiness(p: any): Promise<string[]> {
    const miss: string[] = [];
    const body: Block[] = Array.isArray(p.body) ? p.body : [];
    if (String(p.title || '').trim().length < 10) miss.push('title');
    if (String(p.summary || '').trim().length < 30) miss.push('summary');
    if (!p.categoryId) miss.push('category');
    if (body.length === 0) miss.push('body');
    if (imagesMissingAlt(body, p.coverUrl, p.coverAlt).length) miss.push('alt');
    const health = !!(p.isHealth ?? p.is_health) || p.postType === 'guide';
    // Every health post says when to call a vet; guides and health how-tos name their sources (domain review 2027-01-02).
    if (health && !body.some(b => b.type === 'callout' && b.kind === 'see_vet')) miss.push('seeVet');
    if ((p.postType === 'guide' || (health && p.postType === 'how_to')) && (!Array.isArray(p.sources) || p.sources.length === 0)) miss.push('sources');
    if (p.postType === 'video' && !body.some(b => b.type === 'video')) miss.push('video');
    if (p.postType === 'photo_story' && !body.some(b => b.type === 'gallery')) miss.push('gallery');
    if (p.postType === 'how_to' && !body.some(b => b.type === 'step')) miss.push('steps');
    return miss;
  }

  /** Whether a health post may go live now, and by which of the owner's three ways (BLG-040, BLG-158). */
  async healthRule(p: any, actor: LearnActor, override: boolean): Promise<{ ok: boolean; how: 'not_health' | 'reviewed' | 'author_vet' | 'admin_override' | null }> {
    if (!p.isHealth && !p.is_health) return { ok: true, how: 'not_health' };
    const revision = p.revision;
    const reviewerId = p.reviewerId ?? p.reviewer_id;
    const reviewedRevision = p.reviewedRevision ?? p.reviewed_revision;
    if (reviewerId && reviewerId !== (p.authorId ?? p.author_id) && reviewedRevision === revision) {
      const v = await database.query(
        `SELECT 1 FROM users u JOIN vet_profiles vp ON vp.user_id = u.id
          WHERE u.id = $1 AND ${VET_CHECKED_SQL('vp')}
            AND (u.role = 'veterinarian' OR EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = u.id AND ur.role = 'veterinarian'))`, [reviewerId]);
      if (v.rows[0]) return { ok: true, how: 'reviewed' };
    }
    const authorVet = await database.query(
      `SELECT 1 FROM users u JOIN vet_profiles vp ON vp.user_id = u.id
        WHERE u.id = $1 AND ${VET_CHECKED_SQL('vp')}
          AND (u.role = 'veterinarian' OR EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = u.id AND ur.role = 'veterinarian'))`,
      [p.authorId ?? p.author_id]);
    if (authorVet.rows[0]) return { ok: true, how: 'author_vet' };
    if (override && actor.isAdmin) return { ok: true, how: 'admin_override' };
    return { ok: false, how: null };
  }

  // ── Create and save ──────────────────────────────────────────────────────────
  async create(userId: string, input: PostPatch) {
    const a = await LearnAccess.actor(userId);
    LearnAccess.assertCanWrite(a);
    if (!a.termsAccepted) {
      throw new ValidationError('Please read and accept the writer terms first. They say what you agree to when you write for Learn.', { field: 'acceptTerms' }, 'LRN_TERMS_NEEDED');
    }
    const language = (LANGS as readonly string[]).includes(String(input.language)) ? input.language : 'en';
    const postType = (POST_TYPES as readonly string[]).includes(String(input.postType)) ? input.postType : 'article';
    // A first story from a farmer or pet owner: the simple story mode makes a 'story' (BLG-058).
    const r = await database.query(
      `INSERT INTO learn_posts (language, post_type, audience, title, author_id) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [language, postType, (AUDIENCES as readonly string[]).includes(String(input.audience)) ? input.audience : 'everyone',
        String(input.title || '').trim().slice(0, 120), userId]);
    const id = r.rows[0].id;
    if (input.body !== undefined || input.summary !== undefined || input.categoryId !== undefined || input.tags) {
      const cur = await database.query(`SELECT revision FROM learn_posts WHERE id = $1`, [id]);
      await this.save(userId, id, input, cur.rows[0].revision);
    }
    await audit(userId, 'learn.post_created', id, { language, postType });
    return this.get(userId, id);
  }

  async save(userId: string, postId: string, patch: PostPatch, baseRevision: number) {
    // The schedule lock answers first, so the writer hears the real reason (not "not yours") and what to do.
    const seen = await LearnAccess.assertView(userId, postId);
    if (seen.post.status === 'scheduled') {
      throw new ConflictError('This post is scheduled to go live, so it cannot be changed now. An editor can cancel the schedule so it can be changed, then schedule it again.', undefined, 'LRN_SCHEDULED_LOCKED');
    }
    const { actor, post } = await LearnAccess.assertEdit(userId, postId);
    const cur = (await database.query(`SELECT ${POST_COLS} FROM learn_posts p WHERE p.id = $1`, [postId])).rows[0];
    if (['archived', 'unpublished'].includes(cur.status)) {
      throw new ConflictError('This post is archived, so it cannot be changed. An editor can bring it back first.', undefined, 'LRN_ARCHIVED');
    }
    if (typeof baseRevision !== 'number' || baseRevision !== cur.revision) {
      const by = cur.editingBy ? (await database.query(`SELECT first_name FROM users WHERE id = $1`, [cur.editingBy])).rows[0]?.first_name : null;
      throw new ConflictError(
        `Someone saved this post after you opened it${by ? ` (${by})` : ''}, so your change was not saved over theirs. Open the newest version and make your change again.`,
        { revision: cur.revision }, 'LRN_STALE', { name: by || '' });
    }
    const next: any = { ...cur };
    if (patch.title !== undefined) next.title = String(patch.title || '').trim().slice(0, 120);
    if (patch.summary !== undefined) next.summary = String(patch.summary || '').trim().slice(0, 200);
    if (patch.coverUrl !== undefined) next.coverUrl = patch.coverUrl ? String(patch.coverUrl).trim() : null;
    if (patch.coverAlt !== undefined) next.coverAlt = patch.coverAlt ? String(patch.coverAlt).trim().slice(0, 200) : null;
    if (patch.postType !== undefined) {
      if (!(POST_TYPES as readonly string[]).includes(String(patch.postType))) throw new ValidationError('Choose what kind of post this is.', { field: 'postType' }, 'LRN_BAD_TYPE');
      next.postType = patch.postType;
    }
    if (patch.audience !== undefined) {
      if (!(AUDIENCES as readonly string[]).includes(String(patch.audience))) throw new ValidationError('Choose who this post is for.', { field: 'audience' }, 'LRN_BAD_AUDIENCE');
      next.audience = patch.audience;
    }
    if (patch.language !== undefined && patch.language !== cur.language) {
      if (!(LANGS as readonly string[]).includes(String(patch.language))) throw new ValidationError('Choose the language the post is written in.', { field: 'language' }, 'LRN_BAD_LANGUAGE');
      if (cur.publishedAt || cur.translationState !== 'original') throw new ConflictError('The language of a published post or a translation cannot change.', undefined, 'LRN_LANGUAGE_FIXED');
      next.language = patch.language;
    }
    if (patch.categoryId !== undefined) {
      if (patch.categoryId === null) next.categoryId = null;
      else {
        if (!isUuid(patch.categoryId)) throw new ValidationError('Choose a category from the list.', { field: 'categoryId' }, 'LRN_BAD_CATEGORY');
        const c = await database.query(`SELECT id FROM learn_categories WHERE id = $1 AND is_active = true AND merged_into IS NULL`, [patch.categoryId]);
        if (!c.rows[0]) throw new ValidationError('Choose a category from the list.', { field: 'categoryId' }, 'LRN_BAD_CATEGORY');
        next.categoryId = patch.categoryId;
      }
    }
    if (patch.slug !== undefined) {
      const s = patch.slug === null || patch.slug === '' ? null : String(patch.slug).trim().toLowerCase();
      if (s !== null && (!/^[a-z0-9](?:[a-z0-9-]{1,98}[a-z0-9])$/.test(s) || RESERVED_SLUGS.includes(s))) {
        throw new ValidationError('The web address can use small letters, numbers and hyphens only, 3 to 100 of them.', { field: 'slug' }, 'LRN_BAD_SLUG');
      }
      // The live address changes only when the post is published again (readers keep the old one until then).
      if (s) {
        const taken = await database.query(
          `SELECT 1 FROM learn_posts WHERE language = $1 AND id <> $2 AND (slug = $3 OR slug_draft = $3)`, [next.language, postId, s]);
        if (taken.rows[0]) throw new ValidationError('Another post in this language already uses that web address. Choose a different one.', { field: 'slug' }, 'LRN_SLUG_TAKEN');
      }
      next.slugDraft = s;
    }
    if (patch.body !== undefined) {
      const v = validateBlocks(patch.body);
      if ('error' in v) throw new ValidationError(v.error, { field: 'body', index: v.index }, 'LRN_BODY_INVALID', { part: v.index + 1 });
      next.body = v.value;
    }
    if (patch.sources !== undefined) {
      const { value, error } = sourceSchema.validate(patch.sources ?? [], { stripUnknown: true });
      if (error) throw new ValidationError('A source needs at least its title; a link must start with http.', { field: 'sources' }, 'LRN_BAD_SOURCE');
      next.sources = value;
    }
    if (patch.aiAssisted !== undefined) next.aiAssisted = patch.aiAssisted === true;

    // Every picture and video must be a file uploaded to waytovet (owner: nobody is sent to another site).
    const urls = mediaUrls(next.body, next.coverUrl);
    if (urls.length) {
      const known = await database.query(`SELECT url, uploaded_by FROM uploaded_files WHERE url = ANY($1::text[])`, [urls]);
      const foreign = urls.filter(u => !known.rows.some((x: any) => x.url === u));
      if (foreign.length) {
        throw new ValidationError('A picture or video in this post was not uploaded to waytovet. Add it with the upload button so it stays on our site.', { field: 'media', urls: foreign.slice(0, 5) }, 'LRN_MEDIA_NOT_OURS');
      }
      // Only the writer's own uploads (or the person saving, or files the post already had): a post cannot show, and so pin,
      // someone else's file such as a record attachment (audit 2027-01-02).
      const had = new Set(mediaUrls(Array.isArray(cur.body) ? cur.body : [], cur.coverUrl));
      const mine = new Set([userId, post.author_id]);
      const notYours = urls.filter(u => !had.has(u) && !known.rows.some((x: any) => x.url === u && mine.has(x.uploaded_by)));
      if (notYours.length) {
        throw new ValidationError('A picture or video in this post was uploaded by someone else. Upload your own copy with the upload button.', { field: 'media', urls: notYours.slice(0, 5) }, 'LRN_MEDIA_NOT_YOURS');
      }
    }

    const hn = await healthNames();
    await database.transaction(async (client: any) => {
      if (patch.tags) await this.writeTags(client, postId, patch.tags);
      // Only disease and medicine names count as health words; a species, breed or topic tag does not ("Cat" is not "cattle").
      const diseaseTagged = (await client.query(`SELECT 1 FROM learn_post_tags WHERE post_id = $1 AND kind = 'disease' LIMIT 1`, [postId])).rows.length > 0;
      const cat = next.categoryId ? (await client.query(`SELECT is_health FROM learn_categories WHERE id = $1`, [next.categoryId])).rows[0] : null;
      const texts = [next.title, next.summary, ...blockTexts(next.body)];
      // The health flag comes from the category, the kind of post or the words; the writer cannot switch it off (BLG-040).
      const isHealth = !!cat?.is_health || next.postType === 'guide' || diseaseTagged || looksLikeHealth(texts, [...hn.diseases, ...hn.banned.flatMap(b => b.names)]);
      const upd = await client.query(
        `UPDATE learn_posts SET title = $2, summary = $3, slug_draft = $4, cover_url = $5, cover_alt = $6, body = $7, sources = $8, post_type = $9,
                category_id = $10, audience = $11, language = $12, ai_assisted = $13, is_health = $14, reading_minutes = $15,
                has_pending_changes = (live_revision_id IS NOT NULL), revision = revision + 1,
                status = CASE WHEN status = 'approved' THEN 'in_review' ELSE status END, editing_by = $16, editing_at = NOW(), updated_at = NOW()
          WHERE id = $1 AND revision = $17 RETURNING revision`,
        [postId, next.title, next.summary, next.slugDraft ?? null, next.coverUrl, next.coverAlt, JSON.stringify(next.body), JSON.stringify(next.sources || []),
          next.postType, next.categoryId, next.audience, next.language, next.aiAssisted, isHealth,
          readingMinutes(next.body, next.language as Lang, next.title, next.summary), userId, baseRevision]);
      if (!upd.rows[0]) throw new ConflictError('Someone saved this post at the same moment, so your change was not saved. Open the newest version and try again.', undefined, 'LRN_STALE', { name: '' });
    });
    void actor; void post;
    return this.get(userId, postId);
  }

  private async writeTags(client: any, postId: string, tags: { kind: string; refId: string }[]): Promise<string[]> {
    if (!Array.isArray(tags) || tags.length > 40) throw new ValidationError('A post can carry at most 40 tags.', { field: 'tags' }, 'LRN_BAD_TAGS');
    const clean = tags.filter(t => t && TAG_KINDS.includes(t.kind) && /^[0-9a-zA-Z_-]{1,64}$/.test(String(t.refId)));
    if (clean.length !== tags.length) throw new ValidationError('Choose tags from the lists; a tag cannot be typed in.', { field: 'tags' }, 'LRN_BAD_TAGS');
    // Tags come from master data only (BLG-023): each must exist.
    const checks: Record<string, string> = {
      species: `SELECT code AS id FROM master_species WHERE code = ANY($1)`,
      breed: `SELECT id::text AS id FROM master_breeds WHERE id::text = ANY($1)`,
      animal_class: `SELECT id::text AS id FROM master_animal_classes WHERE id::text = ANY($1)`,
      disease: `SELECT id::text AS id FROM reportable_diseases WHERE id::text = ANY($1)`,
      state: `SELECT code::text AS id FROM master_states WHERE code::text = ANY($1)`,
      topic: `SELECT id::text AS id FROM learn_topics WHERE id::text = ANY($1) AND is_active = true AND merged_into IS NULL`,
    };
    for (const kind of TAG_KINDS) {
      const ids = clean.filter(t => t.kind === kind).map(t => String(t.refId));
      if (!ids.length) continue;
      const found = await client.query(checks[kind], [ids]);
      if (found.rows.length !== new Set(ids).size) throw new ValidationError('Choose tags from the lists; a tag cannot be typed in.', { field: 'tags', kind }, 'LRN_BAD_TAGS');
    }
    await client.query(`DELETE FROM learn_post_tags WHERE post_id = $1`, [postId]);
    for (const t of clean) {
      await client.query(`INSERT INTO learn_post_tags (post_id, kind, ref_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [postId, t.kind, String(t.refId)]);
    }
    return this.tagNames(client, postId);
  }

  /** The names of a post's tags in every language: they feed the health check and search (BLG-091). */
  async tagNames(client: any, postId: string): Promise<string[]> {
    const r = await client.query(
      `SELECT array_remove(ARRAY[s.label, s.label_hi, s.label_kn, s.label_ml, s.label_ta, s.label_te], NULL) AS names
         FROM learn_post_tags t JOIN master_species s ON t.kind = 'species' AND s.code = t.ref_id WHERE t.post_id = $1
       UNION ALL
       SELECT ARRAY[b.name] FROM learn_post_tags t JOIN master_breeds b ON t.kind = 'breed' AND b.id::text = t.ref_id WHERE t.post_id = $1
       UNION ALL
       SELECT ARRAY[d.name] || d.other_names FROM learn_post_tags t JOIN reportable_diseases d ON t.kind = 'disease' AND d.id::text = t.ref_id WHERE t.post_id = $1
       UNION ALL
       SELECT ARRAY[COALESCE(tp.labels->>'en', tp.slug)] FROM learn_post_tags t JOIN learn_topics tp ON t.kind = 'topic' AND tp.id::text = t.ref_id WHERE t.post_id = $1`,
      [postId]).catch(() => ({ rows: [] }));
    return r.rows.flatMap((x: any) => (x.names || []).filter(Boolean));
  }

  private async snapshot(client: any, postId: string, userId: string, kind: string, note?: string | null): Promise<{ id: string; revNo: number }> {
    const r = await client.query(
      `INSERT INTO learn_post_revisions (post_id, rev_no, kind, title, summary, slug, cover_url, cover_alt, body, sources, note, saved_by)
       SELECT p.id, COALESCE((SELECT MAX(rev_no) FROM learn_post_revisions WHERE post_id = p.id), 0) + 1, $2,
              p.title, p.summary, p.slug, p.cover_url, p.cover_alt, p.body, p.sources, $3, $4
         FROM learn_posts p WHERE p.id = $1 RETURNING id, rev_no AS "revNo"`, [postId, kind, note ?? null, userId]);
    return r.rows[0];
  }

  async saveVersion(userId: string, postId: string, note?: string) {
    await LearnAccess.assertEdit(userId, postId);
    await database.transaction((c: any) => this.snapshot(c, postId, userId, 'saved', String(note || '').slice(0, 300) || null));
    return this.get(userId, postId);
  }

  // ── Review ───────────────────────────────────────────────────────────────────
  async submit(userId: string, postId: string, input: { reviewerId?: string | null; note?: string }) {
    const { actor, post } = await LearnAccess.assertView(userId, postId);
    LearnAccess.assertCanWrite(actor);
    if (post.author_id !== userId && !LearnAccess.isEditor(actor)) {
      throw new ForbiddenError('Only the writer or an editor can send this post for review.', 'LRN_NOT_YOURS');
    }
    const p = (await database.query(`SELECT ${POST_COLS} FROM learn_posts p WHERE p.id = $1`, [postId])).rows[0];
    if (!['draft', 'changes_requested', 'published'].includes(p.status) || (p.status === 'published' && !p.hasPendingChanges)) {
      throw new ConflictError('This post is not waiting for you: it is already with the editors or live as it is.', undefined, 'LRN_NOT_SUBMITTABLE');
    }
    const missing = await this.readiness(p);
    if (missing.length) {
      throw new ValidationError('A few things are still missing before this post can be checked. Each one is marked on the post.', { missing }, 'LRN_NOT_READY', { items: missing.join(', ') });
    }
    let reviewer: string | null = null;
    if (input.reviewerId) {
      if (!isUuid(input.reviewerId) || input.reviewerId === p.authorId) throw new ValidationError('Choose a vet from the list of reviewers.', { field: 'reviewerId' }, 'LRN_BAD_REVIEWER');
      const v = await LearnAccess.actor(input.reviewerId).catch(() => null);
      if (!v || !v.isCheckedVet) throw new ValidationError('Choose a vet from the list of reviewers.', { field: 'reviewerId' }, 'LRN_BAD_REVIEWER');
      reviewer = input.reviewerId;
    }
    await database.transaction(async (c: any) => {
      await this.snapshot(c, postId, userId, 'submitted', String(input.note || '').slice(0, 300) || null);
      await c.query(
        `UPDATE learn_posts SET status = CASE WHEN status = 'published' THEN 'published' ELSE 'in_review' END, submitted_at = NOW(),
                requested_reviewer_id = COALESCE($2, requested_reviewer_id), editing_by = NULL, updated_at = NOW() WHERE id = $1`,
        [postId, reviewer]);
    });
    await audit(userId, 'learn.post_submitted', postId, { reviewer });
    const params = { title: p.title };
    for (const to of await this.editorIds(userId)) {
      await notify(to, 'NOTIF_LEARN_SUBMITTED_TITLE', 'A Learn post is waiting for review', 'NOTIF_LEARN_SUBMITTED_BODY',
        `"${p.title}" was sent for review. Open the Learn desk to check it.`, params, `/learn/desk/${postId}`);
    }
    if (reviewer) {
      await notify(reviewer, 'NOTIF_LEARN_REVIEW_ASKED_TITLE', 'A vet review was asked of you', 'NOTIF_LEARN_REVIEW_ASKED_BODY',
        `You were asked to check the health content of "${p.title}". Open the Learn desk to review it.`, params, `/learn/desk/${postId}`);
    }
    return this.get(userId, postId);
  }

  private async editorIds(except: string): Promise<string[]> {
    const r = await database.query(
      `SELECT DISTINCT u.id FROM users u
        WHERE u.id <> $1 AND u.is_active IS NOT FALSE AND COALESCE(u.account_status, 'active') NOT IN ('archived', 'frozen', 'suspended')
          AND (u.role = 'admin' OR EXISTS (SELECT 1 FROM learn_capabilities c WHERE c.user_id = u.id AND c.ended_at IS NULL AND c.capability IN ('editor', 'publisher')))
        LIMIT 20`, [except]);
    return r.rows.map((x: any) => x.id);
  }

  async comment(userId: string, postId: string, input: { blockId?: string | null; body: string }) {
    const { actor, post } = await LearnAccess.assertView(userId, postId);
    const text = String(input.body || '').trim();
    if (text.length < 2) throw new ValidationError('Write the comment first.', { field: 'body' }, 'LRN_COMMENT_EMPTY');
    if (post.author_id !== userId && !LearnAccess.isEditor(actor) && !LearnAccess.isReviewer(actor) && post.requested_reviewer_id !== userId) {
      throw new ForbiddenError('Only the writer, an editor or the reviewer can comment on this post.', 'LRN_NOT_YOURS');
    }
    const blockId = input.blockId && /^[a-zA-Z0-9_-]{1,40}$/.test(input.blockId) ? input.blockId : null;
    const rev = (await database.query(`SELECT revision FROM learn_posts WHERE id = $1`, [postId])).rows[0].revision;
    await database.query(`INSERT INTO learn_review_comments (post_id, rev_no, block_id, author_id, body) VALUES ($1, $2, $3, $4, $5)`,
      [postId, rev, blockId, userId, text.slice(0, 1000)]);
    return this.get(userId, postId);
  }

  async resolveComment(userId: string, postId: string, commentId: string) {
    await LearnAccess.assertView(userId, postId);
    if (!isUuid(commentId)) throw learnNotFound('Comment', 'LRN_COMMENT_NOT_FOUND');
    const r = await database.query(
      `UPDATE learn_review_comments SET resolved_at = NOW(), resolved_by = $3 WHERE id = $1 AND post_id = $2 AND resolved_at IS NULL RETURNING id`,
      [commentId, postId, userId]);
    if (!r.rows[0]) throw learnNotFound('Comment', 'LRN_COMMENT_NOT_FOUND');
    return this.get(userId, postId);
  }

  /** An editor or a reviewer sends the post back with at least one comment (BLG-051). */
  async requestChanges(userId: string, postId: string, input: { comments?: { blockId?: string | null; body: string }[] }) {
    const { actor, post } = await LearnAccess.assertView(userId, postId);
    const reviewer = post.is_health && actor.isCheckedVet && post.author_id !== userId && (LearnAccess.isReviewer(actor) || post.requested_reviewer_id === userId);
    if (!LearnAccess.isEditor(actor) && !reviewer) LearnAccess.assertEditor(actor);
    const comments = (input.comments || []).filter(c => String(c?.body || '').trim().length >= 2);
    const open = (await database.query(`SELECT COUNT(*)::int AS n FROM learn_review_comments WHERE post_id = $1 AND resolved_at IS NULL`, [postId])).rows[0].n;
    if (!comments.length && !open) {
      throw new ValidationError('Say what needs to change: add at least one comment, so the writer knows what to do.', { field: 'comments' }, 'LRN_CHANGES_NEED_COMMENT');
    }
    const p = (await database.query(`SELECT title, status, author_id, revision FROM learn_posts WHERE id = $1`, [postId])).rows[0];
    if (!['in_review', 'approved', 'published'].includes(p.status)) {
      throw new ConflictError('This post is not waiting for review, so there is nothing to send back.', undefined, 'LRN_NOT_IN_REVIEW');
    }
    await database.transaction(async (c: any) => {
      for (const cm of comments.slice(0, 50)) {
        const blockId = cm.blockId && /^[a-zA-Z0-9_-]{1,40}$/.test(cm.blockId) ? cm.blockId : null;
        await c.query(`INSERT INTO learn_review_comments (post_id, rev_no, block_id, author_id, body) VALUES ($1, $2, $3, $4, $5)`,
          [postId, p.revision, blockId, userId, String(cm.body).trim().slice(0, 1000)]);
      }
      await c.query(`UPDATE learn_posts SET status = CASE WHEN status = 'published' THEN 'published' ELSE 'changes_requested' END,
                            submitted_at = NULL, updated_at = NOW() WHERE id = $1`, [postId]);
    });
    await audit(userId, 'learn.changes_requested', postId, { comments: comments.length });
    await notify(p.author_id, 'NOTIF_LEARN_CHANGES_TITLE', 'Your Learn post needs a few changes', 'NOTIF_LEARN_CHANGES_BODY',
      `"${p.title}" came back with comments. Open it, make the changes and send it again.`, { title: p.title }, `/learn/desk/${postId}`);
    return this.get(userId, postId);
  }

  /** A checked vet approves the health content of this version (BLG-052). A later change to the words needs a fresh look. */
  async vetReview(userId: string, postId: string) {
    const { actor, post } = await LearnAccess.assertView(userId, postId);
    LearnAccess.assertReviewer(actor, post);
    if (!post.is_health) throw new ConflictError('This post has no health content, so it needs no vet review. An editor can publish it.', undefined, 'LRN_REVIEW_NOT_NEEDED');
    const months = await learnNumber('learn.reReviewMonths');
    const p = (await database.query(
      `UPDATE learn_posts SET reviewer_id = $2, reviewed_at = NOW(), reviewed_revision = revision,
              review_due_at = (NOW() + make_interval(months => $3::int))::date,
              unreviewed_publish_by = CASE WHEN live_revision_id IS NOT NULL AND has_pending_changes = false THEN NULL ELSE unreviewed_publish_by END,
              unreviewed_publish_at = CASE WHEN live_revision_id IS NOT NULL AND has_pending_changes = false THEN NULL ELSE unreviewed_publish_at END,
              live_reviewed_by = CASE WHEN live_revision_id IS NOT NULL AND has_pending_changes = false THEN $2 ELSE live_reviewed_by END,
              live_reviewed_at = CASE WHEN live_revision_id IS NOT NULL AND has_pending_changes = false THEN NOW() ELSE live_reviewed_at END,
              status = CASE WHEN status = 'in_review' THEN 'approved' ELSE status END, updated_at = NOW()
        WHERE id = $1 RETURNING title, author_id`, [postId, userId, Math.round(months)])).rows[0];
    await audit(userId, 'learn.vet_reviewed', postId);
    await notify(p.author_id, 'NOTIF_LEARN_REVIEWED_TITLE', 'A vet checked your Learn post', 'NOTIF_LEARN_REVIEWED_BODY',
      `A vet checked the health content of "${p.title}". An editor will publish it.`, { title: p.title }, `/learn/desk/${postId}`);
    // The editors are told too, so a checked post never waits unseen (audit 2027-01-02).
    for (const to of await this.editorIds(userId)) {
      if (to === p.author_id) continue;
      await notify(to, 'NOTIF_LEARN_READY_TITLE', 'A Learn post is ready to publish', 'NOTIF_LEARN_READY_BODY',
        `A vet checked "${p.title}". It is ready to publish from the Learn desk.`, { title: p.title }, `/learn/desk/${postId}`);
    }
    return this.get(userId, postId);
  }

  // ── Publish, schedule, archive ───────────────────────────────────────────────
  async publish(userId: string, postId: string, input: { at?: string | null; withoutVetReview?: boolean; updateNote?: string | null }) {
    const { actor } = await LearnAccess.assertView(userId, postId);
    LearnAccess.assertEditor(actor);
    if (input.withoutVetReview && !actor.isAdmin) {
      throw new ForbiddenError('Only the admin can publish a health post without a vet\'s review.', 'LRN_OVERRIDE_ADMIN_ONLY');
    }
    const p = (await database.query(`SELECT ${POST_COLS} FROM learn_posts p WHERE p.id = $1`, [postId])).rows[0];
    if (['archived', 'unpublished', 'held'].includes(p.status)) {
      throw new ConflictError('This post is archived or being checked, so it cannot be published. Bring it back first.', undefined, 'LRN_NOT_PUBLISHABLE');
    }
    if (p.status === 'published' && !p.hasPendingChanges) {
      throw new ConflictError('This post is already live as it is. Make a change first, then publish it.', undefined, 'LRN_NOTHING_TO_PUBLISH');
    }
    const missing = await this.readiness(p);
    if (missing.length) {
      throw new ValidationError('A few things are still missing before this post can go live. Each one is marked on the post.', { missing }, 'LRN_NOT_READY', { items: missing.join(', ') });
    }
    const rule = await this.healthRule(p, actor, input.withoutVetReview === true);
    if (!rule.ok) {
      throw new ForbiddenError(
        'This post gives health advice, so a vet needs to check it before it goes live. Ask a vet to review it; the admin can also publish it with a "not reviewed by a vet" label.',
        'LRN_NEEDS_VET_REVIEW');
    }
    let at: Date | null = null;
    if (input.at) {
      at = new Date(input.at);
      if (Number.isNaN(at.getTime())) throw new ValidationError('Choose a date and time to publish.', { field: 'at' }, 'LRN_BAD_DATE');
      if (at.getTime() < Date.now() - 60_000) throw new ValidationError('That time has already passed. Choose a later time, or publish now.', { field: 'at' }, 'LRN_PAST_DATE');
      if (at.getTime() > Date.now() + 366 * 24 * 3600_000) throw new ValidationError('Choose a time within the next year.', { field: 'at' }, 'LRN_FAR_DATE');
    }
    const note = String(input.updateNote || '').trim().slice(0, 300) || null;
    if (at && at.getTime() > Date.now() + 60_000) {
      await database.query(
        `UPDATE learn_posts SET status = 'scheduled', scheduled_for = $2, update_note = COALESCE($3, update_note),
                -- only this schedule's choice counts: an old override never lets a later schedule skip the health rule (audit 2027-01-02)
                unreviewed_publish_by = CASE WHEN $4 THEN $5::uuid ELSE NULL END,
                unreviewed_publish_at = CASE WHEN $4 THEN NOW() ELSE NULL END, updated_at = NOW() WHERE id = $1`,
        [postId, at.toISOString(), note, rule.how === 'admin_override', userId]);
      await audit(userId, 'learn.post_scheduled', postId, { at: at.toISOString(), how: rule.how });
      return this.get(userId, postId);
    }
    await database.transaction((c: any) => this.goLive(c, postId, userId, rule.how === 'admin_override', note));
    await this.afterPublish(userId, postId, rule.how);
    return this.get(userId, postId);
  }

  /** Make the working copy what readers see. Used by publish now, the schedule job and translations. */
  async goLive(c: any, postId: string, userId: string, override: boolean, note: string | null): Promise<void> {
    const p = (await c.query(`SELECT ${POST_COLS} FROM learn_posts p WHERE p.id = $1 FOR UPDATE`, [postId])).rows[0];
    // The address: the writer's choice, else made from the title, unique within the language (BLG-111).
    const liveSlug: string | null = p.slug || null;
    let slug = p.slugDraft || p.slug || slugify(p.title) || `post-${String(postId).slice(0, 8)}`;
    if (RESERVED_SLUGS.includes(slug)) slug = `${slug}-guide`;
    if (slug !== liveSlug) {
      const base = slug;
      for (let i = 2; ; i++) {
        const taken = await c.query(
          `SELECT 1 FROM learn_posts WHERE language = $1 AND slug = $2 AND id <> $3
           UNION ALL SELECT 1 FROM learn_redirects WHERE language = $1 AND old_slug = $2 AND post_id <> $3`, [p.language, slug, postId]);
        if (!taken.rows[0]) break;
        slug = `${base}-${i}`.slice(0, 120);
        if (i > 200) { slug = `${base}-${String(postId).slice(0, 8)}`; break; }
      }
    }
    await c.query(`UPDATE learn_posts SET slug = $2, slug_draft = NULL WHERE id = $1`, [postId, slug]);
    const snap = await this.snapshot(c, postId, userId, p.translationState === 'original' || p.translationState === 'checked' ? 'published' : 'translated', note);
    // Old address keeps working: 301 to the new one, forever (BLG-112). A chain collapses: every redirect points at the post.
    if (liveSlug && liveSlug !== slug) {
      await c.query(`INSERT INTO learn_redirects (language, old_slug, post_id) VALUES ($1, $2, $3) ON CONFLICT (language, old_slug) DO UPDATE SET post_id = EXCLUDED.post_id`,
        [p.language, liveSlug, postId]);
    }
    await c.query(`DELETE FROM learn_redirects WHERE language = $1 AND old_slug = $2`, [p.language, slug]);
    const names = await this.tagNames(c, postId);
    const cfg = p.language === 'en' ? 'english' : 'simple';
    const bodyText = blockTexts(p.body || []).join(' ').slice(0, 60000);
    await c.query(
      `UPDATE learn_posts SET status = 'published', live_revision_id = $2, has_pending_changes = false, submitted_at = NULL, scheduled_for = NULL,
              published_at = COALESCE(published_at, NOW()), content_updated_at = NOW(), update_note = CASE WHEN published_at IS NULL THEN NULL ELSE COALESCE($3, update_note) END,
              unreviewed_publish_by = CASE WHEN $4 THEN $5::uuid WHEN reviewer_id IS NOT NULL AND reviewed_revision = revision THEN NULL ELSE unreviewed_publish_by END,
              unreviewed_publish_at = CASE WHEN $4 THEN NOW() WHEN reviewer_id IS NOT NULL AND reviewed_revision = revision THEN NULL ELSE unreviewed_publish_at END,
              live_reviewed_by = CASE WHEN reviewer_id IS NOT NULL AND reviewed_revision = revision THEN reviewer_id END,
              live_reviewed_at = CASE WHEN reviewer_id IS NOT NULL AND reviewed_revision = revision THEN reviewed_at END,
              review_due_at = CASE WHEN is_health AND review_due_at IS NULL AND translation_state = 'original' THEN (NOW() + make_interval(months => $9::int))::date ELSE review_due_at END,
              editing_by = NULL,
              search_doc = setweight(to_tsvector($6::regconfig, coalesce(title, '')), 'A')
                        || setweight(to_tsvector($6::regconfig, coalesce(summary, '') || ' ' || $7), 'B')
                        || setweight(to_tsvector($6::regconfig, $8), 'C'),
              updated_at = NOW()
        WHERE id = $1`,
      [postId, snap.id, note, override, userId, cfg, names.join(' '), bodyText, Math.round(await learnNumber('learn.reReviewMonths'))]);
  }

  private async afterPublish(userId: string, postId: string, how: string | null): Promise<void> {
    const p = (await database.query(`SELECT title, author_id, translation_state, slug, language FROM learn_posts WHERE id = $1`, [postId])).rows[0];
    await audit(userId, 'learn.post_published', postId, { how });
    if (p.author_id !== userId) {
      await notify(p.author_id, 'NOTIF_LEARN_PUBLISHED_TITLE', 'Your Learn post is live', 'NOTIF_LEARN_PUBLISHED_BODY',
        `"${p.title}" is now published on waytovet. Thank you for writing it.`, { title: p.title }, `/learn/${p.slug}?lang=${p.language}`);
    }
    // Every post is offered in all six languages (owner 2027-01-02): translations are made in the background, never blocking.
    if (p.translation_state === 'original' || p.translation_state === 'checked') {
      import('./LearnTranslationService').then(m => m.default.translateGroup(postId)).catch(err => logger.warn('Learn translation failed', { postId, error: err?.message }));
    }
  }

  /** The schedule job (every copy of the server runs it): rows are claimed with SKIP LOCKED, so one post goes live once (BLG-054). */
  async publishDue(): Promise<number> {
    let done = 0;
    for (let i = 0; i < 20; i++) {
      const id = await database.transaction(async (c: any) => {
        const r = await c.query(
          `SELECT id, unreviewed_publish_by FROM learn_posts WHERE status = 'scheduled' AND scheduled_for <= NOW()
            ORDER BY scheduled_for LIMIT 1 FOR UPDATE SKIP LOCKED`);
        const row = r.rows[0];
        if (!row) return null;
        const by = row.unreviewed_publish_by || (await c.query(`SELECT author_id FROM learn_posts WHERE id = $1`, [row.id])).rows[0].author_id;
        // The rules are asked again at the moment it goes live: a review that no longer matches, or a vet whose check was
        // withdrawn, sends the post back instead of publishing it with an old stamp.
        const full = (await c.query(`SELECT ${POST_COLS}, p.reviewer_id, p.reviewed_revision, p.author_id FROM learn_posts p WHERE p.id = $1`, [row.id])).rows[0];
        const rule = await this.healthRule(full, { isAdmin: !!row.unreviewed_publish_by } as any, !!row.unreviewed_publish_by);
        const missing = await this.readiness(full);
        if (!rule.ok || missing.length) {
          await c.query(
            `UPDATE learn_posts SET status = CASE WHEN live_revision_id IS NOT NULL THEN 'published' ELSE 'approved' END, scheduled_for = NULL, updated_at = NOW() WHERE id = $1`,
            [row.id]);
          return { id: row.id, by, sentBack: true };
        }
        await this.goLive(c, row.id, by, !!row.unreviewed_publish_by, null);
        return { id: row.id, by, sentBack: false };
      });
      if (!id) break;
      if (id.sentBack) {
        await audit(id.by, 'learn.schedule_sent_back', id.id);
        const t = (await database.query(`SELECT title, author_id FROM learn_posts WHERE id = $1`, [id.id])).rows[0];
        await notify(t.author_id, 'NOTIF_LEARN_SCHEDULE_STOPPED_TITLE', 'Your scheduled Learn post did not go live', 'NOTIF_LEARN_SCHEDULE_STOPPED_BODY',
          `"${t.title}" was not published at its time because it no longer meets the rules for health posts. Open it to see what is needed.`,
          { title: t.title }, `/learn/desk/${id.id}`);
        continue;
      }
      done++;
      await this.afterPublish(id.by, id.id, 'scheduled');
    }
    return done;
  }

  async cancelSchedule(userId: string, postId: string) {
    const { actor } = await LearnAccess.assertView(userId, postId);
    LearnAccess.assertEditor(actor);
    const r = await database.query(
      `UPDATE learn_posts SET status = CASE WHEN live_revision_id IS NOT NULL THEN 'published' ELSE 'approved' END, scheduled_for = NULL, updated_at = NOW()
        WHERE id = $1 AND status = 'scheduled' RETURNING id`, [postId]);
    if (!r.rows[0]) throw new ConflictError('This post is not scheduled, so there is nothing to cancel.', undefined, 'LRN_NOT_SCHEDULED');
    await audit(userId, 'learn.schedule_cancelled', postId);
    return this.get(userId, postId);
  }

  async archive(userId: string, postId: string, input: { reason?: string; replacedBy?: string | null }) {
    const { actor } = await LearnAccess.assertView(userId, postId);
    LearnAccess.assertEditor(actor);
    const reason = String(input.reason || '').trim();
    if (reason.length < 5) throw new ValidationError('Say why this post is archived (at least 5 letters). Readers with an old link see the replacement or the category.', { field: 'reason' }, 'LRN_REASON_NEEDED');
    let replacedBy: string | null = null;
    if (input.replacedBy) {
      if (!isUuid(input.replacedBy) || input.replacedBy === postId) throw new ValidationError('Choose a published post as the replacement.', { field: 'replacedBy' }, 'LRN_BAD_REPLACEMENT');
      const r = await database.query(`SELECT 1 FROM learn_posts WHERE id = $1 AND status = 'published'`, [input.replacedBy]);
      if (!r.rows[0]) throw new ValidationError('Choose a published post as the replacement.', { field: 'replacedBy' }, 'LRN_BAD_REPLACEMENT');
      replacedBy = input.replacedBy;
    }
    const r = await database.query(
      `UPDATE learn_posts SET status = 'archived', archived_at = NOW(), archive_reason = $2, replaced_by = $3, scheduled_for = NULL, updated_at = NOW()
        WHERE id = $1 AND status NOT IN ('archived', 'unpublished') RETURNING id`, [postId, reason.slice(0, 300), replacedBy]);
    if (!r.rows[0]) throw new ConflictError('This post is already archived.', undefined, 'LRN_ALREADY_ARCHIVED');
    await audit(userId, 'learn.post_archived', postId, { reason, replacedBy });
    return this.get(userId, postId);
  }

  async restore(userId: string, postId: string) {
    const { actor } = await LearnAccess.assertView(userId, postId);
    LearnAccess.assertEditor(actor);
    const r = await database.query(
      `UPDATE learn_posts SET status = CASE WHEN live_revision_id IS NOT NULL THEN 'published' ELSE 'draft' END, archived_at = NULL,
              archive_reason = NULL, replaced_by = NULL, held_at = NULL, held_reason = NULL, updated_at = NOW()
        WHERE id = $1 AND status IN ('archived', 'unpublished', 'held') RETURNING id`, [postId]);
    if (!r.rows[0]) throw new ConflictError('This post is not archived or being checked, so there is nothing to bring back.', undefined, 'LRN_NOT_ARCHIVED');
    await audit(userId, 'learn.post_restored', postId);
    return this.get(userId, postId);
  }

  /** Hide at once while a serious report is checked (BLG-167): readers see "this page is being checked". */
  async hold(userId: string, postId: string, input: { reason?: string }) {
    const { actor } = await LearnAccess.assertView(userId, postId);
    LearnAccess.assertEditor(actor);
    const reason = String(input.reason || '').trim();
    if (reason.length < 5) throw new ValidationError('Say why this post is hidden while it is checked (at least 5 letters).', { field: 'reason' }, 'LRN_REASON_NEEDED');
    const r = await database.query(
      `UPDATE learn_posts SET status = 'held', held_at = NOW(), held_reason = $2, updated_at = NOW() WHERE id = $1 AND status = 'published' RETURNING id`,
      [postId, reason.slice(0, 300)]);
    if (!r.rows[0]) throw new ConflictError('Only a published post can be hidden while it is checked.', undefined, 'LRN_NOT_PUBLISHED');
    await audit(userId, 'learn.post_held', postId, { reason });
    return this.get(userId, postId);
  }

  /** A writer may delete a draft that was never published; anything published is archived instead. */
  async deleteDraft(userId: string, postId: string) {
    const { actor, post } = await LearnAccess.assertView(userId, postId);
    if (post.author_id !== userId && !LearnAccess.isEditor(actor)) throw new ForbiddenError('This post is not yours to delete.', 'LRN_NOT_YOURS');
    const r = await database.query(`DELETE FROM learn_posts WHERE id = $1 AND live_revision_id IS NULL AND status IN ('draft', 'changes_requested') RETURNING id`, [postId]);
    if (!r.rows[0]) throw new ConflictError('Only a draft that was never published can be deleted. A published post can be archived by an editor.', undefined, 'LRN_NOT_DELETABLE');
    await audit(userId, 'learn.draft_deleted', postId);
    return { deleted: true };
  }

  // ── Revisions ────────────────────────────────────────────────────────────────
  async revisions(userId: string, postId: string) {
    await LearnAccess.assertView(userId, postId);
    const r = await database.query(
      `SELECT r.id, r.rev_no AS "revNo", r.kind, r.title, r.note, r.saved_at AS "savedAt", concat_ws(' ', u.first_name, u.last_name) AS "savedBy",
              (r.id = p.live_revision_id) AS "isLive"
         FROM learn_post_revisions r JOIN learn_posts p ON p.id = r.post_id LEFT JOIN users u ON u.id = r.saved_by
        WHERE r.post_id = $1 ORDER BY r.rev_no DESC LIMIT 200`, [postId]);
    return { revisions: r.rows };
  }

  async revision(userId: string, postId: string, revisionId: string) {
    await LearnAccess.assertView(userId, postId);
    if (!isUuid(revisionId)) throw learnNotFound('Revision', 'LRN_REVISION_NOT_FOUND');
    const r = await database.query(
      `SELECT id, rev_no AS "revNo", kind, title, summary, slug, cover_url AS "coverUrl", cover_alt AS "coverAlt", body, sources, note, saved_at AS "savedAt"
         FROM learn_post_revisions WHERE id = $1 AND post_id = $2`, [revisionId, postId]);
    if (!r.rows[0]) throw learnNotFound('Revision', 'LRN_REVISION_NOT_FOUND');
    return r.rows[0];
  }

  /** Bring an old version back as the working copy (the live post does not change until it is published again). */
  async restoreRevision(userId: string, postId: string, revisionId: string, baseRevision: number) {
    const rev = await this.revision(userId, postId, revisionId);
    await LearnAccess.assertEdit(userId, postId);
    await this.save(userId, postId, { title: rev.title, summary: rev.summary, coverUrl: rev.coverUrl, coverAlt: rev.coverAlt, body: rev.body, sources: rev.sources }, baseRevision);
    await database.transaction((c: any) => this.snapshot(c, postId, userId, 'restored', `Version ${rev.revNo} brought back`));
    await audit(userId, 'learn.revision_restored', postId, { revNo: rev.revNo });
    return this.get(userId, postId);
  }

  // ── Translations ─────────────────────────────────────────────────────────────
  /** A person who reads the language ticks "Checked" (BLG-026): the label goes and search engines may index it. */
  async checkTranslation(userId: string, postId: string) {
    const { actor, post } = await LearnAccess.assertView(userId, postId);
    if (!(LearnAccess.isEditor(actor) || LearnAccess.isReviewer(actor) || post.author_id === userId)) {
      throw new ForbiddenError('Only an editor, a vet reviewer or the writer can mark a translation as checked.', 'LRN_NOT_YOURS');
    }
    const r = await database.query(
      `UPDATE learn_posts SET translation_state = 'checked', translation_checked_by = $2, translation_checked_at = NOW(), updated_at = NOW()
        WHERE id = $1 AND translation_state = 'auto' AND status = 'published' RETURNING id`, [postId, userId]);
    if (!r.rows[0]) throw new ConflictError('This is not an automatic translation waiting for a check.', undefined, 'LRN_NOT_AUTO_TRANSLATION');
    await audit(userId, 'learn.translation_checked', postId);
    return this.get(userId, postId);
  }

  // ── People (admin) ───────────────────────────────────────────────────────────
  async people(userId: string, q: { search?: string }) {
    const a = await LearnAccess.actor(userId);
    LearnAccess.assertEditor(a);
    const s = String(q.search || '').trim().slice(0, 80);
    const r = await database.query(
      `SELECT u.id, concat_ws(' ', u.first_name, u.last_name) AS name, u.role, CASE WHEN $2 THEN u.email END AS email,
              EXISTS (SELECT 1 FROM vet_profiles vp WHERE vp.user_id = u.id AND ${VET_CHECKED_SQL('vp')}) AS "checkedVet",
              COALESCE((SELECT array_agg(c.capability ORDER BY c.capability) FROM learn_capabilities c WHERE c.user_id = u.id AND c.ended_at IS NULL), '{}') AS capabilities,
              lc.writing_stopped_at AS "writingStoppedAt", lc.writing_stopped_reason AS "writingStoppedReason",
              (SELECT COUNT(*)::int FROM learn_posts p WHERE p.author_id = u.id) AS posts,
              (SELECT COUNT(*)::int FROM learn_posts p WHERE p.author_id = u.id AND p.status = 'published') AS published,
              (SELECT MAX(p.updated_at) FROM learn_posts p WHERE p.author_id = u.id) AS "lastActive"
         FROM users u LEFT JOIN learn_contributors lc ON lc.user_id = u.id
        WHERE ($1 = '' AND (lc.user_id IS NOT NULL OR EXISTS (SELECT 1 FROM learn_capabilities c WHERE c.user_id = u.id AND c.ended_at IS NULL)))
           OR ($1 <> '' AND (u.first_name ILIKE '%' || $1 || '%' OR u.last_name ILIKE '%' || $1 || '%' OR ($2 AND u.email ILIKE '%' || $1 || '%'))
               -- Only the admin may look up any account (and see emails); an editor who is not admin sees Learn's own writers.
               AND ($2 OR lc.user_id IS NOT NULL OR EXISTS (SELECT 1 FROM learn_capabilities c WHERE c.user_id = u.id AND c.ended_at IS NULL)))
        ORDER BY "lastActive" DESC NULLS LAST, name LIMIT 100`, [s, a.isAdmin]);
    return { people: r.rows };
  }

  /** The reviewers a writer can ask (checked vets with the reviewer ability). Names only. */
  async reviewers(userId: string) {
    await LearnAccess.actor(userId);
    const r = await database.query(
      `SELECT u.id, concat_ws(' ', 'Dr', u.first_name, u.last_name) AS name
         FROM learn_capabilities c JOIN users u ON u.id = c.user_id JOIN vet_profiles vp ON vp.user_id = u.id AND ${VET_CHECKED_SQL('vp')}
        WHERE c.capability = 'vet_reviewer' AND c.ended_at IS NULL AND u.id <> $1 ORDER BY name LIMIT 200`, [userId]);
    return { reviewers: r.rows };
  }

  async grant(userId: string, personId: string, capability: Capability) {
    const a = await LearnAccess.actor(userId);
    LearnAccess.assertAdmin(a);
    if (!isUuid(personId)) throw learnNotFound('User', 'LRN_PERSON_NOT_FOUND');
    if (!['vet_reviewer', 'editor', 'publisher'].includes(capability)) throw new ValidationError('Choose reviewer, editor or publisher.', undefined, 'LRN_BAD_CAPABILITY');
    const person = await LearnAccess.actor(personId).catch(() => null);
    if (!person) throw learnNotFound('User', 'LRN_PERSON_NOT_FOUND');
    if (capability === 'vet_reviewer' && !person.isCheckedVet) {
      throw new ValidationError('Only a vet whose registration is checked can review health content. Check the registration in Vet registrations first.', undefined, 'LRN_REVIEWER_NOT_CHECKED_VET');
    }
    await database.query(`INSERT INTO learn_capabilities (user_id, capability, granted_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [personId, capability, userId]);
    await audit(userId, 'learn.capability_granted', personId, { capability });
    const body = capability === 'vet_reviewer'
      ? { code: 'NOTIF_LEARN_CAP_GRANTED_BODY_VET_REVIEWER', text: 'You can now review the health content of Learn posts. Open the Learn desk to see what is waiting.' }
      : capability === 'editor'
        ? { code: 'NOTIF_LEARN_CAP_GRANTED_BODY_EDITOR', text: 'You are now a Learn editor: you check, schedule and publish posts. Open the Learn desk to start.' }
        : { code: 'NOTIF_LEARN_CAP_GRANTED_BODY_PUBLISHER', text: 'You are now a Learn publisher: you can do everything an editor does. Open the Learn desk to start.' };
    await notify(personId, 'NOTIF_LEARN_CAP_GRANTED_TITLE', 'You have a new role in Learn', body.code, body.text, {}, '/learn/desk');
    return this.people(userId, {});
  }

  async endCapability(userId: string, personId: string, capability: Capability, reason: string) {
    const a = await LearnAccess.actor(userId);
    LearnAccess.assertAdmin(a);
    const why = String(reason || '').trim();
    if (why.length < 5) throw new ValidationError('Say why (at least 5 letters). The person is told.', { field: 'reason' }, 'LRN_REASON_NEEDED');
    const r = await database.query(
      `UPDATE learn_capabilities SET ended_at = NOW(), ended_by = $3, end_reason = $4 WHERE user_id = $1 AND capability = $2 AND ended_at IS NULL RETURNING id`,
      [personId, capability, userId, why.slice(0, 300)]);
    if (!r.rows[0]) throw new ConflictError('This person does not have that role in Learn.', undefined, 'LRN_NO_SUCH_CAPABILITY');
    await audit(userId, 'learn.capability_ended', personId, { capability, reason: why });
    await notify(personId, 'NOTIF_LEARN_CAP_ENDED_TITLE', 'A role in Learn ended', 'NOTIF_LEARN_CAP_ENDED_BODY',
      `Your role in Learn ended. Reason: ${why}`, { reason: why }, '/learn/desk');
    return this.people(userId, {});
  }

  async stopWriting(userId: string, personId: string, reason: string, stop: boolean) {
    const a = await LearnAccess.actor(userId);
    LearnAccess.assertAdmin(a);
    if (!isUuid(personId)) throw learnNotFound('User', 'LRN_PERSON_NOT_FOUND');
    const why = String(reason || '').trim();
    if (stop && why.length < 5) throw new ValidationError('Say why (at least 5 letters). The person is told.', { field: 'reason' }, 'LRN_REASON_NEEDED');
    if (personId === userId) throw new ValidationError('You cannot stop your own writing.', undefined, 'LRN_NOT_SELF');
    await database.query(
      `INSERT INTO learn_contributors (user_id, writing_stopped_at, writing_stopped_by, writing_stopped_reason)
       VALUES ($1, CASE WHEN $2 THEN NOW() END, CASE WHEN $2 THEN $3::uuid END, CASE WHEN $2 THEN $4 END)
       ON CONFLICT (user_id) DO UPDATE SET writing_stopped_at = EXCLUDED.writing_stopped_at, writing_stopped_by = EXCLUDED.writing_stopped_by,
              writing_stopped_reason = EXCLUDED.writing_stopped_reason, updated_at = NOW()`,
      [personId, stop, userId, why.slice(0, 300) || null]);
    await audit(userId, stop ? 'learn.writing_stopped' : 'learn.writing_restored', personId, { reason: why });
    if (stop) {
      await notify(personId, 'NOTIF_LEARN_WRITING_STOPPED_TITLE', 'Writing for Learn was stopped', 'NOTIF_LEARN_WRITING_STOPPED_BODY',
        `You can no longer write for Learn. Reason: ${why}. Your published posts stay. Contact support if you think this is a mistake.`, { reason: why }, '/learn/desk');
    } else {
      await notify(personId, 'NOTIF_LEARN_WRITING_RESTORED_TITLE', 'You can write for Learn again', 'NOTIF_LEARN_WRITING_RESTORED_BODY',
        'Writing for Learn is open to you again.', {}, '/learn/desk');
    }
    return this.people(userId, {});
  }
}

export default new LearnPostService();
