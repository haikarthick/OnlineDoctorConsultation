import database from '../../utils/database';
import logger from '../../utils/logger';
import { ConflictError, ValidationError } from '../../utils/errors';
import { learnNotFound } from './learnErrors';
import LearnAccess from './LearnAccessService';
import { LANGS, RESERVED_SLUGS } from './blocks';

/**
 * Admin > Learn (English-only screen, BLG-141..147): categories and topics (add, rename, reorder, merge), reports with the
 * grievance clocks, and the numbers editors plan with (views, helpful votes, searches that found nothing). Every call is the
 * platform admin or a Learn editor, decided by LearnAccessService.
 */
const isUuid = (s: unknown) => typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$/;
const RESERVED = RESERVED_SLUGS;

function cleanLabels(labels: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (labels && typeof labels === 'object') {
    for (const l of LANGS) {
      const v = String((labels as any)[l] ?? '').trim().slice(0, 80);
      if (v) out[l] = v;
    }
  }
  if (!out.en) throw new ValidationError('Write the English name; the other languages are optional and fall back to it.', { field: 'labels.en' }, 'LRN_LABEL_NEEDED');
  return out;
}

async function audit(userId: string, action: string, entityId: string, details: Record<string, unknown>): Promise<void> {
  try {
    await database.query(`INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, $2, 'learn', 'learn_admin', $3, $4)`,
      [userId, action, entityId, JSON.stringify(details)]);
  } catch (err: any) { logger.warn('Learn admin audit row not written', { action, error: err?.message }); }
}

class LearnAdminService {
  private async editor(userId: string) {
    const a = await LearnAccess.actor(userId);
    LearnAccess.assertEditor(a);
    return a;
  }
  private async admin(userId: string) {
    const a = await LearnAccess.actor(userId);
    LearnAccess.assertAdmin(a);
    return a;
  }

  // ── Categories ──
  async categories(userId: string) {
    await this.editor(userId);
    const r = await database.query(
      `SELECT c.id, c.slug, c.parent_id AS "parentId", c.labels, c.is_health AS "isHealth", c.sort_order AS "sortOrder", c.is_active AS "isActive",
              c.merged_into AS "mergedInto", (SELECT COUNT(*)::int FROM learn_posts p WHERE p.category_id = c.id) AS posts
         FROM learn_categories c ORDER BY c.sort_order, c.slug`);
    return { categories: r.rows };
  }

  async saveCategory(userId: string, id: string | null, body: { slug?: string; parentId?: string | null; labels?: unknown; isHealth?: boolean; sortOrder?: number; isActive?: boolean }) {
    await this.admin(userId);
    const labels = cleanLabels(body.labels);
    const slug = String(body.slug || '').trim().toLowerCase();
    if (!SLUG.test(slug) || RESERVED.includes(slug)) throw new ValidationError('The web name can use small letters, numbers and hyphens only, and cannot be one of Learn\'s own words.', { field: 'slug' }, 'LRN_BAD_SLUG');
    let parentId: string | null = null;
    if (body.parentId) {
      if (!isUuid(body.parentId) || body.parentId === id) throw new ValidationError('Choose a main category from the list.', { field: 'parentId' }, 'LRN_BAD_PARENT');
      const p = await database.query(`SELECT parent_id FROM learn_categories WHERE id = $1 AND merged_into IS NULL`, [body.parentId]);
      if (!p.rows[0]) throw new ValidationError('Choose a main category from the list.', { field: 'parentId' }, 'LRN_BAD_PARENT');
      // Two levels only (BLG-021): a sub-category cannot have its own sub-categories.
      if (p.rows[0].parent_id) throw new ValidationError('A category can be inside a main category only, not inside another sub-category.', { field: 'parentId' }, 'LRN_BAD_PARENT');
      parentId = body.parentId;
    }
    const taken = await database.query(`SELECT 1 FROM learn_categories WHERE slug = $1 AND ($2::uuid IS NULL OR id <> $2::uuid)`, [slug, id]);
    if (taken.rows[0]) throw new ValidationError('Another category already uses that web name.', { field: 'slug' }, 'LRN_SLUG_TAKEN');
    const vals = [slug, parentId, JSON.stringify(labels), body.isHealth === true, Math.max(0, Math.min(9999, Number(body.sortOrder) || 0)), body.isActive !== false];
    let row;
    if (id) {
      if (!isUuid(id)) throw learnNotFound('Category', 'LRN_CATEGORY_NOT_FOUND');
      row = (await database.query(
        `UPDATE learn_categories SET slug = $2, parent_id = $3, labels = $4, is_health = $5, sort_order = $6, is_active = $7, updated_at = NOW()
          WHERE id = $1 AND merged_into IS NULL RETURNING id`, [id, ...vals])).rows[0];
      if (!row) throw learnNotFound('Category', 'LRN_CATEGORY_NOT_FOUND');
    } else {
      row = (await database.query(
        `INSERT INTO learn_categories (slug, parent_id, labels, is_health, sort_order, is_active) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`, vals)).rows[0];
    }
    await audit(userId, id ? 'learn.category_changed' : 'learn.category_added', row.id, { slug });
    return this.categories(userId);
  }

  /** Merge: every post moves to the other category; the old one answers through merged_into (BLG-021, BLG-141). */
  async mergeCategory(userId: string, id: string, intoId: string) {
    await this.admin(userId);
    if (!isUuid(id) || !isUuid(intoId) || id === intoId) throw new ValidationError('Choose a different category to merge into.', { field: 'intoId' }, 'LRN_BAD_MERGE');
    await database.transaction(async (c: any) => {
      const into = (await c.query(`SELECT id FROM learn_categories WHERE id = $1 AND merged_into IS NULL AND is_active = true`, [intoId])).rows[0];
      if (!into) throw new ValidationError('Choose an active category to merge into.', { field: 'intoId' }, 'LRN_BAD_MERGE');
      const from = (await c.query(`UPDATE learn_categories SET merged_into = $2, is_active = false, updated_at = NOW() WHERE id = $1 AND merged_into IS NULL RETURNING id`, [id, intoId])).rows[0];
      if (!from) throw new ConflictError('This category was already merged.', undefined, 'LRN_ALREADY_MERGED');
      await c.query(`UPDATE learn_posts SET category_id = $2, updated_at = NOW() WHERE category_id = $1`, [id, intoId]);
      await c.query(`UPDATE learn_categories SET parent_id = $2 WHERE parent_id = $1`, [id, intoId]);
    });
    await audit(userId, 'learn.category_merged', id, { into: intoId });
    return this.categories(userId);
  }

  // ── Topics ──
  async topics(userId: string) {
    await this.editor(userId);
    const r = await database.query(
      `SELECT t.id, t.slug, t.labels, t.is_active AS "isActive", t.merged_into AS "mergedInto",
              (SELECT COUNT(*)::int FROM learn_post_tags x WHERE x.kind = 'topic' AND x.ref_id = t.id::text) AS posts
         FROM learn_topics t ORDER BY t.slug`);
    return { topics: r.rows };
  }

  async saveTopic(userId: string, id: string | null, body: { slug?: string; labels?: unknown; isActive?: boolean }) {
    await this.admin(userId);
    const labels = cleanLabels(body.labels);
    const slug = String(body.slug || '').trim().toLowerCase();
    if (!SLUG.test(slug) || RESERVED.includes(slug)) throw new ValidationError('The web name can use small letters, numbers and hyphens only, and cannot be one of Learn\'s own words.', { field: 'slug' }, 'LRN_BAD_SLUG');
    const taken = await database.query(`SELECT 1 FROM learn_topics WHERE slug = $1 AND ($2::uuid IS NULL OR id <> $2::uuid)`, [slug, id]);
    if (taken.rows[0]) throw new ValidationError('Another topic already uses that web name.', { field: 'slug' }, 'LRN_SLUG_TAKEN');
    let row;
    if (id) {
      if (!isUuid(id)) throw learnNotFound('Topic', 'LRN_TOPIC_NOT_FOUND');
      row = (await database.query(`UPDATE learn_topics SET slug = $2, labels = $3, is_active = $4, updated_at = NOW() WHERE id = $1 AND merged_into IS NULL RETURNING id`,
        [id, slug, JSON.stringify(labels), body.isActive !== false])).rows[0];
      if (!row) throw learnNotFound('Topic', 'LRN_TOPIC_NOT_FOUND');
    } else {
      row = (await database.query(`INSERT INTO learn_topics (slug, labels, is_active) VALUES ($1, $2, $3) RETURNING id`, [slug, JSON.stringify(labels), body.isActive !== false])).rows[0];
    }
    await audit(userId, id ? 'learn.topic_changed' : 'learn.topic_added', row.id, { slug });
    return this.topics(userId);
  }

  async mergeTopic(userId: string, id: string, intoId: string) {
    await this.admin(userId);
    if (!isUuid(id) || !isUuid(intoId) || id === intoId) throw new ValidationError('Choose a different topic to merge into.', { field: 'intoId' }, 'LRN_BAD_MERGE');
    await database.transaction(async (c: any) => {
      const into = (await c.query(`SELECT id FROM learn_topics WHERE id = $1 AND merged_into IS NULL AND is_active = true`, [intoId])).rows[0];
      if (!into) throw new ValidationError('Choose an active topic to merge into.', { field: 'intoId' }, 'LRN_BAD_MERGE');
      const from = (await c.query(`UPDATE learn_topics SET merged_into = $2, is_active = false, updated_at = NOW() WHERE id = $1 AND merged_into IS NULL RETURNING id`, [id, intoId])).rows[0];
      if (!from) throw new ConflictError('This topic was already merged.', undefined, 'LRN_ALREADY_MERGED');
      await c.query(
        `INSERT INTO learn_post_tags (post_id, kind, ref_id) SELECT post_id, 'topic', $2 FROM learn_post_tags WHERE kind = 'topic' AND ref_id = $1 ON CONFLICT DO NOTHING`,
        [id, intoId]);
      await c.query(`DELETE FROM learn_post_tags WHERE kind = 'topic' AND ref_id = $1`, [id]);
    });
    await audit(userId, 'learn.topic_merged', id, { into: intoId });
    return this.topics(userId);
  }

  // ── Reports (grievance clocks, BLG-143, BLG-166) ──
  async reports(userId: string, status: string) {
    await this.editor(userId);
    const st = ['open', 'acknowledged', 'in_progress', 'resolved', 'all'].includes(status) ? status : 'open';
    const r = await database.query(
      `SELECT rp.id, rp.reason, rp.details, rp.contact, rp.status, rp.created_at AS "createdAt", rp.acknowledge_by AS "acknowledgeBy",
              rp.resolve_by AS "resolveBy", rp.acknowledged_at AS "acknowledgedAt", rp.resolved_at AS "resolvedAt", rp.outcome,
              p.id AS "postId", p.title, p.slug, p.language, p.status AS "postStatus", (rp.reporter_id IS NOT NULL) AS "signedIn"
         FROM learn_reports rp JOIN learn_posts p ON p.id = rp.post_id
        WHERE ($1 = 'all' OR rp.status = $1) ORDER BY rp.created_at ASC LIMIT 200`, [st]);
    return { reports: r.rows };
  }

  async updateReport(userId: string, id: string, body: { status: string; outcome?: string }) {
    await this.editor(userId);
    if (!isUuid(id)) throw learnNotFound('Report', 'LRN_REPORT_NOT_FOUND');
    if (!['acknowledged', 'in_progress', 'resolved'].includes(body.status)) throw new ValidationError('Choose acknowledged, in progress or resolved.', { field: 'status' }, 'LRN_BAD_REPORT_STATUS');
    const outcome = String(body.outcome || '').trim();
    if (body.status === 'resolved' && outcome.length < 5) throw new ValidationError('Write what was done (at least 5 letters). It is kept with the report.', { field: 'outcome' }, 'LRN_OUTCOME_NEEDED');
    const r = await database.query(
      `UPDATE learn_reports SET status = $2, outcome = COALESCE(NULLIF($3, ''), outcome), handled_by = $4,
              acknowledged_at = COALESCE(acknowledged_at, NOW()), resolved_at = CASE WHEN $2 = 'resolved' THEN NOW() ELSE resolved_at END
        WHERE id = $1 RETURNING id, reporter_id`, [id, body.status, outcome.slice(0, 500), userId]);
    if (!r.rows[0]) throw learnNotFound('Report', 'LRN_REPORT_NOT_FOUND');
    await audit(userId, 'learn.report_' + (body.status === 'resolved' ? 'resolved' : 'updated'), id, { status: body.status });
    return this.reports(userId, 'all');
  }

  // ── Numbers (BLG-092, BLG-144) ──
  async stats(userId: string) {
    await this.editor(userId);
    const [posts, top, misses, counts] = await Promise.all([
      database.query(`SELECT status, COUNT(*)::int AS n FROM learn_posts GROUP BY status`),
      database.query(
        `SELECT p.id, p.title, p.language, p.slug, p.helpful_yes AS "helpfulYes", p.helpful_no AS "helpfulNo",
                COALESCE((SELECT SUM(v.views) FROM learn_post_views v WHERE v.post_id = p.id AND v.day > CURRENT_DATE - 30), 0)::int AS "views30",
                COALESCE((SELECT SUM(v.views) FROM learn_post_views v WHERE v.post_id = p.id AND v.day > CURRENT_DATE - 7), 0)::int AS "views7",
                p.views_total AS "viewsTotal"
           FROM learn_posts p WHERE p.status = 'published' ORDER BY "views30" DESC, p.published_at DESC LIMIT 50`),
      database.query(
        `SELECT query_norm AS query, language, SUM(searches)::int AS searches FROM learn_search_misses
          WHERE day > CURRENT_DATE - 30 GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 50`),
      database.query(
        `SELECT (SELECT COUNT(*)::int FROM learn_reports WHERE status <> 'resolved') AS "openReports",
                (SELECT COUNT(*)::int FROM learn_posts WHERE translation_state = 'held') AS "heldTranslations",
                (SELECT COUNT(*)::int FROM learn_posts WHERE status = 'published' AND is_health AND review_due_at < CURRENT_DATE) AS "reviewOverdue"`),
    ]);
    return { byStatus: posts.rows, top: top.rows, searchMisses: misses.rows, ...counts.rows[0] };
  }
}

export default new LearnAdminService();
