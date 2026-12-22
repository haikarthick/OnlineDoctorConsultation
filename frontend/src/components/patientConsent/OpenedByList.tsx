import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'

interface Row { id: string; at: string; who: string | null; network: string | null; clinic?: string | null; accessType: string; granted: boolean }

const KINDS = ['view', 'search', 'export', 'print', 'api_call', 'audit', 'check_in']

/**
 * VPR-013: under the owner's sharing permissions, who in a hospital network opened this animal's records, when, and
 * whether it was allowed - the same log admin Compliance reads. A refused look is shown plainly, not as an error.
 */
const OpenedByList: React.FC<{ animalId: string }> = ({ animalId }) => {
  const { t, i18n } = useTranslation()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [message, setMessage] = useState('')

  useEffect(() => {
    let live = true
    setRows(null); setMessage('')
    apiService.getAnimalOpenedBy(animalId)
      .then((r: unknown) => { if (live) setRows(Array.isArray(r) ? r as Row[] : []) })
      .catch((err: unknown) => { if (live) { setRows([]); setMessage(userMessage(err, 'patientConsent.openedBy.failed')) } })
    return () => { live = false }
  }, [animalId])

  const when = (iso: string) => {
    const d = new Date(iso)
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
  }

  return (
    <section className="card" aria-label={t('patientConsent.openedBy.title')}>
      <h3>{t('patientConsent.openedBy.title')}</h3>
      <p className="module-hint">{t('patientConsent.openedBy.hint')}</p>
      {message && <p role="alert" className="module-hint">{message}</p>}
      {rows === null ? <p className="module-hint">{t('patientConsent.openedBy.loading')}</p>
        : rows.length === 0 ? (!message && <p className="module-hint">{t('patientConsent.openedBy.empty')}</p>)
        : (
          <ul className="history-list">
            {rows.map(r => (
              <li key={r.id}>
                <span><strong>{r.who || t('patientConsent.openedBy.someone')}</strong>{r.network || r.clinic ? ` · ${r.network || r.clinic}` : ''}</span>
                <span className="module-hint">
                  {when(r.at)} · {t(`patientConsent.openedBy.kind.${KINDS.includes(r.accessType) ? r.accessType : 'view'}`)} · {r.granted ? t('patientConsent.openedBy.allowed') : t('patientConsent.openedBy.refused')}
                </span>
              </li>
            ))}
          </ul>
        )}
    </section>
  )
}

export default OpenedByList
