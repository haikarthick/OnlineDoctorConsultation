/**
 * An admin who has opened a person's account (view as / act as) holds ONE short-lived token in THIS tab's sessionStorage, never in
 * localStorage, so closing the tab ends it and the admin's own sign-in in other tabs is untouched (EN-16).
 */
export interface AccessInfo {
  sessionId: string
  mode: 'view' | 'act'
  expiresAt: string
  adminFirstName: string
  person: { id: string; firstName: string; lastName: string; role: string; language?: string | null }
  /** Set when the server says the session is over (ended elsewhere or timed out) while this tab is still open. */
  endedAt?: string
}

const TOKEN = 'accessToken'
const INFO = 'accessInfo'
const HANDOFF = 'accessHandoff'

export function accessToken(): string | null {
  try { return sessionStorage.getItem(TOKEN) } catch { return null }
}

export function accessInfo(): AccessInfo | null {
  try {
    const raw = sessionStorage.getItem(INFO)
    return raw ? (JSON.parse(raw) as AccessInfo) : null
  } catch { return null }
}

export function closeAccess(): void {
  try { sessionStorage.removeItem(TOKEN); sessionStorage.removeItem(INFO) } catch { /* nothing to clear */ }
}

let leaving = false
/**
 * Leave the access tab ONCE. Ending a session makes the reads still on their way come back refused; each used to send the admin back
 * again, and the second trip cut off the first (End now sometimes never reached the Users screen). Returns false when already leaving.
 */
export function startLeaving(): boolean {
  if (leaving) return false
  leaving = true
  return true
}

/** True from the moment the tab starts leaving: the token is already gone, so a refused read landing then must not take the ordinary signed-out path. */
export function isLeaving(): boolean {
  return leaving
}

/** Back to the admin's own Users screen, with this tab's access token gone. */
export function backToAdmin(): void {
  closeAccess()
  window.location.assign('/admin/users')
}

/** The token every request carries: the access token in an access tab, else the person's own sign-in. */
export function activeToken(): string | null {
  return accessToken() || localStorage.getItem('authToken')
}

/** The opener leaves the token for the new tab for an instant; the new tab takes it and removes it at once. */
export function leaveHandoff(token: string, info: AccessInfo): void {
  localStorage.setItem(HANDOFF, JSON.stringify({ token, info }))
}

export function takeHandoff(): boolean {
  try {
    const raw = localStorage.getItem(HANDOFF)
    localStorage.removeItem(HANDOFF)
    if (!raw) return false
    const { token, info } = JSON.parse(raw)
    if (!token || !info) return false
    sessionStorage.setItem(TOKEN, token)
    sessionStorage.setItem(INFO, JSON.stringify(info))
    return true
  } catch { return false }
}

/** Sent when the server says this tab's access session is over; the banner says so and the screen stays as it is. */
export const ACCESS_ENDED = 'access-ended'

/**
 * The session ended on the server (End now in another tab, the 30 minutes ran out, the person was archived). The tab stays on the
 * screen it was on, with whatever was typed still there, and the banner says the session has ended; the admin leaves with
 * "Back to admin" when ready. Remembered in this tab, so a reload still says so instead of opening the account again.
 */
export function markEnded(): void {
  const info = accessInfo()
  if (!info) return
  if (!info.endedAt) {
    try { sessionStorage.setItem(INFO, JSON.stringify({ ...info, endedAt: new Date().toISOString() })) } catch { /* the banner event still says it */ }
  }
  window.dispatchEvent(new CustomEvent(ACCESS_ENDED))
}

/** Sent when the server refuses something in an access tab; the banner says why (the admin's words, English). */
export const ACCESS_REFUSED = 'access-refused'

export function announceRefusal(code?: string): void {
  const info = accessInfo()
  if (!info || (code !== 'AU_VIEW_ONLY' && code !== 'AU_ACT_AS_DENIED')) return
  const text = code === 'AU_VIEW_ONLY'
    ? 'Not saved: you are only viewing this account. End this session and start "Act as" if the person asked you to change something.'
    : `Not done: ${info.person.firstName} has to do this personally. Support cannot handle money, passwords, consent or a vet's clinical records for anyone.`
  window.dispatchEvent(new CustomEvent(ACCESS_REFUSED, { detail: text }))
}
