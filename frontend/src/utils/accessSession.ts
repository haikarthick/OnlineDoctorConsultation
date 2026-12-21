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
