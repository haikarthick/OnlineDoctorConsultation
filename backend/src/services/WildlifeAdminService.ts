import database from '../utils/database';
import logger from '../utils/logger';
import { CodedError } from '../utils/errors';
import AuditService from './AuditService';
import WildlifeRule, { BUILT_IN_OTHER_NAMES, GENERIC_BREEDS, LISTING_CLOSED_REASON, currentOtherNames, loadAdminOtherNames, wildlifeNameKey } from './WildlifeRule';

/**
 * Admin > Master Data > Protected wildlife (owner 2026-12-31: "i want this to be in admin features to change later").
 * Three things the admin can change, the rule itself staying in WildlifeRule:
 *  1. the note a vet or hospital sees on a rescued wild animal's record, in each of the six languages
 *     (wildlife_note_text; an empty language keeps the built-in sentence of the locale files);
 *  2. which species and breeds the law protects (master_species / master_breeds.legal_hold, migration 167): protecting
 *     switches it off, takes it off sale and closes open listings; lifting needs a written reason, is kept in the audit
 *     log, and leaves it switched off until the admin switches it on in its own tab;
 *  3. the other names people type for a protected animal (wildlife_other_names, migration 171): add one with the law
 *     that protects it, or switch a built-in one off.
 */
export const WILDLIFE_LOCALES = ['en', 'hi', 'kn', 'ml', 'ta', 'te'] as const;
export type WildlifeLocale = typeof WILDLIFE_LOCALES[number];

export interface WildlifeNoteText { locale: WildlifeLocale; title: string | null; body: string | null; updatedAt?: string | null }
export interface WildlifeOtherName { name: string; reason: string | null; builtIn: boolean; active: boolean }

const blank = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** After any change: the names in memory, listings now selling a protected animal, owners keeping one. Best effort. */
async function afterChange(): Promise<void> {
  await loadAdminOtherNames();
  await WildlifeRule.closeListingsUnderOtherNames().catch(err => logger.warn('[Wildlife] closing listings failed', { error: err.message }));
  await WildlifeRule.noticeExistingKeepers().catch(err => logger.warn('[Wildlife] keeper notice failed', { error: err.message }));
}

class WildlifeAdminService {
  /** The note's admin wording per language, only the languages the admin wrote (the screen falls back to its own). */
  async publicNote(): Promise<Partial<Record<WildlifeLocale, { title: string | null; body: string | null }>>> {
    const r = await database.query(`SELECT locale, title, body FROM wildlife_note_text`);
    const out: Partial<Record<WildlifeLocale, { title: string | null; body: string | null }>> = {};
    for (const row of r.rows) {
      if (!row.title && !row.body) continue;
      out[row.locale as WildlifeLocale] = { title: row.title || null, body: row.body || null };
    }
    return out;
  }

  async adminView() {
    const [note, names, species, breeds] = await Promise.all([
      database.query(`SELECT locale, title, body, updated_at::text AS "updatedAt" FROM wildlife_note_text`),
      database.query(`SELECT name, reason, is_active FROM wildlife_other_names`),
      database.query(`SELECT id, code, label, legal_hold AS "legalHold", is_active AS "isActive" FROM master_species ORDER BY label`),
      database.query(`SELECT b.id, b.species_id AS "speciesId", s.label AS "speciesLabel", b.name, b.legal_hold AS "legalHold",
                             (s.legal_hold IS NOT NULL) AS "speciesHeld", b.is_active AS "isActive"
                        FROM master_breeds b JOIN master_species s ON s.id = b.species_id ORDER BY s.label, b.name`),
    ]);
    const byLocale = new Map(note.rows.map((r: any) => [r.locale, r]));
    const changes = new Map<string, any>(names.rows.map((r: any) => [wildlifeNameKey(r.name), r] as [string, any]));
    const all = new Set<string>([...Object.keys(BUILT_IN_OTHER_NAMES), ...changes.keys()]);
    const otherNames: WildlifeOtherName[] = [...all].sort().map(n => {
      const c: any = changes.get(n);
      const builtIn = n in BUILT_IN_OTHER_NAMES;
      return { name: n, reason: c?.reason || BUILT_IN_OTHER_NAMES[n] || null, builtIn, active: c ? !!c.is_active : true };
    });
    return {
      note: WILDLIFE_LOCALES.map(l => {
        const r: any = byLocale.get(l);
        return { locale: l, title: r?.title || null, body: r?.body || null, updatedAt: r?.updatedAt || null } as WildlifeNoteText;
      }),
      otherNames,
      species: species.rows,
      breeds: breeds.rows,
    };
  }

  /** Saves one language of the note; both fields empty puts the built-in sentence back. */
  async saveNote(locale: WildlifeLocale, title: unknown, body: unknown, adminId: string): Promise<void> {
    const t = blank(title), b = blank(body);
    if (!t && !b) {
      await database.query(`DELETE FROM wildlife_note_text WHERE locale = $1`, [locale]);
    } else {
      await database.query(
        `INSERT INTO wildlife_note_text (locale, title, body, updated_by, updated_at) VALUES ($1, $2, $3, $4, NOW())
         ON CONFLICT (locale) DO UPDATE SET title = EXCLUDED.title, body = EXCLUDED.body, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
        [locale, t || null, b || null, adminId]);
    }
    await AuditService.log(adminId, 'wildlife_note_update', 'wildlife_note_text', undefined, undefined, { locale, title: t || null, body: b || null });
  }

  /** Adds an other name (with the law that protects it), or switches one on or off. */
  async setOtherName(name: unknown, reason: unknown, active: boolean, adminId: string): Promise<void> {
    const n = wildlifeNameKey(name);
    const why = blank(reason);
    if (GENERIC_BREEDS.has(n)) throw new CodedError(400, 'ADM_WILDLIFE_NAME_TOO_COMMON',
      'This word is shared by many ordinary breeds (such as Mixed or Other), so it cannot mark protected wildlife. Type the animal\'s own name. Nothing was saved.');
    const builtIn = n in BUILT_IN_OTHER_NAMES;
    if (active && !builtIn && !why) throw new CodedError(400, 'ADM_WILDLIFE_REASON_NEEDED',
      'Say which law protects this animal (for example "Schedule I of the Wild Life (Protection) Act 1972"), so the lists and the audit log show why it is protected. Nothing was saved.');
    await database.query(
      `INSERT INTO wildlife_other_names (name, reason, is_active, updated_by) VALUES ($1, $2, $3, $4)
       ON CONFLICT (name) DO UPDATE SET reason = COALESCE(EXCLUDED.reason, wildlife_other_names.reason),
         is_active = EXCLUDED.is_active, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      [n, why || null, active, adminId]);
    await AuditService.log(adminId, active ? 'wildlife_name_on' : 'wildlife_name_off', 'wildlife_other_names', undefined, undefined, { name: n, reason: why || null });
    await afterChange();
  }

  /**
   * Protects a species or breed (reason = the law) or lifts its protection (reason null, note = why, kept in the audit
   * log). Lifting leaves it switched off: the admin switches it on in its own tab once sure. Lifting also stops refusing the
   * item's own names in the other-names list ("peacock" for Peacock), or the lift would change nothing; the other names
   * that mean the same animal ("peafowl", "mor") stay refused and are returned so the screen can say so.
   */
  async setHold(kind: 'species' | 'breed', id: string, reason: string | null, note: string | null, adminId: string): Promise<{ namesOff: string[]; stillRefused: string[] }> {
    const table = kind === 'species' ? 'master_species' : 'master_breeds';
    const cur = kind === 'species'
      ? await database.query(`SELECT legal_hold, NULL::text AS species_hold, code, label FROM master_species WHERE id = $1`, [id])
      : await database.query(`SELECT b.legal_hold, s.legal_hold AS species_hold, b.name FROM master_breeds b JOIN master_species s ON s.id = b.species_id WHERE b.id = $1`, [id]);
    const row = cur.rows[0];
    if (!row) throw new CodedError(404, 'ADM_WILDLIFE_NOT_FOUND', 'This species or breed is no longer in the lists. Reload the page and try again. Nothing was changed.');
    const why = blank(reason);
    let namesOff: string[] = [];
    let stillRefused: string[] = [];
    // "Mixed" / "Other" exist under every species: protecting one would refuse ordinary animals
    if (why && kind === 'breed' && GENERIC_BREEDS.has(wildlifeNameKey(row.name))) throw new CodedError(400, 'ADM_WILDLIFE_NAME_TOO_COMMON',
      'This word is shared by many ordinary breeds (such as Mixed or Other), so it cannot mark protected wildlife. Type the animal\'s own name. Nothing was saved.');
    if (why) {
      if (kind === 'species') {
        await database.query(`UPDATE master_species SET legal_hold = $2, is_active = false, is_marketplace_eligible = false, updated_at = NOW() WHERE id = $1`, [id, why]);
        // every breed of a protected species is protected with it, so no list offers one by breed
        await database.query(`UPDATE master_breeds SET legal_hold = $2, is_active = false, updated_at = NOW() WHERE species_id = $1 AND legal_hold IS NULL`, [id, why]);
      } else {
        await database.query(`UPDATE master_breeds SET legal_hold = $2, is_active = false, updated_at = NOW() WHERE id = $1`, [id, why]);
      }
      await this.closeListingsOfHeld();
    } else {
      if (kind === 'breed' && row.species_hold) throw new CodedError(409, 'ADM_WILDLIFE_SPECIES_HELD',
        'The whole species is protected, so this breed stays protected with it. Lift the protection on the species first. Nothing was changed.');
      await database.query(`UPDATE ${table} SET legal_hold = NULL, updated_at = NOW() WHERE id = $1`, [id]);
      // the breeds that were protected only because the species was
      const own = kind === 'species' ? [row.code, row.label] : [row.name];
      if (kind === 'species' && row.legal_hold) {
        const freed = await database.query(`UPDATE master_breeds SET legal_hold = NULL, updated_at = NOW() WHERE species_id = $1 AND legal_hold = $2 RETURNING name`, [id, row.legal_hold]);
        own.push(...(freed.rows || []).map((r: any) => r.name));
      }
      // its own names in the other-names list would still refuse it
      const map = currentOtherNames();
      namesOff = [...new Set(own.map(wildlifeNameKey))].filter(n => n && !GENERIC_BREEDS.has(n) && map[n]);
      const reasons = new Set(namesOff.map(n => map[n]));
      for (const n of namesOff) {
        await database.query(
          `INSERT INTO wildlife_other_names (name, reason, is_active, updated_by) VALUES ($1, NULL, false, $2)
           ON CONFLICT (name) DO UPDATE SET is_active = false, updated_by = EXCLUDED.updated_by, updated_at = NOW()`, [n, adminId]);
      }
      stillRefused = Object.keys(map).filter(n => reasons.has(map[n]) && !namesOff.includes(n)).sort();
    }
    await AuditService.log(adminId, why ? 'wildlife_protect' : 'wildlife_lift', table, id, { legalHold: row.legal_hold || null }, { legalHold: why || null, note: blank(note) || null, namesOff });
    await afterChange();
    return { namesOff, stillRefused };
  }

  /** The same closing as migration 167, for whatever is protected now. */
  private async closeListingsOfHeld(): Promise<void> {
    await database.query(
      `UPDATE marketplace_listings l
          SET status = 'rejected', updated_at = NOW(),
              rejection_reason = $1
        WHERE l.status NOT IN ('deleted', 'rejected', 'rehomed', 'sold', 'expired')
          AND EXISTS (
            SELECT 1 FROM master_species s
              LEFT JOIN master_breeds b ON b.species_id = s.id AND b.legal_hold IS NOT NULL AND LOWER(b.name) = LOWER(COALESCE(l.breed, ''))
                                       AND LOWER(b.name) NOT IN ('mixed', 'other')
             WHERE (LOWER(s.code) = LOWER(COALESCE(l.species, '')) OR LOWER(s.label) = LOWER(COALESCE(l.species, '')))
               AND (s.legal_hold IS NOT NULL OR b.id IS NOT NULL))`, [LISTING_CLOSED_REASON]);
  }
}

export default new WildlifeAdminService();
