/**
 * Text typed by a person (an animal's name, a vaccine, a vet's name) put into a printed HTML page goes in as text,
 * never as HTML: a name like <img onerror=...> must print as those characters, not run in the app.
 */
export const escapeHtml = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[c])
