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
    // a value that is itself one of our codes (a position, "where the money went") is said in the same language, as the app does
    const own = typeof v === 'string' ? table[language || 'en']?.[v] ?? table.en?.[v] : undefined;
    return v === undefined || v === null ? whole : own ?? String(v);
  });
  return filled.includes('{{') || filled.includes('$t(') ? null : filled;
}

/** One of our sentences in a language (English when that language lacks it), for emails that are not notifications. */
export const sentence = (code: string, params: Record<string, unknown>, language?: string | null): string => say({ code, params }, language) ?? '';

/** The invitation to a clinic team (VPR-217): in the person's language, or in the inviter's with English under it when we do not know theirs. */
export function inviteEmail(languages: string[], params: { clinic: string; position: string }, url: string): { subject: string; html: string; text: string } {
  const part = (l: string) => ({ title: sentence('NOTIF_CLINIC_INVITED_TITLE', params, l), body: sentence('NOTIF_CLINIC_MAIL_BODY', params, l), button: sentence('NOTIF_CLINIC_MAIL_BUTTON', {}, l), foot: sentence('NOTIF_CLINIC_MAIL_FOOT', {}, l) });
  const parts = [...new Set(languages)].map(part);
  return {
    subject: `${params.clinic}: ${parts.map(p => p.title).join(' / ')}`,
    html: `<div style="font-family:system-ui,Arial,sans-serif;max-width:560px;margin:0 auto;padding:2rem;">${parts.map(p => `
  <h2 style="color:#1e3a5f;">${escapeHtml(p.title)}</h2>
  <p>${escapeHtml(p.body)}</p>
  <p><a href="${escapeHtml(url)}" style="display:inline-block;background:#2563eb;color:#fff;padding:.75rem 1.5rem;border-radius:8px;text-decoration:none;font-weight:700;">${escapeHtml(p.button)}</a></p>
  <p style="color:#666;font-size:.85rem;">${escapeHtml(p.foot)}</p>`).join('<hr>')}
</div>`,
    text: parts.map(p => `${p.title}\n\n${p.body}\n${url}\n\n${p.foot}`).join('\n\n---\n\n'),
  };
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
