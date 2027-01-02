import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { downloadCsv } from '../../utils/downloadCsv'
import { useSettings } from '../../context/SettingsContext'
import { BottomSheet } from '../mobile/BottomSheet'
import StockItemForm from './StockItemForm'
import { type StockItem, type StockBatch, type StockMove, STOCK_UNITS } from './stockTypes'
import '../clinicDesk/clinicDesk.css'
import '../clinicVisits/clinicVisits.css'
import './clinicStock.css'

type Filter = 'all' | 'low' | 'soon'
const SHOWN = 40
const TAKE_KINDS = ['expire', 'damage', 'return', 'correct'] as const

/** The clinic's medicine shelf (VPR-080..090): find an item, see what is left and until when, add a delivery, take out what is spoilt. */
const StockTab: React.FC<{ hospitalId: string; onOpenPlan: () => void; /** joined a network: the shelf stays to read (VPR-115) */ historyOnly?: boolean }> = ({ hospitalId, onOpenPlan, historyOnly = false }) => {
  const { t } = useTranslation()
  const { formatDate, formatCurrency } = useSettings()
  const [data, setData] = useState<{ canChange: boolean; items: StockItem[] } | null>(null)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState<StockItem | null>(null)
  const [editing, setEditing] = useState<StockItem | 'new' | null>(null)
  const [receiving, setReceiving] = useState<StockItem | null>(null)
  const [taking, setTaking] = useState<{ item: StockItem; batch: StockBatch } | null>(null)
  const [moves, setMoves] = useState<StockMove[] | null>(null)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')

  const load = useCallback(async () => {
    try {
      const d = (await apiService.getClinicStock(hospitalId)).data
      setData(d); setError('')
      setOpen(o => (o ? d.items.find((i: StockItem) => i.id === o.id) || null : null))
    } catch (err) { setError(userMessage(err, 'clinicDesk.loadFailed')) }
  }, [hospitalId])
  useEffect(() => { load() }, [load])

  const items = data?.items || []
  const counts = { low: items.filter(i => i.low).length, soon: items.filter(i => i.soon).length }
  const shown = useMemo(() => {
    const w = q.trim().toLowerCase()
    return items.filter(i => (filter === 'all' || (filter === 'low' ? i.low : i.soon)) && (!w || `${i.name} ${i.genericName || ''} ${i.strength || ''}`.toLowerCase().includes(w)))
  }, [items, q, filter])
  const unit = (u: string) => t(`clinicStock.units.${u}`)

  const act = async (fn: () => Promise<unknown>, done: string) => {
    setNote(''); setError('')
    try { await fn(); setNote(t(done)); await load() } catch (err) { setError(userMessage(err, 'clinicDesk.actionFailed')) }
  }
  const showHistory = async (item: StockItem) => {
    try { setMoves((await apiService.getClinicStockHistory(hospitalId, item.id)).data || []) } catch (err) { setError(userMessage(err, 'clinicDesk.loadFailed')) }
  }
  const download = () => downloadCsv('stock.csv',
    [t('clinicStock.item'), t('clinicStock.strength'), t('clinicStock.left'), t('clinicStock.unit'), t('clinicStock.batch'), t('clinicStock.expiry'), t('clinicStock.price')],
    items.flatMap(i => (i.batches.length ? i.batches : [null]).map(b => [i.name, i.strength, b ? b.quantity : 0, unit(i.unit), b?.batch, b?.expiry ? formatDate(b.expiry) : '', i.price])))

  return (
    <div>
      <p className="cd-help">{t('clinicStock.help')}</p>
      {historyOnly ? <p className="cd-note">{t('clinicVisits.nowBranch')}</p> : data && !data.canChange && (
        <p className="cd-note">{t('clinicStock.planNeeded')} <button type="button" className="cd-more" onClick={onOpenPlan}>{t('clinicStock.openPlan')}</button></p>
      )}
      <div className="cv-bar">
        <input type="search" className="cv-date cs-search" aria-label={t('clinicStock.find')} placeholder={t('clinicStock.find')} value={q} onChange={e => { setQ(e.target.value); setAll(false) }} />
        <div className="cd-days" role="group" aria-label={t('clinicStock.show')}>
          {(['all', 'low', 'soon'] as const).map(f => (
            <button key={f} type="button" aria-pressed={filter === f} className={`cd-day${filter === f ? ' is-active' : ''}`} onClick={() => { setFilter(f); setAll(false) }}>
              {t(`clinicStock.filters.${f}`)}{f !== 'all' && counts[f] > 0 ? ` (${counts[f]})` : ''}
            </button>
          ))}
        </div>
        <span className="cv-grow" />
        {items.length > 0 && <button type="button" className="cd-action" onClick={download}>{t('clinicVisits.export')}</button>}
        {data?.canChange && <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>+ {t('clinicStock.newItem')}</button>}
      </div>
      {error && <p className="cd-note is-error" role="alert">{error}</p>}
      {note && <p className="cd-note" role="status">{note}</p>}
      {data && (
        <section className="cd-panel">
          {shown.length === 0 ? <p className="cd-note">{items.length === 0 ? t('clinicStock.empty') : t('clinicStock.noneFound')}</p> : (
            <ul className="cd-list">
              {(all ? shown : shown.slice(0, SHOWN)).map(i => (
                <li key={i.id} className="cd-row">
                  <button type="button" className="cv-open" onClick={() => setOpen(i)}>
                    <strong>{i.name}</strong>{i.strength ? ` ${i.strength}` : ''}
                    <span className="cd-line">{i.batches[0]?.expiry ? t('clinicStock.firstExpiry', { date: formatDate(i.batches[0].expiry) }) : t(`clinicStock.kinds.${i.kind}`)}</span>
                  </button>
                  <span className="cv-money">{i.left} {unit(i.unit)}
                    {i.low && <span className="cv-due">{t('clinicStock.filters.low')}</span>}
                    {i.soon && <span className="cv-due">{t('clinicStock.filters.soon')}</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {!all && shown.length > SHOWN && <button type="button" className="cd-more" onClick={() => setAll(true)}>{t('clinicDesk.showAll', { count: shown.length })}</button>}
        </section>
      )}

      <BottomSheet open={!!open} title={open ? `${open.name}${open.strength ? ` ${open.strength}` : ''}` : ''} onClose={() => { setOpen(null); setMoves(null) }}>
        {open && (
          <div className="record-sheet">
            <p className="cs-big">{t('clinicStock.canUse', { count: open.left, unit: unit(open.unit) })}</p>
            <p className="cd-line">{[t(`clinicStock.kinds.${open.kind}`), open.price ? formatCurrency(open.price) : '', open.controlled ? t('clinicStock.controlled') : '',
              open.milkDays != null ? t('clinicStock.milkDays', { count: open.milkDays }) : '', open.meatDays != null ? t('clinicStock.meatDays', { count: open.meatDays }) : ''].filter(Boolean).join(' · ')}</p>
            {data?.canChange && (
              <div className="cv-chips">
                <button type="button" className="btn btn-primary" onClick={() => setReceiving(open)}>+ {t('clinicStock.receive')}</button>
                <button type="button" className="cd-action" onClick={() => setEditing(open)}>{t('clinicStock.change')}</button>
                {open.left === 0 && open.batches.length === 0 && <button type="button" className="cd-action" onClick={() => act(() => apiService.removeClinicStockItem(hospitalId, open.id), 'clinicStock.removed').then(() => setOpen(null))} {...viewOnlyLock()}>{t('clinicStock.remove')}</button>}
              </div>
            )}
            {open.batches.length === 0 ? <p className="cd-note">{t('clinicStock.noBatches')}</p> : (
              <ul className="cd-list">
                {open.batches.map(b => (
                  <li key={b.id} className="cd-row">
                    <div className="cd-who">
                      <strong>{b.quantity} {unit(open.unit)}</strong>{b.batch ? ` · ${t('clinicStock.batch')} ${b.batch}` : ''}
                      <span className={`cd-line${b.expired || b.soon ? ' is-late' : ''}`}>
                        {b.expired ? t('clinicStock.expired') : b.expiry ? t('clinicStock.expires', { date: formatDate(b.expiry) }) : t('clinicStock.noExpiry')}
                        {b.discardOn ? ` · ${t('clinicStock.discardOn', { date: formatDate(b.discardOn) })}` : ''}
                      </span>
                    </div>
                    {data?.canChange && (
                      <span className="cs-actions">
                        {open.daysAfterOpening && !b.openedOn && <button type="button" className="cd-action" onClick={() => act(() => apiService.openClinicStockBatch(hospitalId, open.id, b.id), 'clinicStock.openedDone')} {...viewOnlyLock()}>{t('clinicStock.opened')}</button>}
                        <button type="button" className="cd-action" onClick={() => setTaking({ item: open, batch: b })}>{t('clinicStock.takeOut')}</button>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {moves === null ? <button type="button" className="cd-more" onClick={() => showHistory(open)}>{t('clinicStock.history')}</button> : (
              <ul className="cd-list">
                {moves.length === 0 && <li className="cd-note">{t('clinicStock.noHistory')}</li>}
                {moves.map(m => (
                  <li key={m.id} className="cd-row">
                    <div className="cd-who">{t(`clinicStock.moves.${m.kind}`)} {m.change > 0 ? '+' : ''}{m.change} {unit(open.unit)}{m.receiptNo ? ` · ${t('clinicVisits.receiptNo', { no: m.receiptNo })}` : ''}
                      <span className="cd-line">{[formatDate(m.at), m.by, m.batch, m.reason].filter(Boolean).join(' · ')}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </BottomSheet>

      {editing && <StockItemForm hospitalId={hospitalId} item={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); setNote(t('clinicStock.saved')); await load() }} />}
      {receiving && <ReceiveSheet hospitalId={hospitalId} item={receiving} onClose={() => setReceiving(null)} onSaved={async () => { setReceiving(null); setNote(t('clinicStock.saved')); await load() }} />}
      {taking && <TakeOutSheet hospitalId={hospitalId} item={taking.item} batch={taking.batch} onClose={() => setTaking(null)} onSaved={async () => { setTaking(null); setNote(t('clinicStock.saved')); await load() }} />}
    </div>
  )
}

interface SheetProps { hospitalId: string; item: StockItem; onClose: () => void; onSaved: () => void }

/** A delivery: how much (in packs when the item has a pack size), the batch number and the expiry date printed on it. */
const ReceiveSheet: React.FC<SheetProps> = ({ hospitalId, item, onClose, onSaved }) => {
  const { t } = useTranslation()
  const [f, setF] = useState({ quantity: '', inPacks: !!item.unitsPerPack, batch: '', expiry: '', supplier: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try { await apiService.receiveClinicStock(hospitalId, item.id, f); onSaved() } catch (err) { setError(userMessage(err, 'clinicDesk.actionFailed')) } finally { setBusy(false) }
  }
  return (
    <BottomSheet open title={`${t('clinicStock.receive')}: ${item.name}`} onClose={busy ? () => {} : onClose}>
      <form className="record-sheet" onSubmit={submit} noValidate>
        {item.unitsPerPack && (
          <div className="cv-chips" role="group" aria-label={t('clinicStock.countIn')}>
            {[true, false].map(p => <button key={String(p)} type="button" aria-pressed={f.inPacks === p} className={`cv-chip${f.inPacks === p ? ' is-on' : ''}`} onClick={() => setF({ ...f, inPacks: p })}>{p ? item.packName : t(`clinicStock.units.${item.unit}`)}</button>)}
          </div>
        )}
        <div className="record-sheet-field"><label htmlFor="cs-rq">{t('clinicStock.howMany')}</label><input id="cs-rq" type="number" inputMode="decimal" min="0" step="any" value={f.quantity} onChange={e => setF({ ...f, quantity: e.target.value })} />
          {f.inPacks && item.unitsPerPack && f.quantity && <small className="record-sheet-hint">{t('clinicStock.packsMake', { count: Math.round(Number(f.quantity) * item.unitsPerPack * 1000) / 1000, unit: t(`clinicStock.units.${item.unit}`) })}</small>}</div>
        <div className="record-sheet-field"><label htmlFor="cs-rb">{t('clinicStock.batch')}</label><input id="cs-rb" value={f.batch} maxLength={100} onChange={e => setF({ ...f, batch: e.target.value })} /></div>
        <div className="record-sheet-field"><label htmlFor="cs-re">{t('clinicStock.expiry')}</label><input id="cs-re" type="date" value={f.expiry} onChange={e => setF({ ...f, expiry: e.target.value })} /></div>
        <div className="record-sheet-field"><label htmlFor="cs-rs">{t('clinicStock.supplier')}</label><input id="cs-rs" value={f.supplier} maxLength={200} onChange={e => setF({ ...f, supplier: e.target.value })} /></div>
        {error && <div className="record-sheet-error" role="alert">{error}</div>}
        <div className="record-sheet-buttons">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>{t('recordActions.cancel')}</button>
          <button type="submit" className="btn-primary" disabled={busy} {...viewOnlyLock()}>{busy ? t('recordActions.saving') : t('clinicStock.save')}</button>
        </div>
      </form>
    </BottomSheet>
  )
}

/** Out of date, broken, sent back, or a count that was wrong. A correction asks what is really on the shelf, never a difference to work out. */
const TakeOutSheet: React.FC<SheetProps & { batch: StockBatch }> = ({ hospitalId, item, batch, onClose, onSaved }) => {
  const { t } = useTranslation()
  const [kind, setKind] = useState<typeof TAKE_KINDS[number]>(batch.expired ? 'expire' : 'damage')
  const [quantity, setQuantity] = useState(batch.expired ? String(batch.quantity) : '')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try { await apiService.adjustClinicStock(hospitalId, item.id, { batchId: batch.id, kind, quantity, reason }); onSaved() } catch (err) { setError(userMessage(err, 'clinicDesk.actionFailed')) } finally { setBusy(false) }
  }
  return (
    <BottomSheet open title={`${t('clinicStock.takeOut')}: ${item.name}`} onClose={busy ? () => {} : onClose}>
      <form className="record-sheet" onSubmit={submit} noValidate>
        <div className="cv-chips" role="group" aria-label={t('clinicStock.why')}>
          {TAKE_KINDS.map(k => <button key={k} type="button" aria-pressed={kind === k} className={`cv-chip${kind === k ? ' is-on' : ''}`} onClick={() => setKind(k)}>{t(`clinicStock.moves.${k}`)}</button>)}
        </div>
        <div className="record-sheet-field"><label htmlFor="cs-tq">{t(kind === 'correct' ? 'clinicStock.reallyThere' : 'clinicStock.howMany')} ({STOCK_UNITS.includes(item.unit) ? t(`clinicStock.units.${item.unit}`) : item.unit})</label>
          <input id="cs-tq" type="number" inputMode="decimal" min="0" step="any" value={quantity} onChange={e => setQuantity(e.target.value)} />
          <small className="record-sheet-hint">{t('clinicStock.inBatch', { count: batch.quantity })}</small></div>
        <div className="record-sheet-field"><label htmlFor="cs-tr">{t(kind === 'correct' ? 'clinicVisits.why' : 'clinicPapers.note')}</label><input id="cs-tr" value={reason} maxLength={300} onChange={e => setReason(e.target.value)} /></div>
        {error && <div className="record-sheet-error" role="alert">{error}</div>}
        <div className="record-sheet-buttons">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>{t('recordActions.cancel')}</button>
          <button type="submit" className="btn-primary" disabled={busy} {...viewOnlyLock()}>{busy ? t('recordActions.saving') : t('clinicStock.save')}</button>
        </div>
      </form>
    </BottomSheet>
  )
}

export default StockTab
