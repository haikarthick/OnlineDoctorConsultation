import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import ConsentList, { type Consent } from './ConsentList'

/** The family reads what was signed at a clinic for its animal (VPR-132). Nothing shows when nothing was signed. */
const MyConsents: React.FC<{ animalId: string }> = ({ animalId }) => {
  const { t } = useTranslation()
  const [rows, setRows] = useState<Consent[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    setRows([]); setError('')
    apiService.getMyClinicConsents(animalId).then((r: any) => { if (live) setRows(r.data || []) }).catch((err: unknown) => { if (live) setError(userMessage(err, 'clinicDesk.loadFailed')) })
    return () => { live = false }
  }, [animalId])
  if (!rows.length && !error) return null
  return (
    <section className="cd-panel">
      <h3 className="cd-title">{t('clinicPapers.mine')}</h3>
      {error && <p className="cd-note is-error" role="alert">{error}</p>}
      <ConsentList rows={rows} />
    </section>
  )
}

export default MyConsents
