import React from 'react'
import { useTranslation } from 'react-i18next'
import { shortDate } from '../treatments/WithdrawalBanner'

/** What the server worked out for one prescription line (backend `lineWithdrawal`, one sum for every reader). */
export interface RxLineWithdrawalData {
  applies: boolean
  treatmentDays: number | null
  lastDose: string | null
  milkDays: number
  meatDays: number
  milkUntil: string | null
  meatUntil: string | null
}

/**
 * Treatment days and withdrawal for one prescription line - the ONE component every prescription view uses (vet list, owner,
 * pharmacist, herd sheet, print). A pet line or a diet gives nothing, so nothing is drawn (WDR-070 / WDR-071).
 */
export const RxLineWithdrawal: React.FC<{ w?: RxLineWithdrawalData | null; className?: string }> = ({ w, className }) => {
  const { t, i18n } = useTranslation()
  if (!w || !w.applies) return null
  const d = (iso: string) => shortDate(iso, i18n.language)
  const none = w.milkDays === 0 && w.meatDays === 0
  return (
    <div className={className || 'wd-rxline'}>
      {w.treatmentDays ? <span>{t('withdrawal.rxTreatment', { count: w.treatmentDays })}{w.lastDose ? ` · ${t('withdrawal.rxLastDose', { date: d(w.lastDose) })}` : ''}</span> : null}
      {none && <span> · {t('withdrawal.rxNone')}</span>}
      {w.milkDays > 0 && w.milkUntil && <span> · {t('withdrawal.rxMilk', { count: w.milkDays, date: d(w.milkUntil) })}</span>}
      {w.meatDays > 0 && w.meatUntil && <span> · {t('withdrawal.rxMeat', { count: w.meatDays, date: d(w.meatUntil) })}</span>}
    </div>
  )
}

export default RxLineWithdrawal
