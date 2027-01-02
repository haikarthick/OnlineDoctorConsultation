import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { ChangePassword } from './ChangePassword'
import { SignOutAllDevices } from './SignOutAllDevices'

/**
 * Settings > Security, the same for every role (CPW-001): change my password, and sign out on all my devices. A notice about a
 * password change links here (/settings#security), so the section comes into view when the address names it.
 */
export function SecuritySection() {
  const { t } = useTranslation()
  const { hash } = useLocation()
  const ref = useRef<HTMLElement>(null)

  useEffect(() => {
    if (hash === '#security' && ref.current && typeof ref.current.scrollIntoView === 'function') ref.current.scrollIntoView({ block: 'start' })
  }, [hash])

  return (
    <section className="settings-section" id="security" ref={ref} aria-labelledby="settings-security-title">
      <h2 id="settings-security-title">{t('settings.security.title')}</h2>
      <p>{t('settings.security.changePasswordDesc')}</p>
      <div className="settings-security-actions">
        <ChangePassword />
        <SignOutAllDevices />
      </div>
    </section>
  )
}

export default SecuritySection
