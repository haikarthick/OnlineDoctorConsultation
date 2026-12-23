import { accessInfo } from '../utils/accessSession'

/** The id of the banner text that says the account is open read only; a locked button points at it. */
export const VIEW_ONLY_REASON_ID = 'access-view-only-reason'

/** Why a change button is off while an admin views an account (only an admin ever sees it, so English). */
export const VIEW_ONLY_REASON = 'You are only viewing this account, so nothing can be changed. End this session and start "Act as" if the person asked you to change something.'

export interface ViewOnlyLock { disabled?: boolean; title?: string; 'aria-describedby'?: string }

/**
 * One rule for every change button (design section 4): while an admin has a person's account open with "View as", a button that
 * would change something is disabled and says why, instead of being tappable and refused afterwards. Spread it LAST on the button,
 * so it wins over the button's own `disabled`: `<button disabled={saving} {...viewOnlyLock()}>`. Outside a view session it adds nothing.
 * It reads only this tab's session (never React state), so it is a plain function usable in any render, no hook placement needed.
 * The server refuses every write in view mode anyway (AU_VIEW_ONLY); this only makes the screen say so before the tap.
 */
export function viewOnlyLock(): ViewOnlyLock {
  const info = accessInfo()
  if (!info || info.mode !== 'view') return {}
  return { disabled: true, title: VIEW_ONLY_REASON, 'aria-describedby': VIEW_ONLY_REASON_ID }
}

/** The same as a hook, for components that prefer one value per render. A tab's mode never changes while it is open. */
export function useViewOnly(): ViewOnlyLock {
  return viewOnlyLock()
}

export default useViewOnly
