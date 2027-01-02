import React, { useCallback, useEffect, useState } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { businessToday } from '../../utils/businessDate'
import { downloadCsv } from '../../utils/downloadCsv'
import { useSettings } from '../../context/SettingsContext'
import { BottomSheet } from '../mobile/BottomSheet'
import AnimalSearchPicker from '../AnimalSearchPicker'
import AntibioticUse from './AntibioticUse'
import '../clinicDesk/clinicDesk.css'
import '../clinicVisits/clinicVisits.css'
import './clinicPapers.css'

interface Entry { id: string; entryNo: number; drug: string; unit: string; kind: string; quantity: number; wasted: number; balance: number; batch?: string; animalName?: string; ownerName?: string; reason?: string; recordedAt: string; recordedBy?: string }
interface Balance { drug: string; unit: string; balance: number }
const UNITS = ['ml', 'mg', 'tablet', 'ampoule', 'vial']
const KINDS = ['used', 'received', 'correction'] as const
const USUAL = ['Ketamine', 'Diazepam', 'Midazolam', 'Butorphanol', 'Buprenorphine', 'Tramadol', 'Phenobarbital', 'Pentobarbital', 'Morphine', 'Fentanyl']
const SHOWN = 30
const blank = { drug: '', unit: 'ml', kind: 'used', quantity: '', wasted: '', batch: '', reason: '' }

/** The controlled-drug register of the clinic, on every plan (VPR-071). Entries are never edited; a correction is a new entry that says why. */
const DrugRegisterTab: React.FC<{ hospitalId: string; /** joined a network: the register stays to read (VPR-115) */ historyOnly?: boolean }> = ({ hospitalId, historyOnly = false }) => {
  const { t } = useTranslation()
  const { formatDate } = useSettings()
  const [month, setMonth] = useState(businessToday().slice(0, 7))
  const [data, setData] = useState<{ entries: Entry[]; balances: Balance[] } | null>(null)
  const [all, setAll] = useState(false)
  const [adding, setAdding] = useState(false)
  const [f, setF] = useState(blank)
  const [animal, setAnimal] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [formError, setFormError] = useState('')
  const set = (k: keyof typeof blank, v: string) => setF(p => ({ ...p, [k]: v }))

  const load = useCallback(async () => {
    try { setData((await apiService.getDrugRegister(hospitalId, month)).data); setError('') } catch (err) { setError(userMessage(err, 'clinicDesk.loadFailed')) }
  }, [hospitalId, month])
  useEffect(() => { load() }, [load])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setFormError('')
    try { await apiService.addDrugEntry(hospitalId, { ...f, animalId: f.kind === 'used' ? animal?.id : undefined }); setAdding(false); setF(blank); setAnimal(null); await load() }
    catch (err) { setFormError(userMessage(err, 'clinicDesk.actionFailed')) }
    finally { setBusy(false) }
  }
  const entries = data?.entries || []
  const download = () => downloadCsv(`drug-register-${month}.csv`,
    [t('clinicPapers.entryNo'), t('clinicVisits.date'), t('clinicPapers.drug'), t('common.type'), t('clinicVisits.quantity'), t('clinicPapers.wasted'), t('clinicPapers.unit'), t('clinicPapers.balance'), t('clinicPapers.batch'), t('clinicVisits.whichAnimal'), t('hospitalWorkflow.owner'), t('clinicVisits.why'), t('clinicPapers.recordedBy')],
    [...entries].reverse().map(e => [e.entryNo, formatDate(e.recordedAt), e.drug, t(`clinicPapers.entry.${e.kind}`), e.quantity, e.wasted, t(`clinicPapers.units.${e.unit}`), e.balance, e.batch, e.animalName, e.ownerName, e.reason, e.recordedBy]))
  const input = (k: keyof typeof blank, label: string, more: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className="record-sheet-field"><label htmlFor={`dr-${k}`}>{label}</label><input id={`dr-${k}`} value={f[k]} maxLength={120} onChange={e => set(k, e.target.value)} {...more} /></div>
  )
  return (
    <div>
      <p className="cd-help">{t('clinicPapers.registerHelp')}</p>
      <div className="cv-bar">
        <input type="month" className="cv-date" aria-label={t('clinicPapers.month')} value={month} max={businessToday().slice(0, 7)} onChange={e => { if (e.target.value) { setMonth(e.target.value); setAll(false) } }} />
        <span className="cv-grow" />
        {entries.length > 0 && <button type="button" className="cd-action" onClick={download}>{t('clinicVisits.export')}</button>}
        {!historyOnly && <button type="button" className="btn btn-primary" onClick={() => { setFormError(''); setAdding(true) }}>+ {t('clinicPapers.newEntry')}</button>}
      </div>
      {historyOnly && <p className="cd-note">{t('clinicVisits.nowBranch')}</p>}
      {error && <p className="cd-note is-error" role="alert">{error}</p>}
      {!!data?.balances.length && (
        <dl className="cv-sums">{data.balances.map(b => <div key={`${b.drug}${b.unit}`} className="cv-sum"><dt>{b.drug}</dt><dd className={b.balance === 0 ? 'cp-low' : undefined}>{b.balance} {t(`clinicPapers.units.${b.unit}`)}</dd></div>)}</dl>
      )}
      {data && (
        <section className="cd-panel">
          {entries.length === 0 ? <p className="cd-note">{t('clinicPapers.noEntries')}</p> : (
            <ul className="cd-list">
              {(all ? entries : entries.slice(0, SHOWN)).map(e => (
                <li key={e.id} className="cd-row">
                  <div className="cd-who">
                    <strong>{e.drug}</strong> · {t(`clinicPapers.entry.${e.kind}`)} {e.quantity} {t(`clinicPapers.units.${e.unit}`)}{e.wasted > 0 ? `, ${t('clinicPapers.wasted')} ${e.wasted}` : ''}
                    <span className="cd-line">{[e.animalName, e.ownerName, e.batch && `${t('clinicPapers.batch')} ${e.batch}`, e.reason].filter(Boolean).join(' · ')}</span>
                    <span className="cd-line">{e.entryNo} · {formatDate(e.recordedAt)} · {e.recordedBy}</span>
                  </div>
                  <span className="cv-money">{t('clinicPapers.balance')} {e.balance}</span>
                </li>
              ))}
            </ul>
          )}
          {!all && entries.length > SHOWN && <button type="button" className="cd-more" onClick={() => setAll(true)}>{t('clinicDesk.showAll', { count: entries.length })}</button>}
        </section>
      )}
      <AntibioticUse hospitalId={hospitalId} month={month} />
      <BottomSheet open={adding} title={t('clinicPapers.newEntry')} onClose={() => { if (!busy) setAdding(false) }}>
        <form className="record-sheet" onSubmit={submit} noValidate>
          <div className="cv-chips" role="group" aria-label={t('common.type')}>
            {KINDS.map(k => <button key={k} type="button" aria-pressed={f.kind === k} className={`cv-chip${f.kind === k ? ' is-on' : ''}`} onClick={() => set('kind', k)}>{t(`clinicPapers.entry.${k}`)}</button>)}
          </div>
          {input('drug', t('clinicPapers.drug'), { list: 'dr-drugs' })}
          <datalist id="dr-drugs">{[...new Set([...(data?.balances || []).map(b => b.drug), ...USUAL])].map(d => <option key={d} value={d} />)}</datalist>
          <div className="cv-pair">
            {input('quantity', t(f.kind === 'correction' ? 'clinicPapers.difference' : 'clinicVisits.quantity'), { type: 'number', step: 'any', inputMode: f.kind === 'correction' ? undefined : 'decimal' })}
            <div className="record-sheet-field"><label htmlFor="dr-unit">{t('clinicPapers.unit')}</label><select id="dr-unit" value={f.unit} onChange={e => set('unit', e.target.value)}>{UNITS.map(u => <option key={u} value={u}>{t(`clinicPapers.units.${u}`)}</option>)}</select></div>
            {f.kind === 'used' && input('wasted', t('clinicPapers.wasted'), { type: 'number', step: 'any', inputMode: 'decimal' })}
          </div>
          {f.kind === 'used' && <AnimalSearchPicker onSelect={setAnimal} selectedAnimal={animal} label={t('clinicVisits.whichAnimal')} hospitalId={hospitalId} />}
          {input('batch', t('clinicPapers.batch'))}
          {input('reason', t(f.kind === 'correction' ? 'clinicVisits.why' : 'clinicPapers.note'), { maxLength: 500 })}
          {formError && <div className="record-sheet-error" role="alert">{formError}</div>}
          <div className="record-sheet-buttons">
            <button type="button" className="btn-secondary" onClick={() => setAdding(false)} disabled={busy}>{t('recordActions.cancel')}</button>
            <button type="submit" className="btn-primary" disabled={busy} {...viewOnlyLock()}>{busy ? t('recordActions.saving') : t('clinicPapers.saveEntry')}</button>
          </div>
        </form>
      </BottomSheet>
    </div>
  )
}

export default DrugRegisterTab
