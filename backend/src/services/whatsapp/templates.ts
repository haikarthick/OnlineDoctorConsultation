/**
 * The reminders that also go out on WhatsApp. WhatsApp only delivers wording it approved beforehand, so the words are the same
 * sentence the app and the email use, with numbered blanks; the admin copies them into the provider's template form.
 */
import text from '../../generated/notificationText.json';

export interface WhatsAppTemplate { code: string; /** other notes that say the same thing */ also?: string[]; params: string[]; about: string }

export const WA_TEMPLATES: Record<string, WhatsAppTemplate> = {
  appointment: { code: 'NOTIF_APPT_TOMORROW_BODY', params: ['name', 'vet', 'date', 'time'], about: "Tomorrow's appointment" },
  recheck: { code: 'NOTIF_RECHECK_NUDGE_BODY', also: ['NOTIF_RECHECK_BODY'], params: ['vet', 'name', 'date'], about: 'A recheck the vet asked for is due' },
  vaccine_due: { code: 'NOTIF_VACC_DUE_BODY', params: ['vaccine', 'name', 'date'], about: 'A vaccination is due' },
  vaccine_overdue: { code: 'NOTIF_VACC_OVERDUE_BODY', params: ['vaccine', 'name', 'date'], about: 'A vaccination is overdue' },
  payment_due: { code: 'NOTIF_DUE_BODY', params: ['due', 'clinic'], about: 'A payment is still due at a clinic' },
};
export const WA_LANGUAGES = ['en', 'hi', 'kn', 'ml', 'ta', 'te'];

export const templateFor = (code?: string): string | undefined =>
  code ? Object.keys(WA_TEMPLATES).find(k => WA_TEMPLATES[k].code === code || WA_TEMPLATES[k].also?.includes(code)) : undefined;

/** The text to register with WhatsApp. It opens with our name, because a template may not begin with a blank. */
export function registrationText(key: string, language: string): string {
  const { code, params } = WA_TEMPLATES[key];
  const sentence = (text as Record<string, Record<string, string>>)[language]?.[code] || '';
  return `waytovet: ${sentence.replace(/\{\{\s*(\w+)\s*\}\}/g, (_all, name) => ` {{${params.indexOf(name) + 1}}} `)}`.replace(/ {2,}/g, ' ').replace(/ ([.,?!])/g, '$1').trim();
}

/** WhatsApp refuses an empty value, a line break or a run of spaces in a blank. */
export const blanks = (key: string, values: Record<string, unknown>): string[] =>
  WA_TEMPLATES[key].params.map(p => String(values[p] ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) || '-');
