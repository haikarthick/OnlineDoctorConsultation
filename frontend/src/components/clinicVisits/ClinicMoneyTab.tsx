import React, { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { downloadCsv } from '../../utils/downloadCsv'
import { businessToday } from '../../utils/businessDate'
import { useSettings } from '../../context/SettingsContext'
import { EditFieldsSheet } from '../mobile/RowActions'
import ReceiptForm, { type ReceiptFor } from './ReceiptForm'
import ReceiptView from './ReceiptView'
import type { Receipt, VisitRow } from './visitTypes'
import { useFarmOutbox } from '../../hooks/useFarmOutbox'
import { FarmOutboxBanner } from '../farmRecords/FarmOutboxBanner'
import ClinicRoundBar, { type OpenRound } from './ClinicRoundBar'
import '../clinicDesk/clinicDesk.css'
import './clinicVisits.css'

interface Day { date: string; visits: VisitRow[]; summary: { visits: number; billed: number; tax: number; stillDue: number; oldDuesPaid: number; taken: number; waiting: number; noShows: number; newFamilies: number; controlledUsed?: number; low?: number; expiringSoon?: number; modes: Array<{ mode: string; amount: number }> } }
interface Due { ownerId: string; ownerName?: string; phone?: string; due: number; visits: number; since: string; remindedAt?: string | null; oldest: { id: string; receiptNo: number } }
interface Props { hospitalId: string; registered: boolean; clinical: boolean; subject: ReceiptFor | null; onSubjectDone: () => void; /** joined a network: read and collect old dues only (VPR-115) */ historyOnly?: boolean }
const SHOWN = 20
const WEEK = 7 * 86400000

/** The clinic's receipts of a day, who still owes, and the file for the accountant (VPR-060, 066, 107, 108). */
const ClinicMoneyTab: React.FC<Props> = ({ hospitalId, registered, clinical, subject, onSubjectDone, historyOnly = false }) => {
  const { t } = useTranslation()
  const { formatDate, formatCurrency } = useSettings()
  const [view, setView] = useState<'day' | 'dues'>('day')
  const [date, setDate] = useState(businessToday())
  const [day, setDay] = useState<Day | null>(null)
  const [dues, setDues] = useState<Due[] | null>(null)
  const [all, setAll] = useState(false)
  const [adding, setAdding] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [open, setOpen] = useState<Receipt | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      if (view === 'day') setDay((await apiService.getClinicDay(hospitalId, date)).data)
      else setDues((await apiService.getClinicDues(hospitalId)).data || [])
      setError('')
    } catch (err) { setError(userMessage(err, 'clinicDesk.loadFailed')) }
  }, [hospitalId, view, date])
  useEffect(() => { load() }, [load])
  // VPR-139: receipts written here without signal wait on this phone and go by themselves when it is back
  const [note, setNote] = useState('')
  const [round, setRound] = useState<OpenRound | null>(null)
  const [roundsVersion, setRoundsVersion] = useState(0)
  const outbox = useFarmOutbox(() => { setNote(t('farmRecords.outbox.sent')); load() })
  const mine = outbox.items.filter(i => i.kind === 'clinicVisit' && (i.payload as { hospitalId?: string }).hospitalId === hospitalId)

  const show = async (id: string) => {
    try { setOpen((await apiService.getClinicReceipt(hospitalId, id)).data) } catch (err) { setError(userMessage(err, 'clinicDesk.loadFailed')) }
  }
  const remind = async (d: Due) => {
    setBusy(d.ownerId); setError('')
    try { await apiService.remindClinicDue(hospitalId, d.ownerId); await load() } catch (err) { setError(userMessage(err, 'clinicDesk.actionFailed')) } finally { setBusy('') }
  }
  const download = async (from: string, to: string) => {
    const rows = (await apiService.exportClinicReceipts(hospitalId, from, to)).data || []
    const cols: Array<[string, string]> = [['receiptNo', t('clinicVisits.receipt')], ['visitDate', t('clinicVisits.date')], ['ownerName', t('hospitalWorkflow.owner')], ['animalName', t('clinicVisits.whichAnimal')], ['items', t('clinicVisits.item')],
      ['subtotal', t('clinicVisits.subtotal')], ['discount', t('clinicVisits.discount')], ['tax', t('clinicVisits.taxInside')], ['total', t('clinicVisits.total')], ['paid', t('clinicVisits.paid')], ['due', t('clinicVisits.due')], ['cancelledAt', t('clinicVisits.cancelled')]]
    downloadCsv(`receipts-${from}-${to}.csv`, cols.map(c => c[1]), rows.map((r: any) => cols.map(c => r[c[0]])))
  }

  const s = day?.summary
  const visits = day?.visits || []
  return (
    <div>
      <div className="cv-bar">
        <div className="cd-days" role="group">
          {(['day', 'dues'] as const).map(v => <button key={v} type="button" aria-pressed={view === v} className={`cd-day${view === v ? ' is-active' : ''}`} onClick={() => { setView(v); setAll(false) }}>{t(`clinicVisits.views.${v}`)}</button>)}
        </div>
        {view === 'day' && <input type="date" className="cv-date" aria-label={t('clinicVisits.date')} value={date} max={businessToday()} onChange={e => { if (e.target.value) { setDate(e.target.value); setAll(false) } }} />}
        <span className="cv-grow" />
        <button type="button" className="cd-action" onClick={() => setExporting(true)}>{t('clinicVisits.export')}</button>
        {!historyOnly && <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>+ {t('clinicVisits.newReceipt')}</button>}
      </div>
      {historyOnly && <p className="cd-note">{t('clinicVisits.nowBranch')}</p>}
      {error && <p className="cd-note is-error" role="alert">{error}</p>}
      {note && <p className="cd-note" role="status">{note}</p>}
      {!historyOnly && <ClinicRoundBar hospitalId={hospitalId} version={roundsVersion} onOpenRound={setRound} />}
      <FarmOutboxBanner items={mine} waiting={mine.filter(i => !i.error).length} onSendNow={() => { void outbox.flush() }} onDiscard={outbox.discard} onRetry={outbox.retry} />

      {view === 'day' && s && (
        <>
          <dl className="cv-sums">
            <div className="cv-sum"><dt>{t('clinicVisits.receipts')}</dt><dd>{s.visits}</dd></div>
            <div className="cv-sum"><dt>{t('clinicVisits.billed')}</dt><dd>{formatCurrency(s.billed)}</dd></div>
            <div className="cv-sum"><dt>{t('clinicVisits.taken')}</dt><dd>{formatCurrency(s.taken)}</dd></div>
            {s.modes.map(m => <div key={m.mode} className="cv-sum"><dt>{t(`clinicVisits.modes.${m.mode}`)}</dt><dd>{formatCurrency(m.amount)}</dd></div>)}
            {s.oldDuesPaid > 0 && <div className="cv-sum"><dt>{t('clinicVisits.oldDuesPaid')}</dt><dd>{formatCurrency(s.oldDuesPaid)}</dd></div>}
            <div className="cv-sum"><dt>{t('clinicVisits.due')}</dt><dd>{formatCurrency(s.stillDue)}</dd></div>
            {s.newFamilies > 0 && <div className="cv-sum"><dt>{t('clinicVisits.newFamilies')}</dt><dd>{s.newFamilies}</dd></div>}
            {s.noShows > 0 && <div className="cv-sum"><dt>{t('clinicVisits.noShows')}</dt><dd>{s.noShows}</dd></div>}
            {s.tax > 0 && <div className="cv-sum"><dt>{t('clinicVisits.taxInside')}</dt><dd>{formatCurrency(s.tax)}</dd></div>}
            {!!s.controlledUsed && <div className="cv-sum"><dt>{t('clinicPapers.registerTab')}</dt><dd>{s.controlledUsed}</dd></div>}
            {!!s.low && <div className="cv-sum"><dt>{t('clinicStock.filters.low')}</dt><dd>{s.low}</dd></div>}
            {!!s.expiringSoon && <div className="cv-sum"><dt>{t('clinicStock.filters.soon')}</dt><dd>{s.expiringSoon}</dd></div>}
          </dl>
          <section className="cd-panel">
            {visits.length === 0 ? <p className="cd-note">{t('clinicVisits.noneToday')}</p> : (
              <ul className="cd-list">
                {(all ? visits : visits.slice(0, SHOWN)).map(v => (
                  <li key={v.id} className="cd-row">
                    <button type="button" className="cv-open" onClick={() => show(v.id)}>
                      <strong>{v.animalName || v.ownerName}</strong>{v.animalName && v.ownerName ? ` · ${v.ownerName}` : ''}
                      <span className="cd-line">{t('clinicVisits.receiptNo', { no: v.receiptNo })}</span>
                    </button>
                    <span className="cv-money">{formatCurrency(v.total)}
                      {v.cancelledAt ? <span className="cv-due">{t('clinicVisits.cancelled')}</span> : v.due > 0 ? <span className="cv-due">{t('clinicVisits.due')} {formatCurrency(v.due)}</span> : <span className="cv-paid">{t('clinicVisits.paidFull')}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {!all && visits.length > SHOWN && <button type="button" className="cd-more" onClick={() => setAll(true)}>{t('clinicDesk.showAll', { count: visits.length })}</button>}
          </section>
        </>
      )}

      {view === 'dues' && dues && (
        <section className="cd-panel">
          {dues.length === 0 ? <p className="cd-note">{t('clinicVisits.noDues')}</p> : (
            <ul className="cd-list">
              {(all ? dues : dues.slice(0, SHOWN)).map(d => (
                <li key={d.ownerId} className="cd-row">
                  <button type="button" className="cv-open" onClick={() => show(d.oldest.id)}>
                    <strong>{d.ownerName}</strong>{d.phone ? ` · ${d.phone}` : ''}
                    <span className="cd-line">{t('clinicVisits.dueSince', { date: formatDate(d.since), count: d.visits })}</span>
                    {d.remindedAt && <span className="cd-line">{t('clinicDesk.reminded', { date: formatDate(d.remindedAt) })}</span>}
                  </button>
                  <span className="cv-money">{formatCurrency(d.due)}</span>
                  {clinical && !(d.remindedAt && Date.now() - new Date(d.remindedAt).getTime() < WEEK) && (
                    <button type="button" className="cd-action" disabled={!!busy} onClick={() => remind(d)}>{busy === d.ownerId ? '⏳' : t('clinicDesk.remind')}</button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {!all && dues.length > SHOWN && <button type="button" className="cd-more" onClick={() => setAll(true)}>{t('clinicDesk.showAll', { count: dues.length })}</button>}
        </section>
      )}

      {!historyOnly && (adding || subject) && (
        <ReceiptForm hospitalId={hospitalId} registered={registered} subject={subject} onClose={() => { setAdding(false); onSubjectDone() }}
          round={round}
          onSaved={r => { setAdding(false); onSubjectDone(); setOpen(r); load(); setRoundsVersion(n => n + 1) }}
          onQueued={() => { setAdding(false); onSubjectDone(); setNote(t('farmRecords.outbox.queued')) }} />
      )}
      {open && <ReceiptView receipt={open} onClose={() => setOpen(null)} onChanged={r => { setOpen(r); load() }} />}
      <EditFieldsSheet open={exporting} title={t('clinicVisits.export')} onClose={() => setExporting(false)} onSave={v => download(v.from, v.to)}
        fields={[{ key: 'from', label: t('clinicVisits.from'), type: 'date', required: true }, { key: 'to', label: t('clinicVisits.to'), type: 'date', required: true }]}
        initial={{ from: `${businessToday().slice(0, 8)}01`, to: businessToday() }} />
    </div>
  )
}

export default ClinicMoneyTab
