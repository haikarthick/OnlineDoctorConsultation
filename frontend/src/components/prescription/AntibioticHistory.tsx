import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { useSettings } from '../../context/SettingsContext'

interface Given { date: string; medicine: string; drugClass: string; highestPriority: boolean; vet?: string }
const SHOWN = 5

/** The animal's antibiotics in the last year, from every vet, shown before the vet adds another (VPR-072). Nothing is shown when there were none. */
const AntibioticHistory: React.FC<{ animalId: string }> = ({ animalId }) => {
  const { t } = useTranslation()
  const { formatDate } = useSettings()
  const [rows, setRows] = useState<Given[]>([])
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    setFailed(false)
    if (!animalId) { setRows([]); return }
    apiService.getAnimalAntibiotics(animalId).then(r => { if (live) setRows(Array.isArray(r) ? r : []) }).catch(() => { if (live) { setRows([]); setFailed(true) } })
    return () => { live = false }
  }, [animalId, attempt])
  // E24: a failed check must not look like "no antibiotics this year" while the vet picks another one.
  if (failed) return (
    <div className="wd-hint" role="alert">
      {t('prescriptionWriter.antibioticCheckFailed')}{' '}
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAttempt(a => a + 1)}>{t('common.retry')}</button>
    </div>
  )
  if (!rows.length) return null
  return (
    <div className="wd-hint" role="note">
      <strong>{t('prescriptionWriter.antibioticYear', { count: rows.length })}</strong>
      <ul>{rows.slice(0, SHOWN).map((r, i) => <li key={i}>{formatDate(r.date)}: {r.medicine} ({r.drugClass}{r.highestPriority ? ' *' : ''}){r.vet ? `, ${r.vet}` : ''}</li>)}</ul>
    </div>
  )
}

export default AntibioticHistory
