import database from '../../utils/database';
import { CodedError } from '../../utils/errors';

/**
 * Every number the EN-04 farm features use lives in system_settings (migration 090) with a plain description, so the
 * owner sees and changes them in ONE place: Admin > System Settings > Farm data rules (owner decision 2026-12-08).
 * The limits below only stop values that would break a promise (e.g. fewer than 3 farm owners would let a single
 * farm's price be worked out); within them the admin decides.
 */
export const FARM_RULES = {
  'farm.price.min_owners': { fallback: 5, min: 3, max: 50 },
  'farm.price.days': { fallback: 60, min: 7, max: 365 },
  'farm.device.quiet_days': { fallback: 1, min: 1, max: 30 },
  'farm.device.max_per_minute': { fallback: 30, min: 1, max: 600 },
  'farm.device.alert_repeat_hours': { fallback: 24, min: 1, max: 168 },
  // Stored-feed mould caution (migration 154): never longer than the published worst case, never so short it nags daily.
  // (the rule itself also keeps the damp days within the dry days, and a rest within the damp days in the damp months)
  'farm.feed.mould_days': { fallback: 30, min: 7, max: 60 },
  'farm.feed.mould_damp_days': { fallback: 14, min: 3, max: 60 },
  'farm.feed.mould_check_pause_days': { fallback: 7, min: 1, max: 14 },
  // HP-046 (migration 170): an open "not for milking or laying" hold is brought up again every this many days until cleared.
  'farm.withdrawal.open_hold_reminder_days': { fallback: 7, min: 1, max: 30 },
  // Domain review 2026-12-30: an open hold is never cleared sooner than this after the last dose (EU cascade minimums).
  'farm.withdrawal.open_hold_min_milk_days': { fallback: 7, min: 1, max: 60 },
  'farm.withdrawal.open_hold_min_egg_days': { fallback: 10, min: 1, max: 60 },
} as const;
export type FarmRuleKey = keyof typeof FARM_RULES;
export const FARM_SWITCHES = ['farm.device.intake.enabled'] as const;
export type FarmSwitchKey = typeof FARM_SWITCHES[number];

const CACHE_MS = 30 * 1000;
let cache: { at: number; values: Record<string, string> } | null = null;
export function invalidateFarmRules(): void { cache = null; }

async function load(): Promise<Record<string, string>> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.values;
  const r = await database.query(`SELECT key, value FROM system_settings WHERE key LIKE 'farm.price.%' OR key LIKE 'farm.device.%' OR key LIKE 'farm.feed.%' OR key LIKE 'farm.withdrawal.%'`, []);
  const values: Record<string, string> = {};
  for (const row of r?.rows || []) values[row.key] = String(row.value ?? '');
  cache = { at: Date.now(), values };
  return values;
}

/** The rule's value, kept inside its limits (a hand-edited database value can never weaken a promise). */
export async function farmRule(key: FarmRuleKey): Promise<number> {
  const rule = FARM_RULES[key];
  const n = Math.round(Number((await load())[key]));
  if (!Number.isFinite(n)) return rule.fallback;
  return Math.min(rule.max, Math.max(rule.min, n));
}

/** A farm switch: on unless an admin has switched it off. */
export async function farmSwitch(key: FarmSwitchKey): Promise<boolean> {
  const v = ((await load())[key] ?? 'true').trim().toLowerCase();
  return !['false', '0', 'off', 'no'].includes(v);
}

/** Called before an admin saves a setting: refuses a farm rule outside its limits, in words. */
export function checkFarmRuleValue(key: string, value: string): void {
  if ((FARM_SWITCHES as readonly string[]).includes(key)) {
    if (!['true', 'false'].includes(String(value).trim().toLowerCase())) {
      throw new CodedError(400, 'ADM_FARM_RULE_ONOFF', 'Choose on or off for this rule.');
    }
    return;
  }
  const rule = (FARM_RULES as Record<string, { min: number; max: number }>)[key];
  if (!rule) return;
  const n = Number(String(value).trim());
  if (!Number.isInteger(n) || n < rule.min || n > rule.max) {
    throw new CodedError(400, 'ADM_FARM_RULE_RANGE', `Enter a whole number from ${rule.min} to ${rule.max}.`, { min: rule.min, max: rule.max });
  }
}
