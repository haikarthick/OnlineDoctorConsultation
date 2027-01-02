/**
 * Learn (BLG rows in docs/modules/blog-ledger.md): the safe post body, web addresses, the health check, the owner's three ways a
 * health post may go live (vet review, checked-vet author, admin "without vet review"), and automatic translation that is held when
 * its numbers differ. The AI provider is mocked - nothing leaves the machine.
 */
jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn(), transaction: jest.fn() } }));
jest.mock('../../src/services/NotificationService', () => ({ __esModule: true, default: { createNotification: jest.fn() } }));
jest.mock('../../src/services/AiCopilotService', () => ({ __esModule: true, default: { isConfigured: jest.fn(), completeOnce: jest.fn() } }));

import database from '../../src/utils/database';
import AiCopilotService from '../../src/services/AiCopilotService';
import {
  validateBlocks, slugify, RESERVED_SLUGS, LINK_RE, MEDIA_RE, mediaUrls, imagesMissingAlt, numbersIn, looksLikeHealth, healthReason, sameNumbers, asciiDigits, readingMinutes, sourceSchema, blockTexts,
} from '../../src/services/learn/blocks';
import LearnPostService from '../../src/services/learn/LearnPostService';
import LearnTranslationService from '../../src/services/learn/LearnTranslationService';
import NotificationService from '../../src/services/NotificationService';

const query = database.query as jest.Mock;
const ai = AiCopilotService as unknown as { isConfigured: jest.Mock; completeOnce: jest.Mock };
const para = (id: string, text: string, href?: string) => ({ id, type: 'paragraph', spans: [{ text, ...(href ? { href } : {}) }] });

beforeEach(() => { jest.clearAllMocks(); });

describe('the post body is a list of known, checked parts (BLG-020, BLG-022)', () => {
  it('keeps known parts and drops unknown fields', () => {
    const r = validateBlocks([para('a', 'Hello'), { id: 'b', type: 'heading', level: 2, text: 'Care', onclick: 'x' }]);
    expect('value' in r && r.value[1]).toEqual({ id: 'b', type: 'heading', level: 2, text: 'Care' });
  });

  it('names the part that is wrong, counted from 1', () => {
    expect(validateBlocks([para('a', 'ok'), { id: 'b', type: 'script', text: 'x' }])).toEqual({ error: expect.stringContaining('Part 2'), index: 1 });
    expect(validateBlocks([para('a', 'ok'), para('a', 'again')])).toMatchObject({ index: 1 });
    expect(validateBlocks('not a list')).toMatchObject({ index: -1 });
  });

  it('refuses links that could leave the page or run code, and keeps our own addresses and http(s) links', () => {
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', '//evil.example', '/\\evil.example', 'vbscript:x']) {
      expect(LINK_RE.test(bad)).toBe(false);
      expect('error' in validateBlocks([para('a', 'x', bad)])).toBe(true);
    }
    for (const ok of ['/vets', '/learn/mastitis-in-cows?lang=ta', 'https://www.fao.org/x']) expect(LINK_RE.test(ok)).toBe(true);
  });

  it('takes media only as a stored file address, and lists every one for the "ours only" check (BLG-031)', () => {
    expect(MEDIA_RE.test('javascript:x')).toBe(false);
    expect(MEDIA_RE.test('/uploads/learn/a.jpg')).toBe(true);
    const body: any[] = [
      { id: 'i', type: 'image', url: '/uploads/a.jpg', alt: 'cow' },
      { id: 'g', type: 'gallery', images: [{ url: '/uploads/b.jpg', alt: '' }, { url: '/uploads/c.jpg', alt: 'calf' }] },
      { id: 'v', type: 'video', url: '/uploads/v.mp4', poster: '/uploads/p.jpg' },
      { id: 's', type: 'step', title: 'Wash', image: { url: '/uploads/a.jpg' } },
    ];
    expect(mediaUrls(body, '/uploads/cover.jpg').sort()).toEqual(['/uploads/a.jpg', '/uploads/b.jpg', '/uploads/c.jpg', '/uploads/cover.jpg', '/uploads/p.jpg', '/uploads/v.mp4']);
    expect(imagesMissingAlt(body, '/uploads/cover.jpg', '')).toEqual(['cover', 'g', 's']);
  });

  it('accepts a source only with a title and an http(s) link', () => {
    expect(sourceSchema.validate([{ title: 'ICAR mastitis guide', url: 'https://icar.org.in/x' }]).error).toBeUndefined();
    expect(sourceSchema.validate([{ title: 'x', url: 'javascript:alert(1)' }]).error).toBeDefined();
    expect(sourceSchema.validate([{ title: '', url: '' }]).error).toBeDefined();
  });
});

describe('web addresses (BLG-111)', () => {
  it('spells an Indic title in Latin letters and never returns a too-short address', () => {
    expect(slugify('Mastitis in Cows: What to Do')).toBe('mastitis-in-cows-what-to-do');
    expect(slugify('பசு')).toMatch(/^[a-z0-9-]{3,}$/);
    expect(slugify('मास्टाइटिस')).toMatch(/^[a-z0-9-]{3,}$/);
    expect(slugify('!!')).toBe('');
  });

  it("keeps Learn's own words for its pages", () => {
    for (const w of ['search', 'desk', 'saved', 'category', 'animals', 'archive']) expect(RESERVED_SLUGS).toContain(w);
  });
});

describe('what counts as health content (BLG-040)', () => {
  it('sees a dose or a medicine word in any of the six languages', () => {
    expect(looksLikeHealth(['Give 5 ml twice a day'])).toBe(true);
    expect(looksLikeHealth(['मास्टाइटिस का इलाज'])).toBe(true);
    expect(looksLikeHealth(['மாட்டுக்கு மருந்து கொடுங்கள்'])).toBe(true);
    expect(looksLikeHealth(['How to build a clean cow shed'])).toBe(false);
    expect(looksLikeHealth(['Ketosis signs'], ['Ketosis'])).toBe(true);
    // Whole words for English: no false alarms from everyday words, phones, eggs or bikes.
    expect(looksLikeHealth(['Treat your dog to a walk; a 4G phone; 55 g eggs; a 150cc bike'])).toBe(false);
    expect(looksLikeHealth(['Cattle shed plan'], ['Cat'])).toBe(false);
    expect(healthReason(['Deworming kids every three months'])).toBe('deworming');
    expect(healthReason(['Give 5ml by mouth'])).toBe('5ml');
    expect(looksLikeHealth(['बकरी में पेट के कीड़े'])).toBe(true);
    expect(looksLikeHealth(['Do not give xylitol gum to dogs'])).toBe(true);
  });

  it('reads every visible text and gives at least one minute', () => {
    const body: any[] = [para('a', 'one two three'), { id: 'l', type: 'list', items: ['four', 'five'] }, { id: 't', type: 'table', rows: [['6', '7']] }];
    expect(blockTexts(body)).toEqual(['one two three', 'four', 'five', '6 7']);
    expect(readingMinutes(body, 'en')).toBe(1);
  });

  it('reads Indian-script digits as the same numbers, with their units', () => {
    expect(asciiDigits('२.५ ml ೩ ദ൪ ௫ ౬')).toBe('2.5 ml 3 ദ4 5 6');
    expect(numbersIn(['Give 2.5 ml for 3 days'])).toEqual(['2.5 ml', '3 day']);
    expect(numbersIn(['३ दिन 2,5 मि.ली.'])).toEqual(['2.5 ml', '3 day']);
    expect(numbersIn(['1,00,000 birds'])).toEqual(['100000']);
  });

  it('holds a translation whose numbers or units changed, text by text (BLG-026)', () => {
    expect(sameNumbers('Give 5 ml for 3 days', '5 मि.ली. 3 दिन तक दें')).toBe(true);
    expect(sameNumbers('Give 5 ml for 3 days', '3 मि.ली. 5 दिन तक दें')).toBe(false);
    expect(sameNumbers('Give 5 ml', '5 लीटर दें')).toBe(false);
    expect(sameNumbers('Give 5 ml', '௫ மி.லி கொடுங்கள்')).toBe(true);
    expect(sameNumbers('Give 5 ml', 'Give 5 spoonfuls')).toBe(true); // a unit the checker does not know is no unit
    expect(sameNumbers('Wait 7 days', 'Wait 7 days and 2 more')).toBe(false);
  });
});

describe("a health post goes live by one of the owner's three ways (BLG-040, BLG-158, owner 2027-01-02)", () => {
  const actor = (isAdmin = false): any => ({ userId: 'u', isAdmin, isCheckedVet: false, caps: new Set(), writingStopped: null, termsAccepted: true });
  const post = (over: Record<string, unknown> = {}) => ({ is_health: true, author_id: 'writer', revision: 4, reviewer_id: null, reviewed_revision: null, ...over });
  const vets = (checked: string[]) => query.mockImplementation(async (_sql: string, p: unknown[]) => ({ rows: checked.includes(String(p[0])) ? [{ '?column?': 1 }] : [] }));

  it('a post that is not about health needs no vet', async () => {
    await expect(LearnPostService.healthRule(post({ is_health: false }), actor(), false)).resolves.toEqual({ ok: true, how: 'not_health' });
    expect(query).not.toHaveBeenCalled();
  });

  it('a checked vet reviewed this very version', async () => {
    vets(['vet1']);
    await expect(LearnPostService.healthRule(post({ reviewer_id: 'vet1', reviewed_revision: 4 }), actor(), false)).resolves.toEqual({ ok: true, how: 'reviewed' });
  });

  it('a review of an older version does not count', async () => {
    vets(['vet1']);
    await expect(LearnPostService.healthRule(post({ reviewer_id: 'vet1', reviewed_revision: 3 }), actor(), false)).resolves.toEqual({ ok: false, how: null });
  });

  it("a checked vet's own post needs no second vet (the second review is optional)", async () => {
    vets(['writer']);
    await expect(LearnPostService.healthRule(post(), actor(), false)).resolves.toEqual({ ok: true, how: 'author_vet' });
  });

  it('only the admin may publish without a vet review, and only when they tick it', async () => {
    vets([]);
    await expect(LearnPostService.healthRule(post(), actor(true), true)).resolves.toEqual({ ok: true, how: 'admin_override' });
    await expect(LearnPostService.healthRule(post(), actor(true), false)).resolves.toEqual({ ok: false, how: null });
    await expect(LearnPostService.healthRule(post(), actor(false), true)).resolves.toEqual({ ok: false, how: null });
  });
});

describe('automatic translation (BLG-026, owner D06)', () => {
  it('does nothing without a provider, and never calls out', async () => {
    ai.isConfigured.mockReturnValue(false);
    await expect(LearnTranslationService.translateStrings(['Hello'], 'en', 'ta')).resolves.toBeNull();
    expect(ai.completeOnce).not.toHaveBeenCalled();
  });

  it('takes a JSON answer of the same length, and refuses anything else', async () => {
    ai.isConfigured.mockReturnValue(true);
    ai.completeOnce.mockResolvedValueOnce('Here you go: ["வணக்கம்", "பசு"]');
    await expect(LearnTranslationService.translateStrings(['Hello', 'Cow'], 'en', 'ta')).resolves.toEqual(['வணக்கம்', 'பசு']);
    ai.completeOnce.mockResolvedValueOnce('["only one"]');
    await expect(LearnTranslationService.translateStrings(['Hello', 'Cow'], 'en', 'ta')).resolves.toBeNull();
    ai.completeOnce.mockResolvedValueOnce('not json');
    await expect(LearnTranslationService.translateStrings(['Hello'], 'en', 'ta')).resolves.toBeNull();
  });

  it('holds a translation whose numbers differ from the original, and publishes one that matches', async () => {
    ai.isConfigured.mockReturnValue(true);
    const original = {
      id: 'orig', translation_group: 'grp', language: 'en', post_type: 'guide', category_id: 'c', audience: 'farmer', is_health: true,
      author_id: 'writer', reviewer_id: 'vet1', reviewed_at: null, reviewed_revision: 2, review_due_at: null, unreviewed_publish_by: null, unreviewed_publish_at: null,
      title: 'Mastitis', summary: 'Give 5 ml for 3 days', cover_url: null, cover_alt: null, body: [para('a', 'Give 5 ml for 3 days')], sources: [],
    };
    query.mockImplementation(async (sql: string) => {
      if (/FROM learn_posts p JOIN learn_post_revisions/.test(sql)) return { rows: [original] };
      if (/SELECT id, language, translation_state FROM learn_posts/.test(sql)) return { rows: [] };
      return { rows: [] };
    });
    const statements: string[] = [];
    (database.transaction as jest.Mock).mockImplementation(async (fn: any) => fn({ query: async (sql: string) => { statements.push(sql); return { rows: [{ id: `new-${statements.length}` }] }; } }));
    const goLive = jest.spyOn(LearnPostService, 'goLive').mockResolvedValue(undefined as any);
    // ta keeps the numbers; every other language changes one.
    ai.completeOnce.mockImplementation(async (system: string, user: string) => {
      const strings = JSON.parse(user) as string[];
      const keep = system.includes('into Tamil');
      return JSON.stringify(strings.map(s => (keep ? s : s.replace('5', '50'))));
    });

    const res = await LearnTranslationService.translateGroup('orig');
    expect(res).toEqual({ made: 1, held: 4, skipped: 0 });
    expect(goLive).toHaveBeenCalledTimes(1);
    expect(statements.filter(s => /held_reason/.test(s))).toHaveLength(4);
    goLive.mockRestore();
  });
});

describe('a scheduled post is checked again when it goes live (BLG-054, BLG-158, audit 2027-01-02)', () => {
  const transaction = database.transaction as jest.Mock;
  const guide = (over: Record<string, unknown> = {}) => ({
    id: 'p1', title: 'Mastitis first days', summary: 'What to watch for in the first days and when to call the vet.', categoryId: 'c1',
    postType: 'guide', isHealth: true, is_health: true, revision: 5, reviewer_id: 'vet1', reviewed_revision: 5, author_id: 'writer',
    body: [para('a', 'Watch the udder.'), { id: 'b', type: 'callout', kind: 'see_vet', text: 'Call a vet if she stops eating.' }],
    sources: [{ title: 'ICAR mastitis guide' }], coverUrl: null, coverAlt: null, ...over,
  });
  const run = (post: any, vetChecked: boolean) => {
    let claimed = 0;
    const client: { query: jest.Mock } = { query: jest.fn(async (sql: string): Promise<{ rows: any[] }> => {
      if (/FOR UPDATE SKIP LOCKED/.test(sql)) return { rows: claimed++ === 0 ? [{ id: 'p1', unreviewed_publish_by: null }] : [] };
      if (/SELECT author_id FROM learn_posts/.test(sql)) return { rows: [{ author_id: 'writer' }] };
      if (/reviewer_id, p.reviewed_revision/.test(sql)) return { rows: [post] };
      return { rows: [] };
    }) };
    transaction.mockImplementation(async (fn: any) => fn(client));
    query.mockImplementation(async (sql: string, params: unknown[] = []) => {
      // only the reviewer ('vet1') is a checked vet, and only while the check stands; the writer never is
      if (/FROM users u JOIN vet_profiles/.test(sql)) return { rows: vetChecked && params[0] === 'vet1' ? [{ x: 1 }] : [] };
      if (/SELECT title, author_id FROM learn_posts/.test(sql)) return { rows: [{ title: post.title, author_id: 'writer' }] };
      return { rows: [] };
    });
    return client;
  };

  it('goes live when the vet check still stands', async () => {
    const goLive = jest.spyOn(LearnPostService, 'goLive').mockResolvedValue(undefined as any);
    const after = jest.spyOn(LearnPostService as any, 'afterPublish').mockResolvedValue(undefined);
    run(guide(), true);
    expect(await LearnPostService.publishDue()).toBe(1);
    expect(goLive).toHaveBeenCalledTimes(1);
    goLive.mockRestore(); after.mockRestore();
  });

  it('is sent back, and the writer told, when the vet check was withdrawn or the reviewed version changed', async () => {
    for (const [post, checked] of [[guide(), false], [guide({ reviewed_revision: 4 }), true]] as const) {
      jest.clearAllMocks();
      const goLive = jest.spyOn(LearnPostService, 'goLive').mockResolvedValue(undefined as any);
      const client = run(post, checked);
      expect(await LearnPostService.publishDue()).toBe(0);
      expect(goLive).not.toHaveBeenCalled();
      expect(client.query.mock.calls.some((c: any[]) => /SET status = CASE WHEN live_revision_id IS NOT NULL THEN 'published' ELSE 'approved' END, scheduled_for = NULL/.test(c[0]))).toBe(true);
      expect((NotificationService.createNotification as jest.Mock).mock.calls[0]?.[4]).toBe('in_app');
      expect((NotificationService.createNotification as jest.Mock).mock.calls[0]?.[5]?.i18n?.body?.code).toBe('NOTIF_LEARN_SCHEDULE_STOPPED_BODY');
      goLive.mockRestore();
    }
  });
});
