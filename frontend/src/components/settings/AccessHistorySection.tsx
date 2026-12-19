import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'

interface Row { id: string; mode: 'view' | 'act'; reasonCategory: string; startedAt: string; endedAt: string | null; by: string }

/** Every person, every role (VPR-231): when support opened my account, what kind, why (category), who by (first name). Shows nothing when it never happened. */
const AccessHistorySection: React.FC = () => {
  const { t, i18n } = useTranslation()
  const [rows, setRows] = useState<Row[]>([])
  useEffect(() => {
    apiService.accountAccessHistory().then((r: any) => setRows(Array.isArray(r?.data) ? r.data : [])).catch(() => setRows([]))
  }, [])
  if (rows.length === 0) return null
  return (
    <div className="si-4c7fdb19">
      <h4 className="si-9449bd55">{t('accountAccess.title')}</h4>
      <p>{t('accountAccess.help')}</p>
      <ul>
        {rows.map(r => (
          <li key={r.id}>
            {new Date(r.startedAt).toLocaleString(i18n.language)} · {t(`accountAccess.mode.${r.mode}`)} · {t(`accountAccess.reason.${r.reasonCategory}`, { defaultValue: t('accountAccess.reason.other') })} · {r.by}
          </li>
        ))}
      </ul>
    </div>
  )
}

export default AccessHistorySection
