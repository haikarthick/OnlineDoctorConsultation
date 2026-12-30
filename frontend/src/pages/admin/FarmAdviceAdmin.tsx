import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, chosen, minLength, isBlank, type FormErrors, type FormSchema, type Rule } from '../../forms'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { useMasterData } from '../../context/MasterDataContext'
import { useSettings } from '../../context/SettingsContext'
import { userMessage } from '../../utils/userMessage'
import { BottomSheet } from '../../components/mobile/BottomSheet'
import { ChipSelect } from '../../components/mobile/ChipSelect'
import { PlacePicker, placeName } from '../../components/places/PlacePicker'
import { localText } from '../../components/places/FodderCalendar'
import type { DistrictAdvice, FodderEntry, Lang, StatePlace, Texts } from '../../services/api/modules/farmData'
import '../ModulePage.css'
import '../../components/places/farmData.css'

type Tab = 'rules' | 'fodder' | 'outbreaks'
const LANGS: Lang[] = ['en', 'hi', 'kn', 'ml', 'ta', 'te']
const LANG_NAME: Record<Lang, string> = { en: 'English', hi: 'हिन्दी', kn: 'ಕನ್ನಡ', ml: 'മലയാളം', ta: 'தமிழ்', te: 'తెలుగు' }

/** The farm-data rules (migration 090): what each means, and its allowed range (the server checks the same range). */
// Rules added after 2026-12-10 carry their own English words (admin screens are English-only, docs/modules/admin-language.md).
const RULES: Array<{ key: string; kind: 'number' | 'onoff'; min?: number; max?: number; title?: string; what?: string }> = [
  { key: 'farm.price.min_owners', kind: 'number', min: 3, max: 50 },
  { key: 'farm.price.days', kind: 'number', min: 7, max: 365 },
  { key: 'farm.device.intake.enabled', kind: 'onoff' },
  { key: 'farm.device.quiet_days', kind: 'number', min: 1, max: 30 },
  { key: 'farm.device.max_per_minute', kind: 'number', min: 1, max: 600 },
  { key: 'farm.device.alert_repeat_hours', kind: 'number', min: 1, max: 168 },
  { key: 'farm.feed.mould_days', kind: 'number', min: 7, max: 60, title: 'Stored feed mould caution: days in store (dry months)',
    what: 'A feed that grows aflatoxin mould easily (groundnut cake, cottonseed cake, maize, compound feed - the "Can carry aflatoxin" tick on each food) shows a caution on Feed stock and on the feed entry once its oldest stock has been in store longer than this.' },
  { key: 'farm.feed.mould_damp_days', kind: 'number', min: 3, max: 60, title: 'Stored feed mould caution: days in store (damp months)',
    what: 'The same, in the damp months of the farm\'s state (set below). Never more than the dry-month days: a larger number is read as the dry-month days.' },
  { key: 'farm.feed.mould_check_pause_days', kind: 'number', min: 1, max: 14, title: 'Stored feed mould caution: rest after "dry, no mould"',
    what: 'After the farmer taps "I checked the oldest bags: dry, no mould", the caution rests for this many days and then asks again (in the damp months never longer than the damp-month days). A look cannot clear the poison, so the feed entry keeps its one-line reminder meanwhile.' },
  { key: 'farm.withdrawal.open_hold_reminder_days', kind: 'number', min: 1, max: 30, title: 'Milk / egg hold with no end date: remind every (days)',
    what: 'A medicine marked "not for milking or laying animals" holds milk and eggs back until someone clears it on the vet\'s word. The farm owner, managers and farm vet are reminded this many days after the last dose, and again every this many days, until it is cleared (not while the animal is dry or has never calved).' },
  { key: 'farm.withdrawal.open_hold_min_milk_days', kind: 'number', min: 1, max: 60, title: 'Milk hold with no end date: earliest clear (days after the last dose)',
    what: 'Such a label gives no safe day for milk, so nobody can clear the hold sooner than this. Default 7, the EU minimum for medicines used outside their label; no Indian figure is published. Ask a vet before lowering it.' },
  { key: 'farm.withdrawal.open_hold_min_egg_days', kind: 'number', min: 1, max: 60, title: 'Egg hold with no end date: earliest clear (days after the last dose)',
    what: 'The same for eggs. Default 10, the EU minimum for medicines used outside their label.' },
]
const ruleId = (key: string) => key.replace(/^farm\./, '').replace(/\./g, '_')

/** Six boxes, English first and required; the others are shown to readers of that language when filled in. */
const LangBoxes: React.FC<{ value: Texts; onChange: (v: Texts) => void; label: string; long?: boolean; idPrefix: string; form?: FormErrors; name?: string }> = ({ value, onChange, label, long, idPrefix, form, name }) => {
  const { t } = useTranslation()
  return (
    <fieldset className="form-group">
      <legend>{label}</legend>
      <div className="fd-langs">
        {LANGS.map(l => (form && name && l === 'en' ? (
          <FormField key={l} form={form} name={name} groupClass="fd-lang" label={LANG_NAME[l]} required>
            {p => long
              ? <textarea {...p} rows={3} value={value[l] || ''} onChange={e => onChange({ ...value, [l]: e.target.value })} />
              : <input {...p} value={value[l] || ''} onChange={e => onChange({ ...value, [l]: e.target.value })} />}
          </FormField>
        ) : (
          <div key={l}>
            <label htmlFor={`${idPrefix}-${l}`}>{LANG_NAME[l]}{l === 'en' ? ' *' : ''}</label>
            {long
              ? <textarea id={`${idPrefix}-${l}`} rows={3} value={value[l] || ''} onChange={e => onChange({ ...value, [l]: e.target.value })} />
              : <input id={`${idPrefix}-${l}`} value={value[l] || ''} onChange={e => onChange({ ...value, [l]: e.target.value })} />}
          </div>
        )))}
      </div>
      <p className="fd-hint">{t('farmAdvice.langHint')}</p>
    </fieldset>
  )
}

// ══════════ Damp months per state (stored-feed mould caution, migration 154) - English only ══════════
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DEFAULT_DAMP = [6, 7, 8, 9, 10, 11, 12]
const sameMonths = (a: number[], b: number[]) => a.length === b.length && a.every((m, i) => m === b[i])
const monthsText = (ms: number[]) => ms.length === 12 ? 'all year' : ms.length === 0 ? 'no damp months' : ms.map(m => MONTHS[m - 1].slice(0, 3)).join(', ')

const DampMonths: React.FC = () => {
  const [states, setStates] = useState<StatePlace[]>([])
  const [loadError, setLoadError] = useState('')
  const [stateCode, setStateCode] = useState('')
  const [months, setMonths] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null)
  const load = useCallback(() => {
    apiService.adminListStates().then(list => { setStates(list); setLoadError('') })
      .catch(err => setLoadError(userMessage(err, 'farmAdvice.loadFailed')))
  }, [])
  useEffect(() => { load() }, [load])
  const monthsOf = (s: StatePlace) => (Array.isArray(s.dampMonths) ? [...s.dampMonths].sort((a, b) => a - b) : DEFAULT_DAMP)
  const different = useMemo(() => states.filter(s => !sameMonths(monthsOf(s), DEFAULT_DAMP)), [states])
  const pick = (code: string) => {
    setStateCode(code); setMsg(null)
    const st = states.find(s => String(s.code) === code)
    setMonths(st ? monthsOf(st) : [])
  }
  const toggle = (m: number) => setMonths(ms => (ms.includes(m) ? ms.filter(x => x !== m) : [...ms, m].sort((a, b) => a - b)))
  const save = async () => {
    if (!stateCode) { setMsg({ text: 'Choose a state first.', ok: false }); return }
    setBusy(true); setMsg(null)
    try {
      await apiService.adminUpdatePlace('states', Number(stateCode), { dampMonths: months })
      setMsg({ text: `Saved. Farms in this state now count ${monthsText(months)} as damp for stored feed.`, ok: true })
      load()
    } catch (err) {
      setMsg({ text: userMessage(err, 'common.failedToSave'), ok: false })
    } finally { setBusy(false) }
  }
  return (
    <div className="fd-note fd-note--quiet">
      <h4>Stored feed mould caution: damp months, by state</h4>
      <p>In the damp months a mould-prone feed is cautioned sooner. A state not listed below uses June to December. Defaults (for the
        vet to confirm): all year for Kerala, Goa, the islands and the north-east; June to January for Tamil Nadu and Puducherry;
        April to December for West Bengal and Odisha.</p>
      {loadError ? <p className="alert alert-error" role="alert">{loadError}</p> : (
        <>
          <ul className="fd-hint">
            {different.length === 0 ? <li>Every state uses June to December.</li>
              : different.map(s => <li key={s.code}>{s.name}: {monthsText(monthsOf(s))}</li>)}
          </ul>
          <div className="fd-row">
            <label htmlFor="damp-state">State</label>
            <select id="damp-state" value={stateCode} onChange={e => pick(e.target.value)}>
              <option value="">Choose a state</option>
              {states.map(s => <option key={s.code} value={String(s.code)}>{s.name}</option>)}
            </select>
          </div>
          {stateCode && (
            <fieldset className="form-group">
              <legend>Damp months</legend>
              <div className="fd-row">
                {MONTHS.map((m, i) => (
                  <label key={m}><input type="checkbox" checked={months.includes(i + 1)} onChange={() => toggle(i + 1)} /> {m.slice(0, 3)}</label>
                ))}
              </div>
              <div className="fd-row">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setMonths(DEFAULT_DAMP)}>June to December</button>
                <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={save}>{busy ? 'Saving...' : 'Save'}</button>
              </div>
            </fieldset>
          )}
        </>
      )}
      {msg && <p className={msg.ok ? 'fd-hint' : 'alert alert-error'} role="status">{msg.text}</p>}
    </div>
  )
}

// ══════════ Rules ══════════
const RulesTab: React.FC = () => {
  const { t } = useTranslation()
  const [values, setValues] = useState<Record<string, string>>({})
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<{ key: string; text: string; ok: boolean } | null>(null)
  const [loadError, setLoadError] = useState('')
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    apiService.adminGetSettings()
      .then((res: any) => {
        const list: Array<{ key: string; value: string }> = res?.data || []
        const v = Object.fromEntries(list.filter(s => s.key.startsWith('farm.')).map(s => [s.key, s.value]))
        setValues(v); setDraft(v); setLoaded(true)
      })
      .catch(err => setLoadError(userMessage(err, 'farmAdvice.loadFailed')))
  }, [])

  const save = async (key: string, value: string) => {
    setMsg(null)
    try {
      await apiService.adminUpdateSetting(key, value)
      setValues(v => ({ ...v, [key]: value }))
      setDraft(v => ({ ...v, [key]: value }))
      setMsg({ key, text: t('farmAdvice.rules.saved'), ok: true })
    } catch (err) {
      setMsg({ key, text: userMessage(err, 'common.failedToSave'), ok: false })
    }
  }

  if (loadError) return <div className="alert alert-error" role="alert">{loadError}</div>
  if (!loaded) return <p className="loading-text">{t('common.loading')}</p>
  return (
    <div className="card">
      <p className="fd-hint">{t('farmAdvice.rules.intro')}</p>
      {RULES.map(r => {
        const id = ruleId(r.key)
        const current = values[r.key] ?? ''
        return (
          <div key={r.key} className="fd-note fd-note--quiet">
            <h4>{r.title ?? t(`farmAdvice.rules.${id}.title`)}</h4>
            <p>{r.what ?? t(`farmAdvice.rules.${id}.what`)}</p>
            {r.kind === 'onoff' ? (
              <div className="fd-row">
                <span>{t(current === 'true' ? 'farmAdvice.rules.isOn' : 'farmAdvice.rules.isOff')}</span>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => save(r.key, current === 'true' ? 'false' : 'true')}>
                  {t(current === 'true' ? 'farmAdvice.rules.turnOff' : 'farmAdvice.rules.turnOn')}
                </button>
              </div>
            ) : (
              <div className="fd-row">
                <label htmlFor={`rule-${id}`}>{t('farmAdvice.rules.value')}</label>
                <input id={`rule-${id}`} type="number" inputMode="numeric" min={r.min} max={r.max} step={1}
                  value={draft[r.key] ?? ''} onChange={e => setDraft(d => ({ ...d, [r.key]: e.target.value }))} />
                <button type="button" className="btn btn-primary btn-sm" disabled={(draft[r.key] ?? '') === current} onClick={() => save(r.key, draft[r.key] ?? '')}>{t('common.save')}</button>
                <small>{t('farmAdvice.rules.range', { min: r.min, max: r.max })}</small>
              </div>
            )}
            {msg?.key === r.key && <p className={msg.ok ? 'fd-hint' : 'alert alert-error'} role="status">{msg.text}</p>}
          </div>
        )
      })}
      <DampMonths />
      <div className="fd-note">
        <h4>{t('farmAdvice.rules.placesTitle')}</h4>
        <p>{t('farmAdvice.rules.placesWhat')}</p>
        <Link className="btn btn-secondary btn-sm" to="/admin/master-data?tab=places">{t('farmAdvice.rules.openPlaces')}</Link>
      </div>
    </div>
  )
}

// ══════════ Fodder calendar ══════════
interface LibFood { id: string; label: string; labelKey?: string | null; kind: string }

const FodderTab: React.FC<{ states: StatePlace[] }> = ({ states }) => {
  const { t, i18n } = useTranslation()
  const { resolveLabel } = useMasterData()
  const [stateCode, setStateCode] = useState<number | null>(null)
  const [items, setItems] = useState<FodderEntry[]>([])
  const [foods, setFoods] = useState<LibFood[]>([])
  const [error, setError] = useState('')
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState({ month: String(new Date().getMonth() + 1), action: 'sow' as 'sow' | 'buy', ingredientId: '', season: '', source: '' })
  const [notes, setNotes] = useState<Texts>({})
  const [saveError, setSaveError] = useState('')
  const [busy, setBusy] = useState(false)
  const lang = i18n.language || 'en'

  const load = useCallback(() => {
    setError('')
    apiService.adminListFodder(stateCode || undefined).then(setItems).catch(err => setError(userMessage(err, 'farmAdvice.loadFailed')))
  }, [stateCode])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    apiService.nutritionAdminFoods({ limit: 500 })
      .then((res: any) => setFoods((res?.data?.items || []).filter((f: any) => ['forage', 'concentrate', 'mineral', 'supplement', 'compound_feed'].includes(f.kind) && f.isActive !== false)))
      .catch(() => setFoods([]))
  }, [])

  const monthLabel = (m: number) => new Date(Date.UTC(2000, m - 1, 1)).toLocaleDateString(lang, { month: 'long', timeZone: 'UTC' })
  const fodderSchema: FormSchema = {
    ingredientId: { label: t('farmAdvice.fodder.feed'), id: 'fodder-feed', rules: [chosen(t('farmAdvice.fodder.feed'))] },
    noteEn: { label: t('farmAdvice.fodder.note'), id: 'fodder-note-en', rules: [required(t('farmAdvice.fodder.note'))] },
    source: { label: t('farmAdvice.source'), id: 'fodder-source', rules: [required(t('farmAdvice.source')), minLength(t('farmAdvice.source'), 3)] },
  }
  const checks = useFormErrors(fodderSchema, { ...form, noteEn: notes.en || '' })
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!stateCode) return
    if (!checks.validate()) return
    setSaveError(''); setBusy(true)
    try {
      await apiService.adminAddFodder({ stateCode, month: Number(form.month), action: form.action, ingredientId: form.ingredientId, season: form.season || null, notes, source: form.source })
      setAdding(false); setNotes({}); setForm(f => ({ ...f, ingredientId: '', source: '' }))
      load()
    } catch (err) { setSaveError(userMessage(err, 'common.failedToSave')) }
    finally { setBusy(false) }
  }
  const withdraw = async (id: string) => {
    if (!window.confirm(t('farmAdvice.fodder.withdrawConfirm'))) return
    try { await apiService.adminWithdrawFodder(id); load() } catch (err) { setError(userMessage(err, 'common.failedToSave')) }
  }

  return (
    <div className="card">
      <p className="fd-hint">{t('farmAdvice.fodder.intro')}</p>
      <div className="fd-row">
        <div className="form-group">
          <label htmlFor="fodder-state">{t('places.state')}</label>
          <select id="fodder-state" value={stateCode ?? ''} onChange={e => setStateCode(e.target.value ? Number(e.target.value) : null)}>
            <option value="">{t('farmAdvice.allStates')}</option>
            {states.map(s => <option key={s.code} value={s.code}>{placeName(s, lang)}</option>)}
          </select>
        </div>
        <button type="button" className="btn btn-primary" disabled={!stateCode} onClick={() => { setSaveError(''); setAdding(true) }}>{t('farmAdvice.fodder.add')}</button>
        {!stateCode && <small>{t('farmAdvice.fodder.chooseStateFirst')}</small>}
      </div>
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      {items.length === 0 ? <p className="empty-text">{t('farmAdvice.fodder.none')}</p> : (
        <table className="data-table">
          <thead><tr><th>{t('places.state')}</th><th>{t('farmAdvice.fodder.month')}</th><th>{t('farmAdvice.fodder.what')}</th><th>{t('farmAdvice.source')}</th><th /></tr></thead>
          <tbody>
            {items.map(x => (
              <tr key={x.id}>
                <td>{x.state}</td>
                <td>{monthLabel(x.month)}</td>
                <td><strong>{t(x.action === 'sow' ? 'fodder.sow' : 'fodder.buy')}</strong>: {resolveLabel(x.ingredient as never, t) || x.ingredient.label}{localText(x.notes, lang) ? ` - ${localText(x.notes, lang)}` : ''}</td>
                <td>{x.source}</td>
                <td><button type="button" className="btn btn-secondary btn-sm" onClick={() => withdraw(x.id)}>{t('farmAdvice.withdraw')}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <BottomSheet open={adding} title={t('farmAdvice.fodder.add')} onClose={() => setAdding(false)}>
        <form onSubmit={submit} noValidate>
          <RequiredLegend />
          <p className="fd-hint">{t('farmAdvice.fodder.forState', { state: placeName(states.find(s => s.code === stateCode), lang) })}</p>
          <div className="form-group">
            <label htmlFor="fodder-month">{t('farmAdvice.fodder.month')} *</label>
            <select id="fodder-month" value={form.month} onChange={e => setForm({ ...form, month: e.target.value })}>
              {Array.from({ length: 12 }, (_, i) => i + 1).map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
            </select>
          </div>
          <ChipSelect label={t('farmAdvice.fodder.action')} variant="segmented" value={form.action} onChange={v => setForm({ ...form, action: v as 'sow' | 'buy' })}
            options={[{ value: 'sow', label: t('fodder.sow') }, { value: 'buy', label: t('fodder.buy') }]} />
          <FormField form={checks} name="ingredientId" label={t('farmAdvice.fodder.feed')} required>
            {p => (
            <select {...p} value={form.ingredientId} onChange={e => setForm({ ...form, ingredientId: e.target.value })}>
              <option value="">{t('common.selectOption')}</option>
              {foods.map(f => <option key={f.id} value={f.id}>{resolveLabel(f as never, t) || f.label}</option>)}
            </select>
            )}
          </FormField>
          <div className="form-group">
            <label htmlFor="fodder-season">{t('farmAdvice.fodder.season')}</label>
            <select id="fodder-season" value={form.season} onChange={e => setForm({ ...form, season: e.target.value })}>
              <option value="">-</option>
              {['kharif', 'rabi', 'zaid', 'other'].map(s => <option key={s} value={s}>{t('fodder.seasons.' + s)}</option>)}
            </select>
          </div>
          <LangBoxes idPrefix="fodder-note" label={t('farmAdvice.fodder.note')} value={notes} onChange={setNotes} long form={checks} name="noteEn" />
          <FormField form={checks} name="source" label={t('farmAdvice.source')} required>
            {p => <input {...p} value={form.source} onChange={e => setForm({ ...form, source: e.target.value })} placeholder={t('farmAdvice.sourcePlaceholder')} />}
          </FormField>
          <FormErrorSummary form={checks} />
          {saveError && <div className="alert alert-error" role="alert">{saveError}</div>}
          <button type="submit" className="btn btn-primary" disabled={busy}>{t('common.save')}</button>
        </form>
      </BottomSheet>
    </div>
  )
}

// ══════════ Outbreak advice ══════════
interface AdviceForm {
  stateCode: number | null; districtCode: number | null; speciesCodes: string[]; titles: Texts; actions: Texts
  source: string; sourceDate: string; peopleRisk: boolean; validUntil: string
}
const emptyAdvice = (): AdviceForm => ({ stateCode: null, districtCode: null, speciesCodes: [], titles: {}, actions: {}, source: '', sourceDate: '', peopleRisk: false, validUntil: '' })

const OutbreaksTab: React.FC = () => {
  const { t, i18n } = useTranslation()
  const { speciesCategories, speciesLabel } = useMasterData()
  const { formatDate } = useSettings()
  const [items, setItems] = useState<DistrictAdvice[]>([])
  const [showEnded, setShowEnded] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [editing, setEditing] = useState<DistrictAdvice | 'new' | null>(null)
  const [form, setForm] = useState<AdviceForm>(emptyAdvice)
  const [saveError, setSaveError] = useState('')
  const [busy, setBusy] = useState(false)
  const lang = i18n.language || 'en'
  const allSpecies = useMemo(() => [...new Set(speciesCategories.flatMap(c => c.species))], [speciesCategories])

  const load = useCallback(() => {
    setError('')
    apiService.adminListOutbreaks(showEnded).then(setItems).catch(err => setError(userMessage(err, 'farmAdvice.loadFailed')))
  }, [showEnded])
  useEffect(() => { load() }, [load])

  const openNew = () => { setForm(emptyAdvice()); setSaveError(''); setEditing('new') }
  const openEdit = (a: DistrictAdvice) => {
    setForm({ stateCode: a.stateCode, districtCode: a.districtCode, speciesCodes: a.speciesCodes, titles: a.titles, actions: a.actions,
      source: a.source, sourceDate: a.sourceDate, peopleRisk: a.peopleRisk, validUntil: a.validUntil })
    setSaveError(''); setEditing(a)
  }
  const toggleSpecies = (code: string) => setForm(f => ({ ...f, speciesCodes: f.speciesCodes.includes(code) ? f.speciesCodes.filter(c => c !== code) : [...f.speciesCodes, code] }))

  const needPlace: Rule = v => (editing !== 'new' || !isBlank(v) ? null : { key: 'forms.choose', params: { field: t('places.state') } })
  const needDistrict: Rule = v => (editing !== 'new' || !isBlank(v) ? null : { key: 'forms.choose', params: { field: t('places.district') } })
  const advSchema: FormSchema = {
    stateCode: { label: t('places.state'), id: 'advice-place-state', rules: [needPlace] },
    districtCode: { label: t('places.district'), id: 'advice-place-district', rules: [needDistrict] },
    titleEn: { label: t('farmAdvice.outbreaks.titleLabel'), id: 'advice-title-en', rules: [required(t('farmAdvice.outbreaks.titleLabel'))] },
    actionEn: { label: t('farmAdvice.outbreaks.actionLabel'), id: 'advice-action-en', rules: [required(t('farmAdvice.outbreaks.actionLabel'))] },
    source: { label: t('farmAdvice.source'), id: 'advice-source', rules: [required(t('farmAdvice.source')), minLength(t('farmAdvice.source'), 3)] },
    sourceDate: { label: t('farmAdvice.outbreaks.sourceDate'), id: 'advice-source-date', rules: [required(t('farmAdvice.outbreaks.sourceDate'))] },
    validUntil: { label: t('farmAdvice.outbreaks.validUntil'), id: 'advice-until', rules: [required(t('farmAdvice.outbreaks.validUntil'))] },
  }
  const checks = useFormErrors(advSchema, { ...form, titleEn: form.titles.en || '', actionEn: form.actions.en || '' })
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!checks.validate()) return
    setSaveError(''); setBusy(true)
    try {
      const body = { speciesCodes: form.speciesCodes, titles: form.titles, actions: form.actions, source: form.source,
        sourceDate: form.sourceDate, peopleRisk: form.peopleRisk, validUntil: form.validUntil }
      const saved = editing === 'new'
        ? await apiService.adminAddOutbreak({ ...body, stateCode: form.stateCode, districtCode: form.districtCode })
        : await apiService.adminUpdateOutbreak((editing as DistrictAdvice).id, body)
      setEditing(null)
      setNotice(t('farmAdvice.outbreaks.told', { count: saved?.told ?? 0, district: saved?.district || '' }))
      load()
    } catch (err) { setSaveError(userMessage(err, 'common.failedToSave')) }
    finally { setBusy(false) }
  }
  const withdraw = async (a: DistrictAdvice) => {
    if (!window.confirm(t('farmAdvice.outbreaks.withdrawConfirm', { district: a.district }))) return
    try { await apiService.adminWithdrawOutbreak(a.id); setNotice(t('farmAdvice.outbreaks.withdrawn')); load() } catch (err) { setError(userMessage(err, 'common.failedToSave')) }
  }

  return (
    <div className="card">
      <p className="fd-hint">{t('farmAdvice.outbreaks.intro')}</p>
      <div className="fd-row">
        <button type="button" className="btn btn-primary" onClick={openNew}>{t('farmAdvice.outbreaks.add')}</button>
        <label className="fd-row"><input type="checkbox" checked={showEnded} onChange={e => setShowEnded(e.target.checked)} /> {t('farmAdvice.outbreaks.showEnded')}</label>
      </div>
      {notice && <div className="alert alert-success" role="status">{notice}</div>}
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      {items.length === 0 ? <p className="empty-text">{t('farmAdvice.outbreaks.none')}</p> : items.map(a => (
        <div key={a.id} className={`fd-note ${a.withdrawnAt ? 'fd-note--quiet' : 'fd-note--warn'}`}>
          <h4>{localText(a.titles, lang)} <span className="fd-tag">{a.district}, {a.state}</span>{a.withdrawnAt && <span className="fd-tag">{t('farmAdvice.outbreaks.ended')}</span>}</h4>
          <p>{localText(a.actions, lang)}</p>
          <small>
            {a.speciesCodes.length ? a.speciesCodes.map(c => speciesLabel(c, t)).join(', ') : t('farmAdvice.outbreaks.allAnimals')}
            {' · '}{t('districtAdvice.source', { source: a.source, date: formatDate(a.sourceDate), until: formatDate(a.validUntil), district: a.district })}
            {a.peopleRisk ? ` · ${t('farmAdvice.outbreaks.peopleRiskShort')}` : ''}
            {' · '}{t('farmAdvice.outbreaks.version', { n: a.version })}
          </small>
          {!a.withdrawnAt && (
            <div className="fd-row">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => openEdit(a)}>{t('common.edit')}</button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => withdraw(a)}>{t('farmAdvice.withdraw')}</button>
            </div>
          )}
        </div>
      ))}

      <BottomSheet open={!!editing} title={editing === 'new' ? t('farmAdvice.outbreaks.add') : t('farmAdvice.outbreaks.edit')} onClose={() => setEditing(null)}>
        <form onSubmit={submit} noValidate>
          <RequiredLegend />
          {editing === 'new'
            ? <PlacePicker idPrefix="advice-place" required form={checks} stateCode={form.stateCode} districtCode={form.districtCode}
                onChange={p => setForm(f => ({ ...f, stateCode: p.stateCode, districtCode: p.districtCode }))} />
            : <p className="fd-hint">{t('farmAdvice.outbreaks.placeFixed', { district: (editing as DistrictAdvice | null)?.district || '' })}</p>}
          <fieldset className="form-group">
            <legend>{t('farmAdvice.outbreaks.animals')}</legend>
            <div className="chip-select-chips">
              {allSpecies.map(code => {
                const on = form.speciesCodes.includes(code)
                return <button key={code} type="button" className={`choice-chip ${on ? 'is-selected' : ''}`} aria-pressed={on} onClick={() => toggleSpecies(code)}>{speciesLabel(code, t)}</button>
              })}
            </div>
            <p className="fd-hint">{t('farmAdvice.outbreaks.animalsHint')}</p>
          </fieldset>
          <LangBoxes idPrefix="advice-title" label={t('farmAdvice.outbreaks.titleLabel')} value={form.titles} onChange={v => setForm(f => ({ ...f, titles: v }))} form={checks} name="titleEn" />
          <LangBoxes idPrefix="advice-action" label={t('farmAdvice.outbreaks.actionLabel')} value={form.actions} onChange={v => setForm(f => ({ ...f, actions: v }))} long form={checks} name="actionEn" />
          <label className="fd-row"><input type="checkbox" checked={form.peopleRisk} onChange={e => setForm(f => ({ ...f, peopleRisk: e.target.checked }))} /> {t('farmAdvice.outbreaks.peopleRisk')}</label>
          <FormField form={checks} name="source" label={t('farmAdvice.source')} required>
            {p => <input {...p} value={form.source} onChange={e => setForm(f => ({ ...f, source: e.target.value }))} placeholder={t('farmAdvice.sourcePlaceholder')} />}
          </FormField>
          <FormField form={checks} name="sourceDate" label={t('farmAdvice.outbreaks.sourceDate')} required>
            {p => <input {...p} type="date" value={form.sourceDate} onChange={e => setForm(f => ({ ...f, sourceDate: e.target.value }))} />}
          </FormField>
          <FormField form={checks} name="validUntil" label={t('farmAdvice.outbreaks.validUntil')} required>
            {p => <input {...p} type="date" value={form.validUntil} onChange={e => setForm(f => ({ ...f, validUntil: e.target.value }))} />}
          </FormField>
          <p className="fd-hint">{t('farmAdvice.outbreaks.neverDiagnose')}</p>
          <FormErrorSummary form={checks} />
          {saveError && <div className="alert alert-error" role="alert">{saveError}</div>}
          <button type="submit" className="btn btn-primary" disabled={busy}>{editing === 'new' ? t('farmAdvice.outbreaks.publish') : t('common.save')}</button>
        </form>
      </BottomSheet>
    </div>
  )
}

/**
 * Admin > Farm advice & rules (owner decision 2026-12-08: "a place to see and change these rules"). One page for what
 * the admin decides about farm data: the rules behind "prices near you" and farm devices, the fodder calendar per
 * state, and animal disease advice per district. States and districts themselves are in Master Data > Places.
 */
const FarmAdviceAdmin: React.FC = () => {
  const { t } = useTranslation()
  const [tab, setTab] = useState<Tab>('rules')
  const [states, setStates] = useState<StatePlace[]>([])
  useEffect(() => { apiService.listStates().then(setStates).catch(() => setStates([])) }, [])
  return (
    <div className="module-page">
      <div className="module-header">
        <h1>{t('farmAdvice.title')}</h1>
        <p>{t('farmAdvice.subtitle')}</p>
      </div>
      <ChipSelect label={t('farmAdvice.section')} value={tab} onChange={v => setTab(v as Tab)} options={[
        { value: 'rules', label: t('farmAdvice.tabs.rules') },
        { value: 'fodder', label: t('farmAdvice.tabs.fodder') },
        { value: 'outbreaks', label: t('farmAdvice.tabs.outbreaks') },
      ]} />
      {tab === 'rules' && <RulesTab />}
      {tab === 'fodder' && <FodderTab states={states} />}
      {tab === 'outbreaks' && <OutbreaksTab />}
    </div>
  )
}

export default FarmAdviceAdmin
