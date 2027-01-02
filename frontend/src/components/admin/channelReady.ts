/**
 * SMS and WhatsApp are switched on by default (owner decision 2026-12-27: every feature on, defaults used).
 * Switched on is not the same as sending: until the provider account is entered every message is skipped.
 * This tells the admin which details are still missing, so "on" never reads as "working".
 */
export interface ChannelRow { key: string; isSet: boolean }

const NEEDED: Record<'sms' | 'whatsapp', Record<string, Array<[string, string]>>> = {
  sms: {
    msg91: [['sms.msg91.authKey', 'MSG91 auth key']],
    twilio: [['sms.twilio.accountSid', 'Twilio account SID'], ['sms.twilio.authToken', 'Twilio auth token'], ['sms.twilio.from', 'Twilio sender']],
    log: [],
  },
  whatsapp: {
    meta: [['whatsapp.meta.phoneNumberId', 'Meta phone number id'], ['whatsapp.meta.accessToken', 'Meta access token']],
    msg91: [['whatsapp.msg91.authKey', 'MSG91 auth key'], ['whatsapp.msg91.number', 'MSG91 WhatsApp number']],
    twilio: [['whatsapp.twilio.accountSid', 'Twilio account SID'], ['whatsapp.twilio.authToken', 'Twilio auth token'], ['whatsapp.twilio.from', 'Twilio sender']],
    log: [],
  },
}

/** Labels of the saved provider details that are still empty; empty list = ready to send. */
export function missingChannelDetails(channel: 'sms' | 'whatsapp', provider: string, rows: ChannelRow[]): string[] {
  const needed = NEEDED[channel][provider] || []
  return needed.filter(([key]) => !rows.find(r => r.key === key)?.isSet).map(([, label]) => label)
}

/** English (admin-only screens are English-only): what is missing and what still reaches people meanwhile. */
export function notSendingYet(missing: string[]): string {
  return `Switched on, but nothing is sent yet: enter the ${missing.join(', ')} below and save. Until then reminders still go out in the app and by email.`
}
