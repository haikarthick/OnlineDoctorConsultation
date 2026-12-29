import { useTranslation } from 'react-i18next'
import { useAuth } from '../../context/AuthContext'
import { viewOnlyLock, type ViewOnlyLock } from '../../hooks/useViewOnly'

/** The id of the line that says why review and handover buttons are off for this person. */
export const PHARMACIST_ONLY_ID = 'pharmacy-pharmacist-only'

/**
 * Reviewing a prescription and handing medicine over is the pharmacist's own act (the server allows only a pharmacist or the
 * platform admin). Anyone else who can open the pharmacy - a corporate admin, for example - sees the work but the buttons
 * are off and say why, instead of being tappable and refused afterwards. A "View as" session still locks everything first.
 */
export function usePharmacistLock(): { lock: ViewOnlyLock; isPharmacist: boolean; reason: string } {
  const { t } = useTranslation()
  const { user } = useAuth()
  const roles = user?.roles && user.roles.length > 0 ? user.roles : (user?.role ? [user.role] : [])
  const isPharmacist = roles.includes('pharmacist') || roles.includes('admin')
  const reason = t('pharmacy.pharmacistOnly')
  const view = viewOnlyLock()
  if (view.disabled) return { lock: view, isPharmacist, reason }
  return { lock: isPharmacist ? {} : { disabled: true, title: reason, 'aria-describedby': PHARMACIST_ONLY_ID }, isPharmacist, reason }
}
