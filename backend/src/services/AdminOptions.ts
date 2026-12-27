import database from '../utils/database';
import { CodedError, ValidationError } from '../utils/errors';
import GroomingModuleConfig from './grooming/GroomingModuleConfig';
import PaymentModuleConfig from './payment/PaymentModuleConfig';
import { invalidateNutritionConfig } from './nutrition/NutritionConfig';
import { invalidateFarmRecordsConfig } from './farmRecords/FarmRecordsConfig';
import { invalidatePublicPagesConfig } from './PublicPagesService';

/**
 * Admin > Settings > Features and Admin > Settings > Grooming rules (owner 2026-12-27: "enable all the features by default
 * and build the relevant admin options to change it later"). ONE place lists every feature switch and every grooming rule,
 * with its default, what it does and the values allowed; the two admin cards and the general settings table all go through
 * here, so a typo ("yes", "On ") can never switch a feature off without anyone noticing.
 * Admin-only, so English-only (docs/modules/admin-language.md).
 */
export type OptionKind = 'bool' | 'percent' | 'number' | 'money' | 'prefix' | 'code' | 'choice';
export interface AdminOption {
  key: string; kind: OptionKind; def: string; group: string; label: string; help: string;
  min?: number; max?: number; options?: Array<{ value: string; label: string }>;
  /** Another screen owns this switch; the features card shows it and links there. */
  managedAt?: { path: string; name: string };
  /** The switch that must be on for this one to do anything. */
  parent?: string;
  /** Kept in the list so the admin knows it exists, but there is nothing to switch on yet. */
  notBuilt?: boolean;
}

export const FEATURE_SWITCHES: AdminOption[] = [
  { key: 'payment.enabled', kind: 'bool', def: 'true', group: 'Payments and messages', label: 'Online payments',
    help: 'Families pay for consults, grooming and clinic plans in the app. No real money moves while Payment gateway (below) is in demo mode.' },
  { key: 'sms.enabled', kind: 'bool', def: 'true', group: 'Payments and messages', label: 'SMS messages',
    help: 'Invites, check-in notes and reminders by SMS. Nothing is sent until a provider account is entered.', managedAt: { path: '/admin/sms-settings', name: 'SMS settings' } },
  { key: 'whatsapp.enabled', kind: 'bool', def: 'true', group: 'Payments and messages', label: 'WhatsApp reminders',
    help: 'Vaccine, re-check and payment reminders on WhatsApp. Nothing is sent until a provider account and approved templates are entered.', managedAt: { path: '/admin/sms-settings', name: 'SMS settings' } },
  { key: 'grooming.enabled', kind: 'bool', def: 'true', group: 'Pets and clinics', label: 'Grooming and spa',
    help: 'Groomers list their services and families book them. Off hides grooming everywhere; bookings already made stay readable.' },
  { key: 'practice.enabled', kind: 'bool', def: 'true', group: 'Pets and clinics', label: 'Clinics for vets outside a network',
    help: 'Every vet outside a hospital network gets their own clinic record and the clinic screens (desk, stock, plans).' },
  { key: 'public_pages.enabled', kind: 'bool', def: 'true', group: 'Pets and clinics', label: 'Public vet and clinic pages',
    help: 'The pages anyone can open at /vet, /clinic and /vets. Each vet and clinic can still hide its own page.' },
  { key: 'farm.records.enabled', kind: 'bool', def: 'true', group: 'Farms', label: 'Farm daily records',
    help: 'Milk, eggs, feed, weights, breeding and health records on the farm screens.' },
  { key: 'farm.feed_draft.enabled', kind: 'bool', def: 'true', group: 'Farms', label: 'Fill the feed entry from a photo or voice note',
    help: 'Needs an AI key. The photo or voice note is sent only after the farmer agrees and is not stored; the farmer checks every value before saving.' },
  { key: 'farm.device.intake.enabled', kind: 'bool', def: 'true', group: 'Farms', label: 'Readings from farm devices',
    help: 'Milk meters, feed scales and thermometers send readings with their device key.', managedAt: { path: '/admin/farm-advice', name: 'Farm advice and rules' } },
  { key: 'sustainability.methane.enabled', kind: 'bool', def: 'true', group: 'Farms', label: 'Methane estimate',
    help: 'An estimate on the Sustainability screen from the feed and milk recorded in the last 28 days (IPCC 2006 method), always labelled Estimate.' },
  { key: 'nutrition.enabled', kind: 'bool', def: 'true', group: 'Nutrition', label: 'Animal nutrition',
    help: 'Feeding plans, rations, condition scores and feed alerts for every role. The three options below need this on.' },
  { key: 'nutrition.ai_assist.enabled', kind: 'bool', def: 'true', group: 'Nutrition', label: 'Explain a plan in plain words',
    help: 'Needs an AI key. The words come from AI; every number still comes from the nutrition engine.', parent: 'nutrition.enabled' },
  { key: 'nutrition.photo_bcs.enabled', kind: 'bool', def: 'true', group: 'Nutrition', label: 'Suggest a condition score from a photo',
    help: 'Needs an AI key. The photo is sent only after the person agrees and is not stored; it is a suggestion the person confirms.', parent: 'nutrition.enabled' },
  { key: 'nutrition.vet_summary.enabled', kind: 'bool', def: 'true', group: 'Nutrition', label: 'Feeding summary for the vet',
    help: 'Needs an AI key. The animal\'s feeding records, without names, are sent when the vet asks.', parent: 'nutrition.enabled' },
  { key: 'nutrition.risk_ml.enabled', kind: 'bool', def: 'false', group: 'Nutrition', label: 'Learned early-warning scores',
    help: 'Not built yet. It needs months of recorded outcomes before it can be trained and checked, so there is nothing to switch on.', parent: 'nutrition.enabled', notBuilt: true },
];

export const GROOMING_RULES: AdminOption[] = [
  { key: 'grooming.commission.defaultPercent', kind: 'percent', def: '15', group: 'Money', label: 'Platform commission on each grooming payment (%)',
    help: 'A rate set on a groomer\'s own profile wins over this one.' },
  { key: 'grooming.commission.flatFee', kind: 'money', def: '0', group: 'Money', label: 'Flat platform fee on each grooming payment (₹)', help: 'Added to the commission. 0 for none.', max: 10000 },
  { key: 'grooming.tax.defaultPercent', kind: 'percent', def: '18', group: 'Money', label: 'GST on grooming (%)',
    help: 'Grooming is taxable, unlike vet consults. Confirm the rate with your accountant.' },
  { key: 'grooming.sacCode', kind: 'code', def: '999721', group: 'Money', label: 'SAC code on grooming invoices', help: 'Six digits.' },
  { key: 'grooming.invoicePrefix', kind: 'prefix', def: 'GRM', group: 'Money', label: 'Invoice series for grooming', help: 'Letters and digits only, up to 10.' },
  { key: 'grooming.creditNotePrefix', kind: 'prefix', def: 'GRMCN', group: 'Money', label: 'Credit note series for grooming refunds', help: 'Letters and digits only, up to 10.' },
  { key: 'grooming.holdMinutes', kind: 'number', def: '15', min: 5, max: 120, group: 'Bookings', label: 'Minutes a slot is held while the family pays',
    help: '5 to 120. After this the slot opens to others again.' },
  { key: 'grooming.acceptance.windowMinutes', kind: 'number', def: '120', min: 15, max: 1440, group: 'Bookings', label: 'Minutes a groomer has to accept a paid booking',
    help: '15 to 1440. If the groomer does not accept in time, the family gets their money back automatically.' },
  { key: 'grooming.acceptance.autoAccept', kind: 'bool', def: 'false', group: 'Bookings', label: 'Confirm paid bookings without the groomer accepting',
    help: 'Off by default on purpose: a booking no groomer has accepted is the failure the acceptance step prevents.' },
  { key: 'grooming.cancellation.freeWindowHours', kind: 'number', def: '24', min: 0, max: 168, group: 'Cancellations and refunds', label: 'Full refund if the family cancels at least this many hours before',
    help: '0 to 168. The processing charge below is still kept.' },
  { key: 'grooming.cancellation.partialRefundWindowHours', kind: 'number', def: '4', min: 0, max: 168, group: 'Cancellations and refunds', label: 'Part refund if they cancel at least this many hours before',
    help: 'Must be no more than the full-refund hours. Later than this, nothing is refunded.' },
  { key: 'grooming.cancellation.partialRefundPercent', kind: 'percent', def: '50', group: 'Cancellations and refunds', label: 'Part refund (%)', help: 'Share of the amount paid that goes back.' },
  { key: 'grooming.cancellation.processingFlatFee', kind: 'money', def: '25', max: 10000, group: 'Cancellations and refunds', label: 'Processing charge kept on a family\'s cancellation (₹)', help: '0 for none.' },
  { key: 'grooming.cancellation.goodwillBonusPercent', kind: 'percent', def: '10', group: 'Cancellations and refunds', label: 'Wallet bonus when the groomer cancels (%)',
    help: 'Credited to the family on top of the full refund.' },
  { key: 'grooming.refund.defaultDestination', kind: 'choice', def: 'gateway', group: 'Cancellations and refunds', label: 'Where refunds go by default',
    help: 'The family can still choose the other one.', options: [{ value: 'gateway', label: 'Back to how they paid' }, { value: 'wallet', label: 'Wallet' }] },
  { key: 'grooming.compensation.providerShareOfRetainedPercent', kind: 'percent', def: '50', group: 'Groomer pay', label: 'Groomer\'s share of money kept on a late cancellation (%)', help: '' },
  { key: 'grooming.compensation.providerShareOnNoShowPercent', kind: 'percent', def: '100', group: 'Groomer pay', label: 'Groomer\'s share when the family does not come (%)', help: 'Of what the groomer would have earned.' },
  { key: 'grooming.settlement.clearanceDays', kind: 'number', def: '3', min: 0, max: 60, group: 'Groomer pay', label: 'Days after the visit before the groomer can withdraw', help: '0 to 60.' },
  { key: 'grooming.settlement.tdsRatePercent', kind: 'percent', def: '0', group: 'Groomer pay', label: 'TDS withheld on groomer payouts (%)', help: 'Up to two decimals. Confirm with your accountant.' },
];

const ALL = new Map([...FEATURE_SWITCHES, ...GROOMING_RULES].map(o => [o.key, o]));

/** The value as it would be stored, or null when it is not allowed. */
export function normaliseOption(o: AdminOption, raw: unknown): string | null {
  const v = String(raw ?? '').trim();
  switch (o.kind) {
    case 'bool': { const b = v.toLowerCase(); return b === 'true' || b === 'false' ? b : null; }
    case 'percent': return /^\d{1,3}(\.\d{1,2})?$/.test(v) && Number(v) <= 100 ? String(Number(v)) : null;
    case 'money': return /^\d{1,6}(\.\d{1,2})?$/.test(v) && Number(v) <= (o.max ?? 100000) ? String(Number(v)) : null;
    case 'number': return /^\d{1,5}$/.test(v) && Number(v) >= (o.min ?? 0) && Number(v) <= (o.max ?? 99999) ? String(Number(v)) : null;
    case 'prefix': return /^[A-Z0-9]{1,10}$/.test(v.toUpperCase()) ? v.toUpperCase() : null;
    case 'code': return /^\d{6}$/.test(v) ? v : null;
    case 'choice': return o.options!.some(x => x.value === v) ? v : null;
  }
}

/** Used by the general settings table too: a known option only takes an allowed value. Returns the value to store. */
export function checkAdminOptionValue(key: string, value: unknown): unknown {
  const o = ALL.get(key);
  if (!o) {
    // Any other switch is still a switch: only true or false, never "yes" or "on" (which every reader would read as off).
    if (/\.enabled$/.test(key)) {
      const b = String(value ?? '').trim().toLowerCase();
      if (b !== 'true' && b !== 'false') throw new ValidationError('A switch is either true (on) or false (off). Type true or false and save again.', undefined, 'ADM_SWITCH_VALUE');
      return b;
    }
    return value;
  }
  if (o.notBuilt && String(value).trim().toLowerCase() === 'true') {
    throw new ValidationError(`${o.label} is not built yet, so it cannot be switched on. ${o.help}`, undefined, 'ADM_RULE_INVALID');
  }
  const v = normaliseOption(o, value);
  if (v === null) throw new ValidationError(`"${o.label}" was not saved: that value is not allowed. ${o.help}`.trim(), undefined, 'ADM_RULE_INVALID');
  return v;
}

/** After any save: readers cache for up to a minute; clear them so the change applies at once. */
export function forgetAdminOptionCaches(key: string): void {
  if (key.startsWith('grooming.')) GroomingModuleConfig.invalidate();
  if (key.startsWith('payment.')) PaymentModuleConfig.invalidate();
  if (key.startsWith('nutrition.')) invalidateNutritionConfig();
  if (key === 'farm.records.enabled') invalidateFarmRecordsConfig();
  if (key === 'public_pages.enabled') invalidatePublicPagesConfig();
}

function makeSet(list: AdminOption[], category: string, action: string) {
  const byKey = new Map(list.map(o => [o.key, o]));
  return {
    async adminView() {
      const r = await database.query(`SELECT key, value, updated_at FROM system_settings WHERE key = ANY($1)`, [list.map(o => o.key)]);
      const stored = new Map<string, any>(r.rows.map((x: any) => [x.key, x]));
      return list.map(o => {
        const raw = stored.get(o.key)?.value;
        const v = raw === undefined || raw === null || raw === '' ? null : normaliseOption(o, raw);
        return {
          key: o.key, kind: o.kind, group: o.group, label: o.label, help: o.help, default: o.def, min: o.min, max: o.max,
          options: o.options, managedAt: o.managedAt, parent: o.parent, notBuilt: !!o.notBuilt,
          value: o.notBuilt ? 'false' : (v ?? o.def),
          // a stored value no reader can understand is shown, so the admin can see why the feature behaves as it does
          unreadable: raw !== undefined && raw !== null && raw !== '' && v === null,
        };
      });
    },
    async adminSave(changes: Record<string, unknown>, adminId: string) {
      const bad: string[] = [];
      const rows: Array<[AdminOption, string]> = [];
      for (const [key, value] of Object.entries(changes)) {
        const o = byKey.get(key);
        if (!o || o.managedAt || o.notBuilt) { bad.push(o ? `${o.label} (${o.notBuilt ? 'not built yet' : `change it on ${o.managedAt!.name}`})` : key); continue; }
        const v = normaliseOption(o, value);
        if (v === null) { bad.push(o.label); continue; }
        rows.push([o, v]);
      }
      if (bad.length) throw new CodedError(400, 'ADM_RULE_INVALID', `These options were not saved because the value is not allowed here: ${bad.join('; ')}. Nothing was changed.`);
      if (category === 'grooming') {
        const now = Object.fromEntries((await this.adminView()).map(x => [x.key, x.value]));
        for (const [o, v] of rows) now[o.key] = v;
        if (Number(now['grooming.cancellation.partialRefundWindowHours']) > Number(now['grooming.cancellation.freeWindowHours'])) {
          throw new CodedError(400, 'ADM_RULE_INVALID', 'The part-refund hours cannot be more than the full-refund hours. Lower the part-refund hours or raise the full-refund hours, then save. Nothing was changed.');
        }
      }
      await database.transaction(async (c: any) => {
        for (const [o, v] of rows) {
          await c.query(
            `INSERT INTO system_settings (key, value, description, category, updated_by, updated_at) VALUES ($1, $2, $3, $4, $5, NOW())
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`, [o.key, v, o.label, category, adminId]);
        }
        await c.query(`INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, $2, 'system_settings', 'user', $1, $3)`,
          [adminId, action, JSON.stringify({ changed: rows.map(([o, v]) => ({ setting: o.label, value: o.kind === 'bool' ? (v === 'true' ? 'on' : 'off') : v })) })]);
      });
      for (const [o] of rows) forgetAdminOptionCaches(o.key);
      return this.adminView();
    },
  };
}

export const featureSwitches = makeSet(FEATURE_SWITCHES, 'features', 'feature_switches_changed');
export const groomingRules = makeSet(GROOMING_RULES, 'grooming', 'grooming_rules_changed');
