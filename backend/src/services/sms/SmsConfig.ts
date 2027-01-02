import { channelSettings } from './channelSettings';

/** SMS settings (keys 'sms.*'), entered in Admin -> SMS Settings once DLT registration is done. */
export const SECRET_KEYS = ['sms.msg91.authKey', 'sms.twilio.authToken'];
export const PROVIDERS = ['msg91', 'twilio', 'log'] as const;
export type SmsProvider = typeof PROVIDERS[number];

const settings = channelSettings('sms', SECRET_KEYS);
export const invalidateSmsConfig = settings.invalidate;
export const adminView = settings.adminView;
export const applyAdminChanges = settings.applyAdminChanges;

export interface SmsSettings {
  enabled: boolean;
  provider: SmsProvider;
  defaultCountryCode: string;
  get: (key: string) => string;
}

export async function getSmsSettings(): Promise<SmsSettings> {
  const v = await settings.load();
  const get = (k: string) => (v[k] ?? '').trim();
  const provider = (PROVIDERS as readonly string[]).includes(get('sms.provider')) ? get('sms.provider') as SmsProvider : 'msg91';
  return {
    enabled: ['true', '1'].includes(get('sms.enabled').toLowerCase()),
    provider,
    defaultCountryCode: get('sms.defaultCountryCode').replace(/\D/g, '') || '91',
    get,
  };
}
