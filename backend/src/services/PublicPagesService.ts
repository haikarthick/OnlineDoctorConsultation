/**
 * Public vet and clinic pages (VPR-121..129; owner approved 2026-12-22, migration 129).
 *
 * One rule decides what anyone without an account may see, and it is written once here:
 *  - a vet page exists only for a verified vet whose account is open, whose page is on and not taken down;
 *  - a clinic page exists only for a verified, active clinic whose owner's account is open, page on, not taken down;
 *  - factual fields only: name, qualifications, registration number and council, languages, species, services, hours,
 *    fee, the clinic's own phone and address. Never a vet's personal phone, email or home address (a tele-vet shows the
 *    districts it serves, VPR-126), never the vet's free-text bio;
 *  - reviews come from a completed consultation (vet) or a recorded visit (clinic); a comment naming a notifiable disease
 *    is never shown (VPR-129), only its stars;
 *  - a directory list exists only where at least MIN_DIRECTORY real vets are (VPR-127): no thin pages.
 */
import database from '../utils/database';
import logger from '../utils/logger';
import { CodedError } from '../utils/errors';
import { visibleUserSql } from './accountVisibility';
import { VET_CHECKED_SQL } from './VetProfileService';

export const MIN_DIRECTORY = 3;
const CACHE_TTL_MS = 60 * 1000;
let enabledCache: { value: boolean; at: number } | null = null;

export async function isPublicPagesEnabled(): Promise<boolean> {
  if (enabledCache && Date.now() - enabledCache.at < CACHE_TTL_MS) return enabledCache.value;
  try {
    const r = await database.query(`SELECT value FROM system_settings WHERE key = 'public_pages.enabled'`);
    // No row means the module was never switched off: the owner turned every feature on (2026-12-08).
    const v = r.rows[0] ? String(r.rows[0].value ?? '').trim().toLowerCase() : 'true';
    enabledCache = { value: v === 'true' || v === '1', at: Date.now() };
  } catch (err: any) {
    logger.warn('public_pages.enabled read failed - using last known value', { error: err.message });
    return enabledCache?.value ?? true;
  }
  return enabledCache.value;
}
export function invalidatePublicPagesConfig(): void { enabledCache = null; }

// ─── Notifiable diseases never reach a public page (VPR-129): the admin's own list, read once a few minutes.
let diseaseCache: { terms: RegExp[]; at: number } | null = null;
async function diseaseTerms(): Promise<RegExp[]> {
  if (diseaseCache && Date.now() - diseaseCache.at < 5 * CACHE_TTL_MS) return diseaseCache.terms;
  const r = await database.query(`SELECT name, other_names FROM reportable_diseases WHERE is_active = true`);
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const words = r.rows.flatMap((d: any) => [d.name, ...(d.other_names || [])]).map((w: string) => String(w || '').trim()).filter((w: string) => w.length >= 3);
  const terms = words.map((w: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${esc(w)}($|[^\\p{L}\\p{N}])`, 'iu'));
  diseaseCache = { terms, at: Date.now() };
  return terms;
}
export async function mentionsNotifiable(text: string | null | undefined): Promise<boolean> {
  if (!text) return false;
  const terms = await diseaseTerms();
  return terms.some((re) => re.test(text));
}

// The SQL that says "this vet has a public page" - used by the vet page, the clinic page's vet list and the directory.
export const VET_PUBLIC = (vp: string, u: string) =>
  `${VET_CHECKED_SQL(vp)} AND ${vp}.public_page_on = true AND ${vp}.public_down_at IS NULL AND ${visibleUserSql(u)} AND ${u}.role = 'veterinarian'`;
export const CLINIC_PUBLIC = (h: string, o: string) =>
  `${h}.is_verified = true AND ${h}.is_active = true AND COALESCE(${h}.paused_by_archive, false) = false AND COALESCE(${h}.is_network_branch, false) = false AND ${h}.public_page_on = true AND ${h}.public_down_at IS NULL AND ${visibleUserSql(o)}`;
// The clinics a vet works at: owner, or an active member of its team.
const WORKS_AT = (h: string, vetId: string) =>
  `(${h}.owner_id = ${vetId} OR EXISTS (SELECT 1 FROM hospital_doctors d WHERE d.hospital_id = ${h}.id AND d.doctor_id = ${vetId}
     AND d.is_active = true AND (d.ends_at IS NULL OR d.ends_at > NOW())))`;

const reviewerName = (u: string) =>
  `CASE WHEN ${visibleUserSql(u)} THEN concat_ws(' ', ${u}.first_name, left(COALESCE(${u}.last_name, ''), 1)) ELSE NULL END`;

async function cleanReviews(rows: any[]) {
  const out = [];
  for (const r of rows) {
    const hide = await mentionsNotifiable(r.comment) || await mentionsNotifiable(r.reply);
    out.push({ id: r.id, rating: Number(r.rating), at: r.at, by: r.by || null, comment: hide ? null : r.comment || null, reply: hide ? null : r.reply || null });
  }
  return out;
}

function hoursOf(raw: any): Record<string, string> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string') out[k] = v.slice(0, 40);
    else if (v && typeof v === 'object') {
      const o = v as any;
      if (o.closed) out[k] = 'closed';
      else if (o.open && o.close) out[k] = `${String(o.open).slice(0, 5)}-${String(o.close).slice(0, 5)}`;
    }
  }
  return out;
}

class PublicPagesService {
  /** The vet page, or a plain "no such page" (the same answer for a page that is off, taken down or never existed). */
  async vetPage(slug: string) {
    const r = await database.query(
      `SELECT u.id, u.first_name AS "firstName", u.last_name AS "lastName", vp.profile_image AS photo, vp.qualifications, vp.specializations,
              vp.years_of_experience AS "years", vp.languages, vp.license_number AS "registrationNumber", vp.license_council AS "council",
              (vp.license_checked_at IS NOT NULL) AS "registrationChecked", vp.consultation_fee AS fee, vp.currency, vp.accepts_emergency AS emergency,
              vp.available_days AS "days", to_char(vp.available_hours_start, 'HH24:MI') AS "from", to_char(vp.available_hours_end, 'HH24:MI') AS "to",
              vp.is_available AS "available", vp.public_districts AS districts, vp.public_slug AS slug
         FROM vet_profiles vp JOIN users u ON u.id = vp.user_id
        WHERE vp.public_slug = $1 AND ${VET_PUBLIC('vp', 'u')}`, [slug]);
    const v = r.rows[0];
    if (!v) throw new CodedError(404, 'PUB_PAGE_NOT_FOUND', 'There is no public page at this address. It may have been switched off.');
    const [clinics, reviews, stats] = await Promise.all([
      database.query(
        `SELECT h.name, h.city, h.state, h.public_slug AS slug FROM vet_hospitals h JOIN users o ON o.id = h.owner_id
          WHERE ${WORKS_AT('h', '$1')} AND ${CLINIC_PUBLIC('h', 'o')} ORDER BY (h.owner_id = $1) DESC, h.name LIMIT 10`, [v.id]),
      database.query(
        `SELECT r.id, r.rating, r.created_at AS at, r.comment, r.response_from_vet AS reply, ${reviewerName('w')} AS by
           FROM reviews r JOIN users w ON w.id = r.reviewer_id
          WHERE r.veterinarian_id = $1 AND r.hospital_id IS NULL AND r.status = 'active' AND r.is_public = true
          ORDER BY r.created_at DESC LIMIT 20`, [v.id]),
      database.query(
        `SELECT COUNT(*)::int AS count, COALESCE(ROUND(AVG(rating)::numeric, 1), 0)::float AS average FROM reviews
          WHERE veterinarian_id = $1 AND hospital_id IS NULL AND status = 'active' AND is_public = true`, [v.id]),
    ]);
    const { id, ...rest } = v;
    return {
      ...rest, vetId: id, fee: v.fee === null ? null : Number(v.fee),
      // A tele-vet (no public clinic) shows the districts it serves, never an address (VPR-126).
      districts: clinics.rows.length ? [] : (v.districts || []),
      clinics: clinics.rows, reviews: await cleanReviews(reviews.rows), rating: stats.rows[0],
    };
  }

  async clinicPage(slug: string) {
    const r = await database.query(
      `SELECT h.id, h.name, h.hospital_type AS type, h.address, h.city, h.state, h.postal_code AS "postalCode",
              h.gps_latitude::float AS lat, h.gps_longitude::float AS lng, h.phone, h.emergency_phone AS "emergencyPhone",
              h.logo_url AS logo, h.established_year AS "since", h.is_24_hours AS "allDay", h.has_emergency AS emergency,
              h.has_ambulance AS ambulance, h.has_pharmacy AS pharmacy, h.has_lab AS lab, h.has_imaging AS imaging,
              h.has_surgery AS surgery, h.has_icu AS icu, h.specializations, h.facilities, h.accepted_species AS species,
              h.operating_hours AS hours, h.public_slug AS slug, h.owner_id AS "ownerId"
         FROM vet_hospitals h JOIN users o ON o.id = h.owner_id
        WHERE h.public_slug = $1 AND ${CLINIC_PUBLIC('h', 'o')}`, [slug]);
    const c = r.rows[0];
    if (!c) throw new CodedError(404, 'PUB_PAGE_NOT_FOUND', 'There is no public page at this address. It may have been switched off.');
    const [vets, reviews, stats] = await Promise.all([
      database.query(
        `SELECT DISTINCT ON (u.id) u.first_name AS "firstName", u.last_name AS "lastName", vp.qualifications, vp.public_slug AS slug, vp.profile_image AS photo
           FROM vet_profiles vp JOIN users u ON u.id = vp.user_id
          WHERE ${VET_PUBLIC('vp', 'u')} AND (u.id = $2 OR EXISTS (SELECT 1 FROM hospital_doctors d WHERE d.hospital_id = $1 AND d.doctor_id = u.id
                AND d.is_active = true AND (d.ends_at IS NULL OR d.ends_at > NOW())))
          ORDER BY u.id LIMIT 30`, [c.id, c.ownerId]),
      database.query(
        `SELECT r.id, r.rating, r.created_at AS at, r.comment, r.response_from_vet AS reply, ${reviewerName('w')} AS by
           FROM reviews r JOIN users w ON w.id = r.reviewer_id
          WHERE r.hospital_id = $1 AND r.status = 'active' AND r.is_public = true ORDER BY r.created_at DESC LIMIT 20`, [c.id]),
      database.query(
        `SELECT COUNT(*)::int AS count, COALESCE(ROUND(AVG(rating)::numeric, 1), 0)::float AS average FROM reviews
          WHERE hospital_id = $1 AND status = 'active' AND is_public = true`, [c.id]),
    ]);
    const { id, ownerId, hours, ...rest } = c;
    return { ...rest, clinicId: id, hours: hoursOf(hours), vets: vets.rows, reviews: await cleanReviews(reviews.rows), rating: stats.rows[0] };
  }

  /**
   * The directory (VPR-127). With no place: the places that have at least MIN_DIRECTORY public vets. With a place: its vets,
   * or `enough: false` and no names when it has fewer - a page with one or two vets is a thin page and is not made.
   */
  async directory(place: { state?: string; city?: string; species?: string }) {
    const placeSql = `
      SELECT vp.user_id, h.state, h.city FROM vet_profiles vp JOIN users u ON u.id = vp.user_id
        JOIN vet_hospitals h ON ${WORKS_AT('h', 'vp.user_id')} JOIN users o ON o.id = h.owner_id
       WHERE ${VET_PUBLIC('vp', 'u')} AND ${CLINIC_PUBLIC('h', 'o')} AND h.city IS NOT NULL AND h.city <> ''
         AND ($1::text = '' OR $1 = ANY(h.accepted_species) OR EXISTS (SELECT 1 FROM unnest(vp.specializations) s WHERE s ILIKE '%' || $1 || '%'))
      UNION
      SELECT vp.user_id, NULL, d FROM vet_profiles vp JOIN users u ON u.id = vp.user_id CROSS JOIN LATERAL unnest(vp.public_districts) d
       WHERE ${VET_PUBLIC('vp', 'u')} AND d <> ''
         AND ($1::text = '' OR EXISTS (SELECT 1 FROM unnest(vp.specializations) s WHERE s ILIKE '%' || $1 || '%'))`;
    const species = String(place.species || '').trim().slice(0, 60);
    const city = String(place.city || '').trim().slice(0, 100);
    if (!city) {
      const r = await database.query(
        `SELECT MAX(state) AS state, initcap(lower(city)) AS city, COUNT(DISTINCT user_id)::int AS vets FROM (${placeSql}) p
          GROUP BY lower(city) HAVING COUNT(DISTINCT user_id) >= ${MIN_DIRECTORY} ORDER BY vets DESC, city LIMIT 200`, [species]);
      return { places: r.rows, min: MIN_DIRECTORY };
    }
    const r = await database.query(
      `WITH here AS (SELECT DISTINCT user_id FROM (${placeSql}) p WHERE lower(p.city) = lower($2))
       SELECT u.first_name AS "firstName", u.last_name AS "lastName", vp.qualifications, vp.specializations, vp.languages,
              vp.public_slug AS slug, vp.profile_image AS photo, vp.consultation_fee::float AS fee, COUNT(*) OVER()::int AS total
         FROM here JOIN vet_profiles vp ON vp.user_id = here.user_id JOIN users u ON u.id = vp.user_id
        ORDER BY u.first_name, u.last_name LIMIT 100`, [species, city]);
    const total = r.rows[0]?.total ?? 0;
    if (total < MIN_DIRECTORY) return { city, enough: false, vets: [], min: MIN_DIRECTORY };
    return { city, enough: true, vets: r.rows.map(({ total: _t, ...v }: any) => v), min: MIN_DIRECTORY };
  }

  // ─── The vet's own switch (VPR-121): public by default, off in one tap; districts for a tele-vet.
  async mine(userId: string) {
    const r = await database.query(
      `SELECT vp.public_slug AS slug, vp.public_page_on AS "on", vp.public_districts AS districts, vp.is_verified AS verified,
              vp.public_down_reason AS "downReason", vp.public_down_at AS "downAt"
         FROM vet_profiles vp WHERE vp.user_id = $1`, [userId]);
    if (!r.rows[0]) throw new CodedError(404, 'PUB_NO_VET_PROFILE', 'Your vet profile is not set up yet. Fill in your vet details in Settings first.');
    return r.rows[0];
  }

  async setMine(userId: string, body: { on?: boolean; districts?: string[] }) {
    const districts = Array.isArray(body.districts)
      ? [...new Set(body.districts.map((d) => String(d || '').trim().slice(0, 60)).filter(Boolean))].slice(0, 20) : null;
    const r = await database.query(
      `UPDATE vet_profiles SET public_page_on = COALESCE($2, public_page_on), public_districts = COALESCE($3, public_districts), updated_at = NOW()
        WHERE user_id = $1 RETURNING user_id`, [userId, typeof body.on === 'boolean' ? body.on : null, districts]);
    if (!r.rows[0]) throw new CodedError(404, 'PUB_NO_VET_PROFILE', 'Your vet profile is not set up yet. Fill in your vet details in Settings first.');
    return this.mine(userId);
  }

  // ─── The clinic's switch, for its owner-vet (route gate requireClinicOwner).
  async clinic(hospitalId: string) {
    const r = await database.query(
      `SELECT public_slug AS slug, public_page_on AS "on", is_verified AS verified, public_down_reason AS "downReason", public_down_at AS "downAt", name
         FROM vet_hospitals WHERE id = $1`, [hospitalId]);
    return r.rows[0] || null;
  }

  async setClinic(hospitalId: string, on: boolean) {
    await database.query(`UPDATE vet_hospitals SET public_page_on = $2, updated_at = NOW() WHERE id = $1`, [hospitalId, on]);
    return this.clinic(hospitalId);
  }

  // ─── Admin (VPR-128): every page, its state, and take down / put back with a reason the vet is told.
  async adminList(q: string) {
    const term = String(q || '').trim().slice(0, 100);
    const r = await database.query(
      `SELECT * FROM (
         SELECT 'vet' AS kind, u.id, concat_ws(' ', 'Dr', u.first_name, u.last_name) AS name, vp.public_slug AS slug, vp.public_page_on AS "on",
                vp.is_verified AS verified, ${visibleUserSql('u')} AS "accountOpen", vp.public_down_reason AS "downReason", vp.public_down_at AS "downAt"
           FROM vet_profiles vp JOIN users u ON u.id = vp.user_id
         UNION ALL
         SELECT 'clinic', h.id, h.name, h.public_slug, h.public_page_on, h.is_verified, (h.is_active AND ${visibleUserSql('o')}),
                h.public_down_reason, h.public_down_at
           FROM vet_hospitals h JOIN users o ON o.id = h.owner_id) p
        WHERE ($1::text = '' OR p.name ILIKE '%' || $1 || '%' OR p.slug ILIKE '%' || $1 || '%')
        ORDER BY (p."downAt" IS NOT NULL) DESC, p.name LIMIT 200`, [term]);
    return r.rows.map((p: any) => ({ ...p, live: p.verified && p.on && p.accountOpen && !p.downAt }));
  }

  async adminSetDown(kind: string, id: string, down: boolean, reason: string, adminId: string) {
    if (kind !== 'vet' && kind !== 'clinic') throw new CodedError(400, 'PUB_KIND', 'Choose a vet page or a clinic page.');
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new CodedError(404, 'PUB_PAGE_NOT_FOUND', 'There is no public page at this address. It may have been switched off.');
    const why = String(reason || '').trim();
    if (why.length < 10) throw new CodedError(400, 'PUB_REASON_NEEDED', 'Write the reason in a sentence (at least 10 letters); the vet is shown it.');
    const sql = kind === 'vet'
      ? `UPDATE vet_profiles SET public_down_reason = $2, public_down_by = $3, public_down_at = $4, updated_at = NOW() WHERE user_id = $1
         RETURNING user_id AS "tellId", (SELECT concat_ws(' ', 'Dr', first_name, last_name) FROM users WHERE id = $1) AS name`
      : `UPDATE vet_hospitals SET public_down_reason = $2, public_down_by = $3, public_down_at = $4, updated_at = NOW() WHERE id = $1
         RETURNING owner_id AS "tellId", name`;
    const r = await database.query(sql, [id, down ? why.slice(0, 500) : null, down ? adminId : null, down ? new Date() : null]);
    const row = r.rows[0];
    if (!row) throw new CodedError(404, 'PUB_PAGE_NOT_FOUND', 'There is no public page at this address. It may have been switched off.');
    await database.query(
      `INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, $2, 'public_page', $3, $4, $5)`,
      [adminId, down ? 'public_page_taken_down' : 'public_page_restored', kind === 'vet' ? 'vet_profile' : 'vet_hospital', id, JSON.stringify({ reason: why.slice(0, 500) })]);
    try {
      const NotificationService = (await import('./NotificationService')).default;
      const params = { name: row.name, reason: why.slice(0, 500) };
      await NotificationService.createNotification(row.tellId, 'system',
        down ? 'Your public page was taken down' : 'Your public page is back',
        down ? `The public page of ${row.name} was taken down by waytovet support. Reason: ${params.reason}. Reply to support to talk about it.`
             : `The public page of ${row.name} is shown again. Note from waytovet support: ${params.reason}`, 'in_app',
        { email: true, link: kind === 'vet' ? '/settings' : '/vet-hospitals', i18n: down
          ? { title: { code: 'NOTIF_PUBLIC_PAGE_DOWN_TITLE', params }, body: { code: 'NOTIF_PUBLIC_PAGE_DOWN_BODY', params } }
          : { title: { code: 'NOTIF_PUBLIC_PAGE_UP_TITLE', params }, body: { code: 'NOTIF_PUBLIC_PAGE_UP_BODY', params } } });
    } catch { /* the change stands; the vet also sees it on their settings screen */ }
    return { kind, id, down };
  }
}

export default new PublicPagesService();
