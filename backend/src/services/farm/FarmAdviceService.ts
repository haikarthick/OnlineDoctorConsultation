import database from '../../utils/database';
import logger from '../../utils/logger';
import { CodedError } from '../../utils/errors';
import NotificationService from '../NotificationService';
import PlacesService, { placeNames } from './PlacesService';

/**
 * Admin-entered farm advice (owner decisions 2026-12-08), both written in six languages with English required:
 *  - Fodder calendar (NUT-234/235): what to sow or buy in a state in a month, for one library feed. Farmers see it in
 *    Feed Inventory for their farm's state, filtered by the feeding model of the animals they keep (never a species name).
 *  - Outbreak advice (NUT-236/237): what is reported in a district, from an official source, and one thing to do. Farms
 *    there that keep an affected species are told once per version (a change or extension tells them again); every farm
 *    in the district sees it on Daily records until it ends. It never diagnoses and never names a medicine.
 */
export const LANGS = ['en', 'hi', 'kn', 'ml', 'ta', 'te'] as const;
type Lang = typeof LANGS[number];
type Texts = Partial<Record<Lang, string | null>>;
const FARM_ROLES = ['owner', 'manager', 'supervisor'];

const texts = (row: any, prefix: string): Record<Lang, string | null> =>
  Object.fromEntries(LANGS.map(l => [l, row[`${prefix}_${l}`] || null])) as Record<Lang, string | null>;
const clean = (v: unknown, max: number): string | null => {
  const s = v === null || v === undefined ? '' : String(v).trim();
  return s ? s.slice(0, max) : null;
};

async function farmPlace(enterpriseId: string) {
  const r = await database.query(
    `SELECT e.state_code, e.state, e.district_code, e.district,
            s.label_hi AS s_label_hi, s.label_kn AS s_label_kn, s.label_ml AS s_label_ml, s.label_ta AS s_label_ta, s.label_te AS s_label_te,
            d.label_hi AS d_label_hi, d.label_kn AS d_label_kn, d.label_ml AS d_label_ml, d.label_ta AS d_label_ta, d.label_te AS d_label_te
       FROM enterprises e LEFT JOIN master_states s ON s.code = e.state_code LEFT JOIN master_districts d ON d.code = e.district_code
      WHERE e.id = $1`, [enterpriseId]);
  const e = r.rows[0] || {};
  return {
    stateCode: e.state_code ?? null, state: (e.state ?? null) as string | null, districtCode: e.district_code ?? null, district: (e.district ?? null) as string | null,
    statePlace: placeNames(e.state, e, 's_'), districtPlace: placeNames(e.district, e, 'd_'),
  };
}

/** Species codes and feeding models of the animals and groups the farm keeps now. */
async function farmStock(enterpriseId: string): Promise<{ species: string[]; models: string[] }> {
  const r = await database.query(
    `SELECT DISTINCT x.species, ms.nutrition_model FROM (
        SELECT species FROM animals WHERE enterprise_id = $1 AND is_active = true AND COALESCE(status, 'active') = 'active'
        UNION SELECT species FROM animal_groups WHERE enterprise_id = $1 AND is_active = true) x
       LEFT JOIN master_species ms ON ms.code = x.species`, [enterpriseId]);
  return {
    species: [...new Set(r.rows.map((x: any) => x.species).filter(Boolean))] as string[],
    models: [...new Set(r.rows.map((x: any) => x.nutrition_model).filter(Boolean))] as string[],
  };
}

class FarmAdviceService {
  // ══════════ Fodder calendar ══════════
  private mapFodder(r: any) {
    return {
      id: r.id, stateCode: Number(r.state_code), state: r.state_name || null, month: Number(r.month), action: r.action, season: r.season,
      ingredient: { id: r.ingredient_id, label: r.ing_label, labelKey: r.ing_label_key, labelHi: r.ing_label_hi, labelKn: r.ing_label_kn,
        labelMl: r.ing_label_ml, labelTa: r.ing_label_ta, labelTe: r.ing_label_te, models: r.ing_models || [] },
      notes: texts(r, 'note'), source: r.source, createdAt: r.created_at, withdrawnAt: r.withdrawn_at,
    };
  }

  private fodderSelect(where: string): string {
    return `SELECT fc.*, s.name AS state_name, i.label AS ing_label, i.label_key AS ing_label_key, i.label_hi AS ing_label_hi,
                   i.label_kn AS ing_label_kn, i.label_ml AS ing_label_ml, i.label_ta AS ing_label_ta, i.label_te AS ing_label_te,
                   i.models AS ing_models
              FROM fodder_calendar fc JOIN master_states s ON s.code = fc.state_code JOIN nutrition_ingredients i ON i.id = fc.ingredient_id
             WHERE ${where} ORDER BY s.name, fc.month, fc.action, i.label`;
  }

  async listFodder(filter: { stateCode?: number; includeWithdrawn?: boolean }) {
    const params: any[] = [];
    const where = [filter.includeWithdrawn ? 'TRUE' : 'fc.withdrawn_at IS NULL'];
    if (filter.stateCode) { params.push(filter.stateCode); where.push(`fc.state_code = $${params.length}`); }
    const r = await database.query(this.fodderSelect(where.join(' AND ')), params);
    return r.rows.map((x: any) => this.mapFodder(x));
  }

  async addFodder(input: { stateCode: number; month: number; action: 'sow' | 'buy'; ingredientId: string; season?: string | null; notes: Texts; source: string }, adminId: string) {
    await PlacesService.resolve(input.stateCode, null);
    if (!clean(input.notes?.en, 1000)) throw new CodedError(400, 'FARM_ADVICE_ENGLISH', 'Write the note in English; the other languages are shown when filled in.');
    const ing = await database.query(`SELECT 1 FROM nutrition_ingredients WHERE id = $1 AND is_active = true AND owner_id IS NULL AND enterprise_id IS NULL`, [input.ingredientId]);
    if (!ing.rows[0]) throw new CodedError(400, 'FM_FEED_KIND', 'Choose what the feed is from the list.');
    const r = await database.query(
      `INSERT INTO fodder_calendar (state_code, month, action, ingredient_id, season, note_en, note_hi, note_kn, note_ml, note_ta, note_te, source, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [input.stateCode, input.month, input.action, input.ingredientId, input.season || null,
       ...LANGS.map(l => clean(input.notes?.[l], 1000)), clean(input.source, 300), adminId]);
    return (await database.query(this.fodderSelect('fc.id = $1'), [r.rows[0].id])).rows.map((x: any) => this.mapFodder(x))[0];
  }

  async withdrawFodder(id: string, adminId: string): Promise<void> {
    const r = await database.query(`UPDATE fodder_calendar SET withdrawn_at = NOW(), withdrawn_by = $2, updated_at = NOW() WHERE id = $1 AND withdrawn_at IS NULL`, [id, adminId]);
    if (!r.rowCount) throw new CodedError(404, 'FARM_ADVICE_NOT_FOUND', 'That entry is not in the list any more. Refresh the page.');
  }

  /** The year's calendar for the farm's state, for the kinds of animals it keeps. */
  async fodderForFarm(enterpriseId: string) {
    const place = await farmPlace(enterpriseId);
    if (!place.stateCode) return { state: null, missing: 'state' as const, items: [] };
    const { models } = await farmStock(enterpriseId);
    const all = await this.listFodder({ stateCode: place.stateCode });
    // A feed for no particular model, or one the farm's animals eat; a farm with no animals yet sees everything.
    const items = all.filter((x: any) => !models.length || !x.ingredient.models.length || x.ingredient.models.some((m: string) => models.includes(m)));
    return { state: place.state, statePlace: place.statePlace, missing: null, items };
  }

  // ══════════ Outbreak advice ══════════
  private mapAdvice(r: any) {
    return {
      id: r.id, stateCode: Number(r.state_code), state: r.state_name || null, districtCode: Number(r.district_code), district: r.district_name || null,
      speciesCodes: r.species_codes || [], titles: texts(r, 'title'), actions: texts(r, 'action'), source: r.source,
      sourceDate: r.source_date_text, peopleRisk: !!r.people_risk, validUntil: r.valid_until_text, version: Number(r.version),
      createdAt: r.created_at, withdrawnAt: r.withdrawn_at,
    };
  }

  private adviceSelect(where: string): string {
    return `SELECT a.*, a.source_date::text AS source_date_text, a.valid_until::text AS valid_until_text, s.name AS state_name, d.name AS district_name
              FROM district_advisories a JOIN master_states s ON s.code = a.state_code JOIN master_districts d ON d.code = a.district_code
             WHERE ${where} ORDER BY a.valid_until DESC, a.created_at DESC`;
  }

  private async checkAdvice(input: any, creating: boolean): Promise<void> {
    if (creating || input.stateCode !== undefined || input.districtCode !== undefined) {
      if (!input.districtCode) throw new CodedError(400, 'PLACE_DISTRICT_FROM_LIST', 'Choose the district from the list for this state.');
      await PlacesService.resolve(input.stateCode, input.districtCode);
    }
    if (creating && (!clean(input.titles?.en, 200) || !clean(input.actions?.en, 2000))) {
      throw new CodedError(400, 'FARM_ADVICE_ENGLISH', 'Write the note in English; the other languages are shown when filled in.');
    }
    if (Array.isArray(input.speciesCodes) && input.speciesCodes.length) {
      const r = await database.query(`SELECT code FROM master_species WHERE code = ANY($1::text[])`, [input.speciesCodes]);
      if (r.rows.length !== new Set(input.speciesCodes).size) throw new CodedError(400, 'FARM_ADVICE_SPECIES', 'Choose the animals from the list.');
    }
    if (input.validUntil !== undefined) {
      const ok = await database.query(`SELECT $1::date >= app_today() AS ok`, [input.validUntil]);
      if (!ok.rows[0]?.ok) throw new CodedError(400, 'FARM_ADVICE_ENDS_PAST', 'Choose an end date from today onwards.');
    }
  }

  async listAdvice(filter: { includeEnded?: boolean } = {}) {
    const r = await database.query(this.adviceSelect(filter.includeEnded ? 'TRUE' : 'a.withdrawn_at IS NULL AND a.valid_until >= app_today()'));
    return r.rows.map((x: any) => this.mapAdvice(x));
  }

  async addAdvice(input: any, adminId: string) {
    await this.checkAdvice(input, true);
    const r = await database.query(
      `INSERT INTO district_advisories (state_code, district_code, species_codes, title_en, title_hi, title_kn, title_ml, title_ta, title_te,
         action_en, action_hi, action_kn, action_ml, action_ta, action_te, source, source_date, people_risk, valid_until, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING id`,
      [input.stateCode, input.districtCode, [...new Set((input.speciesCodes || []) as string[])],
       ...LANGS.map(l => clean(input.titles?.[l], 200)), ...LANGS.map(l => clean(input.actions?.[l], 2000)),
       clean(input.source, 300), input.sourceDate, !!input.peopleRisk, input.validUntil, adminId]);
    const told = await this.tellFarms(r.rows[0].id);
    return { ...(await this.getAdvice(r.rows[0].id)), told };
  }

  /** A change (wider species, later end, new words) is a new version: the farms are told again. */
  async updateAdvice(id: string, input: any, adminId: string) {
    const cur = await this.getAdvice(id);
    if (cur.withdrawnAt) throw new CodedError(404, 'FARM_ADVICE_NOT_FOUND', 'That entry is not in the list any more. Refresh the page.');
    await this.checkAdvice({ stateCode: cur.stateCode, districtCode: cur.districtCode, ...input }, false);
    const sets: string[] = [];
    const params: any[] = [];
    const put = (col: string, v: unknown) => { params.push(v); sets.push(`${col} = $${params.length}`); };
    if (input.speciesCodes !== undefined) put('species_codes', [...new Set(input.speciesCodes as string[])]);
    for (const l of LANGS) {
      if (input.titles?.[l] !== undefined) put(`title_${l}`, clean(input.titles[l], 200));
      if (input.actions?.[l] !== undefined) put(`action_${l}`, clean(input.actions[l], 2000));
    }
    if (input.source !== undefined) put('source', clean(input.source, 300));
    if (input.sourceDate !== undefined) put('source_date', input.sourceDate);
    if (input.peopleRisk !== undefined) put('people_risk', !!input.peopleRisk);
    if (input.validUntil !== undefined) put('valid_until', input.validUntil);
    if (!sets.length) return { ...cur, told: 0 };
    params.push(id);
    await database.query(`UPDATE district_advisories SET ${sets.join(', ')}, version = version + 1, updated_at = NOW() WHERE id = $${params.length}`, params);
    const after = await database.query(`SELECT title_en, action_en FROM district_advisories WHERE id = $1`, [id]);
    if (!after.rows[0]?.title_en || !after.rows[0]?.action_en) throw new CodedError(400, 'FARM_ADVICE_ENGLISH', 'Write the note in English; the other languages are shown when filled in.');
    logger.info('District advice changed', { id, adminId });
    const told = await this.tellFarms(id);
    return { ...(await this.getAdvice(id)), told };
  }

  async withdrawAdvice(id: string, adminId: string): Promise<void> {
    const r = await database.query(`UPDATE district_advisories SET withdrawn_at = NOW(), withdrawn_by = $2, updated_at = NOW() WHERE id = $1 AND withdrawn_at IS NULL`, [id, adminId]);
    if (!r.rowCount) throw new CodedError(404, 'FARM_ADVICE_NOT_FOUND', 'That entry is not in the list any more. Refresh the page.');
  }

  async getAdvice(id: string) {
    const r = await database.query(this.adviceSelect('a.id = $1'), [id]);
    if (!r.rows[0]) throw new CodedError(404, 'FARM_ADVICE_NOT_FOUND', 'That entry is not in the list any more. Refresh the page.');
    return this.mapAdvice(r.rows[0]);
  }

  /** Farms in the district that keep an affected species (or any, when none is named): owner, managers, supervisors - once per version. */
  private async tellFarms(id: string): Promise<number> {
    try {
      const a = (await database.query(`SELECT * FROM district_advisories WHERE id = $1 AND withdrawn_at IS NULL AND valid_until >= app_today()`, [id])).rows[0];
      if (!a) return 0;
      const d = (await database.query(`SELECT name FROM master_districts WHERE code = $1`, [a.district_code])).rows[0];
      const people = await database.query(
        `WITH farms AS (
           SELECT e.id, e.owner_id FROM enterprises e
            WHERE e.district_code = $1 AND e.is_active = true
              AND (cardinality($2::text[]) = 0 OR EXISTS (
                    SELECT 1 FROM animals x WHERE x.enterprise_id = e.id AND x.is_active = true AND x.species = ANY($2::text[])
                    UNION ALL SELECT 1 FROM animal_groups g WHERE g.enterprise_id = e.id AND g.is_active = true AND g.species = ANY($2::text[]))))
         SELECT owner_id AS id, id AS enterprise_id FROM farms WHERE owner_id IS NOT NULL
         UNION SELECT m.user_id, m.enterprise_id FROM enterprise_members m JOIN farms f ON f.id = m.enterprise_id
          WHERE m.is_active = true AND m.role = ANY($3::text[])`,
        [a.district_code, a.species_codes || [], FARM_ROLES]);
      const dedupeKey = `district-advice:${a.id}:v${a.version}`;
      const district = d?.name || '';
      let sent = 0;
      const seenUsers = new Set<string>();
      for (const p of people.rows) {
        if (!p.id || seenUsers.has(p.id)) continue;
        seenUsers.add(p.id);
        const seen = await database.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND metadata->>'dedupeKey' = $2 LIMIT 1`, [p.id, dedupeKey]);
        if (seen.rows.length) continue;
        await NotificationService.createNotification(p.id, 'system', `Animal disease advice for ${district}`,
          `${a.title_en}. Open Daily records to read what to do.`, 'in_app',
          { type: 'district_advice', adviceId: a.id, enterpriseId: p.enterprise_id, dedupeKey,
            i18n: { title: { code: 'NOTIF_FARM_ADVICE_TITLE', params: { district } }, body: { code: 'NOTIF_FARM_ADVICE_BODY', params: { district } } } });
        sent++;
      }
      return sent;
    } catch (err: any) {
      logger.warn('District advice notices failed (the advice is saved)', { id, error: err.message });
      return 0;
    }
  }

  /** What a farm sees on Daily records: advice for its district that is still running, its own animals first. */
  async adviceForFarm(enterpriseId: string) {
    const place = await farmPlace(enterpriseId);
    if (!place.districtCode) return { district: null, missing: 'district' as const, items: [] };
    const { species } = await farmStock(enterpriseId);
    const r = await database.query(this.adviceSelect('a.district_code = $1 AND a.withdrawn_at IS NULL AND a.valid_until >= app_today()'), [place.districtCode]);
    const items = r.rows.map((x: any) => {
      const m = this.mapAdvice(x);
      return { ...m, affectsYou: !m.speciesCodes.length || m.speciesCodes.some((c: string) => species.includes(c)) };
    }).sort((a: any, b: any) => Number(b.affectsYou) - Number(a.affectsYou));
    return { district: place.district, districtPlace: place.districtPlace, missing: null, items };
  }
}

export default new FarmAdviceService();
