import database from '../../utils/database';

/**
 * Learn's switch and options, read from system_settings (Admin > Features: blog.enabled; Admin > Learn: learn.*).
 * No row means the default: the owner turned every feature on (2026-12-08) and accepted the Learn defaults (2027-01-02).
 */
const TTL = 30_000;
let cache: { at: number; values: Record<string, string> } | null = null;

const DEFAULTS: Record<string, string> = {
  'blog.enabled': 'true',
  'learn.videoMaxMinutes': '10',
  'learn.hubMinPosts': '3',
  'learn.reReviewMonths': '12',
};

async function load(): Promise<Record<string, string>> {
  if (cache && Date.now() - cache.at < TTL) return cache.values;
  const values = { ...DEFAULTS };
  try {
    const r = await database.query(`SELECT key, value FROM system_settings WHERE key = 'blog.enabled' OR key LIKE 'learn.%'`);
    for (const row of r.rows) if (row.value !== null && row.value !== undefined && String(row.value).trim() !== '') values[row.key] = String(row.value).trim();
  } catch { /* the defaults answer */ }
  cache = { at: Date.now(), values };
  return values;
}

export function clearLearnSettingsCache(): void { cache = null; }

export async function isLearnEnabled(): Promise<boolean> {
  const v = (await load())['blog.enabled'].toLowerCase();
  return v === 'true' || v === '1';
}

export async function learnNumber(key: 'learn.videoMaxMinutes' | 'learn.hubMinPosts' | 'learn.reReviewMonths'): Promise<number> {
  const n = Number((await load())[key]);
  return Number.isFinite(n) && n > 0 ? n : Number(DEFAULTS[key]);
}
