import React from 'react'
import { useTranslation } from 'react-i18next'
import RxLineWithdrawal, { type RxLineWithdrawalData } from './RxLineWithdrawal'

/** One prescription as a medical summary returns it (`/workflow/animals/:id/medical-summary`). */
export interface RxSummaryItem {
  id: string
  medications?: Array<{ name?: string; medication?: string; dosage?: string; frequency?: string }> | null
  withdrawalLines?: Array<RxLineWithdrawalData | null> | null
  instructions?: string | null
  diagnosis?: string | null
  created_at?: string | null
  valid_until?: string | null
  vet_first_name?: string | null
  vet_last_name?: string | null
}

/**
 * The recent prescriptions of one animal, short form, for a hospital's case and inpatient screens (WDR-055): each medicine
 * with its dose, the days and the dates it holds milk / eggs and meat back (the same RxLineWithdrawal every prescription view
 * uses), who prescribed it and when.
 */
export const RxSummaryList: React.FC<{ items: RxSummaryItem[]; limit?: number; formatDateTime: (d: any) => string }> = ({ items, limit = 5, formatDateTime }) => {
  const { t, i18n } = useTranslation()
  if (!items?.length) return null
  const day = (iso: string) => {
    const d = new Date(iso)
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(i18n.language, { day: 'numeric', month: 'short', year: 'numeric' })
  }
  return (
    <ul className="rx-summary">
      {items.slice(0, limit).map(rx => {
        const meds = Array.isArray(rx.medications) ? rx.medications : []
        const vet = [rx.vet_first_name, rx.vet_last_name].filter(Boolean).join(' ')
        return (
          <li key={rx.id} className="rx-summary-item">
            {rx.diagnosis && <div className="rx-summary-title">{rx.diagnosis}</div>}
            {meds.length > 0 ? meds.map((m, j) => (
              <div key={j} className="rx-summary-line">
                <strong>{m.name || m.medication || t('prescriptions.single')}</strong>
                {(m.dosage || m.frequency) && <span> · {[m.dosage, m.frequency].filter(Boolean).join(' · ')}</span>}
                <RxLineWithdrawal w={rx.withdrawalLines?.[j]} />
              </div>
            )) : !rx.diagnosis && <div className="rx-summary-title">{rx.instructions || t('prescriptions.single')}</div>}
            <div className="rx-summary-meta">
              {t('groupPrescriptions.byVet', { name: vet ? `Dr. ${vet}` : t('groupPrescriptions.aVet') })}
              {rx.created_at ? ` · ${formatDateTime(rx.created_at)}` : ''}
              {rx.valid_until ? ` · ${t('groupPrescriptions.validUntil', { date: day(rx.valid_until) })}` : ''}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

export default RxSummaryList
