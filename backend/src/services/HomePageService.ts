/**
 * The public home page (owner 2026-12-29, docs/modules/home-page-ledger.md HP-008/010/011/014/018/019).
 *
 * ONE answer for a visitor with no account: the company and brand record, which feature sections may be shown, the live
 * numbers that have reached their minimum and the published testimonials. Rules, written once here:
 *  - a number is always counted from the records, never typed in; it is left out (not sent as 0) while live numbers are off
 *    or while it is under the minimum the admin set (owner: never show 0 or a number that says nobody uses the app);
 *  - a testimonial is sent only while testimonials are on, it is published, and the admin ticked that the person agreed;
 *  - a feature section is sent as on only when its switch is on; if the switches cannot be read every optional one is off.
 */
import database from '../utils/database';
import logger from '../utils/logger';
import { BRAND_OPTIONS, FEATURE_SWITCHES, HOME_OPTIONS, homeCacheInvalidators, readOptions } from './AdminOptions';
import { CodedError } from '../utils/errors';
import PublicPagesService, { VET_PUBLIC, MIN_DIRECTORY } from './PublicPagesService';
import PaymentModuleConfig from './payment/PaymentModuleConfig';
import { getSmsSettings } from './sms/SmsConfig';
import { getWhatsAppSettings } from './whatsapp/WhatsAppConfig';

/** The secret each provider needs before anything is really sent (a 'log' provider only writes to the server log). */
const SMS_SECRET: Record<string, string> = { msg91: 'sms.msg91.authKey', twilio: 'sms.twilio.authToken' };
const WA_SECRET: Record<string, string> = { meta: 'whatsapp.meta.accessToken', msg91: 'whatsapp.msg91.authKey', twilio: 'whatsapp.twilio.authToken' };

/**
 * What the home may PROMISE, beyond a switch being on (domain review 2026-12-29): SMS or WhatsApp reminders only when a real
 * provider account is entered; paying in the app only when the gateway is live (demo mode moves no money).
 */
async function readiness(): Promise<{ messaging: boolean; paymentsLive: boolean }> {
  const [sms, wa, payOn, mode] = await Promise.all([
    getSmsSettings().catch(() => null), getWhatsAppSettings().catch(() => null),
    PaymentModuleConfig.isEnabled().catch(() => false), PaymentModuleConfig.getGatewayMode().catch(() => 'demo'),
  ]);
  const smsReady = !!sms && sms.enabled && !!SMS_SECRET[sms.provider] && !!sms.get(SMS_SECRET[sms.provider]);
  const waReady = !!wa && wa.enabled && !!WA_SECRET[wa.provider] && !!wa.get(WA_SECRET[wa.provider]);
  return { messaging: smsReady || waReady, paymentsLive: payOn && mode === 'razorpay_live' };
}

const CACHE_TTL_MS = 60 * 1000;
let cache: { value: any; at: number } | null = null;
homeCacheInvalidators.push(() => { cache = null; });
export function invalidateHomeCache(): void { cache = null; }

/** The switches a home section depends on (FEATURE_SWITCHES keys). */
const SECTION_SWITCHES: Record<string, string> = {
  grooming: 'grooming.enabled', practice: 'practice.enabled', publicPages: 'public_pages.enabled', payments: 'payment.enabled',
  nutrition: 'nutrition.enabled', farmRecords: 'farm.records.enabled', whatsapp: 'whatsapp.enabled', sms: 'sms.enabled',
  methane: 'sustainability.methane.enabled', devices: 'farm.device.intake.enabled',
};

export interface Testimonial {
  id: string; quote: string; personName: string; personRole: string | null; place: string | null; language: string;
  consentConfirmed: boolean; consentNote: string | null; published: boolean; sortOrder: number; createdAt: string; updatedAt: string;
}
const T_COLS = `id, quote, person_name AS "personName", person_role AS "personRole", place, language,
  consent_confirmed AS "consentConfirmed", consent_note AS "consentNote", published, sort_order AS "sortOrder",
  created_at AS "createdAt", updated_at AS "updatedAt"`;

async function count(sql: string): Promise<number> {
  return Number((await database.query(sql)).rows[0]?.n ?? 0);
}

/** The real numbers, counted (admin view shows them all so the admin knows where each one stands). */
export async function liveCounts(publicPagesOn: boolean): Promise<Record<string, number>> {
  const [listings, sellers, farms] = await Promise.all([
    count(`SELECT COUNT(*)::int AS n FROM marketplace_listings WHERE status = 'active' AND (admin_approved = true OR admin_approved IS NULL)`),
    count(`SELECT COUNT(DISTINCT seller_id)::int AS n FROM marketplace_listings WHERE status = 'active' AND (admin_approved = true OR admin_approved IS NULL)`),
    count(`SELECT COUNT(*)::int AS n FROM enterprises WHERE is_active = true`),
  ]);
  let vets = 0; let cities = 0;
  if (publicPagesOn) {
    vets = await count(`SELECT COUNT(*)::int AS n FROM vet_profiles vp JOIN users u ON u.id = vp.user_id WHERE ${VET_PUBLIC('vp', 'u')}`);
    cities = ((await PublicPagesService.directory({})).places || []).length;
  }
  return { listings, sellers, vets, cities, farms };
}

const MIN_KEY: Record<string, string> = {
  listings: 'home.stats.minListings', sellers: 'home.stats.minSellers', vets: 'home.stats.minVets',
  cities: 'home.stats.minCities', farms: 'home.stats.minFarms',
};

class HomePageService {
  async publicHome() {
    if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value;
    const brand = await readOptions(BRAND_OPTIONS).catch((err: any) => {
      logger.warn('home: brand settings unreadable - using the defaults', { error: err.message });
      return Object.fromEntries(BRAND_OPTIONS.map(o => [o.key, o.def]));
    });
    let switches: Record<string, string> | null = null;
    try { switches = await readOptions(FEATURE_SWITCHES); } catch (err: any) { logger.warn('home: feature switches unreadable - optional sections off', { error: err.message }); }
    const features: Record<string, boolean> = Object.fromEntries(Object.entries(SECTION_SWITCHES).map(([name, key]) => [name, switches?.[key] === 'true']));
    const ready = switches ? await readiness() : { messaging: false, paymentsLive: false };
    features.messaging = ready.messaging && (features.sms || features.whatsapp);
    features.paymentsLive = ready.paymentsLive && features.payments;

    let home: Record<string, string> = Object.fromEntries(HOME_OPTIONS.map(o => [o.key, o.def]));
    try { home = await readOptions(HOME_OPTIONS); } catch (err: any) { logger.warn('home: home options unreadable - no numbers or testimonials', { error: err.message }); }

    const stats: Record<string, number> = {};
    if (home['home.stats.enabled'] === 'true') {
      try {
        const counts = await liveCounts(features.publicPages);
        for (const [name, n] of Object.entries(counts)) if (n > 0 && n >= Number(home[MIN_KEY[name]])) stats[name] = n;
      } catch (err: any) { logger.warn('home: live counts failed - none shown', { error: err.message }); }
    }

    let testimonials: Array<Pick<Testimonial, 'id' | 'quote' | 'personName' | 'personRole' | 'place' | 'language'>> = [];
    if (home['home.testimonials.enabled'] === 'true') {
      try {
        testimonials = (await database.query(
          `SELECT id, quote, person_name AS "personName", person_role AS "personRole", place, language FROM home_testimonials
            WHERE published = true AND consent_confirmed = true ORDER BY sort_order, created_at LIMIT 12`)).rows;
      } catch (err: any) { logger.warn('home: testimonials unreadable - none shown', { error: err.message }); }
    }

    const b = (k: string) => String(brand[`brand.${k}`] ?? '').trim();
    const value = {
      brand: {
        name: b('name') || 'waytovet', legalName: b('legalName'), address: b('address'), city: b('city'), state: b('state'),
        cin: b('cin'), gstin: b('gstin'), email: b('email'), phone: b('phone'), website: b('website'),
        grievanceName: b('grievanceName'), grievanceEmail: b('grievanceEmail') || b('email'),
        social: Object.fromEntries(['facebook', 'instagram', 'youtube', 'x', 'linkedin', 'whatsapp'].map(k => [k, b(`social.${k}`)]).filter(([, v]) => v)),
      },
      features, stats, testimonials, directoryMin: MIN_DIRECTORY,
    };
    cache = { value, at: Date.now() };
    return value;
  }

  // ─── Admin > Home page and brand (English-only admin screen) ───────────────────────────────────────────────────
  async adminLiveCounts() {
    const switches = await readOptions(FEATURE_SWITCHES);
    return liveCounts(switches['public_pages.enabled'] === 'true');
  }

  async listTestimonials(): Promise<Testimonial[]> {
    return (await database.query(`SELECT ${T_COLS} FROM home_testimonials ORDER BY sort_order, created_at`)).rows;
  }

  private check(t: Partial<Testimonial>) {
    if (t.published && !t.consentConfirmed) {
      throw new CodedError(400, 'ADM_RULE_INVALID', 'A testimonial can be published only after you tick that the person agreed to have their words and name on the home page. Tick it, or keep the testimonial unpublished.');
    }
  }

  private async audit(adminId: string, action: string, id: string, details: Record<string, unknown>) {
    await database.query(`INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, $2, 'home_testimonials', 'home_testimonial', $3, $4)`,
      [adminId, action, id, JSON.stringify(details)]);
  }

  async createTestimonial(t: Partial<Testimonial>, adminId: string): Promise<Testimonial> {
    this.check(t);
    const r = await database.query(
      `INSERT INTO home_testimonials (quote, person_name, person_role, place, language, consent_confirmed, consent_note, published, sort_order, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING ${T_COLS}`,
      [t.quote, t.personName, t.personRole || null, t.place || null, t.language || 'en', !!t.consentConfirmed, t.consentNote || null, !!t.published, t.sortOrder ?? 0, adminId]);
    await this.audit(adminId, 'home_testimonial_created', r.rows[0].id, { person: t.personName, published: !!t.published });
    invalidateHomeCache();
    return r.rows[0];
  }

  async updateTestimonial(id: string, t: Partial<Testimonial>, adminId: string): Promise<Testimonial> {
    const cur = (await database.query(`SELECT ${T_COLS} FROM home_testimonials WHERE id = $1`, [id])).rows[0];
    if (!cur) throw new CodedError(404, 'ADM_ITEM_NOT_FOUND', 'This testimonial is no longer there. It may have been removed; reload the list.');
    const next = { ...cur, ...Object.fromEntries(Object.entries(t).filter(([, v]) => v !== undefined)) };
    this.check(next);
    const r = await database.query(
      `UPDATE home_testimonials SET quote = $2, person_name = $3, person_role = $4, place = $5, language = $6, consent_confirmed = $7,
              consent_note = $8, published = $9, sort_order = $10, updated_at = NOW() WHERE id = $1 RETURNING ${T_COLS}`,
      [id, next.quote, next.personName, next.personRole || null, next.place || null, next.language || 'en', !!next.consentConfirmed, next.consentNote || null, !!next.published, next.sortOrder ?? 0]);
    await this.audit(adminId, 'home_testimonial_changed', id, { person: next.personName, published: !!next.published });
    invalidateHomeCache();
    return r.rows[0];
  }

  async deleteTestimonial(id: string, adminId: string): Promise<void> {
    const r = await database.query(`DELETE FROM home_testimonials WHERE id = $1 RETURNING person_name`, [id]);
    if (!r.rows[0]) throw new CodedError(404, 'ADM_ITEM_NOT_FOUND', 'This testimonial is no longer there. It may have been removed already; reload the list.');
    await this.audit(adminId, 'home_testimonial_removed', id, { person: r.rows[0].person_name });
    invalidateHomeCache();
  }
}

export default new HomePageService();
