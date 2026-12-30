import database from '../utils/database';
import logger from '../utils/logger';
import { getFrontendUrl } from '../config';
import { BRAND_OPTIONS, HOME_OPTIONS, readOptions } from './AdminOptions';
import { isPublicPagesEnabled, VET_PUBLIC, CLINIC_PUBLIC } from './PublicPagesService';

/**
 * HP-017 / growth plan GR-03: robots.txt and sitemap.xml, made by the backend from the database so they follow the
 * host-neutral rule (docs/GROWTH_PLAN.md): every address is the public site's own (APP_PUBLIC_URL), never a host name,
 * and the files are served the same way wherever the site runs (Vercel rewrites to /api/v1/public/..., or same-origin).
 * Only the company website is ever listed: any other copy (dev, demo, a preview) asks every crawler to stay away.
 */
export const LANGUAGES = ['en', 'hi', 'ta', 'te', 'kn', 'ml'] as const;
const POLICY_TYPES = ['terms', 'privacy', 'refund_policy', 'grievance_policy', 'disclaimer', 'doctor_agreement'];
/** Public pages people can land on from a search (App.tsx routes without a sign-in). */
const STATIC_PAGES = ['/', '/browse-marketplace', '/verify'];
/** Signed-in areas and one-person links are never crawled. */
const PRIVATE_PREFIXES = ['/api/', '/uploads/', '/ws/', '/dashboard', '/settings', '/admin', '/consultations', '/animals', '/medical-records',
  '/enterprises', '/farm-records', '/notifications', '/payments', '/doctor/', '/accept-', '/reset-password', '/join-farm', '/access/', '/b/', '/video-consultation/'];
/** AI assistants' crawlers (search engines' own crawlers are not in this list). */
const AI_CRAWLERS = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-User', 'Claude-SearchBot', 'anthropic-ai', 'Google-Extended',
  'PerplexityBot', 'Perplexity-User', 'CCBot', 'Applebot-Extended', 'Meta-ExternalAgent', 'Bytespider', 'cohere-ai'];

const hostOf = (u: string) => { try { return new URL(u).host.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const day = (d: unknown) => { const t = d ? new Date(d as any) : null; return t && !Number.isNaN(t.getTime()) ? t.toISOString().slice(0, 10) : null; };

class SeoService {
  /** May crawlers list this copy of the site? Only the company website, and only while the admin switch is on. */
  async policy(): Promise<{ indexable: boolean; aiAllowed: boolean; base: string }> {
    const base = getFrontendUrl();
    let home: Record<string, string> = Object.fromEntries(HOME_OPTIONS.map(o => [o.key, o.def]));
    let website = BRAND_OPTIONS.find(o => o.key === 'brand.website')!.def;
    try { home = await readOptions(HOME_OPTIONS); website = (await readOptions(BRAND_OPTIONS))['brand.website'] || website; }
    catch (err: any) { logger.warn('seo: settings unreadable - nothing is listed', { error: err.message }); return { indexable: false, aiAllowed: false, base }; }
    const indexable = home['home.seo.indexing'] === 'true' && !!hostOf(base) && hostOf(base) === hostOf(website);
    return { indexable, aiAllowed: indexable && home['home.seo.allowAiCrawlers'] === 'true', base };
  }

  async robots(): Promise<string> {
    const { indexable, aiAllowed, base } = await this.policy();
    if (!indexable) return 'User-agent: *\nDisallow: /\n';
    const lines = ['User-agent: *', 'Allow: /', ...PRIVATE_PREFIXES.map(p => `Disallow: ${p}`), ''];
    if (!aiAllowed) for (const bot of AI_CRAWLERS) lines.push(`User-agent: ${bot}`, 'Disallow: /', '');
    lines.push(`Sitemap: ${base}/sitemap.xml`, '');
    return lines.join('\n');
  }

  /** Every public page, each with its six language addresses (?lang=xx) and x-default (GR-06 light: same path, query language). */
  async sitemap(): Promise<string> {
    const { indexable, base } = await this.policy();
    const urls: Array<{ path: string; lastmod?: string | null }> = [];
    if (indexable) {
      for (const p of STATIC_PAGES) urls.push({ path: p });
      try {
        const docs = await database.query(
          `SELECT doc_type, MAX(COALESCE(effective_from, created_at)) AS at FROM legal_documents WHERE is_active = true AND doc_type = ANY($1) GROUP BY doc_type`, [POLICY_TYPES]);
        for (const d of docs.rows) urls.push({ path: `/policies/${d.doc_type}`, lastmod: day(d.at) });
        if (await isPublicPagesEnabled()) {
          urls.splice(1, 0, { path: '/vets' }); // the vet directory exists only while public pages are on
          const vets = await database.query(
            `SELECT vp.public_slug AS slug, vp.updated_at AS at FROM vet_profiles vp JOIN users u ON u.id = vp.user_id
              WHERE vp.public_slug IS NOT NULL AND ${VET_PUBLIC('vp', 'u')} ORDER BY vp.updated_at DESC LIMIT 20000`);
          for (const v of vets.rows) urls.push({ path: `/vet/${encodeURIComponent(v.slug)}`, lastmod: day(v.at) });
          const clinics = await database.query(
            `SELECT h.public_slug AS slug, h.updated_at AS at FROM vet_hospitals h JOIN users o ON o.id = h.owner_id
              WHERE h.public_slug IS NOT NULL AND ${CLINIC_PUBLIC('h', 'o')}
              ORDER BY h.updated_at DESC LIMIT 20000`);
          for (const c of clinics.rows) urls.push({ path: `/clinic/${encodeURIComponent(c.slug)}`, lastmod: day(c.at) });
        }
      } catch (err: any) {
        logger.warn('seo: sitemap pages unreadable - listing the fixed pages only', { error: err.message });
      }
    }
    const alt = (path: string) => [
      ...LANGUAGES.map(l => `    <xhtml:link rel="alternate" hreflang="${l}" href="${xml(`${base}${path}${path.includes('?') ? '&' : '?'}lang=${l}`)}"/>`),
      `    <xhtml:link rel="alternate" hreflang="x-default" href="${xml(base + path)}"/>`,
    ].join('\n');
    const body = urls.map(u => `  <url>\n    <loc>${xml(base + u.path)}</loc>\n${u.lastmod ? `    <lastmod>${u.lastmod}</lastmod>\n` : ''}${alt(u.path)}\n  </url>`).join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${body}\n</urlset>\n`;
  }
}

export default new SeoService();
