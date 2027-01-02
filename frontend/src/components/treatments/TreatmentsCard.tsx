import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { BottomSheet } from '../mobile/BottomSheet'
import { DateQuick, localIsoDate } from '../mobile/DateQuick'
import { userMessage } from '../../utils/userMessage'
import type { RecordSubject } from '../farmRecords/recordShared'
import { shortDate } from './WithdrawalBanner'
import { useFarmOutbox } from '../../hooks/useFarmOutbox'
import { isOpenHold } from '../../utils/withdrawal'
import type { SelfTreatmentPayload } from '../../services/api/modules/treatments'
import ClearHoldSheet from './ClearHoldSheet'

interface UnderRow { animalId: string | null; groupId: string | null; name: string; what: 'milk' | 'meat'; until: string; inDays: number; medicine: string; source: 'prescription' | 'self'; sourceId: string; open?: boolean; produce?: 'milk' | 'eggs' | 'both'; lastDose?: string; clearFrom?: string; campaignRunning?: boolean }

/** One open milk / egg hold per prescription (its marked lines share one clear): their medicines are named together. */
function mergeOpenHolds(rows: UnderRow[]): UnderRow[] {
  const out: UnderRow[] = []
  const seen = new Map<string, UnderRow>()
  for (const r of rows) {
    if (r.what === 'milk' && isOpenHold(r.until)) {
      const key = `${r.source}:${r.sourceId}:${r.animalId || r.groupId}`
      const had = seen.get(key)
      if (had) {
        if (!had.medicine.split(', ').includes(r.medicine)) had.medicine = `${had.medicine}, ${r.medicine}`
        if ((r.lastDose || '') > (had.lastDose || '')) had.lastDose = r.lastDose
        if ((r.clearFrom || '') > (had.clearFrom || '')) had.clearFrom = r.clearFrom
        continue
      }
      const copy = { ...r }
      seen.set(key, copy); out.push(copy)
      continue
    }
    out.push(r)
  }
  return out
}
interface HistoryRow { source: 'prescription' | 'self'; sourceId: string; medicine: string; kind: string; startedOn: string; lastDose: string; milkUntil: string | null; meatUntil: string | null; name: string; treatmentDays: number; boughtOn?: string | null; labelDaysMissing?: boolean; milkClearedOn?: string | null; produce?: 'milk' | 'eggs' | 'both'; clearedByName?: string | null; clearVetName?: string | null; clearNote?: string | null }

interface Props {
  farmId: string
  /** Every animal and herd of the farm (the picker for "I treated an animal myself"). */
  subjects: RecordSubject[]
  /** Called after something was saved on the phone for later (the page says so in words). */
  onQueued?: () => void
}

/**
 * "Medicines and withdrawal" on the Daily records screen: what is held back now (with a one-tap correction when the
 * course stopped early), the farm's treatment history built from the vet's prescriptions, and a short entry for a farmer who
 * treated without a vet. Nothing is typed twice: the vet's prescription already carries the medicine and the label days.
 */
export const TreatmentsCard: React.FC<Props> = ({ farmId, subjects, onQueued }) => {
  const { t, i18n } = useTranslation()
  const [under, setUnder] = useState<UnderRow[]>([])
  const [history, setHistory] = useState<HistoryRow[]>([])
  const [loaded, setLoaded] = useState(false)
  const [fix, setFix] = useState<UnderRow | null>(null)
  const [fixDate, setFixDate] = useState(localIsoDate())
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [clearing, setClearing] = useState<UnderRow | null>(null)
  // HP-041 (audit 2026-12-30): what each animal / herd gives, and whether this person may clear an open hold (server decides).
  const [produceBy, setProduceBy] = useState<Record<string, string>>({})
  const [mayClear, setMayClear] = useState(false)
  const produceWord = (p?: string) => t(`withdrawal.produce.${p === 'milk' || p === 'eggs' ? p : 'both'}`)

  const load = useCallback(() => {
    apiService.farmTreatments(farmId)
      .then((res: any) => { setUnder(mergeOpenHolds(res?.data?.underWithdrawal || [])); setHistory(res?.data?.history || []); setProduceBy(res?.data?.produceBySubject || {}); setMayClear(res?.data?.mayClearHold === true); setLoadError(false); setLoaded(true) })
      .catch(() => { setUnder([]); setHistory([]); setLoadError(true); setLoaded(true) })
  }, [farmId])
  useEffect(() => { setLoaded(false); load() }, [load])

  // No signal: the entry waits on the phone (the farm outbox) and the list reloads when one has been sent.
  const outbox = useFarmOutbox()
  const waitingNow = outbox.items.filter(i => i.kind === 'treatment' || i.kind === 'correction').length
  const before = useRef(waitingNow)
  useEffect(() => { if (waitingNow < before.current) load(); before.current = waitingNow }, [waitingNow, load])
  const saveFixLater = (lastDoseOn: string | null) => {
    if (!fix) return
    outbox.add({ kind: 'correction', payload: { source: fix.source, sourceId: fix.sourceId, lastDoseOn }, label: `${fix.name} - ${t('withdrawal.stoppedEarly')}` })
    setFix(null); onQueued?.()
  }

  const saveFix = async (lastDoseOn: string | null) => {
    if (!fix) return
    setBusy(true); setError('')
    try {
      if (fix.source === 'prescription') await apiService.correctTreatmentCourse(fix.sourceId, lastDoseOn)
      else await apiService.correctSelfTreatmentCourse(fix.sourceId, lastDoseOn)
      setFix(null); load()
    } catch (err) { setError(userMessage(err, 'withdrawal.saveFailed')) } finally { setBusy(false) }
  }

  // HP-041 / HP-049: a milk / egg hold with no end date is cleared by the farm on the vet's word (who and when are kept),
  // whether it came from the farm's own entry, a campaign or a vet's prescription.
  const clearHold = async (evidence: { vetName?: string; note?: string }) => {
    if (!clearing) return
    if (clearing.source === 'prescription') await apiService.clearPrescriptionMilkHold(clearing.sourceId, evidence)
    else await apiService.clearMilkHold(clearing.sourceId, evidence)
    setClearing(null); load()
  }

  if (!loaded || (under.length === 0 && history.length === 0 && subjects.length === 0)) return null
  const date = (iso: string) => shortDate(iso, i18n.language)

  return (
    <section className="wd-card" aria-label={t('withdrawal.cardTitle')}>
      <div className="wd-card-head">
        <h2 className="wd-card-title">💊 {t('withdrawal.cardTitle')}</h2>
        {subjects.length > 0 && (
          <button type="button" className="btn btn-sm btn-secondary" onClick={() => { setAdding(true); setError('') }}>{t('withdrawal.treatedMyself')}</button>
        )}
      </div>

      {loadError && <p className="wd-error" role="alert">{t('withdrawal.loadFailed')}</p>}
      <h3 className="wd-sub">{t('withdrawal.underTitle')}</h3>
      {loadError ? null : under.length === 0 ? <p className="wd-hint">{t('withdrawal.nothingNow')}</p> : (
        <ul className="wd-list">
          {under.map(u => (
            <li key={`${u.sourceId}:${u.what}:${u.animalId || u.groupId}`} className="wd-row">
              <div>
                <strong>{u.name}</strong>
                <p>{u.what === 'milk' && isOpenHold(u.until) ? t('withdrawal.holdMilkOpen', { what: produceWord(u.produce) }) : t(u.what === 'milk' ? 'withdrawal.holdMilk' : 'withdrawal.holdMeat', { date: date(u.until) })}</p>
                <p className="wd-hint">{t('withdrawal.because', { medicine: u.medicine })}</p>
              </div>
              <div className="wd-row-actions">
                {u.what === 'milk' && isOpenHold(u.until) && (
                  !mayClear
                    ? <p className="wd-hint" role="note" data-testid="clear-ask-owner">{t('withdrawal.clearAskOwner')}</p>
                    : u.campaignRunning
                      ? <p className="wd-hint" role="note" data-testid="clear-after-campaign">{t('withdrawal.clearAfterCampaign')}</p>
                    : u.lastDose && u.lastDose > localIsoDate()
                      ? <p className="wd-hint" role="note" data-testid="clear-after-last-dose">{t('withdrawal.clearAfterLastDose')}</p>
                      : u.clearFrom && u.clearFrom > localIsoDate()
                      ? <p className="wd-hint" role="note" data-testid="clear-from">{t('withdrawal.clearFrom', { date: date(u.clearFrom) })}</p>
                      : <button type="button" className="btn btn-sm btn-outline" data-testid="clear-milk-hold" onClick={() => { setClearing(u); setError('') }} {...viewOnlyLock()}>{t('withdrawal.clearMilkHold')}</button>
                )}
                {/* HP-046: "ask your vet" - a farm with no farm vet still has a way to reach one */}
                {u.what === 'milk' && isOpenHold(u.until) && <Link className="btn btn-sm btn-outline" to="/find-doctor" data-testid="open-hold-ask-vet">{t('withdrawal.askVet')}</Link>}
                {/* the last dose decides when the hold may be cleared, so it can always be corrected (domain review 2026-12-30) */}
                <button type="button" className="btn btn-sm btn-outline" onClick={() => { setFix(u); setFixDate(localIsoDate()); setError('') }}>{t('withdrawal.stoppedEarly')}</button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {history.length > 0 && (
        <>
          <h3 className="wd-sub">{t('withdrawal.historyTitle')}</h3>
          <ul className="wd-list">
            {history.slice(0, 10).map(h => (
              <li key={`${h.source}:${h.sourceId}:${h.medicine}:${h.name}`} className="wd-row">
                <div>
                  <strong>{h.medicine}</strong> <span className="wd-hint">- {h.name}</span>
                  <p className="wd-hint">
                    {t('withdrawal.course', { count: h.treatmentDays, date: date(h.startedOn) })} · {t(h.source === 'prescription' ? 'withdrawal.byVet' : 'withdrawal.byYou')}
                    {h.milkUntil ? ` · ${isOpenHold(h.milkUntil) ? t('withdrawal.milkHeldOpen', { what: produceWord(h.produce) }) : h.milkClearedOn ? [t('withdrawal.clearedLine', { what: produceWord(h.produce), date: date(h.milkClearedOn) }), h.clearedByName && t('withdrawal.clearedBy', { name: h.clearedByName }), h.clearVetName && t('withdrawal.clearedVet', { vet: h.clearVetName }), h.clearNote && t('withdrawal.clearedNote', { note: h.clearNote })].filter(Boolean).join(', ') : t('withdrawal.milkThrough', { date: date(h.milkUntil) })}` : ''}
                    {h.meatUntil ? ` · ${t('withdrawal.meatThrough', { date: date(h.meatUntil) })}` : ''}
                    {h.boughtOn ? ` · ${t('withdrawal.boughtOn', { date: date(h.boughtOn) })}` : ''}
                    {h.labelDaysMissing ? ` · ${t('withdrawal.labelDaysMissing')}` : ''}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      <BottomSheet open={!!fix} title={t('withdrawal.fixTitle')} onClose={() => setFix(null)}>
        <p className="wd-hint">{t('withdrawal.fixHint', { medicine: fix?.medicine || '', name: fix?.name || '' })}</p>
        <DateQuick label={t('withdrawal.lastDoseOn')} value={fixDate} onChange={setFixDate} />
        {error && <p className="wd-error" role="alert">{error}</p>}
        <button type="button" className="btn btn-primary nutri-wide-btn" disabled={busy} onClick={() => void saveFix(fixDate)} {...viewOnlyLock()}>{t('withdrawal.save')}</button>
        <button type="button" className="btn btn-outline nutri-wide-btn" disabled={busy} onClick={() => void saveFix(null)} {...viewOnlyLock()}>{t('withdrawal.backAsPrescribed')}</button>
        <button type="button" className="btn btn-secondary nutri-wide-btn" disabled={busy} onClick={() => saveFixLater(fixDate)} {...viewOnlyLock()}>📤 {t('farmRecords.outbox.saveLater')}</button>
      </BottomSheet>

      <ClearHoldSheet target={clearing} onClose={() => setClearing(null)} onConfirm={clearHold} />

      {adding && <SelfTreatmentSheet farmId={farmId} subjects={subjects} produceBy={produceBy} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load() }} onQueued={() => { setAdding(false); onQueued?.() }} />}
    </section>
  )
}

/** A farmer who treated without a vet: the medicine as written on the label, the days, and the label's withdrawal days. */
const SelfTreatmentSheet: React.FC<{ farmId: string; subjects: RecordSubject[]; produceBy?: Record<string, string>; onClose: () => void; onSaved: () => void; onQueued: () => void }> = ({ farmId, subjects, produceBy = {}, onClose, onSaved, onQueued }) => {
  const { t } = useTranslation()
  const outbox = useFarmOutbox()
  const [subjectKey, setSubjectKey] = useState('')
  const [name, setName] = useState('')
  const [days, setDays] = useState('')
  const [milk, setMilk] = useState('')
  const [meat, setMeat] = useState('')
  const [none, setNone] = useState(false)
  const [notForMilk, setNotForMilk] = useState(false)
  const [started, setStarted] = useState(localIsoDate())
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 3)
  // "Not for milking or laying animals" only for an animal or herd that gives milk or eggs (a pig herd keeps its meat days).
  const chosenId = subjectKey.split(':')[1] || ''
  const offerNotForMilk = !chosenId || produceBy[chosenId] !== 'none'
  const markedNotForMilk = notForMilk && offerNotForMilk

  /** The same checks for saving now and for saving on the phone for later. */
  const build = (): { label: string; body: SelfTreatmentPayload } | null => {
    const subject = subjects.find(s => `${s.kind}:${s.id}` === subjectKey)
    if (!subject) { setError(t('withdrawal.errorSubject')); return null }
    if (!name.trim()) { setError(t('withdrawal.errorName')); return null }
    if (!days || Number(days) < 1) { setError(t('withdrawal.errorDays')); return null }
    if (!none && ((!markedNotForMilk && milk === '') || meat === '')) { setError(t('withdrawal.errorWithdrawal')); return null }
    return {
      label: `${subject.name} - ${name.trim()}`,
      body: {
        ...(subject.kind === 'group' ? { groupId: subject.id } : { animalId: subject.id }),
        medicineName: name.trim(), treatmentDays: Number(days),
        withdrawalMilkDays: none || markedNotForMilk ? 0 : Number(milk), withdrawalMeatDays: none ? 0 : Number(meat), startedOn: started,
        ...(markedNotForMilk && !none ? { notForMilkOrEggs: true } : {}),
      },
    }
  }
  const saveLater = () => {
    const b = build()
    if (!b) return
    outbox.add({ kind: 'treatment', payload: { farmId, ...b.body }, label: b.label })
    onQueued()
  }

  const save = async () => {
    const b = build()
    if (!b) return
    setBusy(true); setError('')
    try {
      await apiService.addSelfTreatment(farmId, b.body)
      onSaved()
    } catch (err) { setError(userMessage(err, 'withdrawal.saveFailed')) } finally { setBusy(false) }
  }

  return (
    <BottomSheet open title={t('withdrawal.selfTitle')} onClose={onClose}>
      <p className="wd-hint">{t('withdrawal.selfHint')}</p>
      <label className="wd-field"><span>{t('withdrawal.selfWho')}</span>
        <select className="form-input" value={subjectKey} onChange={e => setSubjectKey(e.target.value)}>
          <option value="">{t('withdrawal.choose')}</option>
          {subjects.map(s => <option key={`${s.kind}:${s.id}`} value={`${s.kind}:${s.id}`}>{s.name}</option>)}
        </select>
      </label>
      <label className="wd-field"><span>{t('withdrawal.medicineName')}</span>
        <input className="form-input" value={name} maxLength={255} onChange={e => setName(e.target.value)} />
      </label>
      <DateQuick label={t('withdrawal.startedOn')} value={started} onChange={setStarted} />
      <label className="wd-field"><span>{t('withdrawal.treatmentDays')}</span>
        <input className="form-input" inputMode="numeric" value={days} onChange={e => setDays(digits(e.target.value))} />
      </label>
      <fieldset className="wd-label-box">
        <legend>{t('withdrawal.fromLabel')}</legend>
        <div className="wd-two">
          <label className="wd-field"><span>{t('withdrawal.milkDays')}</span>
            <input className="form-input" inputMode="numeric" disabled={none || markedNotForMilk} value={none ? '0' : markedNotForMilk ? '' : milk} onChange={e => setMilk(digits(e.target.value))} />
          </label>
          <label className="wd-field"><span>{t('withdrawal.meatDays')}</span>
            <input className="form-input" inputMode="numeric" disabled={none} value={none ? '0' : meat} onChange={e => setMeat(digits(e.target.value))} />
          </label>
        </div>
        <label className="wd-none"><input type="checkbox" checked={none} onChange={e => { setNone(e.target.checked); if (e.target.checked) setNotForMilk(false) }} /> {t('withdrawal.none')}</label>
        {offerNotForMilk && <label className="wd-none" data-testid="self-not-for-milk"><input type="checkbox" checked={notForMilk} onChange={e => { setNotForMilk(e.target.checked); if (e.target.checked) setNone(false) }} /> {t('withdrawal.selfNotForMilk')}</label>}
        {markedNotForMilk && <p className="wd-hint" role="status">{t('withdrawal.selfNotForMilkHint')}</p>}
      </fieldset>
      {error && <p className="wd-error" role="alert">{error}</p>}
      <button type="button" className="btn btn-primary nutri-wide-btn" disabled={busy} onClick={() => void save()} {...viewOnlyLock()}>{t('withdrawal.save')}</button>
      <button type="button" className="btn btn-secondary nutri-wide-btn" disabled={busy} onClick={saveLater} {...viewOnlyLock()}>📤 {t('farmRecords.outbox.saveLater')}</button>
    </BottomSheet>
  )
}

export default TreatmentsCard
