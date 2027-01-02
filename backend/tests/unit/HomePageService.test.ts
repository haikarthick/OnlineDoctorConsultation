/** Home page (owner 2026-12-29, home-page-ledger): numbers only past their minimum, testimonials only with consent, brand from one record. */
jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn(), transaction: jest.fn() } }));
jest.mock('../../src/services/PublicPagesService', () => ({
  __esModule: true, MIN_DIRECTORY: 3, VET_PUBLIC: () => 'true',
  default: { directory: jest.fn().mockResolvedValue({ places: [{ city: 'Chennai' }, { city: 'Madurai' }, { city: 'Salem' }], min: 3 }) },
  isPublicPagesEnabled: jest.fn(), invalidatePublicPagesConfig: jest.fn(),
}));

const ready = { sms: { enabled: true, provider: 'log', key: '' }, payMode: 'demo' };
jest.mock('../../src/services/sms/SmsConfig', () => ({
  getSmsSettings: async () => ({ enabled: ready.sms.enabled, provider: ready.sms.provider, get: (k: string) => (k === 'sms.msg91.authKey' ? ready.sms.key : '') }),
}));
jest.mock('../../src/services/whatsapp/WhatsAppConfig', () => ({ getWhatsAppSettings: async () => ({ enabled: true, provider: 'log', get: () => '' }) }));
jest.mock('../../src/services/payment/PaymentModuleConfig', () => ({
  __esModule: true, default: { isEnabled: async () => true, getGatewayMode: async () => ready.payMode, invalidate: jest.fn() },
}));

import database from '../../src/utils/database';
import HomePageService, { invalidateHomeCache } from '../../src/services/HomePageService';
import { BRAND_OPTIONS, HOME_OPTIONS, brandSettings, normaliseOption, checkAdminOptionValue } from '../../src/services/AdminOptions';

const query = database.query as jest.Mock;
const transaction = database.transaction as jest.Mock;
const rows = (...r: any[]) => ({ rows: r });

/** Answers the queries publicHome makes, by what they ask for. */
function answer(settings: Record<string, string>, counts: { listings?: number; sellers?: number; farms?: number; vets?: number }, quotes: any[] = []) {
  query.mockImplementation(async (sql: string, params?: any[]) => {
    if (/FROM system_settings WHERE key = ANY/.test(sql)) return rows(...(params![0] as string[]).filter(k => k in settings).map(k => ({ key: k, value: settings[k] })));
    // MarketplaceService.publicListingCounts: one query, only sellers whose account is open
    if (/FROM marketplace_listings/.test(sql)) {
      expect(sql).toMatch(/is_active = true AND COALESCE\(u\.account_status/);
      return rows({ listings: counts.listings ?? 0, sellers: counts.sellers ?? 0 });
    }
    if (/FROM enterprises/.test(sql)) return rows({ n: counts.farms ?? 0 });
    if (/FROM vet_profiles/.test(sql)) return rows({ n: counts.vets ?? 0 });
    if (/FROM home_testimonials/.test(sql)) return rows(...quotes);
    return rows();
  });
}

describe('public home answer', () => {
  beforeEach(() => { query.mockReset(); invalidateHomeCache(); });

  it('sends no numbers and no testimonials by default (both off until the admin turns them on)', async () => {
    answer({}, { listings: 500, sellers: 90, farms: 300, vets: 40 }, [{ id: 'q1', quote: 'Real words', personName: 'A' }]);
    const h = await HomePageService.publicHome();
    expect(h.stats).toEqual({});
    expect(h.testimonials).toEqual([]);
    expect(query.mock.calls.some(([sql]) => /home_testimonials/.test(sql))).toBe(false);
  });

  it('when on, sends only the numbers that reached their minimum, never a 0', async () => {
    answer({ 'home.stats.enabled': 'true', 'home.stats.minListings': '25', 'home.stats.minFarms': '25', 'home.stats.minVets': '10' },
      { listings: 24, sellers: 12, farms: 30, vets: 0 });
    const h = await HomePageService.publicHome();
    expect(h.stats).toEqual({ sellers: 12, farms: 30, cities: 3 });
    expect(Object.values(h.stats)).not.toContain(0);
  });

  it('testimonials: only published AND consented rows are asked for, and only while switched on', async () => {
    answer({ 'home.testimonials.enabled': 'true' }, {}, [{ id: 'q1', quote: 'Real words from a farmer', personName: 'Lakshmi R.', personRole: 'Dairy farmer', place: 'Erode', language: 'ta' }]);
    const h = await HomePageService.publicHome();
    expect(h.testimonials).toHaveLength(1);
    const sql = query.mock.calls.map(([s]) => s).find(s => /home_testimonials/.test(s));
    expect(sql).toMatch(/published = true AND consent_confirmed = true/);
  });

  it('brand comes from the one record with the owner\'s details as defaults; empty social links are left out', async () => {
    answer({ 'brand.social.facebook': 'https://facebook.com/waytovet' }, {});
    const h = await HomePageService.publicHome();
    expect(h.brand).toMatchObject({ name: 'waytovet', legalName: 'Treasure Mount', cin: 'U46101TN2025OPC176006', gstin: '33AALCT5038P1ZS',
      email: 'contacttreasuremount@gmail.com', website: 'https://waytovet.com', city: 'Chennai' });
    expect(h.brand.social).toEqual({ facebook: 'https://facebook.com/waytovet' });
  });

  it('SMS/WhatsApp and paying are promised only when really live (provider account entered, gateway live)', async () => {
    answer({}, {});
    let h = await HomePageService.publicHome();
    expect(h.features).toMatchObject({ sms: true, whatsapp: true, payments: true, messaging: false, paymentsLive: false });
    invalidateHomeCache();
    ready.sms = { enabled: true, provider: 'msg91', key: 'k' }; ready.payMode = 'razorpay_live';
    answer({}, {});
    h = await HomePageService.publicHome();
    expect(h.features).toMatchObject({ messaging: true, paymentsLive: true });
  });

  it('a switched-off module is sent as off; unreadable switches turn every optional section off', async () => {
    answer({ 'grooming.enabled': 'false' }, {});
    expect((await HomePageService.publicHome()).features).toMatchObject({ grooming: false, publicPages: true, nutrition: true });
    invalidateHomeCache();
    query.mockReset();
    query.mockRejectedValue(new Error('db down'));
    const h = await HomePageService.publicHome();
    expect(Object.values(h.features).every(v => v === false)).toBe(true);
    expect(h.stats).toEqual({});
    expect(h.brand.name).toBe('waytovet');
  });
});

describe('testimonial rules', () => {
  beforeEach(() => { query.mockReset(); invalidateHomeCache(); });
  it('refuses to publish without the person\'s consent, in words', async () => {
    await expect(HomePageService.createTestimonial({ quote: 'Very good app for my cows', personName: 'Ravi', published: true, consentConfirmed: false }, 'admin-1'))
      .rejects.toMatchObject({ errorCode: 'ADM_RULE_INVALID', message: expect.stringMatching(/agreed/) });
    expect(query).not.toHaveBeenCalled();
  });
  it('a change that would publish an unconsented one is refused too', async () => {
    query.mockResolvedValueOnce(rows({ id: 't1', quote: 'Words', personName: 'Ravi', consentConfirmed: false, published: false }));
    await expect(HomePageService.updateTestimonial('t1', { published: true }, 'admin-1')).rejects.toMatchObject({ errorCode: 'ADM_RULE_INVALID' });
  });
  it('removing one that is gone says so', async () => {
    query.mockResolvedValueOnce(rows());
    await expect(HomePageService.deleteTestimonial('t1', 'admin-1')).rejects.toMatchObject({ errorCode: 'ADM_ITEM_NOT_FOUND' });
  });
});

describe('brand and home options', () => {
  const opt = (k: string) => [...BRAND_OPTIONS, ...HOME_OPTIONS].find(o => o.key === k)!;
  it('checks CIN, GSTIN, e-mail and web addresses; empty leaves a field out', () => {
    expect(normaliseOption(opt('brand.cin'), 'u46101tn2025opc176006')).toBe('U46101TN2025OPC176006');
    expect(normaliseOption(opt('brand.cin'), 'U4610')).toBeNull();
    expect(normaliseOption(opt('brand.gstin'), '33AALCT5038P1ZS')).toBe('33AALCT5038P1ZS');
    expect(normaliseOption(opt('brand.email'), 'not-an-email')).toBeNull();
    expect(normaliseOption(opt('brand.social.youtube'), 'http://youtube.com/x')).toBeNull();
    expect(normaliseOption(opt('brand.social.youtube'), '')).toBe('');
    expect(normaliseOption(opt('brand.address'), '<script>')).toBeNull();
    expect(() => checkAdminOptionValue('brand.gstin', 'XX')).toThrow(/15-character GSTIN/);
  });
  it('numbers and testimonials are off by default; minimums are at least 1', () => {
    expect(opt('home.stats.enabled').def).toBe('false');
    expect(opt('home.testimonials.enabled').def).toBe('false');
    for (const o of HOME_OPTIONS.filter(x => x.kind === 'number')) expect(o.min).toBeGreaterThanOrEqual(1);
  });
  it('saving a brand field also writes it where the letterhead and invoices read it', async () => {
    const c = { query: jest.fn().mockResolvedValue(rows()) };
    transaction.mockImplementation(async (fn: any) => fn(c));
    query.mockResolvedValue(rows());
    await brandSettings.adminSave({ 'brand.gstin': '33AALCT5038P1ZS', 'brand.email': 'help@waytovet.com' }, 'admin-1');
    const written = c.query.mock.calls.filter(([sql]) => /INSERT INTO system_settings/.test(sql)).map(([, p]) => `${p[0]}=${p[1]}`);
    expect(written).toEqual(expect.arrayContaining(['brand.gstin=33AALCT5038P1ZS', 'tax.platformGstin=33AALCT5038P1ZS',
      'brand.email=help@waytovet.com', 'prescription.clinicEmail=help@waytovet.com', 'cert.clinicEmail=help@waytovet.com']));
    expect(c.query.mock.calls.some(([sql, p]) => /registrationNumber/.test(sql) && /GSTIN 33AALCT5038P1ZS/.test(p[0]))).toBe(true);
  });
});
