import database from '../utils/database';
import { CodedError, NotFoundError } from '../utils/errors';
import { matchesUnsafe } from './nutrition/engine/rules';

/**
 * Antibiotic classes (VPR-072): the one list an admin keeps. A prescription line is matched to it by whole words of the name, the same way the
 * banned-medicine list matches, so "Inj. Enrofloxacin 10%" is a fluoroquinolone. Nothing is refused here: it tells and it counts.
 */
export interface Antimicrobial { id: string; name: string; otherNames: string[]; drugClass: string; highestPriority: boolean; isActive: boolean }
const COLUMNS = `id, name, other_names AS "otherNames", drug_class AS "drugClass", highest_priority AS "highestPriority", is_active AS "isActive"`;

export function classify(medicine: string, list: Antimicrobial[]): Antimicrobial | undefined {
  return list.find(a => a.isActive && matchesUnsafe(medicine, [a.name, ...a.otherNames]));
}

/** One month of a clinic's prescriptions, counted per antibiotic class, with every highest-priority line named. */
export function useSummary(prescriptions: Array<{ id: string; date: string; animal: string | null; food: boolean; medications: any }>, list: Antimicrobial[]) {
  const byClass = new Map<string, { drugClass: string; prescriptions: Set<string>; food: Set<string>; highestPriority: boolean }>();
  const highest: Array<{ date: string; animal: string | null; medicine: string; drugClass: string; food: boolean }> = [];
  let withAny = 0;
  for (const p of prescriptions) {
    let any = false;
    for (const l of Array.isArray(p.medications) ? p.medications : []) {
      const hit = classify(String(l?.name || ''), list);
      if (!hit) continue;
      any = true;
      const row = byClass.get(hit.drugClass) || { drugClass: hit.drugClass, prescriptions: new Set<string>(), food: new Set<string>(), highestPriority: hit.highestPriority };
      row.prescriptions.add(p.id); if (p.food) row.food.add(p.id);
      byClass.set(hit.drugClass, row);
      if (hit.highestPriority) highest.push({ date: p.date, animal: p.animal, medicine: String(l.name), drugClass: hit.drugClass, food: p.food });
    }
    if (any) withAny++;
  }
  return {
    prescriptions: prescriptions.length, withAntibiotic: withAny,
    byClass: [...byClass.values()].map(r => ({ drugClass: r.drugClass, highestPriority: r.highestPriority, prescriptions: r.prescriptions.size, foodAnimals: r.food.size }))
      .sort((a, b) => b.prescriptions - a.prescriptions),
    highest: highest.slice(0, 200),
  };
}

class AntimicrobialService {
  async list(): Promise<Antimicrobial[]> {
    return (await database.query(`SELECT ${COLUMNS} FROM antimicrobials ORDER BY is_active DESC, drug_class, name`)).rows;
  }

  /** The clinic's antibiotic use in one month (YYYY-MM), from its own prescriptions only. */
  async clinicMonth(hospitalId: string, month: string): Promise<any> {
    const m = /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? `${month}-01` : null;
    const [rx, list] = await Promise.all([
      database.query(
        `SELECT p.id, app_date(p.created_at)::text AS date, COALESCE(a.name, g.name) AS animal, p.medications, COALESCE(ms.is_food_producing, false) AS food
           FROM prescriptions p LEFT JOIN animals a ON a.id = p.animal_id LEFT JOIN animal_groups g ON g.id = p.group_id
           LEFT JOIN master_species ms ON ms.code = COALESCE(a.species, g.species)
          WHERE p.practice_id = $1 AND p.is_active = true AND date_trunc('month', app_date(p.created_at)) = date_trunc('month', COALESCE($2::date, app_today()))
          ORDER BY p.created_at LIMIT 5000`, [hospitalId, m]),
      this.list(),
    ]);
    return useSummary(rx.rows, list);
  }

  /** A farm's antibiotics in the last 12 months, from every vet who prescribed for its animals or herds (VPR-072): the farmer sees how much and which classes. */
  async farmYear(enterpriseId: string): Promise<any> {
    const [rx, list] = await Promise.all([
      database.query(
        `SELECT p.id, app_date(p.created_at)::text AS date, COALESCE(a.name, g.name) AS animal, p.medications, COALESCE(ms.is_food_producing, false) AS food
           FROM prescriptions p LEFT JOIN animals a ON a.id = p.animal_id LEFT JOIN animal_groups g ON g.id = p.group_id
           LEFT JOIN master_species ms ON ms.code = COALESCE(a.species, g.species)
          WHERE (a.enterprise_id = $1 OR g.enterprise_id = $1) AND p.is_active = true AND p.created_at > NOW() - INTERVAL '365 days'
          ORDER BY p.created_at DESC LIMIT 5000`, [enterpriseId]),
      this.list(),
    ]);
    return useSummary(rx.rows, list);
  }

  /** One animal's antibiotics in the last year, from every vet's prescriptions, newest first: the vet sees it before prescribing again. */
  async animalYear(animalId: string): Promise<any[]> {
    const [rx, list] = await Promise.all([
      database.query(
        `SELECT app_date(p.created_at)::text AS date, p.medications, concat_ws(' ', u.first_name, u.last_name) AS vet
           FROM prescriptions p LEFT JOIN users u ON u.id = p.veterinarian_id
          WHERE p.animal_id = $1 AND p.is_active = true AND p.created_at > NOW() - INTERVAL '365 days' ORDER BY p.created_at DESC LIMIT 300`, [animalId]),
      this.list(),
    ]);
    return rx.rows.flatMap((p: any) => (Array.isArray(p.medications) ? p.medications : []).flatMap((l: any) => {
      const hit = classify(String(l?.name || ''), list);
      return hit ? [{ date: p.date, medicine: String(l.name), drugClass: hit.drugClass, highestPriority: hit.highestPriority, vet: p.vet }] : [];
    })).slice(0, 50);
  }

  async create(data: { name: string; otherNames?: string[]; drugClass: string; highestPriority: boolean }, adminId: string): Promise<Antimicrobial> {
    const r = await database.query(
      `INSERT INTO antimicrobials (name, other_names, drug_class, highest_priority, updated_by) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING ${COLUMNS}`,
      [data.name.trim(), data.otherNames || [], data.drugClass.trim(), data.highestPriority, adminId]);
    if (!r.rows[0]) throw new CodedError(409, 'RX_RULE_EXISTS', 'This medicine is already on the list. Open it there and change it.');
    return r.rows[0];
  }

  /** The name stays as it is, like the banned-medicine list: it is what the starting list is matched on. */
  async update(id: string, data: { otherNames?: string[]; drugClass: string; highestPriority: boolean; isActive: boolean }, adminId: string): Promise<Antimicrobial> {
    const r = /^[0-9a-f-]{36}$/i.test(id) ? await database.query(
      `UPDATE antimicrobials SET other_names = $2, drug_class = $3, highest_priority = $4, is_active = $5, updated_by = $6, updated_at = NOW() WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, data.otherNames || [], data.drugClass.trim(), data.highestPriority, data.isActive, adminId]) : { rows: [] as any[] };
    if (!r.rows[0]) throw new NotFoundError('Antibiotic', id, 'GEN_MISSING');
    return r.rows[0];
  }
}

export default new AntimicrobialService();
