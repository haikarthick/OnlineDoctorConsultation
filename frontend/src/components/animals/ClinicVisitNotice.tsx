import { useState } from 'react'
import { useViewOnly } from '../../hooks/useViewOnly'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'

/** Opened from the "checked in at a clinic" notification: the family confirms, or says it was not them (VPR-043). */
export default function ClinicVisitNotice() {
  const { t } = useTranslation()
  const lock = useViewOnly()
  const [params, setParams] = useSearchParams()
  const [message, setMessage] = useState('')
  const hospitalId = params.get('visit')
  const animalId = params.get('animal')
  if (message) return <div className="card" role="status">{message}</div>
  if (!hospitalId || !animalId) return null

  async function refuse() {
    try {
      await apiService.refuseClinicVisit(animalId!, hospitalId!)
      setMessage(t('animals.clinicVisit.done'))
    } catch (err) { setMessage(userMessage(err, 'animals.clinicVisit.failed')) }
  }

  return (
    <div className="card">
      <p>{t('animals.clinicVisit.question')}</p>
      <button type="button" className="btn btn-secondary" onClick={() => setParams({})}>{t('animals.clinicVisit.yes')}</button>{' '}
      <button type="button" className="btn btn-primary" onClick={refuse} {...lock}>{t('animals.clinicVisit.no')}</button>
    </div>
  )
}
