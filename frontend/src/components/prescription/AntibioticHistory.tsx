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
  useEffect(() => {
    let live = true
    if (!animalId) { setRows([]); return }
    apiService.getAnimalAntibiotics(animalId).then(r => { if (live) setRows(Array.isArray(r) ? r : []) }).catch(() => { if (live) setRows([]) })
    return () => { live = false }
  }, [animalId])
  if (!rows.length) return null
  return (
    <div className="wd-hint" role="note">
      <strong>{t('prescriptionWriter.antibioticYear', { count: rows.length })}</strong>
      <ul>{rows.slice(0, SHOWN).map((r, i) => <li key={i}>{formatDate(r.date)}: {r.medicine} ({r.drugClass}{r.highestPriority ? ' *' : ''}){r.vet ? `, ${r.vet}` : ''}</li>)}</ul>
    </div>
  )
}

export default AntibioticHistory
