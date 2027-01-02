/**
 * Names the health check knows beyond its word lists (BLG-040): every reportable disease and every medicine in the admin's
 * medicine rules, with their other names. Read from the same master tables the rest of the platform uses (Admin > Reportable
 * diseases, Admin > Medicine rules), so an admin's addition reaches Learn without a code change. Cached for five minutes.
 */
import database from '../../utils/database';

export interface BannedMedicine { name: string; names: string[]; appliesTo: 'all' | 'food'; basis: string | null }
let cache: { at: number; diseases: string[]; banned: BannedMedicine[] } | null = null;

export async function healthNames(): Promise<{ diseases: string[]; banned: BannedMedicine[] }> {
  if (cache && Date.now() - cache.at < 5 * 60_000) return cache;
  const [d, m] = await Promise.all([
    database.query(`SELECT name, other_names FROM reportable_diseases`).catch(() => ({ rows: [] as any[] })),
    database.query(`SELECT name, other_names, applies_to, basis FROM medicine_rules WHERE is_active = true`).catch(() => ({ rows: [] as any[] })),
  ]);
  const diseases = d.rows.flatMap((r: any) => [r.name, ...(r.other_names || [])]).filter((x: any) => typeof x === 'string' && x.trim().length >= 3);
  const banned = m.rows.map((r: any) => ({
    name: r.name, names: [r.name, ...(r.other_names || [])].filter((x: any) => typeof x === 'string' && x.trim().length >= 3),
    appliesTo: r.applies_to, basis: r.basis || null,
  }));
  cache = { at: Date.now(), diseases, banned };
  return cache;
}

export function clearHealthNamesCache(): void { cache = null; }
