import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { useAuth } from '../../context/AuthContext'
import { useMasterData } from '../../context/MasterDataContext'
import { useNutritionEnabled } from '../../hooks/useNutritionEnabled'
import { useSaveAction } from '../../hooks/useSaveAction'
import { userMessage } from '../../utils/userMessage'
import { BottomSheet } from '../../components/mobile/BottomSheet'
import { ChipSelect } from '../../components/mobile/ChipSelect'
import { SaveState } from '../../components/mobile/SaveState'

type Tab = 'species' | 'factors' | 'foods' | 'unsafe' | 'recalls' | 'sets' | 'curves' | 'usage'
const METHANE_CLASSES = ['cattle_buffalo', 'sheep', 'goat', 'other_ruminant'] as const
const MODELS = ['companion_energy', 'ruminant_dm', 'monogastric_spec', 'aqua_biomass', 'equine_dm', 'guidance_only'] as const
const STATUSES = ['unvalidated', 'owner_approved', 'vet_validated', 'retired'] as const
const FOOD_KINDS = ['commercial_food', 'home_food', 'treat', 'forage', 'concentrate', 'mineral', 'supplement', 'compound_feed', 'aqua_feed'] as const
const BASES = ['per_1000kcal', 'per_kg_dm', 'percent_dm', 'per_day', 'per_kg_bw075', 'percent_bw', 'fraction', 'percent_milk', 'per_kg_bw', 'per_kg_gain', 'age_months'] as const
const LOCALES = [['labelHi', 'हिन्दी'], ['labelKn', 'ಕನ್ನಡ'], ['labelMl', 'മലയാളം'], ['labelTa', 'தமிழ்'], ['labelTe', 'తెలుగు']] as const

/**
 * Nutrition master data (admin). Everything the engine reads is data here, with its source, licence and status -
 * so the owner's vet can validate it later by flipping a status, and a licensed table (FEDIAF, NRC, NASEM, ICAR)
 * can be loaded without a code change (docs/NUTRITION_PLAN.md §12.1).
 */
const NutritionAdmin: React.FC = () => {
  const { t } = useTranslation()
  const { user } = useAuth()
  const { enabled, loading } = useNutritionEnabled(!!user)
  const [tab, setTab] = useState<Tab>('species')
  const [refresh, setRefresh] = useState(0)

  if (loading) return <div className="module-page nutri-page"><div className="loading-spinner">{t('nutrition.loading')}</div></div>
  if (!enabled) {
    return (
      <div className="module-page nutri-page">
        <div className="empty-state">
          <div className="empty-icon">🥣</div>
          <h2>{t('nutrition.off.title')}</h2>
          <p>{t('nutrition.admin.offBody')}</p>
        </div>
      </div>
    )
  }

  return (
    <div className="module-page nutri-page">
      <div className="module-header">
        <h1>{t('nutrition.admin.title')}</h1>
        <p className="subtitle">{t('nutrition.admin.subtitle')}</p>
      </div>
      <ChipSelect label={t('nutrition.admin.section')} value={tab} onChange={setTab} options={[
        { value: 'species', label: t('nutrition.admin.tabs.species') },
        { value: 'factors', label: t('nutrition.admin.tabs.factors') },
        { value: 'foods', label: t('nutrition.admin.tabs.foods') },
        { value: 'unsafe', label: t('nutrition.admin.tabs.unsafe') },
        { value: 'recalls', label: t('nutrition.admin.tabs.recalls') },
        { value: 'sets', label: t('nutrition.admin.tabs.sets') },
        { value: 'curves', label: t('nutrition.admin.tabs.curves') },
        { value: 'usage', label: t('nutrition.admin.tabs.usage') },
      ]} />
      <ApprovePending onDone={() => setRefresh(n => n + 1)} />
      <div key={refresh}>
        {tab === 'species' && <SpeciesModels />}
        {tab === 'curves' && <Curves />}
        {tab === 'factors' && <EnergyFactors />}
        {tab === 'foods' && <Foods />}
        {tab === 'unsafe' && <UnsafeFoods />}
        {tab === 'recalls' && <Recalls />}
        {tab === 'sets' && <RequirementSets />}
        {tab === 'usage' && <Usage />}
      </div>
    </div>
  )
}

// ─── Shared bits ─────────────────────────────────────────────────────────────

function useList<T>(fetcher: () => Promise<any>, pick: (res: any) => T[]) {
  const [items, setItems] = useState<T[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const reload = useCallback(() => {
    setLoading(true)
    fetcher().then(res => { setItems(pick(res)); setError('') })
      .catch(err => setError(userMessage(err, 'nutrition.errors.adminLoad')))
      .finally(() => setLoading(false))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { reload() }, [reload])
  return { items, error, loading, reload }
}

const StatusPill: React.FC<{ status: string }> = ({ status }) => {
  const { t } = useTranslation()
  return <span className={`nutri-pill status-${status}`}>{t(`nutrition.admin.status.${status}`)}</span>
}

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <label className="nutri-field"><span className="nutri-field-label">{label}</span>{children}</label>
)

// ─── Species -> model ────────────────────────────────────────────────────────

const SpeciesModels: React.FC = () => {
  const { t } = useTranslation()
  const { speciesLabel } = useMasterData()
  const list = useList<any>(() => apiService.nutritionAdminList('species'), r => r?.data?.items || [])
  const [search, setSearch] = useState('')
  const [rowError, setRowError] = useState('')
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return q ? list.items.filter(s => `${s.code} ${s.label} ${s.category || ''}`.toLowerCase().includes(q)) : list.items
  }, [list.items, search])
  const change = async (code: string, model: string) => {
    try { await apiService.nutritionAdminSetSpeciesModel(code, model); setRowError(''); list.reload() } catch (err) { setRowError(userMessage(err, 'nutrition.errors.adminSave')) }
  }
  const changeMethane = async (code: string, value: string) => {
    try { await apiService.nutritionAdminSetSpeciesMethaneClass(code, value || null); setRowError(''); list.reload() } catch (err) { setRowError(userMessage(err, 'nutrition.errors.adminSave')) }
  }
  /** NUT-078: the species' milk test warning limits. Empty = that warning is off for the species. */
  const changeMilkLimit = async (code: string, key: 'milkSccLimitK' | 'milkFprLimit' | 'milkBulkSccLimitK', raw: string, current: number | null) => {
    const value = raw.trim() === '' ? null : Number(raw.replace(',', '.'))
    if (value === current) return
    if (value !== null && (!Number.isFinite(value) || (key !== 'milkFprLimit' ? value < 10 || value > 5000 || !Number.isInteger(value) : value < 1 || value > 3))) {
      setRowError(key !== 'milkFprLimit'
        ? 'Cell count limit must be a whole number from 10 to 5000 (thousand cells per mL), or empty to switch the warning off.'
        : 'Fat-to-protein limit must be from 1 to 3, or empty to switch the warning off.')
      return
    }
    try { await apiService.nutritionAdminSetSpeciesMilkLimits(code, { [key]: value }); setRowError(''); list.reload() } catch (err) { setRowError(userMessage(err, 'nutrition.errors.adminSave')) }
  }
  return (
    <section className="nutri-card">
      <p className="nutri-hint">{t('nutrition.admin.speciesHelp')}</p>
      <p className="nutri-hint">{t('nutrition.admin.methaneHelp')}</p>
      <p className="nutri-hint">Milk test warnings (cattle, buffalo, goats, sheep ...): a milk test on the milk entry raises a high cell count alert when the
        cell count is above the limit for its species (thousand cells per mL; 200 is the National Mastitis Council cut-point for cows), and a short of energy
        after giving birth alert when fat divided by protein is above its limit in the first 60 days after giving birth (1.5 for cows). Empty = no warning for
        that species. Defaults: cattle 200 and 1.5, buffalo 200 (buffalo milk is rich by nature, so no ratio). Goat and sheep counts are naturally higher - set
        a limit only with your vet. Herd milk: a cell count written on a herd&apos;s own milk entry (a test of the farm&apos;s own pooled milk, not the
        whole society cooler) raises a herd alert above the herd limit - 400 by default for cattle and buffalo, the EU limit for raw cows&apos; milk.</p>
      <input className="search-input" type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder={t('nutrition.admin.searchSpecies')} aria-label={t('nutrition.admin.searchSpecies')} />
      {(list.error || rowError) && <div className="alert alert-error" role="alert">{list.error || rowError}</div>}
      {list.loading && <div className="loading-spinner">{t('nutrition.loading')}</div>}
      <ul className="nutri-list">
        {shown.map(s => (
          <li key={s.code} className="nutri-list-row">
            <span className="nutri-list-main"><span aria-hidden="true">{s.icon}</span> <strong>{speciesLabel(s.code, t)}</strong></span>
            <span className="nutri-list-meta">{s.category}</span>
            <select className="form-input nutri-select" value={s.nutritionModel} aria-label={t('nutrition.admin.modelFor', { species: s.label })} onChange={e => { void change(s.code, e.target.value) }}>
              {MODELS.map(m => <option key={m} value={m}>{t(`nutrition.modelNames.${m}`)}</option>)}
            </select>
            {s.nutritionModel === 'ruminant_dm' && (
              <select className="form-input nutri-select" value={s.methaneClass || ''} aria-label={t('nutrition.admin.methaneFor', { species: s.label })} onChange={e => { void changeMethane(s.code, e.target.value) }}>
                <option value="">{t('nutrition.admin.methaneNone')}</option>
                {METHANE_CLASSES.map(m => <option key={m} value={m}>{t(`nutrition.admin.methaneClasses.${m}`)}</option>)}
              </select>
            )}
            {s.nutritionModel === 'ruminant_dm' && (
              <span className="nutri-milk-limits">
                <label className="nutri-field"><span className="nutri-field-label">Cell count warning above (thousand/mL)</span>
                  <input key={`scc-${s.milkSccLimitK ?? ''}`} className="form-input" type="text" inputMode="numeric" defaultValue={s.milkSccLimitK ?? ''}
                    aria-label={`Cell count warning limit for ${s.label}`} onBlur={e => { void changeMilkLimit(s.code, 'milkSccLimitK', e.target.value, s.milkSccLimitK ?? null) }} />
                </label>
                <label className="nutri-field"><span className="nutri-field-label">Fat:protein warning above</span>
                  <input key={`fpr-${s.milkFprLimit ?? ''}`} className="form-input" type="text" inputMode="decimal" defaultValue={s.milkFprLimit ?? ''}
                    aria-label={`Fat-to-protein warning limit for ${s.label}`} onBlur={e => { void changeMilkLimit(s.code, 'milkFprLimit', e.target.value, s.milkFprLimit ?? null) }} />
                </label>
                <label className="nutri-field"><span className="nutri-field-label">Herd milk cell count warning above (thousand/mL)</span>
                  <input key={`bulk-${s.milkBulkSccLimitK ?? ''}`} className="form-input" type="text" inputMode="numeric" defaultValue={s.milkBulkSccLimitK ?? ''}
                    aria-label={`Herd milk cell count warning limit for ${s.label}`} onBlur={e => { void changeMilkLimit(s.code, 'milkBulkSccLimitK', e.target.value, s.milkBulkSccLimitK ?? null) }} />
                </label>
                <BreedMilkLimits code={s.code} label={s.label} />
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * NUT-253: a breed's own fat-to-protein limit. Healthy zebu milk (Sahiwal, Gir ...) is richer than a Holstein's, so those breeds start
 * at 1.7; a breed left empty uses the species' limit. Loaded only when opened.
 */
const BreedMilkLimits: React.FC<{ code: string; label: string }> = ({ code, label }) => {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<Array<{ id: string; name: string; milkFprLimit: number | null }> | null>(null)
  const [error, setError] = useState('')
  const load = useCallback(() => {
    apiService.nutritionAdminBreedMilkLimits(code)
      .then((res: any) => { setItems(res?.data?.items || []); setError('') })
      .catch(err => setError(userMessage(err, 'nutrition.errors.adminLoad')))
  }, [code])
  useEffect(() => { if (open && items === null) load() }, [open, items, load])
  const save = async (id: string, raw: string, current: number | null) => {
    const value = raw.trim() === '' ? null : Number(raw.replace(',', '.'))
    if (value === current) return
    if (value !== null && (!Number.isFinite(value) || value < 1 || value > 3)) { setError('A breed limit must be from 1 to 3, or empty to use the species limit.'); return }
    try { await apiService.nutritionAdminSetBreedMilkLimit(id, value); load() } catch (err) { setError(userMessage(err, 'nutrition.errors.adminSave')) }
  }
  return (
    <details className="nutri-breed-limits" onToggle={e => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>Fat:protein limit per breed</summary>
      <p className="nutri-hint">Empty = the {label} limit above. Zebu breeds start at 1.7: their healthy milk runs at about 1.45-1.65.</p>
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      {items === null && !error && <div className="loading-spinner">Loading breeds...</div>}
      {items?.length === 0 && <p className="nutri-hint">No breeds are listed for this species.</p>}
      {items?.map(b => (
        <label key={b.id} className="nutri-field"><span className="nutri-field-label">{b.name}</span>
          <input key={`b-${b.id}-${b.milkFprLimit ?? ''}`} className="form-input" type="text" inputMode="decimal" defaultValue={b.milkFprLimit ?? ''}
            aria-label={`Fat-to-protein warning limit for ${b.name}`} onBlur={e => { void save(b.id, e.target.value, b.milkFprLimit) }} />
        </label>
      ))}
    </details>
  )
}

// ─── Energy factors ──────────────────────────────────────────────────────────

const EnergyFactors: React.FC = () => {
  const { t } = useTranslation()
  const list = useList<any>(() => apiService.nutritionAdminList('energy-factors'), r => r?.data?.items || [])
  const [editing, setEditing] = useState<any | null>(null)
  return (
    <section className="nutri-card">
      <div className="nutri-card-head">
        <p className="nutri-hint">{t('nutrition.admin.factorsHelp')}</p>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setEditing({ speciesCode: '', factorKey: '', factor: '', source: '', status: 'unvalidated' })}>{t('nutrition.admin.add')}</button>
      </div>
      {list.error && <div className="alert alert-error" role="alert">{list.error}</div>}
      <ul className="nutri-list">
        {list.items.map(f => (
          <li key={f.id} className="nutri-list-row">
            <span className="nutri-list-main"><strong>{f.speciesCode}</strong> · {t(`nutrition.factorKeys.${f.factorKey}`, { defaultValue: f.factorKey })} · ×{f.factor}</span>
            <span className="nutri-list-meta">{f.source}{f.validatedByName ? ` · ${t('nutrition.admin.validatedBy', { name: f.validatedByName })}` : ''}</span>
            <StatusPill status={f.status} />
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing({ ...f, factor: String(f.factor) })}>{t('nutrition.admin.edit')}</button>
          </li>
        ))}
      </ul>
      {editing && (
        <EditSheet title={editing.id ? t('nutrition.admin.editFactor') : t('nutrition.admin.addFactor')} onClose={() => setEditing(null)}
          onSave={() => apiService.nutritionAdminSave('energy-factors', editing.id || null, editing.id
            ? { factor: Number(editing.factor), source: editing.source, status: editing.status }
            : { speciesCode: editing.speciesCode, factorKey: editing.factorKey, factor: Number(editing.factor), source: editing.source, status: editing.status })}
          onSaved={() => { setEditing(null); list.reload() }}>
          {!editing.id && (
            <>
              <Field label={t('nutrition.admin.species')}><input className="form-input" value={editing.speciesCode} onChange={e => setEditing({ ...editing, speciesCode: e.target.value })} /></Field>
              <Field label={t('nutrition.admin.factorKey')}><input className="form-input" value={editing.factorKey} onChange={e => setEditing({ ...editing, factorKey: e.target.value })} /></Field>
            </>
          )}
          <Field label={t('nutrition.admin.factor')}><input className="form-input" type="number" inputMode="decimal" step="0.1" min="0.1" max="10" value={editing.factor} onChange={e => setEditing({ ...editing, factor: e.target.value })} /></Field>
          <Field label={t('nutrition.admin.source')}><input className="form-input" value={editing.source} onChange={e => setEditing({ ...editing, source: e.target.value })} /></Field>
          <StatusChips value={editing.status} onChange={v => setEditing({ ...editing, status: v })} />
        </EditSheet>
      )}
    </section>
  )
}

const StatusChips: React.FC<{ value: string; onChange: (v: string) => void }> = ({ value, onChange }) => {
  const { t } = useTranslation()
  return <ChipSelect label={t('nutrition.admin.statusLabel')} value={value} onChange={onChange} options={STATUSES.map(s => ({ value: s, label: t(`nutrition.admin.status.${s}`) }))} />
}

/** One edit sheet for every master-data form: save, show the server's own words on failure, keep the form filled. */
const EditSheet: React.FC<{ title: string; onClose: () => void; onSave: () => Promise<unknown>; onSaved: () => void; children: React.ReactNode }> = ({ title, onClose, onSave, onSaved, children }) => {
  const { t } = useTranslation()
  const save = useSaveAction(onSave, t('nutrition.errors.adminSave'))
  return (
    <BottomSheet open title={title} onClose={onClose}>
      <div className="record-sheet">
        {children}
        <SaveState status={save.status} error={save.error} offline={save.offline} onRetry={save.retry} />
        <div className="record-sheet-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-primary" disabled={save.status === 'saving'} onClick={async () => { if (await save.run()) onSaved() }}>{t('common.save')}</button>
        </div>
      </div>
    </BottomSheet>
  )
}

const LocaleLabelFields: React.FC<{ value: any; onChange: (v: any) => void }> = ({ value, onChange }) => {
  const { t } = useTranslation()
  return (
    <details className="nutri-details">
      <summary>{t('nutrition.admin.otherLanguages')}</summary>
      {LOCALES.map(([key, name]) => (
        <Field key={key} label={name}><input className="form-input" maxLength={200} value={value[key] || ''} onChange={e => onChange({ ...value, [key]: e.target.value })} /></Field>
      ))}
    </details>
  )
}

// ─── Foods ───────────────────────────────────────────────────────────────────

const Foods: React.FC = () => {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const [items, setItems] = useState<any[]>([])
  const [total, setTotal] = useState(0)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState<any | null>(null)
  const load = useCallback(() => {
    apiService.nutritionAdminFoods({ search: search.trim() || undefined, limit: 100 })
      .then((res: any) => { setItems(res?.data?.items || []); setTotal(res?.data?.total || 0); setError('') })
      .catch(err => setError(userMessage(err, 'nutrition.errors.adminLoad')))
  }, [search])
  useEffect(() => { const timer = window.setTimeout(load, 300); return () => window.clearTimeout(timer) }, [load])
  return (
    <section className="nutri-card">
      <div className="nutri-card-head">
        <input className="search-input" type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder={t('nutrition.admin.searchFoods')} aria-label={t('nutrition.admin.searchFoods')} />
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setEditing({ label: '', kind: 'home_food', models: ['companion_energy'], kcalPer100g: '', source: '', status: 'unvalidated', isActive: true })}>{t('nutrition.admin.add')}</button>
      </div>
      <p className="nutri-list-meta">{t('nutrition.admin.count', { shown: items.length, total })}</p>
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      <ul className="nutri-list">
        {items.map(f => (
          <li key={f.id} className="nutri-list-row">
            <span className="nutri-list-main"><strong>{f.label}</strong>{!f.isActive && ` · ${t('nutrition.admin.inactive')}`}</span>
            <span className="nutri-list-meta">{t(`nutrition.foodKinds.${f.kind}`)} · {f.kcalPer100g !== null ? t('nutrition.plan.kcalValue', { kcal: f.kcalPer100g }) : t('nutrition.plan.kcalUnknown')}</span>
            <StatusPill status={f.status} />
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing({ ...f, kcalPer100g: f.kcalPer100g ?? '' })}>{t('nutrition.admin.edit')}</button>
          </li>
        ))}
      </ul>
      {editing && (
        <EditSheet title={editing.id ? t('nutrition.admin.editFood') : t('nutrition.admin.addFood')} onClose={() => setEditing(null)}
          onSave={() => apiService.nutritionAdminSave('foods', editing.id || null, {
            label: editing.label, labelHi: editing.labelHi, labelKn: editing.labelKn, labelMl: editing.labelMl, labelTa: editing.labelTa, labelTe: editing.labelTe,
            kind: editing.kind, models: editing.models, kcalPer100g: editing.kcalPer100g === '' ? null : Number(editing.kcalPer100g),
            source: editing.source, licence: editing.licence, status: editing.status, aflatoxinRisk: !!editing.aflatoxinRisk, ...(editing.id ? { isActive: editing.isActive } : {}),
          })}
          onSaved={() => { setEditing(null); load() }}>
          <Field label={t('nutrition.admin.name')}><input className="form-input" maxLength={200} value={editing.label} onChange={e => setEditing({ ...editing, label: e.target.value })} /></Field>
          <LocaleLabelFields value={editing} onChange={setEditing} />
          <Field label={t('nutrition.admin.kind')}>
            <select className="form-input" value={editing.kind} onChange={e => setEditing({ ...editing, kind: e.target.value })}>
              {FOOD_KINDS.map(k => <option key={k} value={k}>{t(`nutrition.foodKinds.${k}`)}</option>)}
            </select>
          </Field>
          <fieldset className="nutri-fieldset">
            <legend className="nutri-field-label">{t('nutrition.admin.usedFor')}</legend>
            {MODELS.map(m => (
              <label key={m} className="nutri-check">
                <input type="checkbox" checked={(editing.models || []).includes(m)}
                  onChange={e => setEditing({ ...editing, models: e.target.checked ? [...(editing.models || []), m] : (editing.models || []).filter((x: string) => x !== m) })} />
                <span>{t(`nutrition.modelNames.${m}`)}</span>
              </label>
            ))}
          </fieldset>
          {['concentrate', 'compound_feed', 'forage', 'supplement'].includes(editing.kind) && (
            <label className="nutri-check"><input type="checkbox" checked={!!editing.aflatoxinRisk} onChange={e => setEditing({ ...editing, aflatoxinRisk: e.target.checked })} />
              <span>Can carry aflatoxin - a farm&apos;s stock of it held over 30 days (14 in June to December) shows a mould caution</span></label>
          )}
          <Field label={t('nutrition.plan.kcalPer100g')}><input className="form-input" type="number" inputMode="decimal" min="0" max="1000" value={editing.kcalPer100g} onChange={e => setEditing({ ...editing, kcalPer100g: e.target.value })} /></Field>
          <Field label={t('nutrition.admin.source')}><input className="form-input" value={editing.source || ''} onChange={e => setEditing({ ...editing, source: e.target.value })} /></Field>
          <Field label={t('nutrition.admin.licence')}><input className="form-input" value={editing.licence || ''} onChange={e => setEditing({ ...editing, licence: e.target.value })} /></Field>
          <StatusChips value={editing.status} onChange={v => setEditing({ ...editing, status: v })} />
          {editing.id && (
            <label className="nutri-check"><input type="checkbox" checked={!!editing.isActive} onChange={e => setEditing({ ...editing, isActive: e.target.checked })} /><span>{t('nutrition.admin.active')}</span></label>
          )}
        </EditSheet>
      )}
    </section>
  )
}

// ─── Unsafe foods ────────────────────────────────────────────────────────────

const UnsafeFoods: React.FC = () => {
  const { t } = useTranslation()
  const list = useList<any>(() => apiService.nutritionAdminList('unsafe-foods'), r => r?.data?.items || [])
  const [editing, setEditing] = useState<any | null>(null)
  return (
    <section className="nutri-card">
      <div className="nutri-card-head">
        <p className="nutri-hint">{t('nutrition.admin.unsafeHelp')}</p>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setEditing({ code: '', speciesCode: '', label: '', matchTerms: '', severity: 'danger', source: '', status: 'unvalidated', isActive: true })}>{t('nutrition.admin.add')}</button>
      </div>
      {list.error && <div className="alert alert-error" role="alert">{list.error}</div>}
      <ul className="nutri-list">
        {list.items.map(u => (
          <li key={u.id} className="nutri-list-row">
            <span className="nutri-list-main"><strong>{u.speciesCode}</strong> · {u.label}{!u.isActive && ` · ${t('nutrition.admin.inactive')}`}</span>
            <span className="nutri-list-meta">{t(`nutrition.admin.severity.${u.severity}`)} · {(u.matchTerms || []).join(', ')}</span>
            <StatusPill status={u.status} />
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing({ ...u, matchTerms: (u.matchTerms || []).join(', ') })}>{t('nutrition.admin.edit')}</button>
          </li>
        ))}
      </ul>
      {editing && (
        <EditSheet title={editing.id ? t('nutrition.admin.editUnsafe') : t('nutrition.admin.addUnsafe')} onClose={() => setEditing(null)}
          onSave={() => apiService.nutritionAdminSave('unsafe-foods', editing.id || null, {
            ...(editing.id ? {} : { code: editing.code, speciesCode: editing.speciesCode }),
            label: editing.label, labelHi: editing.labelHi, labelKn: editing.labelKn, labelMl: editing.labelMl, labelTa: editing.labelTa, labelTe: editing.labelTe,
            matchTerms: String(editing.matchTerms || '').split(',').map((s: string) => s.trim()).filter(Boolean),
            severity: editing.severity, source: editing.source, status: editing.status, ...(editing.id ? { isActive: editing.isActive } : {}),
          })}
          onSaved={() => { setEditing(null); list.reload() }}>
          {!editing.id && (
            <>
              <Field label={t('nutrition.admin.code')}><input className="form-input" value={editing.code} onChange={e => setEditing({ ...editing, code: e.target.value })} /></Field>
              <Field label={t('nutrition.admin.species')}><input className="form-input" value={editing.speciesCode} onChange={e => setEditing({ ...editing, speciesCode: e.target.value })} /></Field>
            </>
          )}
          <Field label={t('nutrition.admin.name')}><input className="form-input" maxLength={200} value={editing.label} onChange={e => setEditing({ ...editing, label: e.target.value })} /></Field>
          <LocaleLabelFields value={editing} onChange={setEditing} />
          <Field label={t('nutrition.admin.matchTerms')}><input className="form-input" value={editing.matchTerms} onChange={e => setEditing({ ...editing, matchTerms: e.target.value })} /></Field>
          <ChipSelect label={t('nutrition.admin.severityLabel')} variant="segmented" value={editing.severity} onChange={v => setEditing({ ...editing, severity: v })}
            options={[{ value: 'danger', label: t('nutrition.admin.severity.danger') }, { value: 'caution', label: t('nutrition.admin.severity.caution') }]} />
          <Field label={t('nutrition.admin.source')}><input className="form-input" value={editing.source} onChange={e => setEditing({ ...editing, source: e.target.value })} /></Field>
          <StatusChips value={editing.status} onChange={v => setEditing({ ...editing, status: v })} />
          {editing.id && (
            <label className="nutri-check"><input type="checkbox" checked={!!editing.isActive} onChange={e => setEditing({ ...editing, isActive: e.target.checked })} /><span>{t('nutrition.admin.active')}</span></label>
          )}
        </EditSheet>
      )}
    </section>
  )
}

// ─── Recalls (NUT-089) ───────────────────────────────────────────────────────

const Recalls: React.FC = () => {
  const { t } = useTranslation()
  const list = useList<any>(() => apiService.nutritionAdminRecalls(), r => r?.data?.items || [])
  const [editing, setEditing] = useState<{ product: string; matchTerms: string; batches: string; reason: string } | null>(null)
  const [note, setNote] = useState('')
  const [rowError, setRowError] = useState('')
  const withdraw = async (id: string) => {
    try { await apiService.nutritionAdminWithdrawRecall(id); setRowError(''); list.reload() } catch (err) { setRowError(userMessage(err, 'nutrition.errors.adminSave')) }
  }
  return (
    <section className="nutri-card">
      <div className="nutri-card-head">
        <p className="nutri-hint">{t('nutrition.admin.recallHelp')}</p>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => { setNote(''); setEditing({ product: '', matchTerms: '', batches: '', reason: '' }) }}>{t('nutrition.admin.add')}</button>
      </div>
      {note && <p className="nutri-note" role="status">{note}</p>}
      {(list.error || rowError) && <div className="alert alert-error" role="alert">{list.error || rowError}</div>}
      {!list.loading && list.items.length === 0 && <p className="nutri-empty">{t('nutrition.admin.noRecalls')}</p>}
      <ul className="nutri-list">
        {list.items.map(r => (
          <li key={r.id} className="nutri-list-row">
            <span className="nutri-list-main"><strong>{r.product}</strong>{r.batches ? ` · ${t('nutrition.admin.recallBatches', { batches: r.batches })}` : ''}</span>
            <span className="nutri-list-meta">{r.withdrawnAt ? t('nutrition.admin.recallWithdrawn') : t('nutrition.admin.recallAnimals', { count: r.animals })} · {r.reason}</span>
            {!r.withdrawnAt && <button type="button" className="btn btn-secondary btn-sm" onClick={() => { void withdraw(r.id) }}>{t('nutrition.admin.recallWithdraw')}</button>}
          </li>
        ))}
      </ul>
      {editing && (
        <EditSheet title={t('nutrition.admin.addRecall')} onClose={() => setEditing(null)}
          onSave={async () => {
            const res: any = await apiService.nutritionAdminAddRecall({
              product: editing.product, reason: editing.reason, batches: editing.batches || undefined,
              matchTerms: editing.matchTerms.split(',').map(s => s.trim()).filter(Boolean),
            })
            setNote(t('nutrition.admin.recallTold', { count: res?.data?.told || 0 }))
          }}
          onSaved={() => { setEditing(null); list.reload() }}>
          <Field label={t('nutrition.admin.recallProduct')}><input className="form-input" maxLength={200} value={editing.product} onChange={e => setEditing({ ...editing, product: e.target.value })} /></Field>
          <Field label={t('nutrition.admin.recallOtherNames')}><input className="form-input" value={editing.matchTerms} onChange={e => setEditing({ ...editing, matchTerms: e.target.value })} /></Field>
          <Field label={t('nutrition.admin.recallBatchField')}><input className="form-input" maxLength={500} value={editing.batches} onChange={e => setEditing({ ...editing, batches: e.target.value })} /></Field>
          <Field label={t('nutrition.admin.recallReason')}><textarea className="form-input" rows={3} maxLength={1000} value={editing.reason} onChange={e => setEditing({ ...editing, reason: e.target.value })} /></Field>
        </EditSheet>
      )}
    </section>
  )
}

// ─── Requirement sets ────────────────────────────────────────────────────────

const RequirementSets: React.FC = () => {
  const { t } = useTranslation()
  const list = useList<any>(() => apiService.nutritionAdminList('requirement-sets'), r => r?.data?.items || [])
  const [editing, setEditing] = useState<any | null>(null)
  const [error, setError] = useState('')
  const open = async (id: string) => {
    try { const res: any = await apiService.nutritionAdminRequirementSet(id); setEditing(res?.data); setError('') } catch (err) { setError(userMessage(err, 'nutrition.errors.adminLoad')) }
  }
  const setRow = (i: number, patch: any) => setEditing({ ...editing, requirements: editing.requirements.map((r: any, k: number) => (k === i ? { ...r, ...patch } : r)) })
  const num = (v: unknown) => (v === '' || v === null || v === undefined ? null : Number(v))
  return (
    <section className="nutri-card">
      <div className="nutri-card-head">
        <p className="nutri-hint">{t('nutrition.admin.setsHelp')}</p>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setEditing({ code: '', nutritionModel: 'companion_energy', speciesCode: '', lifeStage: '', title: '', source: '', sourceUrl: '', licence: '', status: 'unvalidated', requirements: [] })}>{t('nutrition.admin.add')}</button>
      </div>
      {(list.error || error) && <div className="alert alert-error" role="alert">{list.error || error}</div>}
      {list.items.length === 0 && !list.loading && <p className="nutri-empty">{t('nutrition.admin.setsEmpty')}</p>}
      <ul className="nutri-list">
        {list.items.map(s => (
          <li key={s.id} className="nutri-list-row">
            <span className="nutri-list-main"><strong>{s.title}</strong></span>
            <span className="nutri-list-meta">{t(`nutrition.modelNames.${s.nutritionModel}`)}{s.speciesCode ? ` · ${s.speciesCode}` : ''} · v{s.version} · {t('nutrition.admin.rows', { count: s.rows || 0 })}</span>
            <StatusPill status={s.status} />
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { void open(s.id) }}>{t('nutrition.admin.edit')}</button>
          </li>
        ))}
      </ul>
      {editing && (
        <EditSheet title={editing.id ? t('nutrition.admin.editSet') : t('nutrition.admin.addSet')} onClose={() => setEditing(null)}
          onSave={() => apiService.nutritionAdminSave('requirement-sets', editing.id || null, {
            ...(editing.id ? {} : { code: editing.code }),
            nutritionModel: editing.nutritionModel, speciesCode: editing.speciesCode || null, lifeStage: editing.lifeStage || null,
            title: editing.title, source: editing.source, sourceUrl: editing.sourceUrl || null, licence: editing.licence || null, status: editing.status,
            requirements: editing.requirements.map((r: any) => ({ nutrient: r.nutrient, basis: r.basis, minValue: num(r.minValue), maxValue: num(r.maxValue), unit: r.unit, notes: r.notes || null })),
          })}
          onSaved={() => { setEditing(null); list.reload() }}>
          {!editing.id && <Field label={t('nutrition.admin.code')}><input className="form-input" value={editing.code} onChange={e => setEditing({ ...editing, code: e.target.value })} /></Field>}
          <Field label={t('nutrition.admin.setTitle')}><input className="form-input" value={editing.title} onChange={e => setEditing({ ...editing, title: e.target.value })} /></Field>
          <Field label={t('nutrition.admin.model')}>
            <select className="form-input" value={editing.nutritionModel} onChange={e => setEditing({ ...editing, nutritionModel: e.target.value })}>
              {MODELS.map(m => <option key={m} value={m}>{t(`nutrition.modelNames.${m}`)}</option>)}
            </select>
          </Field>
          <Field label={t('nutrition.admin.species')}><input className="form-input" value={editing.speciesCode || ''} onChange={e => setEditing({ ...editing, speciesCode: e.target.value })} /></Field>
          <Field label={t('nutrition.admin.lifeStage')}><input className="form-input" value={editing.lifeStage || ''} onChange={e => setEditing({ ...editing, lifeStage: e.target.value })} /></Field>
          <Field label={t('nutrition.admin.source')}><input className="form-input" value={editing.source} onChange={e => setEditing({ ...editing, source: e.target.value })} /></Field>
          <Field label={t('nutrition.admin.licence')}><input className="form-input" value={editing.licence || ''} onChange={e => setEditing({ ...editing, licence: e.target.value })} /></Field>
          <StatusChips value={editing.status} onChange={v => setEditing({ ...editing, status: v })} />
          <div className="nutri-subsection">
            <h4 className="nutri-sub-title">{t('nutrition.admin.requirements')}</h4>
            {editing.requirements.map((r: any, i: number) => (
              <div key={i} className="nutri-req-row">
                <input className="form-input" aria-label={t('nutrition.admin.nutrient')} placeholder={t('nutrition.admin.nutrient')} value={r.nutrient} onChange={e => setRow(i, { nutrient: e.target.value })} />
                <select className="form-input" aria-label={t('nutrition.admin.basis')} value={r.basis} onChange={e => setRow(i, { basis: e.target.value })}>
                  {BASES.map(b => <option key={b} value={b}>{t(`nutrition.admin.bases.${b}`)}</option>)}
                </select>
                <input className="form-input" type="number" inputMode="decimal" aria-label={t('nutrition.admin.min')} placeholder={t('nutrition.admin.min')} value={r.minValue ?? ''} onChange={e => setRow(i, { minValue: e.target.value })} />
                <input className="form-input" type="number" inputMode="decimal" aria-label={t('nutrition.admin.max')} placeholder={t('nutrition.admin.max')} value={r.maxValue ?? ''} onChange={e => setRow(i, { maxValue: e.target.value })} />
                <input className="form-input" aria-label={t('nutrition.admin.unit')} placeholder={t('nutrition.admin.unit')} value={r.unit} onChange={e => setRow(i, { unit: e.target.value })} />
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing({ ...editing, requirements: editing.requirements.filter((_: any, k: number) => k !== i) })} aria-label={t('nutrition.plan.remove')}>✕</button>
              </div>
            ))}
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing({ ...editing, requirements: [...editing.requirements, { nutrient: '', basis: 'per_1000kcal', minValue: '', maxValue: '', unit: 'g' }] })}>{t('nutrition.admin.addRow')}</button>
          </div>
        </EditSheet>
      )}
    </section>
  )
}

// ─── Approve everything pending (owner decision 2026-11-22: approve now, vet review later) ─────

const ApprovePending: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const { t } = useTranslation()
  const [result, setResult] = useState('')
  const save = useSaveAction(async () => {
    const res: any = await apiService.nutritionAdminApprovePending()
    const total = Object.values(res?.data || {}).reduce((s: number, n: any) => s + Number(n || 0), 0)
    setResult(t('nutrition.admin.approvedCount', { count: total }))
    onDone()
  }, t('nutrition.errors.adminSave'))
  return (
    <div className="nutri-card-head">
      <p className="nutri-hint">{t('nutrition.admin.approveHelp')}</p>
      <button type="button" className="btn btn-secondary btn-sm" disabled={save.status === 'saving'} onClick={() => { void save.run() }}>
        ✅ {t('nutrition.admin.approveAll')}
      </button>
      {save.status === 'failed' && <p className="nutri-note is-warning" role="status">{save.error}</p>}
      {result && save.status === 'saved' && <p className="nutri-hint" role="status">{result}</p>}
    </div>
  )
}

// ─── Feeding curves (flocks, pig batches, ponds) ─────────────────────────────

const Curves: React.FC = () => {
  const { t } = useTranslation()
  const list = useList<any>(() => apiService.nutritionAdminCurves(), r => r?.data?.items || [])
  const [editing, setEditing] = useState<any | null>(null)
  const band = (c: any) => (c.basis === 'per_head'
    ? t('nutrition.admin.curveAge', { from: c.ageFromDays, to: c.ageToDays })
    : t('nutrition.admin.curveWeight', { from: c.weightFromG, to: c.weightToG }))
  const value = (c: any) => (c.basis === 'per_head'
    ? t('nutrition.admin.curvePerHead', { g: c.gramsPerHeadDay })
    : t('nutrition.admin.curveRate', { pct: c.ratePctBiomass }))
  return (
    <section className="nutri-card">
      <p className="nutri-hint">{t('nutrition.admin.curvesHelp')}</p>
      {list.error && <div className="alert alert-error" role="alert">{list.error}</div>}
      <ul className="nutri-list">
        {list.items.map(c => (
          <li key={c.id} className="nutri-list-row">
            <span className="nutri-list-main"><strong>{c.title}</strong> · {band(c)}</span>
            <span className="nutri-list-meta">{value(c)}{c.feedType ? ` · ${c.feedType}` : ''}</span>
            <StatusPill status={c.status} />
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing({ ...c })}>{t('nutrition.admin.edit')}</button>
          </li>
        ))}
      </ul>
      {editing && (
        <EditSheet title={`${editing.title} · ${band(editing)}`} onClose={() => setEditing(null)}
          onSave={() => apiService.nutritionAdminSaveCurve(editing.id, editing.basis === 'per_head'
            ? { gramsPerHeadDay: Number(editing.gramsPerHeadDay), feedType: editing.feedType || null, status: editing.status }
            : { ratePctBiomass: Number(editing.ratePctBiomass), feedType: editing.feedType || null, status: editing.status })}
          onSaved={() => { setEditing(null); list.reload() }}>
          {editing.basis === 'per_head'
            ? <Field label={t('nutrition.admin.gramsPerHead')}><input className="form-input" type="number" inputMode="decimal" min="0" value={editing.gramsPerHeadDay ?? ''} onChange={e => setEditing({ ...editing, gramsPerHeadDay: e.target.value })} /></Field>
            : <Field label={t('nutrition.admin.ratePct')}><input className="form-input" type="number" inputMode="decimal" min="0" max="30" step="0.1" value={editing.ratePctBiomass ?? ''} onChange={e => setEditing({ ...editing, ratePctBiomass: e.target.value })} /></Field>}
          <Field label={t('nutrition.admin.feedType')}><input className="form-input" maxLength={40} value={editing.feedType || ''} onChange={e => setEditing({ ...editing, feedType: e.target.value })} /></Field>
          <StatusChips value={editing.status} onChange={v => setEditing({ ...editing, status: v })} />
        </EditSheet>
      )}
    </section>
  )
}

// ─── Usage ───────────────────────────────────────────────────────────────────

const Usage: React.FC = () => {
  const { t } = useTranslation()
  const [days, setDays] = useState('30')
  const [data, setData] = useState<any>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    apiService.nutritionAdminUsage(Number(days))
      .then((res: any) => { setData(res?.data || null); setError('') })
      .catch(err => setError(userMessage(err, 'nutrition.errors.adminLoad')))
  }, [days])
  return (
    <section className="nutri-card">
      <p className="nutri-hint">{t('nutrition.admin.usageHelp')}</p>
      <ChipSelect label={t('nutrition.admin.period')} variant="segmented" value={days} onChange={setDays}
        options={[{ value: '7', label: t('nutrition.admin.days', { count: 7 }) }, { value: '30', label: t('nutrition.admin.days', { count: 30 }) }, { value: '90', label: t('nutrition.admin.days', { count: 90 }) }]} />
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      {data && (
        <>
          <p className="nutri-big">{t('nutrition.admin.activeUsers', { count: data.activeUsers })}</p>
          {data.quality?.coveragePct !== null && data.quality?.coveragePct !== undefined && <p className="nutri-hint">{t('nutrition.admin.coverageLine', { covered: data.quality.withPlan, total: data.quality.animals, pct: data.quality.coveragePct })}</p>}
          {data.quality?.overridePct !== null && data.quality?.overridePct !== undefined && <p className="nutri-hint">{t('nutrition.admin.overrideLine', { changed: data.quality.changedPlans, reviewed: data.quality.reviewedPlans, pct: data.quality.overridePct })}</p>}
          {data.events.length === 0 ? <p className="nutri-empty">{t('nutrition.admin.noUsage')}</p> : (
            <ul className="nutri-list">
              {data.events.map((e: any) => (
                <li key={`${e.event}-${e.role}`} className="nutri-list-row">
                  <span className="nutri-list-main">{t(`nutrition.admin.events.${e.event}`, { defaultValue: e.event })}</span>
                  <span className="nutri-list-meta">{e.role}</span>
                  <strong>{e.count}</strong>
                </li>
              ))}
            </ul>
          )}
          <h4 className="nutri-sub-title">{t('nutrition.admin.activePlans')}</h4>
          <ul className="nutri-list">
            {data.activePlans.map((p: any) => (
              <li key={`${p.model}-${p.validation}`} className="nutri-list-row">
                <span className="nutri-list-main">{t(`nutrition.modelNames.${p.model}`)}</span>
                <span className="nutri-list-meta">{p.validation === 'vet_reviewed' ? t('nutrition.plan.reviewed') : t('nutrition.plan.suggested')}</span>
                <strong>{p.count}</strong>
              </li>
            ))}
          </ul>
          <h4 className="nutri-sub-title">{t('nutrition.admin.collectedTitle')}</h4>
          <p className="nutri-hint">{t('nutrition.admin.collectedHelp')}</p>
          {(data.collected || []).length === 0 ? <p className="nutri-empty">{t('nutrition.admin.noAlerts')}</p> : (
            <ul className="nutri-list">
              {data.collected.map((c: any) => (
                <li key={c.type} className="nutri-list-row">
                  <span className="nutri-list-main">{t(`nutrition.flags.${c.type}.short`, { defaultValue: c.type })}</span>
                  <strong>{t('nutrition.admin.collectedCount', { count: c.answered })}</strong>
                </li>
              ))}
            </ul>
          )}
          <h4 className="nutri-sub-title">{t('nutrition.admin.alertQuality')}</h4>
          <p className="nutri-hint">{t('nutrition.admin.alertQualityHelp')}</p>
          {(data.alerts || []).length === 0 ? <p className="nutri-empty">{t('nutrition.admin.noAlerts')}</p> : (
            <ul className="nutri-list">
              {data.alerts.map((a: any) => (
                <li key={a.type} className="nutri-list-row">
                  <span className="nutri-list-main">{t(`nutrition.flags.${a.type}.short`, { defaultValue: a.type })}</span>
                  <span className="nutri-list-meta">{t('nutrition.admin.alertCounts', { open: a.open, confirmed: a.confirmed, falseAlarm: a.falseAlarm, resolved: a.resolved })}</span>
                  <strong>{a.hitRatePct === null ? '-' : `${a.hitRatePct}%`}</strong>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}

export default NutritionAdmin
