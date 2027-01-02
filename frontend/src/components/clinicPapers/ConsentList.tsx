import React from 'react'
import { useTranslation } from 'react-i18next'
import { useSettings } from '../../context/SettingsContext'
import '../clinicDesk/clinicDesk.css'
import './clinicPapers.css'

export interface Consent { id: string; kind: string; procedure: string; statement: string; signedBy: string; signerIsOwner: boolean; relation?: string; ownerAgreedHow?: string; signature: string; signedAt: string; clinicName: string }

/** What was signed for this animal: the words that were read, who signed and when. */
const ConsentList: React.FC<{ rows: Consent[] }> = ({ rows }) => {
  const { t } = useTranslation()
  const { formatDate } = useSettings()
  return (
    <ul className="cd-list">
      {rows.map(c => (
        <li key={c.id} className="cd-row">
          <details className="cd-who">
            <summary><strong>{t(`clinicPapers.kinds.${c.kind}`)}</strong>: {c.procedure}<span className="cd-line">{formatDate(c.signedAt)} · {c.clinicName} · {c.signedBy}{c.relation ? ` (${c.relation})` : ''}</span></summary>
            <p className="cp-statement">{c.statement}</p>
            {c.ownerAgreedHow && <p className="cd-line">{t('clinicPapers.ownerAgreedHow')}: {c.ownerAgreedHow}</p>}
            <img className="cp-signature" src={c.signature} alt={t('clinicPapers.signature')} />
          </details>
        </li>
      ))}
    </ul>
  )
}

export default ConsentList
