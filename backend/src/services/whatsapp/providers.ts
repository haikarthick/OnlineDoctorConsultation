import { postWithTimeout, SendResult } from '../sms/providers';
import type { WhatsAppSettings } from './WhatsAppConfig';

/** One adapter per WhatsApp provider: hands over ONE approved template and reports what happened. Whether to send is WhatsAppService's job. */
export interface WhatsAppMessage { /** E.164 */ to: string; /** the approved template's name, or Twilio's content SID */ templateName: string; language: string; blanks: string[] }
type Adapter = (m: WhatsAppMessage, s: WhatsAppSettings) => Promise<SendResult>;

const notSetUp = (error: string): SendResult => ({ ok: false, notSetUp: true, error });

async function post(who: string, url: string, headers: Record<string, string>, body: string, read: (d: any) => { id?: string; error?: string }): Promise<SendResult> {
  try {
    const res = await postWithTimeout(url, { method: 'POST', headers, body });
    const got = read(await res.json().catch(() => ({})));
    if (!res.ok || got.error) return { ok: false, error: String(got.error || `${who} refused the message (HTTP ${res.status}).`) };
    return { ok: true, messageId: got.id };
  } catch (err: any) {
    return { ok: false, error: err?.name === 'AbortError' ? `${who} did not answer in time.` : `Could not reach ${who}: ${err?.message || 'network error'}` };
  }
}

/** Meta's own WhatsApp Cloud API. */
export const meta: Adapter = async (m, s) => {
  const id = s.get('whatsapp.meta.phoneNumberId'); const token = s.get('whatsapp.meta.accessToken');
  if (!id || !token) return notSetUp('The Meta phone number id or access token is not set.');
  return post('WhatsApp', `https://graph.facebook.com/${encodeURIComponent(s.get('whatsapp.meta.apiVersion') || 'v23.0')}/${encodeURIComponent(id)}/messages`,
    { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    JSON.stringify({
      messaging_product: 'whatsapp', to: m.to.replace('+', ''), type: 'template',
      template: { name: m.templateName, language: { code: m.language }, components: [{ type: 'body', parameters: m.blanks.map(text => ({ type: 'text', text })) }] },
    }),
    d => ({ id: d?.messages?.[0]?.id, error: d?.error?.message }));
};

export const msg91: Adapter = async (m, s) => {
  const key = s.get('whatsapp.msg91.authKey'); const from = s.get('whatsapp.msg91.number');
  if (!key || !from) return notSetUp('The MSG91 auth key or WhatsApp number is not set.');
  return post('MSG91', 'https://api.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/',
    { authkey: key, 'content-type': 'application/json' },
    JSON.stringify({
      integrated_number: from.replace(/\D/g, ''), content_type: 'template',
      payload: {
        messaging_product: 'whatsapp', type: 'template',
        template: {
          name: m.templateName, language: { code: m.language, policy: 'deterministic' }, namespace: s.get('whatsapp.msg91.namespace') || undefined,
          to_and_components: [{ to: [m.to.replace('+', '')], components: Object.fromEntries(m.blanks.map((value, i) => [`body_${i + 1}`, { type: 'text', value }])) }],
        },
      },
    }),
    d => ({ id: d?.request_id, error: d?.hasError || d?.type === 'error' || d?.status === 'fail' ? String(d?.errors || d?.message || 'MSG91 refused the message.') : undefined }));
};

export const twilio: Adapter = async (m, s) => {
  const sid = s.get('whatsapp.twilio.accountSid'); const token = s.get('whatsapp.twilio.authToken'); const from = s.get('whatsapp.twilio.from');
  if (!sid || !token || !from) return notSetUp('The Twilio account SID, auth token or WhatsApp sender is not set.');
  return post('Twilio', `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`,
    { authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' },
    new URLSearchParams({
      To: `whatsapp:${m.to}`, From: `whatsapp:+${from.replace(/\D/g, '')}`, ContentSid: m.templateName,
      ContentVariables: JSON.stringify(Object.fromEntries(m.blanks.map((v, i) => [String(i + 1), v]))),
    }).toString(),
    d => ({ id: d?.sid, error: d?.sid ? undefined : d?.message }));
};

export const WA_ADAPTERS: Record<string, Adapter> = { meta, msg91, twilio, log: async m => ({ ok: true, messageId: `log:${m.templateName}` }) };
