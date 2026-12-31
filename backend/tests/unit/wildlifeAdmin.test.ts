import database from '../../src/utils/database';
import WildlifeAdminService from '../../src/services/WildlifeAdminService';
import WildlifeRule, { loadAdminOtherNames, otherNameHold } from '../../src/services/WildlifeRule';

jest.mock('../../src/utils/database');
jest.mock('../../src/services/AuditService', () => ({ __esModule: true, default: { log: jest.fn().mockResolvedValue(undefined) } }));

const q = database.query as jest.Mock;
const sqlOf = () => q.mock.calls.map(c => String(c[0]).replace(/\s+/g, ' '));

/** Admin > Master Data > Protected wildlife (owner 2026-12-31: change the note and the list from admin). */
describe('WildlifeAdminService', () => {
  beforeEach(() => { q.mockReset(); q.mockResolvedValue({ rows: [], rowCount: 0 }); });
  afterAll(async () => { q.mockResolvedValue({ rows: [] }); await loadAdminOtherNames(); });

  it('an added name is refused, and a built-in one switched off is allowed, once loaded', async () => {
    expect(otherNameHold('mor')).toMatch(/peafowl/);
    q.mockResolvedValueOnce({ rows: [{ name: 'mor', reason: null, is_active: false }, { name: 'Indian  Pitta', reason: 'Schedule I test', is_active: true }] });
    await loadAdminOtherNames();
    expect(otherNameHold('mor')).toBeNull();
    expect(otherNameHold('indian-pitta')).toBe('Schedule I test');
    // the record note's names follow the same list
    q.mockResolvedValueOnce({ rows: [] });
    const names = await WildlifeRule.names();
    expect(names).toContain('indian pitta');
    expect(names).not.toContain('mor');
  });

  it('adding a name needs the law that protects it, and never a shared breed word', async () => {
    await expect(WildlifeAdminService.setOtherName('Indian pitta', '', true, 'admin-1')).rejects.toMatchObject({ errorCode: 'ADM_WILDLIFE_REASON_NEEDED', statusCode: 400 });
    await expect(WildlifeAdminService.setOtherName('Mixed', 'Schedule I', true, 'admin-1')).rejects.toMatchObject({ errorCode: 'ADM_WILDLIFE_NAME_TOO_COMMON' });
    expect(q).not.toHaveBeenCalled();
    // a built-in name is switched off or on without retyping its law
    await WildlifeAdminService.setOtherName('Mor', null, false, 'admin-1');
    const [sql, params] = q.mock.calls[0];
    expect(sql).toMatch(/INSERT INTO wildlife_other_names .* ON CONFLICT \(name\) DO UPDATE/s);
    expect(params).toEqual(['mor', null, false, 'admin-1']);
    // then the list is read again, and listings and keepers are checked against it
    expect(sqlOf().some(s => /SELECT name, reason, is_active FROM wildlife_other_names/.test(s))).toBe(true);
    expect(sqlOf().some(s => /UPDATE marketplace_listings l SET status = 'rejected'/.test(s))).toBe(true);
    expect(sqlOf().some(s => /INSERT INTO notifications/.test(s))).toBe(true);
  });

  it('protecting a species switches it and its breeds off, takes it off sale and closes open listings', async () => {
    q.mockResolvedValueOnce({ rows: [{ legal_hold: null, species_hold: null }] });
    await WildlifeAdminService.setHold('species', 'sp-1', 'Schedule I of the Act', null, 'admin-1');
    const s = sqlOf();
    expect(s[1]).toMatch(/UPDATE master_species SET legal_hold = \$2, is_active = false, is_marketplace_eligible = false/);
    expect(s[2]).toMatch(/UPDATE master_breeds SET legal_hold = \$2, is_active = false.* WHERE species_id = \$1 AND legal_hold IS NULL/);
    expect(s[3]).toMatch(/UPDATE marketplace_listings l/);
    expect(q.mock.calls[1][1]).toEqual(['sp-1', 'Schedule I of the Act']);
  });

  it('lifting a species clears only the breeds held because of it, and leaves it switched off', async () => {
    q.mockResolvedValueOnce({ rows: [{ legal_hold: 'Schedule I', species_hold: null }] });
    await WildlifeAdminService.setHold('species', 'sp-1', null, 'Delisted by the 2030 amendment', 'admin-1');
    const s = sqlOf();
    expect(s[1]).toMatch(/UPDATE master_species SET legal_hold = NULL, updated_at = NOW\(\) WHERE id = \$1/);
    expect(s[1]).not.toMatch(/is_active/);
    expect(s[2]).toMatch(/UPDATE master_breeds SET legal_hold = NULL.* WHERE species_id = \$1 AND legal_hold = \$2/);
    expect(q.mock.calls[2][1]).toEqual(['sp-1', 'Schedule I']);
  });

  it('a breed of a protected species cannot be lifted alone; Mixed cannot be protected; a missing row says so', async () => {
    q.mockResolvedValueOnce({ rows: [{ legal_hold: 'Schedule I', species_hold: 'Schedule I', name: 'Blue' }] });
    await expect(WildlifeAdminService.setHold('breed', 'br-1', null, 'some reason here', 'admin-1')).rejects.toMatchObject({ errorCode: 'ADM_WILDLIFE_SPECIES_HELD', statusCode: 409 });
    q.mockResolvedValueOnce({ rows: [{ legal_hold: null, species_hold: null, name: 'Mixed' }] });
    await expect(WildlifeAdminService.setHold('breed', 'br-2', 'Schedule I of the Act', null, 'admin-1')).rejects.toMatchObject({ errorCode: 'ADM_WILDLIFE_NAME_TOO_COMMON' });
    q.mockResolvedValueOnce({ rows: [] });
    await expect(WildlifeAdminService.setHold('species', 'gone', 'Schedule I of the Act', null, 'admin-1')).rejects.toMatchObject({ errorCode: 'ADM_WILDLIFE_NOT_FOUND', statusCode: 404 });
  });

  it('the note: empty puts the built-in sentence back; the public read gives only the languages written', async () => {
    await WildlifeAdminService.saveNote('ta', '  ', '', 'admin-1');
    expect(sqlOf()[0]).toMatch(/DELETE FROM wildlife_note_text WHERE locale = \$1/);
    q.mockClear();
    await WildlifeAdminService.saveNote('hi', 'संरक्षित', 'वन विभाग को बताएं', 'admin-1');
    expect(sqlOf()[0]).toMatch(/INSERT INTO wildlife_note_text .* ON CONFLICT \(locale\) DO UPDATE/);
    q.mockResolvedValueOnce({ rows: [{ locale: 'hi', title: 'संरक्षित', body: 'वन विभाग को बताएं' }, { locale: 'en', title: null, body: null }] });
    await expect(WildlifeAdminService.publicNote()).resolves.toEqual({ hi: { title: 'संरक्षित', body: 'वन विभाग को बताएं' } });
  });

  it('the admin view lists every built-in name with its law, and the admin changes on top', async () => {
    q.mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ name: 'mor', reason: null, is_active: false }, { name: 'indian pitta', reason: 'Schedule I test', is_active: true }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    const v = await WildlifeAdminService.adminView();
    expect(v.note.map(n => n.locale)).toEqual(['en', 'hi', 'kn', 'ml', 'ta', 'te']);
    expect(v.otherNames.find(n => n.name === 'mor')).toMatchObject({ builtIn: true, active: false, reason: expect.stringMatching(/peafowl/) });
    expect(v.otherNames.find(n => n.name === 'indian pitta')).toMatchObject({ builtIn: false, active: true, reason: 'Schedule I test' });
    expect(v.otherNames.find(n => n.name === 'tokay')).toMatchObject({ builtIn: true, active: true });
  });
});

describe('WildlifeAdminService lifting a built-in protected animal (auditor 2026-12-31)', () => {
  beforeEach(async () => { q.mockReset(); q.mockResolvedValue({ rows: [], rowCount: 0 }); await loadAdminOtherNames(); });

  it('also stops refusing its own names, and says which other names still refuse it', async () => {
    q.mockReset();
    q.mockResolvedValueOnce({ rows: [{ legal_hold: 'Schedule I', species_hold: null, code: 'Peacock', label: 'Peacock' }] }) // current row
      .mockResolvedValueOnce({ rows: [] })                                       // species lifted
      .mockResolvedValueOnce({ rows: [{ name: 'Mixed' }, { name: 'Indian peafowl' }] }) // its breeds freed
      .mockResolvedValue({ rows: [], rowCount: 0 });
    const r = await WildlifeAdminService.setHold('species', 'sp-peacock', null, 'Delisted by a later amendment', 'admin-1');
    expect(r.namesOff.sort()).toEqual(['indian peafowl', 'peacock']);
    const off = q.mock.calls.filter(c => /INSERT INTO wildlife_other_names/.test(String(c[0]))).map(c => c[1][0]);
    expect(off.sort()).toEqual(['indian peafowl', 'peacock']);
    expect(r.stillRefused).toEqual(expect.arrayContaining(['peafowl', 'mor', 'peahen']));
    expect(r.stillRefused).not.toContain('peacock');
    expect(r.stillRefused).not.toContain('tokay');
  });

  it('protecting returns nothing to switch off and closes listings with the shared sentence', async () => {
    q.mockReset();
    q.mockResolvedValueOnce({ rows: [{ legal_hold: null, species_hold: null, code: 'Dog', label: 'Dog' }] }).mockResolvedValue({ rows: [], rowCount: 0 });
    await expect(WildlifeAdminService.setHold('species', 'sp-1', 'Schedule I of the Act', null, 'admin-1')).resolves.toEqual({ namesOff: [], stillRefused: [] });
    const close = q.mock.calls.find(c => /UPDATE marketplace_listings l/.test(String(c[0])) && /rejection_reason = \$1/.test(String(c[0])));
    expect(close?.[1]?.[0]).toMatch(/protected wildlife/);
  });
});
