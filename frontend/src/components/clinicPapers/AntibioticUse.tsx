import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { useSettings } from '../../context/SettingsContext'

interface Use {
  prescriptions: number; withAntibiotic: number
  byClass: Array<{ drugClass: string; highestPriority: boolean; prescriptions: number; foodAnimals: number }>
  highest: Array<{ date: string; animal: string | null; medicine: string; drugClass: string; food: boolean }>
}
const SHOWN = 10

/** The clinic's antibiotic use in the month the register shows: per class, and every highest-priority line by name (VPR-072). */
const AntibioticUse: React.FC<{ hospitalId: string; month: string }> = ({ hospitalId, month }) => {
  const { t } = useTranslation()
  const { formatDate } = useSettings()
  const [use, setUse] = useState<Use | null>(null)
  const [error, setError] = useState('')
  const [all, setAll] = useState(false)
  useEffect(() => {
    let live = true
    setAll(false)
    apiService.getClinicAntibioticUse(hospitalId, month)
      .then(u => { if (live) { setUse(u || null); setError('') } })
      .catch(err => { if (live) setError(userMessage(err, 'clinicDesk.loadFailed')) })
    return () => { live = false }
  }, [hospitalId, month])
  if (error) return <p className="cd-note is-error" role="alert">{error}</p>
  if (!use) return null
  return (
    <section className="cd-panel">
      <h3 className="cd-title">{t('clinicPapers.antibiotics')}</h3>
      <p className="cd-help">{t('clinicPapers.antibioticsHelp', { count: use.withAntibiotic, total: use.prescriptions })}</p>
      {use.byClass.length > 0 && (
        <dl className="cv-sums">
          {use.byClass.map(c => (
            <div key={c.drugClass} className="cv-sum"><dt>{c.drugClass}{c.highestPriority ? ' *' : ''}</dt>
              <dd>{c.prescriptions}{c.foodAnimals > 0 ? <span className="cd-line">{t('clinicPapers.foodAnimals', { count: c.foodAnimals })}</span> : null}</dd></div>
          ))}
        </dl>
      )}
      {use.highest.length > 0 && (
        <>
          <p className="cd-note">{t('clinicPapers.highestPriority')}</p>
          <ul className="cd-list">
            {(all ? use.highest : use.highest.slice(0, SHOWN)).map((h, i) => (
              <li key={i} className="cd-row"><div className="cd-who"><strong>{h.medicine}</strong> · {h.drugClass}
                <span className={`cd-line${h.food ? ' is-late' : ''}`}>{[formatDate(h.date), h.animal, h.food ? t('clinicPapers.foodAnimal') : ''].filter(Boolean).join(' · ')}</span></div></li>
            ))}
          </ul>
          {!all && use.highest.length > SHOWN && <button type="button" className="cd-more" onClick={() => setAll(true)}>{t('clinicDesk.showAll', { count: use.highest.length })}</button>}
        </>
      )}
    </section>
  )
}

export default AntibioticUse
