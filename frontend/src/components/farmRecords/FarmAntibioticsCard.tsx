import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { useSettings } from '../../context/SettingsContext'

interface Summary {
  prescriptions: number; withAntibiotic: number
  byClass: Array<{ drugClass: string; highestPriority: boolean; prescriptions: number }>
  highest: Array<{ date: string; animal: string | null; medicine: string; drugClass: string }>
}

/**
 * The farm's antibiotics in the last 12 months (VPR-072), from what its vets prescribed: how many times, which kinds,
 * and the ones that matter most for people. Says nothing when the farm had none; it never advises a medicine.
 */
export const FarmAntibioticsCard: React.FC<{ enterpriseId: string }> = ({ enterpriseId }) => {
  const { t } = useTranslation()
  const { formatDate } = useSettings()
  const [data, setData] = useState<Summary | null>(null)
  useEffect(() => {
    if (!enterpriseId) return
    let alive = true
    apiService.getFarmAntibiotics(enterpriseId)
      .then(d => { if (alive) setData(d) })
      .catch(() => { if (alive) setData(null) }) // extra information: Daily records work without it
    return () => { alive = false }
  }, [enterpriseId])
  if (!data || !data.withAntibiotic) return null
  return (
    <details className="fd-note fd-note--quiet">
      <summary>{t('farmAntibiotics.summary', { count: data.withAntibiotic, highest: data.highest.length })}</summary>
      <ul>{data.byClass.map(c => <li key={c.drugClass}>{c.drugClass}{c.highestPriority ? ' *' : ''}: {t('farmAntibiotics.times', { count: c.prescriptions })}</li>)}</ul>
      {data.highest.length > 0 && (
        <>
          <p><strong>{t('farmAntibiotics.highestTitle')}</strong></p>
          <ul>{data.highest.slice(0, 10).map((h, i) => <li key={i}>{formatDate(h.date)}: {h.animal || ''} {h.medicine}</li>)}</ul>
        </>
      )}
      <p><small>{t('farmAntibiotics.why')}</small></p>
    </details>
  )
}

export default FarmAntibioticsCard
