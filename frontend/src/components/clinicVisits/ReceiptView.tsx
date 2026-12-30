import React, { useState } from 'react'
import { formatEarTag } from '../../utils/animalTag'
import FamilyQr from './FamilyQr'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { useSettings } from '../../context/SettingsContext'
import { RxLineWithdrawal } from '../prescription/RxLineWithdrawal'
import { EditFieldsSheet, type SheetField } from '../mobile/RowActions'
import { PAY_MODES, type Receipt } from './visitTypes'
import './clinicVisits.css'
import { dosePicture } from '../../utils/dosePicture'

const SLOT_ICON = { morning: '☀️', noon: '🌤️', night: '🌙' } as const
/** Three pictures of the day with how much to give at each; nothing when the vet's words cannot be read for sure (VPR-075). */
const DoseRow: React.FC<{ frequency?: string; dosage?: string }> = ({ frequency, dosage }) => {
  const { t } = useTranslation()
  const p = dosePicture(frequency, dosage)
  if (!p) return null
  const how = (n: number) => (n === 0 ? '-' : p.amount && p.unit ? t(`clinicVisits.dose.${p.unit}`, { count: Math.round(n * p.amount * 100) / 100 }) : String(n))
  return (
    <span className="cv-dose" role="img" aria-label={(['morning', 'noon', 'night'] as const).map(k => `${t(`clinicVisits.dose.${k}`)}: ${how(p.slots[k])}`).join(', ')}>
      {(['morning', 'noon', 'night'] as const).map(k => <span key={k} className={`cv-dose-slot${p.slots[k] ? '' : ' is-none'}`} aria-hidden="true"><span className="cv-dose-icon">{SLOT_ICON[k]}</span>{how(p.slots[k])}</span>)}
    </span>
  )
}


interface Props {
  receipt: Receipt
  onClose: () => void
  /** Given only at the clinic's desk: a family reads its receipt and changes nothing. */
  onChanged?: (r: Receipt) => void
}

/** One clinic receipt: read, printed or saved as PDF, sent on WhatsApp by the person's own phone; at the desk also paid, corrected or cancelled. */
const ReceiptView: React.FC<Props> = ({ receipt: r, onClose, onChanged }) => {
  const { t } = useTranslation()
  const { formatDate, formatCurrency } = useSettings()
  const [sheet, setSheet] = useState<'' | 'pay' | 'fix' | 'cancel'>('')
  const l = r.letterhead || {}
  const modes = PAY_MODES.map(m => ({ value: m, label: t(`clinicVisits.modes.${m}`) }))
  const save = async (call: Promise<any>) => { const res = await call; onChanged?.(res.data) }
  const text = [
    `${l.name || ''} - ${t('clinicVisits.receiptNo', { no: r.receiptNo })}, ${formatDate(r.visitDate)}`,
    r.animalName || '',
    ...r.lines.map(x => `${x.description}: ${formatCurrency(x.amount)}`),
    `${t('clinicVisits.total')}: ${formatCurrency(r.total)}`,
    r.due > 0 ? `${t('clinicVisits.due')}: ${formatCurrency(r.due)}` : t('clinicVisits.paidFull'),
    ...r.medicines.flatMap(m => (m.withdrawal?.applies ? [
      // HP-045: a "not for milking or laying animals" line has no end date (audit 2026-12-31: never a 9999 date in the shared text)
      m.withdrawal.milkOpen !== undefined
        ? (m.withdrawal.milkClearedOn && m.withdrawal.milkUntil ? t('clinicVisits.milkUntil', { name: m.name, date: formatDate(m.withdrawal.milkUntil) }) : t('clinicVisits.milkHeldOpen', { name: m.name }))
        : m.withdrawal.milkUntil ? t('clinicVisits.milkUntil', { name: m.name, date: formatDate(m.withdrawal.milkUntil) }) : '',
      m.withdrawal.meatUntil ? t('clinicVisits.meatUntil', { name: m.name, date: formatDate(m.withdrawal.meatUntil) }) : '',
    ] : [])),
    r.nextVisitDate ? t('clinicVisits.nextVisitOn', { date: formatDate(r.nextVisitDate) }) : '',
  ].filter(Boolean).join('\n')

  const amount: SheetField = { key: 'amount', label: t('clinicVisits.amount'), type: 'number', required: true }
  const mode: SheetField = { key: 'mode', label: t('clinicVisits.paidBy'), type: 'select', options: modes, required: true }
  const reason: SheetField = { key: 'reason', label: t('clinicVisits.why'), type: 'text', required: true }

  return createPortal(
    <div id="clinic-receipt-root" className="cv-print" role="dialog" aria-modal="true" aria-label={t('clinicVisits.receiptNo', { no: r.receiptNo })}>
      <div className="cv-print-bar">
        <button type="button" className="btn btn-primary" onClick={() => window.print()}>{t('clinicVisits.print')}</button>
        <a className="btn btn-secondary" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer">{t('clinicVisits.whatsapp')}</a>
        <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.close')}</button>
      </div>
      <article className="cv-page">
        <header className="cv-letter">
          {l.logoUrl && <img src={l.logoUrl} alt="" />}
          <div>
            <h1>{l.name}</h1>
            {l.address && <p>{l.address}</p>}
            <p>{[l.phone, l.email].filter(Boolean).join(' · ')}</p>
            {l.registrationNumber && <p>{t('certificatePrint.regNo')}: {l.registrationNumber}</p>}
            {r.gstin && <p>GSTIN: {r.gstin}</p>}
          </div>
        </header>
        {r.cancelledAt && <p className="cv-void">{t('clinicVisits.cancelledNote', { reason: r.cancelReason || '' })}</p>}
        <div className="cv-meta">
          <p className="cv-strong">{t('clinicVisits.receiptNo', { no: r.receiptNo })} · {formatDate(r.visitDate)}</p>
          <p>{r.ownerName}{r.familyNumber ? ` · ${t('clinicVisits.familyNumber')}: ${r.familyNumber}` : ''}</p>
          <p>{r.animalName}{r.earTagId || r.animalUniqueId ? ` (${r.earTagId ? formatEarTag(r.earTagId) : r.animalUniqueId})` : ''}</p>
          {r.broughtByName && <p>{t('clinicVisits.broughtBy')}: {[r.broughtByName, r.broughtByRelation, r.broughtByPhone].filter(Boolean).join(', ')}</p>}
        </div>
        <table>
          <thead><tr><th>{t('clinicVisits.item')}</th><th className="cv-num">{t('clinicVisits.quantity')}</th><th className="cv-num">{t('clinicVisits.amount')}</th></tr></thead>
          <tbody>
            {r.lines.map((x, i) => (
              <tr key={i}><td>{x.description}{x.taxRate > 0 ? ` (GST ${x.taxRate}%)` : ''}</td><td className="cv-num">{x.quantity}</td><td className="cv-num">{formatCurrency(x.amount)}</td></tr>
            ))}
            {r.discount > 0 && <tr><td colSpan={2}>{t('clinicVisits.discount')}</td><td className="cv-num">-{formatCurrency(r.discount)}</td></tr>}
            <tr className="cv-strong"><td colSpan={2}>{t('clinicVisits.total')}</td><td className="cv-num">{formatCurrency(r.total)}</td></tr>
            {r.tax > 0 && <tr><td colSpan={2}>{t('clinicVisits.taxInside')}</td><td className="cv-num">{formatCurrency(r.tax)}</td></tr>}
            <tr><td colSpan={2}>{t('clinicVisits.paid')}</td><td className="cv-num">{formatCurrency(r.paid)}</td></tr>
            {!r.cancelledAt && <tr className="cv-strong"><td colSpan={2}>{r.due > 0 ? t('clinicVisits.due') : t('clinicVisits.paidFull')}</td><td className="cv-num">{r.due > 0 ? formatCurrency(r.due) : ''}</td></tr>}
          </tbody>
        </table>
        {r.payments.length > 0 && (
          <ul className="cd-list">
            {r.payments.map((p, i) => (
              <li key={i}>{formatDate(p.recordedAt)}: {formatCurrency(p.amount)}, {t(`clinicVisits.modes.${p.mode}`)}{p.kind === 'correction' ? ` - ${t('clinicVisits.correction', { name: p.recordedBy || '', reason: p.reason || '' })}` : ''}</li>
            ))}
          </ul>
        )}
        {r.medicines.length > 0 && (
          <>
            <p className="cv-strong">{t('clinicVisits.medicines')}</p>
            <table><tbody>
              {r.medicines.map((m, i) => (
                <tr key={i}><td>
                  <span className="cv-strong">{m.name}</span> {[m.dosage, m.frequency, m.duration, m.route].filter(Boolean).join(', ')}
                  <DoseRow frequency={m.frequency} dosage={m.dosage} />
                  <RxLineWithdrawal w={m.withdrawal} className="cv-hold" />
                </td></tr>
              ))}
            </tbody></table>
          </>
        )}
        {r.nextVisitDate && <p className="cv-strong">{t('clinicVisits.nextVisitOn', { date: formatDate(r.nextVisitDate) })}</p>}
        {(r.vaccinesDue || []).length > 0 && (
          <>
            <p className="cv-strong">{t('clinicVisits.vaccinesDue')}</p>
            <ul className="cd-list">{(r.vaccinesDue || []).map((v, i) => <li key={i}>{t('clinicVisits.vaccineDueLine', { name: v.name, date: formatDate(v.date) })}</li>)}</ul>
          </>
        )}
        {r.notes && <p>{r.notes}</p>}
        {r.familyNumber ? <FamilyQr number={r.familyNumber} /> : r.animalUniqueId ? <FamilyQr number={r.animalUniqueId} kind="animal" /> : null}
        <p>{t('clinicVisits.recordOnly')}</p>
        {onChanged && !r.cancelledAt && (
          <div className="cv-bar cv-actions">
            {r.due > 0 && <button type="button" className="cd-action" onClick={() => setSheet('pay')}>{t('clinicVisits.addPayment')}</button>}
            <button type="button" className="cd-action" onClick={() => setSheet('fix')}>{t('clinicVisits.fixPayment')}</button>
            <button type="button" className="cd-action" onClick={() => setSheet('cancel')}>{t('clinicVisits.cancelReceipt')}</button>
          </div>
        )}
      </article>
      <EditFieldsSheet open={sheet === 'pay'} title={t('clinicVisits.addPayment')} fields={[amount, mode]} initial={{ amount: String(r.due), mode: 'cash' }}
        onSave={v => save(apiService.addClinicPayment(r.hospitalId, r.id, { amount: Number(v.amount), mode: v.mode }))} onClose={() => setSheet('')} />
      <EditFieldsSheet open={sheet === 'fix'} title={t('clinicVisits.fixPayment')} fields={[{ ...amount, hint: t('clinicVisits.fixHint') }, mode, reason]} initial={{ amount: '', mode: 'cash', reason: '' }}
        onSave={v => save(apiService.addClinicPayment(r.hospitalId, r.id, { amount: Number(v.amount), mode: v.mode, kind: 'correction', reason: v.reason }))} onClose={() => setSheet('')} />
      <EditFieldsSheet open={sheet === 'cancel'} title={t('clinicVisits.cancelReceipt')} fields={[{ ...reason, hint: t('clinicVisits.cancelHint') }]} initial={{ reason: '' }}
        onSave={v => save(apiService.cancelClinicReceipt(r.hospitalId, r.id, v.reason))} onClose={() => setSheet('')} />
    </div>,
    document.body,
  )
}

export default ReceiptView
