import database from '../utils/database';
import { CodedError } from '../utils/errors';

/**
 * The practice options the admin can change later (owner 2026-12-23, docs/modules/practice-defaults-2026-12-23.md).
 * ONE place: every reader asks here, the admin card writes here. A missing or broken value means the default.
 */
type Rule = { key: string; kind: 'bool' | 'percent' | 'days' | 'date' | 'prefix'; def: string; label: string; help: string; group: string };

export const PRACTICE_RULES: Rule[] = [
  { key: 'clinicPlan.payOnline', kind: 'bool', def: 'true', group: 'Clinic plans', label: 'Clinics can pay for a plan in the app',
    help: 'Off: the owner asks for a plan and an admin records the payment. Needs payments switched on (Payment settings).' },
  { key: 'clinicPlan.earnDown', kind: 'bool', def: 'true', group: 'Clinic plans', label: 'Commission on online consults becomes plan credit',
    help: 'The commission the platform keeps on a clinic\'s paid consults lowers what the clinic pays for its plan.' },
  { key: 'clinicPlan.earnDownPercent', kind: 'percent', def: '100', group: 'Clinic plans', label: 'Share of the commission that becomes credit (%)',
    help: 'Applies to credit not used yet. 0 stops new credit without switching the feature off.' },
  { key: 'clinicPlan.earnDownSince', kind: 'date', def: '2026-12-23', group: 'Clinic plans', label: 'Count consults paid from',
    help: 'Only consults paid on or after this day earn credit.' },
  { key: 'clinicPlan.invoicePrefix', kind: 'prefix', def: 'SUB', group: 'Clinic plans', label: 'Invoice series for plan payments',
    help: 'Letters and digits only, for example SUB. A new series starts at 00001 each financial year.' },
  { key: 'clinic.transfer.adminApproval', kind: 'bool', def: 'true', group: 'Clinic sale', label: 'A clinic sale waits for an admin',
    help: 'Off: the clinic passes to the buyer as soon as they accept the code.' },
  { key: 'clinic.transfer.tellFamilies', kind: 'bool', def: 'true', group: 'Clinic sale', label: 'Tell families when a clinic changes owner',
    help: 'Families seen at the clinic in the last two years get a notice. Their records do not change.' },
  { key: 'privacy.erasure.selfRequest', kind: 'bool', def: 'true', group: 'Privacy', label: 'People can ask for erasure from their account page',
    help: 'Off: only an admin can start an erasure, from a written request.' },
  { key: 'privacy.erasure.waitDays', kind: 'days', def: '30', group: 'Privacy', label: 'Days between an erasure request and the erasure',
    help: 'Time for the person to change their mind and for the legal check. 0 to 365.' },
];

const byKey = new Map(PRACTICE_RULES.map(r => [r.key, r]));
const TTL = 30 * 1000;
let cache: { at: number; values: Record<string, string> } | null = null;

const valid = (r: Rule, v: string): boolean => {
  switch (r.kind) {
    case 'bool': return v === 'true' || v === 'false';
    case 'percent': return /^\d{1,3}$/.test(v) && Number(v) <= 100;
    case 'days': return /^\d{1,3}$/.test(v) && Number(v) <= 365;
    case 'date': return /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
    case 'prefix': return /^[A-Z0-9]{1,10}$/.test(v);
  }
};

async function load(): Promise<Record<string, string>> {
  if (cache && Date.now() - cache.at < TTL) return cache.values;
  const r = await database.query(`SELECT key, value FROM system_settings WHERE key = ANY($1)`, [PRACTICE_RULES.map(x => x.key)]);
  const values: Record<string, string> = {};
  for (const row of r.rows) values[row.key] = String(row.value ?? '').trim();
  cache = { at: Date.now(), values };
  return values;
}

async function raw(key: string): Promise<string> {
  const r = byKey.get(key);
  if (!r) throw new Error(`unknown practice rule ${key}`);
  const v = (await load())[key];
  return v !== undefined && valid(r, r.kind === 'bool' ? v.toLowerCase() : v) ? (r.kind === 'bool' ? v.toLowerCase() : v) : r.def;
}

export const practiceRule = {
  bool: async (key: string) => (await raw(key)) === 'true',
  num: async (key: string) => Number(await raw(key)),
  text: (key: string) => raw(key),
  forget: () => { cache = null; },

  /** The admin card: every option, its value now, its default and what it does. */
  async adminView() {
    const values = await load();
    return PRACTICE_RULES.map(r => ({ key: r.key, kind: r.kind, group: r.group, label: r.label, help: r.help, default: r.def, value: values[r.key] !== undefined && valid(r, values[r.key]) ? values[r.key] : r.def }));
  },

  async adminSave(changes: Record<string, unknown>, adminId: string) {
    const bad: string[] = [];
    const rows: Array<[string, string]> = [];
    for (const [key, value] of Object.entries(changes)) {
      const r = byKey.get(key);
      const v = String(value ?? '').trim();
      if (!r || !valid(r, v)) { bad.push(r ? r.label : key); continue; }
      rows.push([key, v]);
    }
    if (bad.length) throw new CodedError(400, 'ADM_RULE_INVALID', `These options were not saved because the value is not allowed: ${bad.join('; ')}. Nothing was changed.`);
    await database.transaction(async (c: any) => {
      for (const [key, v] of rows) {
        const r = byKey.get(key)!;
        await c.query(
          `INSERT INTO system_settings (key, value, description, category, updated_by, updated_at) VALUES ($1, $2, $3, 'clinics', $4, NOW())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`, [key, v, r.label, adminId]);
      }
      await c.query(`INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, 'practice_rules_changed', 'system_settings', 'user', $1, $2)`,
        // in words, not option keys: the admin audit log shows these to a person (and a dotted key reads as an untranslated label)
        [adminId, JSON.stringify({ changed: rows.map(([key, v]) => ({ setting: byKey.get(key)!.label, value: v })) })]);
    });
    cache = null;
    return this.adminView();
  },
};
