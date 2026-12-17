/**
 * What a notification says in an email (owner 2026-12-17: everything is emailed). The wording is the screens' own
 * (`serverMessages.NOTIF_*`, copied into generated/notificationText.json and held equal by a test), in the person's
 * language; a notification without a code, or with a value missing, is sent with the words the caller wrote.
 */
import text from '../generated/notificationText.json';

type Coded = { code?: string; params?: Record<string, unknown> };

const table = text as Record<string, Record<string, string>>;

function say(coded: Coded | undefined, language: string | null | undefined): string | null {
  const template = coded?.code ? table[language || 'en']?.[coded.code] ?? table.en?.[coded.code] : undefined;
  if (!template) return null;
  const filled = template.replace(/\{\{\s*([\w.]+)\s*(?:,[^}]*)?\}\}/g, (whole, key) => {
    const v = coded!.params?.[key];
    return v === undefined || v === null ? whole : String(v);
  });
  return filled.includes('{{') || filled.includes('$t(') ? null : filled;
}

export function emailWords(title: string, message: string, metadata: any, language?: string | null): { title: string; message: string } {
  return {
    title: say(metadata?.i18n?.title, language) ?? title,
    message: say(metadata?.i18n?.body, language) ?? message,
  };
}

const escapeHtml = (s: string) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function emailBody(title: string, message: string): { html: string; text: string } {
  return {
    html: `<div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;padding:32px;background:#fff;border:1px solid #e5e7eb;border-radius:12px">
  <h2 style="color:#667eea">${escapeHtml(title)}</h2>
  <p>${escapeHtml(message).replace(/\n/g, '<br>')}</p>
  <p style="margin-top:32px;color:#999;font-size:12px">- waytovet</p>
</div>`,
    text: `${title}\n\n${message}\n\n- waytovet`,
  };
}

// One at a time with a pause: a mail provider refuses a burst (a day's reminders all at once), and a refused mail is lost.
let queue: Promise<unknown> = Promise.resolve();
const SEND_LIMIT_MS = 30000;
const PAUSE_MS = process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID !== undefined ? 0 : 600;

export function inTurn(job: () => Promise<void>): Promise<void> {
  // A provider that never answers must not hold back everyone behind it.
  const run = queue.then(() => new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Email provider did not answer in time')), SEND_LIMIT_MS);
    job().then(resolve, reject).finally(() => clearTimeout(timer));
  }));
  queue = run.catch(() => undefined).then(() => new Promise(r => setTimeout(r, PAUSE_MS)));
  return run;
}
