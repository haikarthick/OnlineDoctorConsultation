/** VPR-164: what an admin's document check (and the expiry job) tells a clinic owner reaches them in their own language. */
import fs from 'fs';
import path from 'path';
import { emailWords } from '../../src/services/notificationEmail';

describe('clinic document notifications', () => {
  it('every notification the document service sends names its words by code', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../src/services/HospitalDocumentService.ts'), 'utf8');
    const calls = src.split('NotificationService.createNotification(').slice(1).map((c) => c.slice(0, c.indexOf('.catch(')));
    expect(calls.length).toBe(5);
    for (const c of calls) expect(c).toMatch(/coded\('NOTIF_HDOC_[A-Z_]+_TITLE'/);
  });

  it('says the document, the clinic, the reason and the day in Hindi', () => {
    const params = { doc: 'NOTIF_HDOC_TYPE_DRUG', clinic: 'Anbu Clinic', reason: 'blurred copy', date: '20-01-2027' };
    const rejected = emailWords('T', 'M', { i18n: { title: { code: 'NOTIF_HDOC_REJECTED_TITLE', params }, body: { code: 'NOTIF_HDOC_REJECTED_BODY', params } } }, 'hi');
    expect(rejected.message).toContain('दवा लाइसेंस');
    expect(rejected.message).toContain('Anbu Clinic');
    expect(rejected.message).toContain('blurred copy');
    expect(rejected.message).not.toContain('NOTIF_');
    const expiring = emailWords('T', 'M', { i18n: { body: { code: 'NOTIF_HDOC_EXPIRING_BODY', params } } }, 'ta');
    expect(expiring.message).toContain('20-01-2027');
    expect(expiring.message).not.toContain('{{');
  });
});
