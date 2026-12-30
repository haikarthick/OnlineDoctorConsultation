import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import apiService from '../../services/api'

/**
 * HP-035 (owner decision 2026-12-30): families and farmers find and book only a vet whose registration our team has
 * checked. A vet who is not checked yet is told so on their dashboard, with the one thing they can do about it.
 */
const VetRegistrationNotice: React.FC = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [state, setState] = useState<'checked' | 'noNumber' | 'waiting' | null>(null)

  useEffect(() => {
    let live = true
    apiService.getMyVetProfile()
      .then((res: any) => {
        const p = res?.data || res
        if (!live || !p) return
        if (p.isVerified) setState('checked')
        else setState(String(p.licenseNumber || '').trim() ? 'waiting' : 'noNumber')
      })
      .catch(() => { /* the dashboard still works; the notice simply does not show */ })
    return () => { live = false }
  }, [])

  if (state !== 'waiting' && state !== 'noNumber') return null
  return (
    <div className="dashboard-alert-section" data-testid="vet-registration-notice">
      <div className="alert-card alert-warning" role="status">
        <div className="alert-header">
          <h3>{t('dashboard.vetRegistration.title')}</h3>
        </div>
        <div className="alert-body">
          <p>{t(state === 'noNumber' ? 'dashboard.vetRegistration.noNumber' : 'dashboard.vetRegistration.waiting')}</p>
          {state === 'noNumber' && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate('/settings')}>
              {t('dashboard.vetRegistration.addNumber')}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

export default VetRegistrationNotice
