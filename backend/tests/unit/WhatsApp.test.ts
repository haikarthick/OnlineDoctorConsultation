import database from '../../src/utils/database';
import WhatsAppService from '../../src/services/whatsapp/WhatsAppService';
import ClinicPlanService from '../../src/services/ClinicPlanService';
import { invalidateWhatsAppConfig, WA_SECRET_KEYS, whatsAppAdminView } from '../../src/services/whatsapp/WhatsAppConfig';
import { blanks, registrationText, templateFor, WA_LANGUAGES, WA_TEMPLATES } from '../../src/services/whatsapp/templates';

jest.mock('../../src/utils/database');
const query = database.query as jest.Mock;
const fetchMock = jest.fn();

const META = { 'whatsapp.enabled': 'true', 'whatsapp.provider': 'meta', 'whatsapp.languages': 'en,ta', 'whatsapp.meta.phoneNumberId': '55', 'whatsapp.meta.accessToken': 'tok', 'whatsapp.template.recheck': 'recheck_v1' };
let person: any;
function setup(values: Record<string, string>) {
  invalidateWhatsAppConfig();
  query.mockImplementation(async (sql: string) => {
    if (/FROM system_settings WHERE key LIKE/.test(sql)) return { rows: Object.entries(values).map(([key, value]) => ({ key, value })) };
    if (/FROM users/.test(sql)) return { rows: person ? [person] : [] };
    return { rows: [] };
  });
}
const logged = () => query.mock.calls.filter(c => /INSERT INTO whatsapp_log/.test(c[0])).map(c => ({ status: c[1][3], error: c[1][5] }));
const recheck = (code = 'NOTIF_RECHECK_NUDGE_BODY') => ({ hospitalId: 'h1', i18n: { body: { code, params: { vet: 'Meena', name: 'Ganga', date: '01-01-2027' } } } });

beforeEach(() => {
  jest.restoreAllMocks(); query.mockReset(); fetchMock.mockReset(); (global as any).fetch = fetchMock;
  person = { phone: '+919876543210', language: 'ta' };
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ messages: [{ id: 'wamid.1' }] }) });
});

describe('templates', () => {
  it('gives every reminder a text to register in every language, with every blank numbered and none at the start', () => {
    for (const [key, t] of Object.entries(WA_TEMPLATES)) {
      for (const l of WA_LANGUAGES) {
        const text = registrationText(key, l);
        for (let i = 1; i <= t.params.length; i++) expect(`${key} ${l} ${text}`).toContain(`{{${i}}}`);
        expect(text).not.toContain('{{0}}');
        expect(text.startsWith('waytovet: ')).toBe(true);
      }
    }
  });
  it('never sends an empty blank or a line break, which WhatsApp refuses', () => {
    expect(blanks('recheck', { vet: 'Meena\n R', name: '', date: '01-01-2027' })).toEqual(['Meena R', '-', '01-01-2027']);
  });
  it('knows which notes are reminders', () => {
    expect(templateFor('NOTIF_RECHECK_BODY')).toBe('recheck');
    expect(templateFor('NOTIF_CONSENT_BODY')).toBeUndefined();
    expect(templateFor(undefined)).toBeUndefined();
  });
});

describe('WhatsAppService', () => {
  it('sends an approved reminder in the person\'s language to someone who agreed', async () => {
    setup(META); jest.spyOn(ClinicPlanService, 'whatsAppRoom').mockResolvedValue(true);
    await WhatsAppService.forNotification('u1', recheck());
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.to).toBe('919876543210');
    expect(body.template).toMatchObject({ name: 'recheck_v1', language: { code: 'ta' } });
    expect(body.template.components[0].parameters.map((p: any) => p.text)).toEqual(['Meena', 'Ganga', '01-01-2027']);
    expect(logged()).toEqual([{ status: 'sent', error: null }]);
  });
  it('asks the database only for a person who agreed, is active and claimed their account; otherwise sends nothing', async () => {
    setup(META); person = null;
    await WhatsAppService.forNotification('u1', recheck());
    expect(fetchMock).not.toHaveBeenCalled();
    const sql = query.mock.calls.map(c => c[0]).find((q: string) => /FROM users/.test(q));
    expect(sql).toMatch(/whatsapp_reminders = true/); expect(sql).toMatch(/desk_unclaimed IS NOT TRUE/); expect(sql).toMatch(/is_active = true/);
  });
  it('stops at the clinic\'s monthly allowance and says so in the log', async () => {
    setup(META); jest.spyOn(ClinicPlanService, 'whatsAppRoom').mockResolvedValue(false);
    await WhatsAppService.forNotification('u1', recheck());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(logged()[0].status).toBe('skipped');
  });
  it('sends nothing while switched off, or for a note that is not a reminder', async () => {
    setup({ ...META, 'whatsapp.enabled': 'false' });
    await WhatsAppService.forNotification('u1', recheck());
    setup(META);
    await WhatsAppService.forNotification('u1', recheck('NOTIF_CONSENT_BODY'));
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('reports a missing template, a missing key and a refusal without throwing', async () => {
    setup({ ...META, 'whatsapp.template.recheck': '' });
    expect((await WhatsAppService.send('9876543210', 'recheck', {}, 'en')).status).toBe('skipped');
    setup({ ...META, 'whatsapp.meta.accessToken': '' });
    expect((await WhatsAppService.send('9876543210', 'recheck', {}, 'en')).status).toBe('skipped');
    setup(META); fetchMock.mockResolvedValue({ ok: false, status: 400, json: async () => ({ error: { message: 'Template not found' } }) });
    expect(await WhatsAppService.send('9876543210', 'recheck', {}, 'en')).toEqual({ status: 'failed', reason: 'Template not found' });
  });
  it('hands the blanks to MSG91 and Twilio in the shape each one reads', async () => {
    const more = { 'whatsapp.msg91.authKey': 'k', 'whatsapp.msg91.number': '+91 90000 00000', 'whatsapp.twilio.accountSid': 'AC1', 'whatsapp.twilio.authToken': 't', 'whatsapp.twilio.from': '+14155238886' };
    const values = { vet: 'Meena', name: 'Ganga', date: '01-01-2027' };
    setup({ ...META, ...more, 'whatsapp.provider': 'msg91' }); fetchMock.mockResolvedValue({ ok: true, json: async () => ({ request_id: 'r' }) });
    await WhatsAppService.send('9876543210', 'recheck', values, 'hi');
    const m = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(m.integrated_number).toBe('919000000000');
    expect(m.payload.template.language.code).toBe('en'); // Hindi is not among the approved languages
    expect(m.payload.template.to_and_components[0].components.body_2.value).toBe('Ganga');
    setup({ ...META, ...more, 'whatsapp.provider': 'twilio' }); fetchMock.mockResolvedValue({ ok: true, json: async () => ({ sid: 'SM1' }) });
    await WhatsAppService.send('9876543210', 'recheck', values, 'en');
    const t = new URLSearchParams(fetchMock.mock.calls[1][1].body);
    expect(t.get('To')).toBe('whatsapp:+919876543210'); expect(JSON.parse(t.get('ContentVariables')!)).toEqual({ 1: 'Meena', 2: 'Ganga', 3: '01-01-2027' });
  });
  it('never shows a saved secret to the admin screen', async () => {
    setup({ 'whatsapp.meta.accessToken': 'very-secret' });
    const view = await whatsAppAdminView();
    expect(WA_SECRET_KEYS).toContain('whatsapp.meta.accessToken');
    expect(JSON.stringify(view)).not.toContain('very-secret');
    expect(view[0].isSet).toBe(true);
  });
});
