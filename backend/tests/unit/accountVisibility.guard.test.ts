import * as fs from 'fs';
import * as path from 'path';
import { visibleUserSql, isVisibleUser } from '../../src/services/accountVisibility';

/**
 * EN-16 / VPR-220: the readers that show a person, or what a person owns, to ANOTHER person decide with the one shared rule
 * (`services/accountVisibility.ts`), never with their own `is_active` check. This list may only GROW: a new reader of that kind is added here.
 */
const SERVICES = path.join(__dirname, '..', '..', 'src', 'services');
const READERS = ['MarketplaceService.ts', 'DeskLookupService.ts', 'ReviewService.ts', 'EnterpriseService.ts', 'AiCopilotService.ts', 'ReportBuilderService.ts', 'HealthAnalyticsService.ts', 'PublicPagesService.ts'];

describe('account visibility (archived, frozen, suspended people are hidden from others)', () => {
  it.each(READERS)('%s uses the shared rule', (file) => {
    const src = fs.readFileSync(path.join(SERVICES, file), 'utf8');
    expect(src).toMatch(/from '\.\/accountVisibility'/);
    expect(src).toMatch(/visibleUserSql\(/);
  });

  it('the fragment only allows active accounts and refuses a bad alias', () => {
    expect(visibleUserSql('u')).toBe("(u.is_active = true AND COALESCE(u.account_status, 'active') = 'active')");
    expect(() => visibleUserSql("u; DROP TABLE users")).toThrow();
    expect(isVisibleUser({ is_active: true, account_status: 'active' })).toBe(true);
    expect(isVisibleUser({ is_active: true })).toBe(true);
    for (const s of ['archived', 'frozen', 'suspended', 'pending_approval']) expect(isVisibleUser({ is_active: true, account_status: s })).toBe(false);
    expect(isVisibleUser({ is_active: false, account_status: 'active' })).toBe(false);
    expect(isVisibleUser(null)).toBe(false);
  });
});
