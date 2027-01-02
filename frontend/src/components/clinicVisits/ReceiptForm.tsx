import React, { useEffect, useRef, useState } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { vetHospitalApi } from '../../services/api/vetHospitalApi'
import { userMessage } from '../../utils/userMessage'
import { useSettings } from '../../context/SettingsContext'
import { BottomSheet } from '../mobile/BottomSheet'
import AnimalSearchPicker from '../AnimalSearchPicker'
import type { HospitalService } from '../../types'
import { PAY_MODES, TAX_RATES, draftTotal, shelfLabel, type DraftLine, type Receipt } from './visitTypes'
import type { StockItem } from '../clinicStock/stockTypes'
import { newOutboxId } from '../../utils/farmOutbox'
import { businessToday } from '../../utils/businessDate'
import type { OpenRound } from './ClinicRoundBar'
import { useFarmOutbox } from '../../hooks/useFarmOutbox'
import './clinicVisits.css'

export interface ReceiptFor { id: string; name?: string; species?: string; breed?: string; owner_first_name?: string; owner_last_name?: string; owner_phone?: string; queueEntryId?: string; bookingId?: string }
interface Props { hospitalId: string; registered: boolean; subject: ReceiptFor | null; onClose: () => void; onSaved: (r: Receipt) => void; /** Kept on the phone to send when there is signal (VPR-139). */ onQueued?: () => void; /** The open village round or camp (VPR-138). */ round?: OpenRound | null }

const emptyLine = (): DraftLine => ({ kind: 'service', description: '', quantity: '1', unitPrice: '', taxRate: '0' })

/** A new receipt at the clinic's desk: tap the services, type the price, say what was paid. Nothing is lost when saving fails - the sheet stays open. */
const ReceiptForm: React.FC<Props> = ({ hospitalId, registered, subject, onClose, onSaved, onQueued, round }) => {
  const { t } = useTranslation()
  const { formatCurrency } = useSettings()
  const [animal, setAnimal] = useState<ReceiptFor | null>(subject)
  const [services, setServices] = useState<HospitalService[]>([])
  const [shelf, setShelf] = useState<StockItem[]>([])
  const [prescribed, setPrescribed] = useState<StockItem[]>([])
  const [lines, setLines] = useState<DraftLine[]>(() => (round && round.visitCharge > 0
    ? [{ ...emptyLine(), description: t('clinicVisits.round.visitCharge'), unitPrice: String(round.visitCharge) }]
    : [emptyLine()]))
  // VPR-139: the day this receipt was written, kept if it waits on the phone overnight
  const writtenOn = useRef(businessToday())
  const [discount, setDiscount] = useState('')
  const [paid, setPaid] = useState<string | null>(null)
  const [mode, setMode] = useState<string>('cash')
  const [nextVisitDate, setNextVisitDate] = useState('')
  const [notes, setNotes] = useState('')
  const [by, setBy] = useState({ name: '', phone: '', relation: '', remind: false })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // VPR-139: one key for this receipt, sent with every try, so a retry after lost signal never makes a second receipt
  const attemptKey = useRef(newOutboxId())
  const [offline, setOffline] = useState(false)
  const outbox = useFarmOutbox()
  const { total } = draftTotal(lines, discount)
  // paid in full unless the desk says otherwise
  const paidNow = paid ?? (Number.isFinite(total) && total > 0 ? String(total) : '')

  // the clinic's own price list only saves typing; without it every line can still be typed
  useEffect(() => { vetHospitalApi.listServices(hospitalId).then(s => setServices((s || []).filter(x => x.isAvailable !== false))).catch(() => setServices([])) }, [hospitalId])
  // the shelf only saves typing too: a clinic on Free, or with nothing on the shelf, types the line as before
  useEffect(() => { apiService.getClinicStock(hospitalId).then(r => setShelf(r.data?.canChange ? (r.data.items || []).filter((i: StockItem) => i.left > 0) : [])).catch(() => setShelf([])) }, [hospitalId])
  useEffect(() => {
    if (!animal?.id || !shelf.length) { setPrescribed([]); return }
    apiService.getClinicStockForAnimal(hospitalId, animal.id).then(r => setPrescribed(r.data || [])).catch(() => setPrescribed([]))
  }, [hospitalId, animal?.id, shelf.length])

  const set = (i: number, patch: Partial<DraftLine>) => setLines(p => p.map((l, k) => (k === i ? { ...l, ...patch } : l)))
  const fromShelf = (it: StockItem): DraftLine => ({ kind: 'medicine', description: shelfLabel(it), quantity: '1', unitPrice: it.price ? String(it.price) : '', taxRate: String(it.taxRate || 0), itemId: it.id })
  const describe = (i: number, text: string) => {
    const it = shelf.find(s => shelfLabel(s).toLowerCase() === text.trim().toLowerCase())
    set(i, it ? { ...fromShelf(it), quantity: lines[i].quantity || '1' } : { description: text, itemId: undefined })
  }
  const addShelf = (it: StockItem) => setLines(p => (p.length === 1 && !p[0].description.trim() ? [fromShelf(it)] : [...p, fromShelf(it)]))
  const addService = (s: HospitalService) => setLines(p => {
    const line: DraftLine = { ...emptyLine(), description: s.serviceName, unitPrice: s.priceMin ? String(Number(s.priceMin)) : '' }
    return p.length === 1 && !p[0].description.trim() ? [line] : [...p, line]
  })

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!animal) { setError(t('serverMessages.DESK_VISIT_WHO')); return }
    if (!lines.some(l => l.description.trim())) { setError(t('serverMessages.DESK_VISIT_EMPTY')); return }
    setBusy(true); setError(''); setOffline(false)
    try {
      const res = await apiService.createClinicReceipt(hospitalId, body(), attemptKey.current)
      onSaved(res.data)
    } catch (err: any) {
      setError(userMessage(err, 'clinicDesk.actionFailed'))
      setOffline(!err?.response)
    }
    finally { setBusy(false) }
  }
  const body = () => ({
    animalId: animal!.id, queueEntryId: animal!.queueEntryId, bookingId: animal!.bookingId,
    lines: lines.filter(l => l.description.trim()).map(l => ({ ...l, quantity: l.quantity || 1, unitPrice: l.unitPrice || 0 })),
    discount: discount || 0, payment: { amount: paidNow || 0, mode }, nextVisitDate: nextVisitDate || undefined, notes, broughtBy: by,
    visitDate: writtenOn.current, ...(round ? { roundId: round.id } : {}),
  })
  const saveForLater = () => {
    if (!animal) return
    outbox.add({ id: attemptKey.current, kind: 'clinicVisit', payload: { hospitalId, body: body() }, label: `${animal.name} - ${t('clinicVisits.newReceipt')}` })
    onQueued?.()
  }

  return (
    <BottomSheet open title={t('clinicVisits.newReceipt')} onClose={busy ? () => {} : onClose}>
      <form className="record-sheet" onSubmit={submit} noValidate>
        {round && <p className="cd-note" role="status">{t(round.kind === 'camp' ? 'clinicVisits.round.onCamp' : 'clinicVisits.round.onRound', { village: round.village })} {t('clinicVisits.round.flockHint')}</p>}
        <AnimalSearchPicker onSelect={setAnimal} selectedAnimal={animal} label={t('clinicVisits.whichAnimal')} hospitalId={hospitalId} />
        {services.length > 0 && (
          <div className="cv-chips">
            {services.slice(0, 12).map(s => <button key={s.id} type="button" className="cv-chip" onClick={() => addService(s)}>+ {s.serviceName}</button>)}
          </div>
        )}
        {prescribed.length > 0 && (
          <div className="cv-chips" role="group" aria-label={t('clinicStock.prescribedToday')}>
            {prescribed.filter(it => !lines.some(l => l.itemId === it.id)).map(it => <button key={it.id} type="button" className="cv-chip" onClick={() => addShelf(it)}>+ {shelfLabel(it)}</button>)}
          </div>
        )}
        {shelf.length > 0 && <datalist id="cv-shelf">{shelf.map(it => <option key={it.id} value={shelfLabel(it)} />)}</datalist>}
        {lines.map((l, i) => (
          <div key={i} className="cv-line">
            <div className="record-sheet-field">
              <label htmlFor={`cv-d${i}`}>{t('clinicVisits.item')} {i + 1}</label>
              <input id={`cv-d${i}`} value={l.description} maxLength={200} placeholder={t('clinicVisits.itemExample')} list={shelf.length ? 'cv-shelf' : undefined} onChange={e => describe(i, e.target.value)} />
              {l.itemId && (() => { const it = shelf.find(s => s.id === l.itemId); return it ? <small className="record-sheet-hint">{t('clinicStock.fromShelf')}: {t('clinicStock.leftOnShelf', { count: it.left, unit: t(`clinicStock.units.${it.unit}`) })}</small> : null })()}
            </div>
            <div className="cv-pair">
              <div className="record-sheet-field"><label htmlFor={`cv-q${i}`}>{t('clinicVisits.quantity')}</label><input id={`cv-q${i}`} type="number" inputMode="decimal" min="0" step="any" value={l.quantity} onChange={e => set(i, { quantity: e.target.value })} /></div>
              <div className="record-sheet-field"><label htmlFor={`cv-p${i}`}>{t('clinicVisits.price')}</label><input id={`cv-p${i}`} type="number" inputMode="decimal" min="0" step="any" value={l.unitPrice} onChange={e => set(i, { unitPrice: e.target.value })} /></div>
              <div className="record-sheet-field"><label htmlFor={`cv-k${i}`}>{t('common.type')}</label>
                <select id={`cv-k${i}`} value={l.kind} onChange={e => set(i, { kind: e.target.value as DraftLine['kind'], taxRate: '0' })}>
                  {(['service', 'medicine', 'other'] as const).map(k => <option key={k} value={k}>{t(`clinicVisits.kinds.${k}`)}</option>)}
                </select>
              </div>
            </div>
            {registered && l.kind !== 'service' && (
              <div className="record-sheet-field"><label htmlFor={`cv-t${i}`}>{t('clinicVisits.taxRate')}</label>
                <select id={`cv-t${i}`} value={l.taxRate} onChange={e => set(i, { taxRate: e.target.value })}>{TAX_RATES.map(r => <option key={r} value={r}>{r}%</option>)}</select>
              </div>
            )}
            {lines.length > 1 && <button type="button" className="cd-more" onClick={() => setLines(p => p.filter((_, k) => k !== i))}>{t('clinicVisits.removeLine')}</button>}
          </div>
        ))}
        <button type="button" className="cd-more" onClick={() => setLines(p => [...p, emptyLine()])}>+ {t('clinicVisits.addLine')}</button>
        <div className="record-sheet-field"><label htmlFor="cv-disc">{t('clinicVisits.discount')}</label><input id="cv-disc" type="number" inputMode="decimal" min="0" step="any" value={discount} onChange={e => setDiscount(e.target.value)} /></div>
        <p className="cv-total" aria-live="polite">{t('clinicVisits.total')}: {Number.isFinite(total) ? formatCurrency(total) : '-'}</p>
        <div className="record-sheet-field"><label htmlFor="cv-paid">{t('clinicVisits.paidNow')}</label><input id="cv-paid" type="number" inputMode="decimal" min="0" step="any" value={paidNow} onChange={e => setPaid(e.target.value)} /><small className="record-sheet-hint">{t('clinicVisits.paidHint')}</small></div>
        <div className="cv-chips" role="group" aria-label={t('clinicVisits.paidBy')}>
          {PAY_MODES.map(m => <button key={m} type="button" aria-pressed={mode === m} className={`cv-chip${mode === m ? ' is-on' : ''}`} onClick={() => setMode(m)}>{t(`clinicVisits.modes.${m}`)}</button>)}
        </div>
        <div className="record-sheet-field"><label htmlFor="cv-next">{t('clinicVisits.nextVisit')}</label><input id="cv-next" type="date" value={nextVisitDate} onChange={e => setNextVisitDate(e.target.value)} /></div>
        <details>
          <summary className="cd-more">{t('clinicVisits.more')}</summary>
          <div className="record-sheet">
            <div className="record-sheet-field"><label htmlFor="cv-by">{t('clinicVisits.broughtBy')}</label><input id="cv-by" value={by.name} maxLength={120} onChange={e => setBy(b => ({ ...b, name: e.target.value }))} /></div>
            <div className="record-sheet-field"><label htmlFor="cv-rel">{t('clinicVisits.relation')}</label><input id="cv-rel" value={by.relation} maxLength={60} onChange={e => setBy(b => ({ ...b, relation: e.target.value }))} /></div>
            <div className="record-sheet-field"><label htmlFor="cv-ph">{t('clinicVisits.theirPhone')}</label><input id="cv-ph" type="tel" inputMode="tel" value={by.phone} maxLength={20} onChange={e => setBy(b => ({ ...b, phone: e.target.value }))} /></div>
            {by.phone.trim() && nextVisitDate && (
              <label className="record-sheet-check"><input type="checkbox" checked={by.remind} onChange={e => setBy(b => ({ ...b, remind: e.target.checked }))} /> {t('clinicVisits.remindBroughtBy')}</label>
            )}
            <div className="record-sheet-field"><label htmlFor="cv-notes">{t('clinicVisits.notes')}</label><textarea id="cv-notes" rows={2} maxLength={500} value={notes} onChange={e => setNotes(e.target.value)} /></div>
          </div>
        </details>
        {error && <div className="record-sheet-error" role="alert">{error}</div>}
        {offline && error && (
          <button type="button" className="btn btn-secondary" onClick={saveForLater} {...viewOnlyLock()}>📤 {t('farmRecords.outbox.saveLater')}</button>
        )}
        <div className="record-sheet-buttons">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>{t('recordActions.cancel')}</button>
          <button type="submit" className="btn-primary" disabled={busy} {...viewOnlyLock()}>{busy ? t('recordActions.saving') : t('clinicVisits.save')}</button>
        </div>
      </form>
    </BottomSheet>
  )
}

export default ReceiptForm
