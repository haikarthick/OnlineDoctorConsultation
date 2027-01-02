import database from '../../utils/database';
import logger from '../../utils/logger';
import { Block, Lang, LANGS, sameNumbers, readingMinutes } from './blocks';

/**
 * Every published post is offered in all six languages (owner 2027-01-02, BLG-026). When an original is published, the other
 * five are drafted by the AI service the app already uses and published at once, each labelled "Translated automatically"
 * until a person who reads the language ticks Checked. Search engines index a translation only once it is checked (the public
 * service says noindex until then): Google's spam policy names automatically translated text no person reviewed.
 *
 * Safety: numbers (doses, days, dates) must come through exactly. A translation whose numbers differ from the original is kept
 * back ('held') and never shown; the editors see it on the desk. With no AI provider set up, nothing is translated and readers
 * are told the post is in its own language only.
 */
const NAMES: Record<Lang, string> = { en: 'English', hi: 'Hindi', kn: 'Kannada', ml: 'Malayalam', ta: 'Tamil', te: 'Telugu' };

interface Slot { get: () => string; set: (v: string) => void }

/** Every piece of text in the post that a reader sees, with a way to write the translation back in the same place. */
function slotsOf(post: { title: string; summary: string; coverAlt: string | null; body: Block[]; sources: any[] }): Slot[] {
  const s: Slot[] = [];
  const add = (obj: any, key: string) => { if (obj && typeof obj[key] === 'string' && obj[key].trim()) s.push({ get: () => obj[key], set: v => { obj[key] = v; } }); };
  add(post, 'title'); add(post, 'summary'); add(post, 'coverAlt');
  for (const b of post.body) {
    switch (b.type) {
      case 'paragraph': for (const sp of b.spans || []) add(sp, 'text'); break;
      case 'heading': case 'callout': add(b, 'text'); break;
      case 'quote': add(b, 'text'); break;
      case 'list': (b.items || []).forEach((_: string, i: number) => add(b.items, String(i))); break;
      case 'image': add(b, 'alt'); add(b, 'caption'); break;
      case 'gallery': for (const im of b.images || []) { add(im, 'alt'); add(im, 'caption'); } break;
      case 'video': add(b, 'caption'); for (const c of b.chapters || []) add(c, 'title'); break;
      case 'step': add(b, 'title'); add(b, 'text'); if (b.image) add(b.image, 'alt'); break;
      case 'table': for (const r of b.rows || []) r.forEach((_: string, i: number) => add(r, String(i))); break;
      case 'link_card': add(b, 'label'); break;
      default: break;
    }
  }
  return s;
}

class LearnTranslationService {
  /** Translate strings in chunks; null when there is no provider or the answer cannot be used. */
  async translateStrings(strings: string[], from: Lang, to: Lang): Promise<string[] | null> {
    const AiCopilotService = (await import('../AiCopilotService')).default as any;
    if (!AiCopilotService.isConfigured()) return null;
    const out: string[] = [];
    const system = `You translate animal-care articles for farmers and pet owners in India from ${NAMES[from]} into ${NAMES[to]}.
Rules: translate the meaning in plain, everyday words a farmer understands. Keep every number, unit, dose, date and medicine name exactly as written (digits stay digits). Do not add or drop anything. Keep names of people and places. Answer ONLY with a JSON array of strings, the same length and order as the input.`;
    for (let i = 0; i < strings.length;) {
      const chunk: string[] = [];
      let size = 0;
      while (i < strings.length && (chunk.length === 0 || size + strings[i].length < 2500) && chunk.length < 40) { chunk.push(strings[i]); size += strings[i].length; i++; }
      const answer: string | null = await AiCopilotService.completeOnce(system, JSON.stringify(chunk), { maxTokens: 4000, temperature: 0.1 });
      if (!answer) return null;
      let arr: unknown;
      try { arr = JSON.parse(answer.slice(answer.indexOf('['), answer.lastIndexOf(']') + 1)); } catch { return null; }
      if (!Array.isArray(arr) || arr.length !== chunk.length || arr.some(x => typeof x !== 'string')) return null;
      out.push(...(arr as string[]));
    }
    return out;
  }

  /** Make or refresh the five other languages of a just-published original. Checked translations are left alone. */
  /** The original changed and no new translation could be made: hide the old one (readers are sent to the original). */
  async hideStale(translationId: string): Promise<void> {
    await database.query(
      `UPDATE learn_posts SET status = 'held', held_reason = 'translation_stale', held_at = NOW(), updated_at = NOW()
        WHERE id = $1 AND status = 'published'`, [translationId]);
  }

  async translateGroup(originalId: string): Promise<{ made: number; held: number; skipped: number }> {
    const res = { made: 0, held: 0, skipped: 0 };
    const o = (await database.query(
      `SELECT p.id, p.translation_group, p.language, p.post_type, p.category_id, p.audience, p.is_health, p.author_id, p.reviewer_id,
              p.reviewed_at, p.reviewed_revision, p.review_due_at, p.unreviewed_publish_by, p.unreviewed_publish_at, p.ai_assisted,
              r.title, r.summary, r.cover_url, r.cover_alt, r.body, r.sources
         FROM learn_posts p JOIN learn_post_revisions r ON r.id = p.live_revision_id
        WHERE p.id = $1 AND p.status = 'published' AND p.translation_state IN ('original', 'checked')`, [originalId])).rows[0];
    if (!o) return res;
    const existing = (await database.query(`SELECT id, language, translation_state FROM learn_posts WHERE translation_group = $1`, [o.translation_group])).rows;
    const LearnPostService = (await import('./LearnPostService')).default;
    for (const to of LANGS) {
      if (to === o.language) continue;
      const have = existing.find((x: any) => x.language === to);
      // A post written in this language by a person is its own original: left alone. Every machine translation - even one a person
      // ticked as checked - is made again from the new original, so a corrected dose reaches every language.
      if (have && have.translation_state === 'original') { res.skipped++; continue; }
      const copy = { title: o.title, summary: o.summary, coverAlt: o.cover_alt, body: JSON.parse(JSON.stringify(o.body || [])) as Block[], sources: o.sources || [] };
      const slots = slotsOf(copy);
      const originals = slots.map(s => s.get());
      const translated = await this.translateStrings(originals, o.language, to);
      if (!translated) {
        // No translation now (no provider, a bad answer): an older translation must not keep showing the old numbers.
        if (have) await this.hideStale(have.id);
        res.skipped++; continue;
      }
      translated.forEach((v, i) => slots[i].set(v.trim()));
      // Numbers and their units must match text by text (a swapped dose and day count, ml turned into litres, are held).
      const held = originals.some((src, i) => !sameNumbers(src, slots[i].get()));
      try {
        await database.transaction(async (c: any) => {
          let id = have?.id as string | undefined;
          const vals = [copy.title.slice(0, 120), copy.summary.slice(0, 200), o.cover_url, (copy.coverAlt || '').slice(0, 200) || null, JSON.stringify(copy.body),
            JSON.stringify(copy.sources), readingMinutes(copy.body, to, copy.title, copy.summary)];
          if (id) {
            await c.query(
              `UPDATE learn_posts SET title = $2, summary = $3, cover_url = $4, cover_alt = $5, body = $6, sources = $7, reading_minutes = $8,
                      translation_state = $9, post_type = $10, category_id = $11, audience = $12, is_health = $13, revision = revision + 1, updated_at = NOW()
                WHERE id = $1`, [id, ...vals, held ? 'held' : 'auto', o.post_type, o.category_id, o.audience, o.is_health]);
          } else {
            id = (await c.query(
              `INSERT INTO learn_posts (translation_group, language, source_post_id, translation_state, post_type, category_id, audience, is_health,
                                        author_id, title, summary, cover_url, cover_alt, body, sources, reading_minutes, ai_assisted)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) RETURNING id`,
              [o.translation_group, to, o.id, held ? 'held' : 'auto', o.post_type, o.category_id, o.audience, o.is_health, o.author_id, ...vals, !!o.ai_assisted])).rows[0].id;
            await c.query(`INSERT INTO learn_post_tags (post_id, kind, ref_id) SELECT $2, kind, ref_id FROM learn_post_tags WHERE post_id = $1 ON CONFLICT DO NOTHING`, [o.id, id]);
          }
          // The vet's review is NOT copied: a vet read the original, not this machine translation. The page shows the original's
          // check as "original checked by" (LearnPublicService LIVE_REVIEWED reads it through source_post_id).
          if (held) {
            await c.query(`UPDATE learn_posts SET status = CASE WHEN live_revision_id IS NULL THEN 'draft' ELSE 'held' END,
                                   held_reason = 'translation_numbers', held_at = NOW() WHERE id = $1`, [id]);
          } else {
            await LearnPostService.goLive(c, id!, o.author_id, !!o.unreviewed_publish_by, null);
          }
        });
        if (held) res.held++; else res.made++;
      } catch (err: any) {
        logger.warn('Learn translation not saved', { originalId, to, error: err?.message });
        // The new one could not be saved: the old one must not keep showing the old numbers (audit 2027-01-02).
        const stale = (await database.query(`SELECT id FROM learn_posts WHERE translation_group = $1 AND language = $2 AND translation_state <> 'original'`,
          [o.translation_group, to]).catch(() => ({ rows: [] as any[] }))).rows[0];
        if (stale) await this.hideStale(stale.id).catch(() => undefined);
        res.skipped++;
      }
    }
    logger.info('Learn translations', { originalId, ...res });
    return res;
  }
}

export default new LearnTranslationService();
