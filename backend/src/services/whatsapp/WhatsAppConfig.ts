import { channelSettings } from '../sms/channelSettings';

/** WhatsApp settings (keys 'whatsapp.*'), entered in Admin -> SMS Settings -> WhatsApp. */
export const WA_SECRET_KEYS = ['whatsapp.meta.accessToken', 'whatsapp.msg91.authKey', 'whatsapp.twilio.authToken'];
export const WA_PROVIDERS = ['meta', 'msg91', 'twilio', 'log'] as const;
export type WhatsAppProvider = typeof WA_PROVIDERS[number];

const settings = channelSettings('whatsapp', WA_SECRET_KEYS);
export const invalidateWhatsAppConfig = settings.invalidate;
export const whatsAppAdminView = settings.adminView;
export const applyWhatsAppChanges = settings.applyAdminChanges;

export interface WhatsAppSettings { enabled: boolean; provider: WhatsAppProvider; languages: string[]; get: (key: string) => string }

export async function getWhatsAppSettings(): Promise<WhatsAppSettings> {
  const v = await settings.load();
  const get = (k: string) => (v[k] ?? '').trim();
  const provider = (WA_PROVIDERS as readonly string[]).includes(get('whatsapp.provider')) ? get('whatsapp.provider') as WhatsAppProvider : 'meta';
  return {
    enabled: ['true', '1'].includes(get('whatsapp.enabled').toLowerCase()),
    provider,
    languages: get('whatsapp.languages').toLowerCase().split(',').map(x => x.trim()).filter(Boolean),
    get,
  };
}
