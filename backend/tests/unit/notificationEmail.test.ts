/** Every notification is emailed, in the person's language, with the screens' own wording. */
jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn() } }));
jest.mock('../../src/services/EmailService', () => ({ __esModule: true, default: { send: jest.fn().mockResolvedValue({}) } }));

import fs from 'fs';
import path from 'path';
import database from '../../src/utils/database';
import emailService from '../../src/services/EmailService';
import NotificationService from '../../src/services/NotificationService';
import { emailWords, emailBody, inTurn } from '../../src/services/notificationEmail';
import copy from '../../src/generated/notificationText.json';

const query = database.query as jest.Mock;
const send = emailService.send as jest.Mock;
const sent = () => inTurn(async () => undefined);

describe('notification email', () => {
  beforeEach(() => { query.mockReset(); send.mockClear(); });

  it('carries the same words as the screens, in all six languages', () => {
    const root = path.join(__dirname, '../../../frontend/src/locales');
    for (const lang of ['en', 'hi', 'kn', 'ml', 'ta', 'te']) {
      const screens: Record<string, string> = {};
      for (const f of fs.readdirSync(path.join(root, lang, 'modules'))) {
        const d = JSON.parse(fs.readFileSync(path.join(root, lang, 'modules', f), 'utf8'));
        for (const [k, v] of Object.entries(d.serverMessages || {})) if (k.startsWith('NOTIF_') && typeof v === 'string') screens[k] = v;
      }
      expect((copy as any)[lang]).toEqual(screens);
    }
  });

  it('is written in the person\'s language, or as the caller wrote it when a value is missing', () => {
    const meta = { i18n: { title: { code: 'NOTIF_CLINIC_VISIT_TITLE', params: { clinic: 'Anbu' } } } };
    expect(emailWords('T', 'M', meta, 'ta').title).toContain('Anbu');
    expect(emailWords('T', 'M', meta, 'ta').title).not.toBe('T');
    expect(emailWords('T', 'M', { i18n: { title: { code: 'NOTIF_CLINIC_VISIT_TITLE' } } }, 'ta').title).toBe('T');
  });

  it('never puts typed text into the email as markup', () => {
    expect(emailBody('<b>x</b>', '<a href="x">y</a>').html).not.toMatch(/<a href|<b>/);
  });

  it('goes out for an in-app notification', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: 'n' }] }).mockResolvedValueOnce({ rows: [{ email: 'a@b.in' }] }).mockResolvedValueOnce({ rows: [] });
    await NotificationService.createNotification('u', 'system', 'Title', 'Body');
    await new Promise(r => setImmediate(r));
    await sent();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: 'a@b.in', subject: 'Title' }));
  });

  it('asks only for people who want it and have claimed their account', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: 'n' }] }).mockResolvedValueOnce({ rows: [] });
    await NotificationService.createNotification('u', 'system', 'Title', 'Body');
    await new Promise(r => setImmediate(r));
    await sent();
    expect(send).not.toHaveBeenCalled();
    expect(query.mock.calls[1][0]).toMatch(/\(\$2::boolean OR email_notifications IS NOT FALSE\) AND desk_unclaimed IS NOT TRUE/);
    expect(query.mock.calls[1][1]).toEqual(['u', false]);
  });

  // CPW-013: a security notice (the password changed) goes whatever the email preference, and is never held back as a repeat.
  it('sends a security notice whatever the preference, and never holds it back as a repeat', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: 'n' }] }).mockResolvedValueOnce({ rows: [{ email: 'a@b.in' }] });
    await NotificationService.createNotification('u', 'system', 'Your password was changed', 'Body', 'in_app', { security: true });
    await new Promise(r => setImmediate(r));
    await sent();
    expect(query.mock.calls[1][1]).toEqual(['u', true]);
    expect(query).toHaveBeenCalledTimes(2); // no repeat lookup
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: 'a@b.in' }));
  });

  it('does not repeat the same email', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: 'n' }] }).mockResolvedValueOnce({ rows: [{ email: 'a@b.in' }] }).mockResolvedValueOnce({ rows: [{ x: 1 }] });
    await NotificationService.createNotification('u', 'system', 'Stock low', 'Body');
    await new Promise(r => setImmediate(r));
    await sent();
    expect(send).not.toHaveBeenCalled();
  });
});
