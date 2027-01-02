import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { useSettings } from '../../context/SettingsContext'
import ReceiptView from './ReceiptView'
import type { Receipt, VisitRow } from './visitTypes'
import '../clinicDesk/clinicDesk.css'
import './clinicVisits.css'

const SHOWN = 5

/** What the family paid at clinics for this animal, or for all of them on the home page (VPR-069, VPR-180). Only the family's own receipts are ever returned, so a vet looking at the animal sees nothing here. */
const MyClinicReceipts: React.FC<{ animalId?: string }> = ({ animalId }) => {
  const { t } = useTranslation()
  const { formatDate, formatCurrency } = useSettings()
  const [rows, setRows] = useState<VisitRow[]>([])
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState<Receipt | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    setRows([]); setError(''); setAll(false)
    apiService.getMyClinicReceipts(animalId).then((r: any) => { if (live) setRows(r.data || []) }).catch((err: unknown) => { if (live) setError(userMessage(err, 'clinicDesk.loadFailed')) })
    return () => { live = false }
  }, [animalId])

  const show = async (id: string) => {
    try { setOpen((await apiService.getMyClinicReceipt(id)).data) } catch (err) { setError(userMessage(err, 'clinicDesk.loadFailed')) }
  }
  if (!rows.length && !error) return null
  return (
    <section className="cd-panel" aria-label={t('clinicVisits.mine')}>
      <h3 className="cd-title">{t('clinicVisits.mine')}</h3>
      {error && <p className="cd-note is-error" role="alert">{error}</p>}
      <ul className="cd-list">
        {(all ? rows : rows.slice(0, SHOWN)).map(v => (
          <li key={v.id} className="cd-row">
            <button type="button" className="cv-open" onClick={() => show(v.id)}>
              <strong>{v.clinicName}</strong>
              <span className="cd-line">{!animalId && v.animalName ? `${v.animalName} · ` : ''}{formatDate(v.visitDate)} · {t('clinicVisits.receiptNo', { no: v.receiptNo })}</span>
            </button>
            <span className="cv-money">{formatCurrency(v.total)}{v.due > 0 ? <span className="cv-due">{t('clinicVisits.due')} {formatCurrency(v.due)}</span> : <span className="cv-paid">{t('clinicVisits.paidFull')}</span>}</span>
          </li>
        ))}
      </ul>
      {!all && rows.length > SHOWN && <button type="button" className="cd-more" onClick={() => setAll(true)}>{t('clinicDesk.showAll', { count: rows.length })}</button>}
      {open && <ReceiptView receipt={open} onClose={() => setOpen(null)} />}
    </section>
  )
}

export default MyClinicReceipts
