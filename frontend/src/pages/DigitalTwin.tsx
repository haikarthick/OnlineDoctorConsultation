import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import apiService from '../services/api'
import { viewOnlyLock } from '../hooks/useViewOnly'
import { useFormErrors, FormField, chosen, required, numberBetween, type FormSchema, type Rule } from '../forms'
import { ChipSelect } from '../components/mobile/ChipSelect'
import { RowActions, ConfirmDeleteSheet, EditFieldsSheet, textOrEmpty, type SheetField } from '../components/mobile/RowActions'
import { useMyFarmRole } from '../hooks/useMyFarmRole'
import { fieldText, mayChangeFarmRecords } from '../utils/recordForm'
import { userMessage } from '../utils/userMessage'
import { appLocale } from '../utils/appLocale'
import type { Enterprise, DigitalTwin, SimulationRun, FarmSnapshot, DigitalTwinDashboard, ScenarioType } from '../types'
import './ModulePage.css'
import './DigitalTwin.css'

/**
 * Digital Twin: a live copy of the farm made from its own records, and "what if" plans run on it.
 * Every number about the farm comes from the server's snapshot of real records (backend services/digitalTwin/snapshot.ts);
 * a number the records do not hold says "not recorded yet" and where to record it, never a made-up value.
 */

const SCENARIOS: { value: ScenarioType; icon: string }[] = [
  { value: 'disease_spread', icon: '🦠' },
  { value: 'resource_optimization', icon: '👷' },
  { value: 'financial_forecast', icon: '💰' },
  { value: 'capacity_planning', icon: '🏠' },
]
const TWIN_TYPES = ['farm', 'herd', 'facility', 'supply_chain'] as const

/** fact = a number about the farm (from records, or typed); assumption = about the scenario (a starting guess); ask = only the person knows. */
type ParamKind = 'fact' | 'optionalFact' | 'assumption' | 'ask'
interface ParamDef { key: string; kind: ParamKind; snap?: keyof FarmSnapshot; percent?: boolean; min: number; max: number; step?: string }

const PARAMS: Record<ScenarioType, ParamDef[]> = {
  disease_spread: [
    { key: 'animals', kind: 'fact', snap: 'headCount', min: 2, max: 10000000, step: '1' },
    { key: 'vaccinationRate', kind: 'fact', snap: 'vaccinationCoverage', percent: true, min: 0, max: 100 },
    { key: 'initialInfected', kind: 'assumption', min: 1, max: 10000000, step: '1' },
    { key: 'infectionRate', kind: 'assumption', min: 0, max: 10 },
    { key: 'recoveryDays', kind: 'assumption', min: 1, max: 365 },
    { key: 'simulationDays', kind: 'assumption', min: 1, max: 365, step: '1' },
  ],
  resource_optimization: [
    { key: 'animals', kind: 'fact', snap: 'headCount', min: 1, max: 10000000, step: '1' },
    { key: 'workers', kind: 'fact', snap: 'workers', min: 1, max: 100000, step: '1' },
    { key: 'maxAnimalsPerWorker', kind: 'ask', min: 0.1, max: 1000000 },
    { key: 'feedKgPerDay', kind: 'optionalFact', snap: 'feedKgPerDay', min: 0, max: 100000000 },
    { key: 'feedStockKg', kind: 'optionalFact', snap: 'feedStockKg', min: 0, max: 1000000000 },
  ],
  financial_forecast: [
    { key: 'monthlyRevenue', kind: 'fact', snap: 'monthlyIncome', min: 0, max: 100000000000 },
    { key: 'monthlyCost', kind: 'fact', snap: 'monthlyCost', min: 0, max: 100000000000 },
    { key: 'growthRate', kind: 'assumption', percent: true, min: -100, max: 100 },
    { key: 'costGrowthRate', kind: 'assumption', percent: true, min: -100, max: 100 },
    { key: 'months', kind: 'assumption', min: 1, max: 60, step: '1' },
  ],
  capacity_planning: [
    { key: 'currentAnimals', kind: 'fact', snap: 'headCount', min: 0, max: 10000000, step: '1' },
    { key: 'maxCapacity', kind: 'fact', snap: 'capacity', min: 1, max: 10000000, step: '1' },
    { key: 'growthPerMonth', kind: 'fact', snap: 'netChangePerMonth', min: -1000000, max: 1000000 },
    { key: 'months', kind: 'assumption', min: 1, max: 60, step: '1' },
  ],
}

type Fmt = 'count' | 'percent' | 'money' | 'kg' | 'days' | 'month' | 'decimal' | 'yesno'
/** What each result shows: the summary tiles, and at most four columns so the table fits a phone. */
const RESULT_VIEW: Record<ScenarioType, { summary: [string, Fmt][]; columns: [string, Fmt][] }> = {
  disease_spread: {
    summary: [['peakSick', 'count'], ['peakDay', 'days'], ['totalFallSick', 'count'], ['neverSick', 'count'], ['protectedByVaccination', 'count']],
    columns: [['day', 'count'], ['atRisk', 'count'], ['sick', 'count'], ['recovered', 'count']],
  },
  resource_optimization: {
    summary: [['currentWorkers', 'count'], ['recommendedWorkers', 'count'], ['animalsPerWorkerNow', 'decimal'], ['feedPerAnimalKg', 'kg'], ['feedDaysLeft', 'days']],
    columns: [['workers', 'count'], ['animalsPerWorker', 'decimal'], ['withinLimit', 'yesno']],
  },
  financial_forecast: {
    summary: [['totalIncome', 'money'], ['totalCost', 'money'], ['netProfit', 'money'], ['avgMonthlyProfit', 'money'], ['firstLossMonth', 'month']],
    columns: [['month', 'month'], ['income', 'money'], ['cost', 'money'], ['profit', 'money']],
  },
  capacity_planning: {
    summary: [['spaceLeftNow', 'count'], ['monthReaching90', 'month'], ['finalAnimals', 'count'], ['finalPercentFull', 'percent']],
    columns: [['month', 'month'], ['animals', 'count'], ['percentFull', 'percent'], ['spaceLeft', 'count']],
  },
}
const ROW_LIMIT = 36
const KNOWN_PARAMS = new Set(Object.values(PARAMS).flat().map(d => d.key))

const isScenario = (v: unknown): v is ScenarioType => SCENARIOS.some(s => s.value === v)
const blankSim = { name: '', twinId: '' }

const DigitalTwinPage: React.FC = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()

  const [enterprises, setEnterprises] = useState<Enterprise[]>([])
  const [farmsLoaded, setFarmsLoaded] = useState(false)
  const [selectedEnterpriseId, setSelectedEnterpriseId] = useState('')
  const [twins, setTwins] = useState<DigitalTwin[]>([])
  const [simulations, setSimulations] = useState<SimulationRun[]>([])
  const [dashboard, setDashboard] = useState<DigitalTwinDashboard | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [tab, setTab] = useState<'farm' | 'plans' | 'twins'>('farm')
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)

  const [showCreateTwin, setShowCreateTwin] = useState(false)
  const [twinForm, setTwinForm] = useState({ name: '', twinType: 'farm', description: '' })
  const [creating, setCreating] = useState(false)
  const [editingTwin, setEditingTwin] = useState<DigitalTwin | null>(null)
  const [deletingTwin, setDeletingTwin] = useState<DigitalTwin | null>(null)

  const [scenario, setScenario] = useState<ScenarioType>('disease_spread')
  const [simForm, setSimForm] = useState(blankSim)
  const [paramValues, setParamValues] = useState<Record<string, string>>({})
  const [edited, setEdited] = useState<Record<string, boolean>>({})
  const [running, setRunning] = useState(false)
  const [selectedSimulation, setSelectedSimulation] = useState<SimulationRun | null>(null)
  const [deletingSim, setDeletingSim] = useState<SimulationRun | null>(null)

  const farm = enterprises.find(en => en.id === selectedEnterpriseId)
  const farmRole = useMyFarmRole(farm)
  const mayChange = mayChangeFarmRecords(farmRole)
  const snap = dashboard?.farmNow || null

  const locale = appLocale()
  const fmt = useCallback((value: unknown, kind: Fmt): string => {
    if (value === null || value === undefined || value === '' || Number.isNaN(Number(value))) {
      return kind === 'month' ? t('digitalTwin.result.notWithinPlan') : t('digitalTwin.notRecorded')
    }
    const v = Number(value)
    switch (kind) {
      case 'money': return new Intl.NumberFormat(locale, { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(v)
      case 'percent': return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(v)}%`
      case 'kg': return t('digitalTwin.unit.kg', { value: new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(v) })
      case 'days': return t('digitalTwin.unit.days', { count: v, value: new Intl.NumberFormat(locale).format(v) })
      case 'month': return v === 0 ? t('digitalTwin.result.alreadyNow') : t('digitalTwin.unit.month', { value: v })
      case 'yesno': return v ? t('digitalTwin.result.yes') : t('digitalTwin.result.no')
      case 'decimal': return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(v)
      default: return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(v)
    }
  }, [locale, t])

  // ── Farms ──
  const farmLabel = t('digitalTwin.chooseFarm')
  const farmSchema: FormSchema = useMemo(() => ({ enterprise: { label: farmLabel, rules: [chosen(farmLabel)] } }), [farmLabel])
  const farmForm = useFormErrors(farmSchema, { enterprise: selectedEnterpriseId })

  const loadFarms = useCallback(async () => {
    setLoadError('')
    try {
      const res = await apiService.listEnterprises({ limit: 100 })
      const items: Enterprise[] = res.data?.items || []
      setEnterprises(items)
      if (items.length === 1) setSelectedEnterpriseId(items[0].id)
    } catch (e) {
      setEnterprises([])
      setLoadError(userMessage(e, 'digitalTwin.loadFarmsFailed'))
    }
    setFarmsLoaded(true)
  }, [])
  useEffect(() => { loadFarms() }, [loadFarms])

  const fetchData = useCallback(async () => {
    if (!selectedEnterpriseId) return
    setLoading(true)
    setLoadError('')
    try {
      const [dashRes, twinsRes, simsRes] = await Promise.all([
        apiService.getDigitalTwinDashboard(selectedEnterpriseId),
        apiService.listDigitalTwins(selectedEnterpriseId),
        apiService.listSimulations(selectedEnterpriseId),
      ])
      setDashboard(dashRes.data || null)
      const list: DigitalTwin[] = Array.isArray(twinsRes.data?.items) ? twinsRes.data.items : []
      setTwins(list)
      setSimulations(Array.isArray(simsRes.data?.items) ? simsRes.data.items : [])
      setSimForm(f => ({ ...f, twinId: list.some(tw => tw.id === f.twinId) ? f.twinId : (list[0]?.id || '') }))
    } catch (e) {
      setLoadError(userMessage(e, 'digitalTwin.loadFailed'))
    }
    setLoading(false)
  }, [selectedEnterpriseId])

  useEffect(() => {
    setDashboard(null); setTwins([]); setSimulations([]); setSelectedSimulation(null)
    if (selectedEnterpriseId) fetchData()
  }, [selectedEnterpriseId, fetchData])

  // ── Plan inputs: start from the farm's records, or the stated starting guess ──
  const prefill = useCallback((def: ParamDef): string => {
    if (def.kind === 'ask') return ''
    if (def.kind === 'assumption') {
      const a = (dashboard?.assumptions as Record<string, Record<string, number>> | undefined)?.[scenario]?.[def.key]
      if (a === undefined || a === null) return ''
      return String(def.percent ? Math.round(a * 1000) / 10 : a)
    }
    const raw = snap && def.snap ? snap[def.snap] : null
    if (raw === null || raw === undefined || typeof raw !== 'number') return ''
    if ((def.snap === 'headCount' || def.snap === 'workers') && raw <= 0) return ''
    return String(def.percent ? Math.round(raw * 1000) / 10 : raw)
  }, [dashboard, snap, scenario])

  useEffect(() => {
    const next: Record<string, string> = {}
    for (const def of PARAMS[scenario]) next[def.key] = prefill(def)
    setParamValues(next)
    setEdited({})
  }, [scenario, prefill])

  const paramLabel = (key: string) => t(`digitalTwin.param.${key}.label`)
  const simSchema: FormSchema = useMemo(() => {
    const s: FormSchema = {
      name: { label: t('digitalTwin.planName'), rules: [required(t('digitalTwin.planName'))] },
      twinId: { label: t('digitalTwin.twin'), rules: [chosen(t('digitalTwin.twin'))] },
    }
    for (const def of PARAMS[scenario]) {
      const label = t(`digitalTwin.param.${def.key}.label`)
      const rules: Rule[] = def.kind === 'optionalFact' ? [] : [required(label)]
      rules.push(numberBetween(label, def.min, def.max))
      s[def.key] = { label, rules }
    }
    return s
  }, [scenario, t])
  const simValues = useMemo(() => ({ ...simForm, ...paramValues }), [simForm, paramValues])
  const simErrors = useFormErrors(simSchema, simValues)

  const twinNameLabel = t('digitalTwin.twinName')
  const twinSchema: FormSchema = useMemo(() => ({ name: { label: twinNameLabel, rules: [required(twinNameLabel)] } }), [twinNameLabel])
  const twinErrors = useFormErrors(twinSchema, twinForm)

  // ── Actions ──
  const createTwin = async (values: { name: string; twinType: string; description: string }) => {
    if (creating) return
    setCreating(true)
    setNotice(null)
    try {
      await apiService.createDigitalTwin(selectedEnterpriseId, {
        name: values.name.trim(), twinType: values.twinType, description: values.description.trim() || undefined,
      })
      setShowCreateTwin(false)
      setTwinForm({ name: '', twinType: 'farm', description: '' })
      twinErrors.reset()
      setNotice({ kind: 'success', text: t('digitalTwin.twinCreated') })
      await fetchData()
    } catch (e) {
      setNotice({ kind: 'error', text: userMessage(e, 'digitalTwin.createFailed') })
    }
    setCreating(false)
  }

  const quickCreateTwin = () => {
    if (!farmForm.validate()) return
    createTwin({ name: t('digitalTwin.defaultTwinName', { farm: farm?.name || '' }).slice(0, 200), twinType: 'farm', description: '' })
  }

  const submitTwinForm = (e: React.FormEvent) => {
    e.preventDefault()
    if (!twinErrors.validate()) return
    createTwin(twinForm)
  }

  const runSimulation = async (e: React.FormEvent) => {
    e.preventDefault()
    if (running || !simErrors.validate()) return
    const parameters: Record<string, number> = {}
    for (const def of PARAMS[scenario]) {
      const text = (paramValues[def.key] || '').trim()
      if (text === '') continue
      // A value still as the records gave it is left to the server, which reads today's records and says "from your records".
      const fromRecords = (def.kind === 'fact' || def.kind === 'optionalFact') && !edited[def.key] && text === prefill(def)
      const unchangedGuess = def.kind === 'assumption' && !edited[def.key]
      if (fromRecords || unchangedGuess) continue
      const value = Number(text)
      parameters[def.key] = def.percent ? value / 100 : value
    }
    setRunning(true)
    setNotice(null)
    try {
      const res = await apiService.runSimulation(selectedEnterpriseId, { twinId: simForm.twinId, name: simForm.name.trim(), scenarioType: scenario, parameters })
      setSelectedSimulation(res.data)
      setSimForm(f => ({ ...f, name: '' }))
      simErrors.reset()
      setNotice({ kind: 'success', text: t('digitalTwin.planDone') })
      await fetchData()
    } catch (err) {
      setNotice({ kind: 'error', text: userMessage(err, 'digitalTwin.runFailed') })
    }
    setRunning(false)
  }

  const viewSimResult = async (sim: SimulationRun) => {
    setNotice(null)
    try {
      const res = await apiService.getSimulation(sim.id)
      setSelectedSimulation(res.data)
      setTab('plans')
    } catch (e) {
      setNotice({ kind: 'error', text: userMessage(e, 'digitalTwin.openPlanFailed') })
    }
  }

  // ── Pieces ──
  const twinFields: SheetField[] = [
    { key: 'name', label: t('digitalTwin.twinName'), type: 'text', required: true },
    { key: 'description', label: t('digitalTwin.twinDescription'), type: 'textarea' },
  ]
  const typeLabel = (v: string) => (TWIN_TYPES as readonly string[]).includes(v) ? t(`digitalTwin.twinTypes.${v}`) : t('digitalTwin.twinTypes.farm')
  const scenarioLabel = (v: string) => isScenario(v) ? t(`digitalTwin.scenarios.${v}.label`) : t('digitalTwin.scenarios.unknown')
  const dateText = (v?: string | null) => (v ? new Date(v).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : '')

  const mayGoRecord = mayChange && farmRole !== 'farm_vet'
  const metric = (id: string, value: number | null | undefined, kind: Fmt, sub: string | undefined, emptyHint: string, to?: string) => {
    const empty = value === null || value === undefined
    return (
      <div key={id} className={`dt-metric${empty ? ' dt-metric-empty' : ''}`} data-metric={id}>
        <div className="dt-metric-label">{t(`digitalTwin.metric.${id}`)}</div>
        <div className="dt-metric-value">{empty ? t('digitalTwin.notRecorded') : fmt(value, kind)}</div>
        {!empty && sub && <div className="dt-metric-sub">{sub}</div>}
        {empty && <div className="dt-metric-sub">{emptyHint}</div>}
        {empty && to && mayGoRecord && <button type="button" className="module-btn small dt-metric-link" onClick={() => navigate(to)}>{t('digitalTwin.goRecord')}</button>}
      </div>
    )
  }

  const renderFarmNow = () => {
    if (!snap) return null
    const animalsSub = snap.batchHead > 0
      ? t('digitalTwin.sub.animalsSplit', { individual: fmt(snap.individualAnimals, 'count'), batch: fmt(snap.batchHead, 'count') })
      : snap.bySpecies.slice(0, 3).map(s => `${s.species} ${fmt(s.count, 'count')}`).join(' · ')
    return (
      <section className="dt-section" aria-labelledby="dt-farm-now">
        <div className="dt-section-head">
          <h2 id="dt-farm-now" className="dt-h2">{t('digitalTwin.farmNowTitle')}</h2>
          <span className="dt-asof">{t('digitalTwin.asOf', { when: dateText(snap.asOf) })}</span>
        </div>
        <p className="dt-muted">{t('digitalTwin.farmNowHelp')}</p>
        <div className="dt-metrics">
          {metric('animals', snap.headCount > 0 ? snap.headCount : null, 'count', animalsSub, t('digitalTwin.empty.animals'), '/animals')}
          {metric('vaccination', snap.vaccinationCoverage === null ? null : snap.vaccinationCoverage * 100, 'percent', t('digitalTwin.sub.vaccinated', { count: snap.vaccinatedHead, value: fmt(snap.vaccinatedHead, 'count') }), t('digitalTwin.empty.vaccination'), '/vaccination-passport')}
          {metric('health', snap.openHealthCases, 'count', t('digitalTwin.sub.health'), '')}
          {metric('milk', snap.milkLitresPerDay, 'decimal', t('digitalTwin.sub.milk', { count: snap.milkDaysRecorded }), t('digitalTwin.empty.milk'), '/farm-records')}
          {metric('feed', snap.feedKgPerDay, 'kg', snap.feedDaysLeft !== null ? t('digitalTwin.sub.feedLeft', { days: fmt(snap.feedDaysLeft, 'days') }) : t('digitalTwin.sub.feed', { count: snap.feedDaysRecorded }), t('digitalTwin.empty.feed'), '/farm-records')}
          {metric('gain', snap.avgDailyGainKg, 'kg', t('digitalTwin.sub.gain', { count: snap.animalsWeighed }), t('digitalTwin.empty.gain'), '/animals')}
          {metric('income', snap.monthlyIncome, 'money', t('digitalTwin.sub.money'), t('digitalTwin.empty.money'), '/financial')}
          {metric('cost', snap.monthlyCost, 'money', t('digitalTwin.sub.money'), t('digitalTwin.empty.money'), '/financial')}
          {metric('space', snap.capacity, 'count', snap.capacity ? t('digitalTwin.sub.space', { value: fmt(snap.headCount / snap.capacity * 100, 'percent') }) : undefined, t('digitalTwin.empty.space'), '/locations')}
          {metric('change', snap.netChangePerMonth, 'decimal', t('digitalTwin.sub.change'), t('digitalTwin.empty.change'))}
          {metric('team', snap.team, 'count', t('digitalTwin.sub.team', { count: snap.workers, value: fmt(snap.workers, 'count') }), '')}
        </div>
      </section>
    )
  }

  const renderNoTwin = () => (
    <div className="module-card dt-empty" role="status">
      <h2 className="dt-h2">{t('digitalTwin.noTwinTitle')}</h2>
      <p>{t('digitalTwin.noTwinBody')}</p>
      {mayChange
        ? <button type="button" className="module-btn primary" onClick={quickCreateTwin} disabled={creating} {...viewOnlyLock()}>{creating ? t('digitalTwin.creating') : t('digitalTwin.makeTwin')}</button>
        : <p className="dt-muted">{t('digitalTwin.viewerCannotCreate')}</p>}
    </div>
  )

  const renderFarmTab = () => (
    <div>
      {twins.length === 0 && renderNoTwin()}
      {renderFarmNow()}
      {dashboard && dashboard.recentSimulations.length > 0 && (
        <section className="dt-section" aria-labelledby="dt-recent">
          <h2 id="dt-recent" className="dt-h2">{t('digitalTwin.recentPlans')}</h2>
          {renderPlanList(dashboard.recentSimulations)}
        </section>
      )}
    </div>
  )

  const renderPlanList = (list: SimulationRun[]) => (
    <ul className="dt-list">
      {list.map(s => (
        <li key={s.id} className="module-card dt-list-item">
          <div className="dt-list-main">
            <div className="dt-list-title">{s.name}</div>
            <div className="dt-muted">{scenarioLabel(s.scenarioType)} · {s.twinName || ''} · {dateText(s.createdAt)}</div>
          </div>
          <div className="dt-list-actions">
            <button type="button" className="module-btn small" onClick={() => viewSimResult(s)}>{t('digitalTwin.openPlan')}</button>
            {mayChange && <RowActions name={s.name} onDelete={() => setDeletingSim(s)} />}
          </div>
        </li>
      ))}
    </ul>
  )

  const sourceOf = (def: ParamDef): { cls: string; text: string } => {
    if (def.kind === 'assumption') return { cls: 'dt-src-guess', text: t('digitalTwin.source.assumption') }
    if (def.kind === 'ask') return { cls: 'dt-src-ask', text: t('digitalTwin.source.ask') }
    const fromRecords = prefill(def)
    if (fromRecords !== '' && !edited[def.key] && paramValues[def.key] === fromRecords) return { cls: 'dt-src-records', text: t('digitalTwin.source.records') }
    if (fromRecords === '') return { cls: 'dt-src-missing', text: def.kind === 'optionalFact' ? t('digitalTwin.source.optionalMissing') : t('digitalTwin.source.missing') }
    return { cls: 'dt-src-entered', text: t('digitalTwin.source.entered') }
  }

  const renderPlanForm = () => (
    <form className="module-card dt-plan-form" noValidate onSubmit={runSimulation}>
      <h2 className="dt-h2">{t('digitalTwin.newPlanTitle')}</h2>
      <p className="dt-muted">{t('digitalTwin.newPlanHelp')}</p>
      <ChipSelect<ScenarioType>
        label={t('digitalTwin.whichPlan')}
        options={SCENARIOS.map(s => ({ value: s.value, label: t(`digitalTwin.scenarios.${s.value}.label`), icon: s.icon }))}
        value={scenario}
        onChange={v => setScenario(v)}
      />
      <p className="dt-scenario-desc">{t(`digitalTwin.scenarios.${scenario}.desc`)}</p>
      <div className="dt-fields">
        <FormField form={simErrors} name="name" label={t('digitalTwin.planName')} required hint={t('digitalTwin.planNameHint')}>
          {p => <input {...p} className="module-input" value={simForm.name} maxLength={200} onChange={e => setSimForm(f => ({ ...f, name: e.target.value }))} />}
        </FormField>
        {twins.length > 1 && (
          <FormField form={simErrors} name="twinId" label={t('digitalTwin.twin')} required>
            {p => (
              <select {...p} className="module-input" value={simForm.twinId} onChange={e => setSimForm(f => ({ ...f, twinId: e.target.value }))}>
                <option value="">{t('digitalTwin.chooseTwin')}</option>
                {twins.map(tw => <option key={tw.id} value={tw.id}>{tw.name}</option>)}
              </select>
            )}
          </FormField>
        )}
        {PARAMS[scenario].map(def => {
          const src = sourceOf(def)
          return (
            <FormField key={def.key} form={simErrors} name={def.key} label={paramLabel(def.key)} required={def.kind !== 'optionalFact'} optional={def.kind === 'optionalFact'}
              hint={<><span className={`dt-src ${src.cls}`}>{src.text}</span> {t(`digitalTwin.param.${def.key}.hint`)}</>}>
              {p => (
                <input {...p} className="module-input" type="number" inputMode={def.step === '1' ? 'numeric' : 'decimal'} step={def.step || 'any'}
                  min={def.min} max={def.max} value={paramValues[def.key] ?? ''}
                  onChange={e => { const v = e.target.value; setParamValues(pv => ({ ...pv, [def.key]: v })); setEdited(ed => ({ ...ed, [def.key]: true })) }} />
              )}
            </FormField>
          )
        })}
      </div>
      <div className="dt-actions">
        <button type="submit" className="module-btn primary" disabled={running} {...viewOnlyLock()}>{running ? t('digitalTwin.running') : t('digitalTwin.runPlan')}</button>
      </div>
    </form>
  )

  const renderResult = (sim: SimulationRun) => {
    const st = isScenario(sim.scenarioType) ? sim.scenarioType : null
    const view = st ? RESULT_VIEW[st] : null
    const summary = (sim.resultData?.summary || sim.outcomeSummary || {}) as Record<string, unknown>
    const rows = Array.isArray(sim.resultData?.rows) ? sim.resultData!.rows : []
    const tiles = view ? view.summary.filter(([k]) => k in summary) : []
    const cols = view && rows.length > 0 && view.columns.every(([k]) => k in rows[0]) ? view.columns : null
    const inputs = (sim.resultData?.inputs || {}) as Record<string, { value: number; source: string }>
    return (
      <section className="module-card dt-result" aria-labelledby="dt-result-title">
        <div className="dt-section-head">
          <h2 id="dt-result-title" className="dt-h2">{t('digitalTwin.resultTitle', { name: sim.name })}</h2>
          <button type="button" className="module-btn small" onClick={() => setSelectedSimulation(null)}>{t('digitalTwin.closeResult')}</button>
        </div>
        <p className="dt-muted">{scenarioLabel(sim.scenarioType)} · {dateText(sim.createdAt)}</p>
        {tiles.length === 0 && <p role="status">{t('digitalTwin.olderResult')}</p>}
        {tiles.length > 0 && (
          <div className="dt-metrics">
            {tiles.map(([k, kind]) => (
              <div key={k} className="dt-metric">
                <div className="dt-metric-label">{t(`digitalTwin.summary.${k}`)}</div>
                <div className="dt-metric-value">{fmt(summary[k], kind)}</div>
              </div>
            ))}
          </div>
        )}
        {Object.keys(inputs).length > 0 && (
          <div className="dt-inputs-used">
            <h3 className="dt-h3">{t('digitalTwin.inputsUsed')}</h3>
            <ul className="dt-inputs">
              {Object.entries(inputs).filter(([k]) => KNOWN_PARAMS.has(k)).map(([k, v]) => {
                const def = st ? PARAMS[st].find(d => d.key === k) : undefined
                const shown = def?.percent ? `${fmt(v.value * 100, 'decimal')}%` : fmt(v.value, 'decimal')
                return (
                  <li key={k}><span>{paramLabel(k)}: <strong>{shown}</strong></span>{' '}
                    <span className={`dt-src dt-src-${v.source === 'records' ? 'records' : v.source === 'assumption' ? 'guess' : 'entered'}`}>{t(`digitalTwin.source.${v.source === 'records' ? 'records' : v.source === 'assumption' ? 'assumption' : 'entered'}`)}</span></li>
                )
              })}
            </ul>
          </div>
        )}
        {cols && (
          <div className="dt-table-wrap">
            <table className="module-table dt-table">
              <thead><tr>{cols.map(([k]) => <th key={k} scope="col">{t(`digitalTwin.column.${k}`)}</th>)}</tr></thead>
              <tbody>{rows.slice(0, ROW_LIMIT).map((row, i) => (
                <tr key={i}>{cols.map(([k, kind]) => <td key={k}>{fmt(row[k], kind)}</td>)}</tr>
              ))}</tbody>
            </table>
            {rows.length > ROW_LIMIT && <p className="dt-muted">{t('digitalTwin.showingRows', { shown: ROW_LIMIT, total: rows.length })}</p>}
          </div>
        )}
        <p className="dt-muted dt-disclaimer">{t('digitalTwin.disclaimer')}</p>
      </section>
    )
  }

  const renderPlansTab = () => (
    <div>
      {selectedSimulation && renderResult(selectedSimulation)}
      {twins.length === 0 ? renderNoTwin() : (mayChange ? renderPlanForm() : <p className="module-card dt-muted">{t('digitalTwin.viewerCannotRun')}</p>)}
      <section className="dt-section" aria-labelledby="dt-history">
        <h2 id="dt-history" className="dt-h2">{t('digitalTwin.pastPlans')}</h2>
        {simulations.length === 0 ? <p className="dt-muted">{t('digitalTwin.noPlans')}</p> : renderPlanList(simulations)}
      </section>
    </div>
  )

  const renderTwinsTab = () => (
    <div>
      {mayChange && !showCreateTwin && (
        <div className="dt-actions">
          <button type="button" className="module-btn primary" onClick={() => setShowCreateTwin(true)} {...viewOnlyLock()}>{t('digitalTwin.addTwin')}</button>
        </div>
      )}
      {showCreateTwin && (
        <form className="module-card dt-twin-form" noValidate onSubmit={submitTwinForm}>
          <h2 className="dt-h2">{t('digitalTwin.addTwinTitle')}</h2>
          <p className="dt-muted">{t('digitalTwin.addTwinHelp')}</p>
          <FormField form={twinErrors} name="name" label={t('digitalTwin.twinName')} required>
            {p => <input {...p} className="module-input" value={twinForm.name} maxLength={200} onChange={e => setTwinForm(f => ({ ...f, name: e.target.value }))} />}
          </FormField>
          <ChipSelect
            label={t('digitalTwin.twinType')}
            options={TWIN_TYPES.map(v => ({ value: v, label: t(`digitalTwin.twinTypes.${v}`) }))}
            value={twinForm.twinType}
            onChange={v => setTwinForm(f => ({ ...f, twinType: v }))}
          />
          <div className="form-group">
            <label className="module-label" htmlFor="dt-twin-desc">{t('digitalTwin.twinDescription')}</label>
            <textarea id="dt-twin-desc" className="module-input" value={twinForm.description} maxLength={2000} onChange={e => setTwinForm(f => ({ ...f, description: e.target.value }))} />
          </div>
          <div className="dt-actions">
            <button type="submit" className="module-btn primary" disabled={creating} {...viewOnlyLock()}>{creating ? t('digitalTwin.creating') : t('digitalTwin.create')}</button>
            <button type="button" className="module-btn" onClick={() => { setShowCreateTwin(false); twinErrors.reset() }}>{t('digitalTwin.cancel')}</button>
          </div>
        </form>
      )}
      {twins.length === 0 && !showCreateTwin && renderNoTwin()}
      <ul className="dt-list">
        {twins.map(tw => (
          <li key={tw.id} className="module-card dt-list-item">
            <div className="dt-list-main">
              <div className="dt-list-title">{tw.name} <span className="module-badge">{typeLabel(tw.twinType)}</span></div>
              {tw.description && <p className="dt-twin-desc">{tw.description}</p>}
              <div className="dt-muted">
                {t('digitalTwin.twinMeta', { count: tw.simulationCount ?? 0, when: dateText(tw.lastSyncedAt || tw.updatedAt) })}
                {tw.creatorName ? ` · ${t('digitalTwin.madeBy', { name: tw.creatorName })}` : ''}
              </div>
            </div>
            {mayChange && <RowActions name={tw.name} onEdit={() => setEditingTwin(tw)} onDelete={() => setDeletingTwin(tw)} />}
          </li>
        ))}
      </ul>
    </div>
  )

  const noFarms = farmsLoaded && !loadError && enterprises.length === 0

  return (
    <div className="module-page dt-page">
      <div className="module-header">
        <div>
          <h1>{t('digitalTwin.pageTitle')}</h1>
          <p className="dt-subtitle">{t('digitalTwin.subtitle')}</p>
        </div>
        {enterprises.length > 1 && (
          <FormField form={farmForm} name="enterprise" groupClass="dt-farm-pick" labelClassName="ff-sr" label={farmLabel} required>
            {p => (
              <select {...p} className="module-input" value={selectedEnterpriseId} onChange={e => setSelectedEnterpriseId(e.target.value)}>
                <option value="">{farmLabel}</option>
                {enterprises.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
            )}
          </FormField>
        )}
      </div>

      {notice && (
        <div className={`module-alert ${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>
          {notice.text} <button type="button" aria-label={t('digitalTwin.dismiss')} onClick={() => setNotice(null)}>✕</button>
        </div>
      )}

      {loadError && (
        <div className="module-card dt-empty" role="alert">
          <p>{loadError}</p>
          <button type="button" className="module-btn primary" onClick={() => (selectedEnterpriseId ? fetchData() : loadFarms())}>{t('digitalTwin.tryAgain')}</button>
        </div>
      )}

      {noFarms && (
        <div className="module-card dt-empty" role="status">
          <h2 className="dt-h2">{t('digitalTwin.noFarmTitle')}</h2>
          <p>{t('digitalTwin.noFarmBody')}</p>
          <button type="button" className="module-btn primary" onClick={() => navigate('/enterprises')}>{t('digitalTwin.goToFarms')}</button>
        </div>
      )}

      {!noFarms && !selectedEnterpriseId && farmsLoaded && !loadError && enterprises.length > 1 && (
        <p className="module-card dt-muted" role="status">{t('digitalTwin.pickFarmFirst')}</p>
      )}

      {selectedEnterpriseId && !loadError && (
        <>
          <div className="module-tabs dt-tabs" role="tablist">
            {(['farm', 'plans', 'twins'] as const).map(tb => (
              <button key={tb} type="button" role="tab" aria-selected={tab === tb} className={`module-tab ${tab === tb ? 'active' : ''}`} onClick={() => setTab(tb)}>
                {t(`digitalTwin.tabs.${tb}`)}
              </button>
            ))}
          </div>
          {loading && !dashboard && <p className="dt-muted" role="status">{t('digitalTwin.loading')}</p>}
          {dashboard && tab === 'farm' && renderFarmTab()}
          {dashboard && tab === 'plans' && renderPlansTab()}
          {dashboard && tab === 'twins' && renderTwinsTab()}
        </>
      )}

      <EditFieldsSheet
        open={!!editingTwin}
        title={t('recordActions.digitalTwin.editTwin')}
        fields={twinFields}
        initial={{ name: fieldText(editingTwin?.name), description: fieldText(editingTwin?.description) }}
        onSave={values => apiService.updateDigitalTwin(editingTwin!.id, { name: textOrEmpty(values.name), description: textOrEmpty(values.description) })}
        onClose={() => setEditingTwin(null)}
        onDone={() => { setNotice({ kind: 'success', text: t('recordActions.saved') }); fetchData() }}
      />
      <ConfirmDeleteSheet
        open={!!deletingTwin}
        name={deletingTwin?.name || ''}
        what={t('recordActions.digitalTwin.twinWhat')}
        onConfirm={() => apiService.deleteDigitalTwin(deletingTwin!.id)}
        onClose={() => setDeletingTwin(null)}
        onDone={() => { setNotice({ kind: 'success', text: t('recordActions.deleted') }); setSelectedSimulation(null); fetchData() }}
      />
      <ConfirmDeleteSheet
        open={!!deletingSim}
        name={deletingSim?.name || ''}
        what={t('recordActions.digitalTwin.simWhat')}
        onConfirm={() => apiService.deleteSimulation(deletingSim!.id)}
        onClose={() => setDeletingSim(null)}
        onDone={() => { setNotice({ kind: 'success', text: t('recordActions.deleted') }); if (selectedSimulation?.id === deletingSim?.id) setSelectedSimulation(null); fetchData() }}
      />
    </div>
  )
}

export default DigitalTwinPage
