import database from '../../utils/database';

/**
 * Settings of one message channel (sms.*, whatsapp.*) in system_settings, entered by the admin on screen - no deploy.
 * Secrets are WRITE-ONLY through the admin API: `adminView()` says only whether one is set.
 */
const CACHE_MS = 15 * 1000;

export interface SettingView { key: string; value: string | null; isSecret: boolean; isSet: boolean; description: string | null }

export function channelSettings(prefix: 'sms' | 'whatsapp', secretKeys: string[]) {
  let cache: { at: number; values: Record<string, string> } | null = null;
  const invalidate = () => { cache = null; };

  async function load(): Promise<Record<string, string>> {
    if (cache && Date.now() - cache.at < CACHE_MS) return cache.values;
    const r = await database.query(`SELECT key, value FROM system_settings WHERE key LIKE '${prefix}.%'`, []);
    const values: Record<string, string> = {};
    for (const row of r.rows) values[row.key] = row.value ?? '';
    cache = { at: Date.now(), values };
    return values;
  }

  /** What the admin screen may see: every setting, with secrets replaced by "is it set". */
  async function adminView(): Promise<SettingView[]> {
    const r = await database.query(`SELECT key, value, description FROM system_settings WHERE key LIKE '${prefix}.%' ORDER BY key`, []);
    return r.rows.map((row: any) => {
      const isSecret = secretKeys.includes(row.key);
      return { key: row.key, value: isSecret ? null : row.value, isSecret, isSet: !!(row.value && String(row.value).trim()), description: row.description || null };
    });
  }

  /** Only existing keys of this channel may be changed. A secret left blank keeps its value; `null` clears it. */
  async function applyAdminChanges(changes: Record<string, string | null>, updatedBy: string): Promise<string[]> {
    const known = await database.query(`SELECT key FROM system_settings WHERE key LIKE '${prefix}.%'`, []);
    const allowed = new Set<string>(known.rows.map((r: any) => r.key));
    const changed: string[] = [];
    for (const [key, raw] of Object.entries(changes)) {
      if (!allowed.has(key)) continue;
      if (secretKeys.includes(key) && (raw === '' || raw === undefined)) continue;
      const value = raw === null ? '' : String(raw).trim();
      await database.query(`UPDATE system_settings SET value = $1, updated_by = $2, updated_at = NOW() WHERE key = $3`, [value, updatedBy, key]);
      changed.push(key);
    }
    invalidate();
    return changed;
  }
  return { load, adminView, applyAdminChanges, invalidate };
}
