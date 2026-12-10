import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'

interface Counts { days: number; foodLines: number; withLabelDays: number; markedNone: number; missingLabelDays: number; warningsConfirmed: number }

/** WDR-072: the admin sees counts only - how complete the label days are and how often a warning was confirmed; no vet's figures, no farm names. */
export const WithdrawalCounts: React.FC = () => {
  const { t } = useTranslation()
  const [c, setC] = useState<Counts | null>(null)
  useEffect(() => {
    let on = true
    apiService.getWithdrawalSummary().then((r: any) => { if (on) setC(r?.data || null) }).catch(() => { if (on) setC(null) })
    return () => { on = false }
  }, [])
  if (!c) return null
  return (
    <div className="module-card wd-admin">
      <h3>{t('withdrawal.adminTitle', { days: c.days })}</h3>
      <p className="wd-hint">{t('withdrawal.adminLine', { total: c.foodLines, withDays: c.withLabelDays, none: c.markedNone, missing: c.missingLabelDays })}</p>
      <p className="wd-hint">{t('withdrawal.adminWarnings', { count: c.warningsConfirmed })}</p>
    </div>
  )
}

export default WithdrawalCounts
