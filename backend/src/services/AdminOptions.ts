import database from '../utils/database';
import { CodedError, ValidationError } from '../utils/errors';
import GroomingModuleConfig from './grooming/GroomingModuleConfig';
import PaymentModuleConfig from './payment/PaymentModuleConfig';
import { invalidateNutritionConfig } from './nutrition/NutritionConfig';
import { invalidateFarmRecordsConfig } from './farmRecords/FarmRecordsConfig';
import { invalidatePublicPagesConfig } from './PublicPagesService';
import { clearLearnSettingsCache } from './learn/learnSettings';

/**
 * Admin > Settings > Features and Admin > Settings > Grooming rules (owner 2026-12-27: "enable all the features by default
 * and build the relevant admin options to change it later"). ONE place lists every feature switch and every grooming rule,
 * with its default, what it does and the values allowed; the two admin cards and the general settings table all go through
 * here, so a typo ("yes", "On ") can never switch a feature off without anyone noticing.
 * Admin-only, so English-only (docs/modules/admin-language.md).
 */
export type OptionKind = 'bool' | 'percent' | 'number' | 'money' | 'prefix' | 'code' | 'choice' | 'text';
export interface AdminOption {
  key: string; kind: OptionKind; def: string; group: string; label: string; help: string;
  min?: number; max?: number; options?: Array<{ value: string; label: string }>;
  /** Another screen owns this switch; the features card shows it and links there. */
  managedAt?: { path: string; name: string };
  /** The switch that must be on for this one to do anything. */
  parent?: string;
  /** Kept in the list so the admin knows it exists, but there is nothing to switch on yet. */
  notBuilt?: boolean;
  /** kind 'text': the value must match this (empty is allowed: the field is then left out). `max` is the length. */
  pattern?: RegExp;
  /** kind 'text': what to type, shown when a value is refused. */
  format?: string;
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
  { key: 'blog.enabled', kind: 'bool', def: 'true', group: 'Pets and clinics', label: 'Learn (articles, guides and videos)',
    help: 'The free reading area at /learn and the writing desk. Off hides every Learn page and the menu entry; drafts and posts are kept.' },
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

const URL_RE = /^https:\/\/[^\s/]+\.[^\s]{2,}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const urlOpt = (key: string, label: string, help: string): AdminOption =>
  ({ key, kind: 'text', def: '', max: 200, pattern: URL_RE, format: 'a full address starting with https://', group: 'Official profiles', label, help });

/** Learn's rules (Admin > Settings > Learn rules); read by services/learn/learnSettings.ts. The switch itself is blog.enabled. */
export const LEARN_RULES: AdminOption[] = [
  { key: 'learn.videoMaxMinutes', kind: 'number', def: '10', min: 1, max: 60, group: 'Learn', label: 'Longest Learn video (minutes)',
    help: 'A video longer than this is refused at upload, with a message saying the limit.' },
  { key: 'learn.hubMinPosts', kind: 'number', def: '3', min: 1, max: 50, group: 'Learn', label: 'Posts a Learn category needs for its own page',
    help: 'A category with fewer published posts is listed but gets no page of its own, so readers never land on an almost empty page.' },
  { key: 'learn.reReviewMonths', kind: 'number', def: '12', min: 1, max: 60, group: 'Learn', label: 'Months before a health post is due for a fresh vet check',
    help: 'After this, the page says the guide is due for a fresh check by a vet, until a vet checks it again.' },
];

/**
 * The company and brand (owner 2026-12-29, HP-018/019): ONE record that the public home page footer, the search engines'
 * company card (JSON-LD), the letterhead and the invoices all read. Saving a field here also writes it to the letterhead and
 * invoice settings that print it (BRAND_MIRRORS), so a change is made in one place. Defaults are the details the owner gave.
 */
export const BRAND_OPTIONS: AdminOption[] = [
  { key: 'brand.name', kind: 'text', def: 'waytovet', max: 60, group: 'Company', label: 'Brand name', help: 'The name people see at the top of every page.' },
  { key: 'brand.legalName', kind: 'text', def: 'Treasure Mount', max: 120, group: 'Company', label: 'Registered company name',
    help: 'Exactly as on the certificate of incorporation. Printed on invoices and in the home page footer.' },
  { key: 'brand.address', kind: 'text', def: 'Chennai, Tamil Nadu, India', max: 300, group: 'Company', label: 'Registered office address',
    help: 'The full registered office address. The law asks for it on the website and on invoices (Companies Act s.12(3)(c)).' },
  { key: 'brand.city', kind: 'text', def: 'Chennai', max: 60, group: 'Company', label: 'City', help: 'Used for search engines\' company card.' },
  { key: 'brand.state', kind: 'text', def: 'Tamil Nadu', max: 60, group: 'Company', label: 'State', help: '' },
  { key: 'brand.cin', kind: 'text', def: 'U46101TN2025OPC176006', max: 21, pattern: /^[UL]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}$/, format: 'the 21-character CIN, for example U46101TN2025OPC176006',
    group: 'Company', label: 'CIN', help: 'Corporate identity number.' },
  { key: 'brand.gstin', kind: 'text', def: '33AALCT5038P1ZS', max: 15, pattern: /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, format: 'the 15-character GSTIN, for example 33AALCT5038P1ZS',
    group: 'Company', label: 'GSTIN', help: 'Printed on invoices.' },
  { key: 'brand.email', kind: 'text', def: 'contacttreasuremount@gmail.com', max: 120, pattern: EMAIL_RE, format: 'an e-mail address', group: 'Contact',
    label: 'Contact e-mail', help: 'Shown in the footer, on the letterhead and to search engines.' },
  { key: 'brand.phone', kind: 'text', def: '', max: 20, pattern: /^\+?[0-9 -]{8,20}$/, format: 'a phone number, digits only, + allowed', group: 'Contact',
    label: 'Contact phone', help: 'The law asks for a phone number on the website. Empty leaves it out.' },
  { key: 'brand.website', kind: 'text', def: 'https://waytovet.com', max: 120, pattern: URL_RE, format: 'a full address starting with https://', group: 'Contact',
    label: 'Website', help: 'The main address of the site.' },
  { key: 'brand.grievanceName', kind: 'text', def: '', max: 120, group: 'Contact', label: 'Grievance officer name',
    help: 'Shown in the footer (Consumer Protection E-Commerce Rules 2020). Empty leaves it out.' },
  { key: 'brand.grievanceEmail', kind: 'text', def: '', max: 120, pattern: EMAIL_RE, format: 'an e-mail address', group: 'Contact',
    label: 'Grievance officer e-mail', help: 'Empty uses the contact e-mail.' },
  urlOpt('brand.social.facebook', 'Facebook page', 'Empty leaves it out. Shown in the footer and told to search engines as the same company.'),
  urlOpt('brand.social.instagram', 'Instagram', 'Empty leaves it out.'),
  urlOpt('brand.social.youtube', 'YouTube channel', 'Empty leaves it out.'),
  urlOpt('brand.social.x', 'X (Twitter)', 'Empty leaves it out.'),
  urlOpt('brand.social.linkedin', 'LinkedIn page', 'Empty leaves it out.'),
  urlOpt('brand.social.whatsapp', 'WhatsApp channel or chat link', 'Empty leaves it out.'),
];

/** Where each brand field is also printed (so the letterhead and invoices never disagree with the footer). */
const BRAND_MIRRORS: Record<string, string[]> = {
  'brand.legalName': ['tax.platformLegalName'],
  'brand.gstin': ['tax.platformGstin'],
  'brand.address': ['prescription.clinicAddress', 'cert.clinicAddress'],
  'brand.email': ['prescription.clinicEmail', 'cert.clinicEmail'],
  'brand.phone': ['prescription.clinicPhone', 'cert.clinicPhone'],
  'brand.website': ['prescription.clinicWebsite', 'cert.clinicWebsite'],
  'brand.name': ['prescription.clinicName', 'cert.clinicName'],
};

/**
 * Every setting the Home page and brand screen owns: the brand and home options themselves, everything they are copied into,
 * and the letterhead registration line built from them. Changed only there, so the footer, the search-engine company card,
 * the letterhead and the invoices can never disagree (home-page-ledger HP-030).
 */
export const BRAND_OWNED_KEYS: ReadonlySet<string> = new Set([
  ...Object.values(BRAND_MIRRORS).flat(),
  'prescription.registrationNumber', 'cert.registrationNumber',
]);
export const isBrandOwnedKey = (key: string): boolean => key.startsWith('brand.') || key.startsWith('home.') || BRAND_OWNED_KEYS.has(key);

/**
 * Home page social proof (owner 2026-12-29: never show 0 or a small number that tells people nobody uses it). Off by default;
 * when on, each number is shown only once it reaches its minimum. Numbers are always counted, never typed in.
 */
export const HOME_OPTIONS: AdminOption[] = [
  { key: 'home.stats.enabled', kind: 'bool', def: 'false', group: 'Live numbers', label: 'Show live numbers on the home page',
    help: 'Counted from the real records. Even when on, a number is shown only once it reaches its minimum below; until then the home page shows what is true without numbers (free to join, six languages, certificates anyone can check).' },
  { key: 'home.stats.minListings', kind: 'number', def: '25', min: 1, max: 100000, group: 'Live numbers', label: 'Show the number of Buy & Sell listings from', help: 'Active, approved listings.' },
  { key: 'home.stats.minSellers', kind: 'number', def: '10', min: 1, max: 100000, group: 'Live numbers', label: 'Show the number of sellers from', help: 'People with at least one active listing.' },
  { key: 'home.stats.minVets', kind: 'number', def: '10', min: 1, max: 100000, group: 'Live numbers', label: 'Show the number of vets from', help: 'Verified vets with a public page.' },
  { key: 'home.stats.minCities', kind: 'number', def: '3', min: 1, max: 1000, group: 'Live numbers', label: 'Show the number of cities with vets from',
    help: 'Counts a city only when it has at least 3 public vets.' },
  { key: 'home.stats.minFarms', kind: 'number', def: '25', min: 1, max: 100000, group: 'Live numbers', label: 'Show the number of farms from', help: 'Farm accounts in use: the farm is active and its owner\'s account is open.' },
  { key: 'home.testimonials.enabled', kind: 'bool', def: 'false', group: 'Testimonials', label: 'Show testimonials on the home page',
    help: 'Shows only the testimonials you publish below, and only those where the person has agreed. With none published the section stays hidden.' },
  // HP-017 / growth plan GR-03 and D11 (owner: use the defaults): search engines and AI assistants may read the public pages.
  { key: 'home.seo.indexing', kind: 'bool', def: 'true', group: 'Search engines', label: 'Let search engines list the public pages',
    help: 'Only the public pages (home, vets, clinics, Buy & Sell, certificate check, policies) and only on the company website address; every other copy of the site (dev, demo) always asks search engines to stay away. Signed-in screens are never listed.' },
  { key: 'home.seo.allowAiCrawlers', kind: 'bool', def: 'true', group: 'Search engines', label: 'Let AI assistants read the public pages',
    help: 'ChatGPT, Gemini, Claude, Copilot and Perplexity can then read and mention the public pages. Off asks their crawlers to stay away; search engines are not affected.' },
];

const ALL = new Map([...FEATURE_SWITCHES, ...GROOMING_RULES, ...BRAND_OPTIONS, ...HOME_OPTIONS].map(o => [o.key, o]));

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
    case 'text': {
      const t = v.replace(/\s+/g, ' ');
      if (t.length > (o.max ?? 200) || /[<>]/.test(t)) return null;
      if (t === '') return '';
      const u = o.pattern && /^[A-Z0-9]+$/i.test(t) && o.key !== 'brand.name' ? t.toUpperCase() : t;
      return !o.pattern || o.pattern.test(u) ? u : null;
    }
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
  if (v === null) throw new ValidationError(`"${o.label}" was not saved: that value is not allowed. ${o.format ? `Type ${o.format}. ` : ''}${o.help}`.trim(), undefined, 'ADM_RULE_INVALID');
  return v;
}

/** After any save: readers cache for up to a minute; clear them so the change applies at once. */
export function forgetAdminOptionCaches(key: string): void {
  if (key.startsWith('grooming.')) GroomingModuleConfig.invalidate();
  if (key.startsWith('payment.') || key.startsWith('tax.')) PaymentModuleConfig.invalidate();
  if (key.startsWith('nutrition.')) invalidateNutritionConfig();
  if (key === 'farm.records.enabled') invalidateFarmRecordsConfig();
  if (key === 'public_pages.enabled') invalidatePublicPagesConfig();
  if (key === 'blog.enabled' || key.startsWith('learn.')) clearLearnSettingsCache();
  if (key.startsWith('brand.') || key.startsWith('home.') || /\.enabled$/.test(key)) homeCacheInvalidators.forEach(f => f());
}
/** The public home answer caches for a minute; it registers here so a save shows at once (no import cycle). */
export const homeCacheInvalidators: Array<() => void> = [];

function makeSet(list: AdminOption[], category: string, action: string, mirrors: Record<string, string[]> = {}) {
  const byKey = new Map(list.map(o => [o.key, o]));
  return {
    async adminView() {
      const r = await database.query(`SELECT key, value, updated_at FROM system_settings WHERE key = ANY($1)`, [list.map(o => o.key)]);
      const stored = new Map<string, any>(r.rows.map((x: any) => [x.key, x]));
      return list.map(o => {
        const raw = stored.get(o.key)?.value;
        // a text field the admin cleared stays empty (it is left out), it does not fall back to the default
        const cleared = o.kind === 'text' && stored.has(o.key) && (raw === '' || raw === null);
        const v = cleared ? '' : raw === undefined || raw === null || raw === '' ? null : normaliseOption(o, raw);
        return {
          key: o.key, kind: o.kind, group: o.group, label: o.label, help: o.help, default: o.def, min: o.min, max: o.max, format: o.format,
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
        if (v === null) { bad.push(o.format ? `${o.label} (type ${o.format})` : o.label); continue; }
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
          for (const target of mirrors[o.key] || []) {
            await c.query(
              `INSERT INTO system_settings (key, value, description, category, updated_by, updated_at) VALUES ($1, $2, $3, $4, $5, NOW())
               ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
              [target, v, `${o.label} (from Home page and brand)`, target.split('.')[0], adminId]);
          }
          // the letterhead prints the registered name, CIN and GSTIN together on one line (Companies Act s.12(3)(c))
          if (o.key === 'brand.cin' || o.key === 'brand.gstin' || o.key === 'brand.legalName') {
            const cur = Object.fromEntries((await c.query(`SELECT key, value FROM system_settings WHERE key IN ('brand.cin', 'brand.gstin', 'brand.legalName')`)).rows.map((x: any) => [x.key, x.value]));
            const pick = (k: string) => (o.key === k ? v : (cur[k] ?? byKey.get(k)!.def));
            const cin = pick('brand.cin'); const gst = pick('brand.gstin'); const legal = pick('brand.legalName');
            const line = [legal, cin && `CIN ${cin}`, gst && `GSTIN ${gst}`].filter(Boolean).join(' · ');
            await c.query(`UPDATE system_settings SET value = $1, updated_by = $2, updated_at = NOW() WHERE key IN ('prescription.registrationNumber', 'cert.registrationNumber')`, [line, adminId]);
          }
        }
        await c.query(`INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, $2, 'system_settings', 'user', $1, $3)`,
          [adminId, action, JSON.stringify({ changed: rows.map(([o, v]) => ({ setting: o.label, value: o.kind === 'bool' ? (v === 'true' ? 'on' : 'off') : v })) })]);
      });
      for (const [o] of rows) { forgetAdminOptionCaches(o.key); for (const t of mirrors[o.key] || []) forgetAdminOptionCaches(t); }
      return this.adminView();
    },
  };
}

export const featureSwitches = makeSet(FEATURE_SWITCHES, 'features', 'feature_switches_changed');
export const groomingRules = makeSet(GROOMING_RULES, 'grooming', 'grooming_rules_changed');
export const learnRules = makeSet(LEARN_RULES, 'learn', 'learn_rules_changed');
export const brandSettings = makeSet(BRAND_OPTIONS, 'brand', 'brand_settings_changed', BRAND_MIRRORS);
export const homeOptions = makeSet(HOME_OPTIONS, 'home', 'home_options_changed');

/** Every option of a list as stored, or its default when nothing (readable) is stored. Never throws: the caller decides. */
export async function readOptions(list: AdminOption[]): Promise<Record<string, string>> {
  return Object.fromEntries((await makeSet(list, '', '').adminView()).map(x => [x.key, x.value]));
}
