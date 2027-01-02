import React, { useState, useEffect } from 'react'
import { viewOnlyLock } from '../hooks/useViewOnly'
import apiService from '../services/api'
import './ModulePage.css'
import { useScrollToForm } from '../hooks/useScrollToForm'
import { Enterprise, GeneticProfile, LineagePair } from '../types'
import { useTranslation } from 'react-i18next'
import { useMasterData } from '../context/MasterDataContext'

import { userMessage } from '../utils/userMessage'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, numberBetween, type FormSchema } from '../forms'
import { EditFieldsSheet, textOrEmpty, textOrNull, numOrUndefined, type SheetField } from '../components/mobile/RowActions'
import { LineageTreeSheet } from '../components/genomicLineage/LineageTreeSheet'
import { useMyFarmRole } from '../hooks/useMyFarmRole'
import { useAuth } from '../context/AuthContext'
import { pickField, dateInput, fieldText, mayChangeFarmRecords } from '../utils/recordForm'
const GenomicLineagePage: React.FC = () => {
  const { t } = useTranslation()
  const { speciesLabel } = useMasterData()

  const [enterprises, setEnterprises] = useState<Enterprise[]>([])
  const [selectedEnterpriseId, setSelectedEnterpriseId] = useState('')
  const [profiles, setProfiles] = useState<GeneticProfile[]>([])
  const [pairs, setPairs] = useState<LineagePair[]>([])
  const [dashboard, setDashboard] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState<'dashboard' | 'profiles' | 'pairs'>('dashboard')
  const [showForm, setShowForm] = useState(false)
  const formRef = useScrollToForm(showForm)
  const [showPairForm, setShowPairForm] = useState(false)
  const [error, setError] = useState('')
  const [successMsg, setSuccessMsg] = useState('')
  const [editingProfile, setEditingProfile] = useState<GeneticProfile | null>(null)
  const [treeFor, setTreeFor] = useState<GeneticProfile | null>(null)
  const farmRole = useMyFarmRole(enterprises.find(en => en.id === selectedEnterpriseId))
  const mayChange = mayChangeFarmRecords(farmRole)
  const { user } = useAuth()
  const [farmsLoaded, setFarmsLoaded] = useState(false)
  const profileFields: SheetField[] = [
    { key: 'generation', label: t('genomicLineage.generation'), type: 'number', step: '1' },
    { key: 'inbreedingCoefficient', label: t('genomicLineage.inbreedingCoeff'), type: 'number', step: '0.0001', hint: t('recordActions.lineage.inbreedingHint') },
    { key: 'breedPurityPct', label: t('genomicLineage.purity'), type: 'number', step: '0.01' },
    { key: 'dnaTestDate', label: t('genomicLineage.dnaTestDate'), type: 'date' },
    { key: 'dnaLab', label: t('genomicLineage.dnaLab'), type: 'text' },
    { key: 'dnaSampleId', label: t('recordActions.lineage.dnaSampleId'), type: 'text' },
    { key: 'notes', label: t('common.notes'), type: 'textarea' },
  ]
  const profileInitial = (p: GeneticProfile | null): Record<string, string> => ({
    generation: fieldText(pickField(p, 'generation')), inbreedingCoefficient: fieldText(pickField(p, 'inbreedingCoefficient')),
    breedPurityPct: fieldText(pickField(p, 'breedPurityPct')), dnaTestDate: dateInput(pickField(p, 'dnaTestDate')),
    dnaLab: fieldText(pickField(p, 'dnaLab')), dnaSampleId: fieldText(pickField(p, 'dnaSampleId')), notes: fieldText(p?.notes),
  })

  const [formData, setFormData] = useState({
    animalId: '', sireId: '', damId: '', generation: '', inbreedingCoefficient: '',
    dnaTestDate: '', dnaLab: '', dnaSampleId: '', breedPurityPct: '', notes: ''
  })
  const [pairForm, setPairForm] = useState({
    sireId: '', damId: '', compatibilityScore: '', predictedInbreeding: '',
    recommendation: 'neutral', reason: ''
  })

  useEffect(() => {
    const f = async () => {
      try {
        const res = await apiService.listEnterprises({ limit: 100 })
        const items = res.data?.items || []
        setEnterprises(items)
        if (items.length === 1) setSelectedEnterpriseId(items[0].id)
      } catch (e: any) { setEnterprises([]); setError(userMessage(e, 'common.failedToLoad')) }
      finally { setFarmsLoaded(true) }
    }
    f()
  }, [])

  const fetchData = async () => {
    if (!selectedEnterpriseId) return
    try {
      setLoading(true)
      const [profRes, pairRes, dashRes] = await Promise.all([
        apiService.listGeneticProfiles(selectedEnterpriseId),
        apiService.listLineagePairs(selectedEnterpriseId),
        apiService.getGeneticDashboard(selectedEnterpriseId)
      ])
      setProfiles(profRes.data?.items || [])
      setPairs(pairRes.data?.items || [])
      setDashboard(dashRes.data || null)
    } catch (e: any) { setError(userMessage(e, 'common.failedToLoad')) }
    finally { setLoading(false) }
  }

  useEffect(() => { fetchData() }, [selectedEnterpriseId])

  const profileSchema: FormSchema = {
    animalId: { label: t('genomicLineage.animalId'), rules: [required(t('genomicLineage.animalId'))] },
    inbreedingCoefficient: { label: t('genomicLineage.inbreedingCoeff'), rules: [numberBetween(t('genomicLineage.inbreedingCoeff'), 0, 1)] },
    breedPurityPct: { label: t('genomicLineage.breedPurity'), rules: [numberBetween(t('genomicLineage.breedPurity'), 0, 100)] },
  }
  const profileChecks = useFormErrors(profileSchema, formData)
  const pairSchema: FormSchema = {
    sireId: { label: t('genomicLineage.sireId'), rules: [required(t('genomicLineage.sireId'))] },
    damId: { label: t('genomicLineage.damId'), rules: [required(t('genomicLineage.damId'))] },
    compatibilityScore: { label: t('genomicLineage.compatibilityScore'), rules: [numberBetween(t('genomicLineage.compatibilityScore'), 0, 100)] },
    predictedInbreeding: { label: t('genomicLineage.predictedInbreeding'), rules: [numberBetween(t('genomicLineage.predictedInbreeding'), 0, 1)] },
  }
  const pairChecks = useFormErrors(pairSchema, pairForm)

  const handleCreateProfile = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(''); setSuccessMsg('')
    if (!profileChecks.validate()) return
    try {
      await apiService.createGeneticProfile(selectedEnterpriseId, {
        enterpriseId: selectedEnterpriseId, animalId: formData.animalId,
        sireId: formData.sireId || undefined, damId: formData.damId || undefined,
        generation: parseInt(formData.generation) || 0,
        inbreedingCoefficient: parseFloat(formData.inbreedingCoefficient) || 0,
        dnaTestDate: formData.dnaTestDate || undefined,
        dnaLab: formData.dnaLab || undefined, dnaSampleId: formData.dnaSampleId || undefined,
        breedPurityPct: formData.breedPurityPct ? parseFloat(formData.breedPurityPct) : undefined,
        notes: formData.notes || undefined,
      })
      setSuccessMsg(t('genomicLineage.profileCreated'))
      setShowForm(false)
      setFormData({ animalId: '', sireId: '', damId: '', generation: '', inbreedingCoefficient: '', dnaTestDate: '', dnaLab: '', dnaSampleId: '', breedPurityPct: '', notes: '' })
      fetchData()
    } catch (err: any) { setError(userMessage(err, 'common.failedToSave')) }
  }

  const handleCreatePair = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(''); setSuccessMsg('')
    if (!pairChecks.validate()) return
    try {
      await apiService.createLineagePair(selectedEnterpriseId, {
        enterpriseId: selectedEnterpriseId, sireId: pairForm.sireId, damId: pairForm.damId,
        compatibilityScore: parseFloat(pairForm.compatibilityScore) || 0,
        predictedInbreeding: parseFloat(pairForm.predictedInbreeding) || 0,
        recommendation: pairForm.recommendation, reason: pairForm.reason || undefined,
      })
      setSuccessMsg(t('genomicLineage.pairCreated'))
      setShowPairForm(false)
      setPairForm({ sireId: '', damId: '', compatibilityScore: '', predictedInbreeding: '', recommendation: 'neutral', reason: '' })
      fetchData()
    } catch (err: any) { setError(userMessage(err, 'common.failedToSave')) }
  }

  const recColor = (r: string) => {
    const map: Record<string, string> = { highly_recommended: '#22c55e', recommended: '#84cc16', neutral: '#6b7280', not_recommended: '#f97316', avoid: '#ef4444' }
    return map[r] || '#6b7280'
  }

  return (
    <div className="module-page">
      <div className="module-header">
        <h1>{t('genomicLineage.pageTitle')}</h1>
        <p>{t('genomicLineage.subtitle')}</p>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {successMsg && <div className="alert alert-success">{successMsg}</div>}

      <div className="enterprise-selector">
        <label>{t('common.selectEnterprise')}:</label>
        <select value={selectedEnterpriseId} onChange={e => setSelectedEnterpriseId(e.target.value)}>
          <option value="">{t('common.selectOption')}</option>
          {enterprises.map(ent => <option key={ent.id} value={ent.id}>{ent.name}</option>)}
        </select>
      </div>

      {!selectedEnterpriseId ? (
        <div className="empty-state">{user?.role === 'veterinarian' && farmsLoaded && enterprises.length === 0 ? t('vetGroups.geneticsEmpty') : t('genomicLineage.selectEnterprise')}</div>
      ) : loading ? (
        <div className="loading-spinner">{t('genomicLineage.loading')}</div>
      ) : (
        <>
          <div className="tab-bar">
            <button className={tab === 'dashboard' ? 'tab-active' : ''} onClick={() => setTab('dashboard')}>{t('genomicLineage.tabs.dashboard')}</button>
            <button className={tab === 'profiles' ? 'tab-active' : ''} onClick={() => setTab('profiles')}>{t('genomicLineage.tabs.profiles')}</button>
            <button className={tab === 'pairs' ? 'tab-active' : ''} onClick={() => setTab('pairs')}>{t('genomicLineage.tabs.pairs')}</button>
          </div>

          {tab === 'dashboard' && dashboard && (
            <div className="dashboard-grid">
              <div className="stat-card accent-green">
                <div className="stat-value">{dashboard.summary?.total || 0}</div>
                <div className="stat-label">{t('genomicLineage.stats.totalProfiles')}</div>
              </div>
              <div className="stat-card accent-orange">
                <div className="stat-value">{(+(dashboard.summary?.avg || 0)).toFixed(4)}</div>
                <div className="stat-label">{t('genomicLineage.stats.avgInbreeding')}</div>
              </div>
              <div className="stat-card accent-red">
                <div className="stat-value">{dashboard.highRiskInbreeding?.length || 0}</div>
                <div className="stat-label">{t('genomicLineage.stats.highRisk')}</div>
              </div>
              <div className="stat-card accent-blue">
                <div className="stat-value">{dashboard.bySpecies?.length || 0}</div>
                <div className="stat-label">{t('genomicLineage.stats.speciesTracked')}</div>
              </div>

              {dashboard.bySpecies?.length > 0 && (
                <div className="card full-width">
                  <h3>📊 {t('genomicLineage.diversityBySpecies')}</h3>
                  <div className="data-table-container"><table className="data-table">
                    <thead><tr><th>{t('genomicLineage.species')}</th><th>{t('genomicLineage.count')}</th><th>{t('genomicLineage.avgInbreeding')}</th></tr></thead>
                    <tbody>{dashboard.bySpecies.map((s: any, i: number) => (
                      <tr key={i}><td>{speciesLabel(s.species, t)}</td><td>{s.count}</td><td>{(+s.avg_inbreeding).toFixed(4)}</td></tr>
                    ))}</tbody>
                  </table></div>
                </div>
              )}

              {dashboard.highRiskInbreeding?.length > 0 && (
                <div className="card full-width">
                  <h3>⚠️ {t('genomicLineage.highRiskAnimals')}</h3>
                  <div className="data-table-container"><table className="data-table">
                    <thead><tr><th>{t('genomicLineage.animal')}</th><th>{t('genomicLineage.species')}</th><th>{t('genomicLineage.inbreedingCoeff')}</th></tr></thead>
                    <tbody>{dashboard.highRiskInbreeding.map((a: any, i: number) => (
                      <tr key={i}><td>{a.name}</td><td>{speciesLabel(a.species, t)}</td><td className="si-d36904fc">{(+a.inbreeding_coefficient).toFixed(4)}</td></tr>
                    ))}</tbody>
                  </table></div>
                </div>
              )}
            </div>
          )}

          {tab === 'profiles' && (
            <div>
              <div className="section-toolbar">
                {mayChange && <button className="btn-primary" onClick={() => setShowForm(!showForm)}>{showForm ? t('common.cancel') : t('genomicLineage.addProfile')}</button>}
              </div>

              {showForm && <div className="edit-form-overlay" onClick={() => { setShowForm(false) }} />}
              {showForm && (
                <div ref={formRef} className="edit-form-panel">
                <form className="module-form" onSubmit={handleCreateProfile} noValidate>
                  <RequiredLegend />
                  <div className="form-grid">
                    <FormField form={profileChecks} name="animalId" label={t('genomicLineage.animalId')} required>
                      {p => <input {...p} value={formData.animalId} onChange={e => setFormData({ ...formData, animalId: e.target.value })} />}
                    </FormField>
                    <div className="form-group"><label>{t('genomicLineage.sireId')}</label><input value={formData.sireId} onChange={e => setFormData({ ...formData, sireId: e.target.value })} /></div>
                    <div className="form-group"><label>{t('genomicLineage.damId')}</label><input value={formData.damId} onChange={e => setFormData({ ...formData, damId: e.target.value })} /></div>
                    <div className="form-group"><label>{t('genomicLineage.generation')}</label><input type="number" inputMode="decimal" value={formData.generation} onChange={e => setFormData({ ...formData, generation: e.target.value })} /></div>
                    <FormField form={profileChecks} name="inbreedingCoefficient" label={t('genomicLineage.inbreedingCoeff')}>
                      {p => <input {...p} type="number" inputMode="decimal" step="0.0001" min="0" max="1" value={formData.inbreedingCoefficient} onChange={e => setFormData({ ...formData, inbreedingCoefficient: e.target.value })} />}
                    </FormField>
                    <div className="form-group"><label>{t('genomicLineage.dnaTestDate')}</label><input type="date" value={formData.dnaTestDate} onChange={e => setFormData({ ...formData, dnaTestDate: e.target.value })} /></div>
                    <div className="form-group"><label>{t('genomicLineage.dnaLab')}</label><input value={formData.dnaLab} onChange={e => setFormData({ ...formData, dnaLab: e.target.value })} /></div>
                    <div className="form-group"><label>{t('genomicLineage.dnaSampleId')}</label><input value={formData.dnaSampleId} onChange={e => setFormData({ ...formData, dnaSampleId: e.target.value })} /></div>
                    <FormField form={profileChecks} name="breedPurityPct" label={t('genomicLineage.breedPurity')}>
                      {p => <input {...p} type="number" inputMode="decimal" min="0" max="100" value={formData.breedPurityPct} onChange={e => setFormData({ ...formData, breedPurityPct: e.target.value })} />}
                    </FormField>
                    <div className="form-group full-width"><label>{t('common.notes')}</label><textarea value={formData.notes} onChange={e => setFormData({ ...formData, notes: e.target.value })} /></div>
                  </div>
                  <FormErrorSummary form={profileChecks} />
                  <button type="submit" className="btn-primary" {...viewOnlyLock()}>{t('genomicLineage.createProfile')}</button>
                </form>
                </div>
              )}

              <div className="data-table-container"><table className="data-table">
                <thead><tr><th>{t('genomicLineage.animal')}</th><th>{t('genomicLineage.species')}</th><th>{t('genomicLineage.sire')}</th><th>{t('genomicLineage.dam')}</th><th>{t('genomicLineage.gen')}</th><th>{t('genomicLineage.inbreeding')}</th><th>{t('genomicLineage.purity')}</th><th>{t('common.actions')}</th></tr></thead>
                <tbody>
                  {profiles.map(p => (
                    <tr key={p.id}>
                      <td>{p.animalName || (p as any).animal_name || p.animalId}</td>
                      <td>{p.species ? speciesLabel(p.species, t) : '-'}</td>
                      <td>{p.sireName || (p as any).sire_name || '-'}</td>
                      <td>{p.damName || (p as any).dam_name || '-'}</td>
                      <td>{p.generation || (p as any).generation}</td>
                      <td style={{ color: +(p.inbreedingCoefficient || (p as any).inbreeding_coefficient) > 0.0625 ? '#ef4444' : 'inherit' }}>
                        {(+(p.inbreedingCoefficient || (p as any).inbreeding_coefficient || 0)).toFixed(4)}
                      </td>
                      <td>{(p.breedPurityPct || (p as any).breed_purity_pct) ? `${p.breedPurityPct || (p as any).breed_purity_pct}%` : '-'}</td>
                      <td>
                        <button className="btn-sm" onClick={() => setTreeFor(p)}>{t('recordActions.lineage.viewTree')}</button>
                        {mayChange && <button className="btn-sm" onClick={() => setEditingProfile(p)} aria-label={t('recordActions.editItem', { name: p.animalName || (p as any).animal_name || '' })}>{t('recordActions.edit')}</button>}
                      </td>
                    </tr>
                  ))}
                  {!profiles.length && <tr><td colSpan={8} className="empty-cell">{t('genomicLineage.noProfiles')}</td></tr>}
                </tbody>
              </table></div>
            </div>
          )}

          {tab === 'pairs' && (
            <div>
              <div className="section-toolbar">
                {mayChange && <button className="btn-primary" onClick={() => setShowPairForm(!showPairForm)}>{showPairForm ? t('common.cancel') : t('genomicLineage.addPair')}</button>}
              </div>

              {showPairForm && (
                <form className="module-form" onSubmit={handleCreatePair} noValidate>
                  <RequiredLegend />
                  <div className="form-grid">
                    <FormField form={pairChecks} name="sireId" label={t('genomicLineage.sireId')} required>
                      {p => <input {...p} value={pairForm.sireId} onChange={e => setPairForm({ ...pairForm, sireId: e.target.value })} />}
                    </FormField>
                    <FormField form={pairChecks} name="damId" label={t('genomicLineage.damId')} required>
                      {p => <input {...p} value={pairForm.damId} onChange={e => setPairForm({ ...pairForm, damId: e.target.value })} />}
                    </FormField>
                    <FormField form={pairChecks} name="compatibilityScore" label={t('genomicLineage.compatibilityScore')}>
                      {p => <input {...p} type="number" inputMode="decimal" min="0" max="100" value={pairForm.compatibilityScore} onChange={e => setPairForm({ ...pairForm, compatibilityScore: e.target.value })} />}
                    </FormField>
                    <FormField form={pairChecks} name="predictedInbreeding" label={t('genomicLineage.predictedInbreeding')}>
                      {p => <input {...p} type="number" inputMode="decimal" step="0.0001" min="0" max="1" value={pairForm.predictedInbreeding} onChange={e => setPairForm({ ...pairForm, predictedInbreeding: e.target.value })} />}
                    </FormField>
                    <div className="form-group"><label>{t('genomicLineage.recommendation')}</label>
                      <select value={pairForm.recommendation} onChange={e => setPairForm({ ...pairForm, recommendation: e.target.value })}>
                        <option value="highly_recommended">{t('genomicLineage.reco.high')}</option>
                        <option value="recommended">{t('genomicLineage.reco.rec')}</option>
                        <option value="neutral">{t('genomicLineage.reco.neutral')}</option>
                        <option value="not_recommended">{t('genomicLineage.reco.not')}</option>
                        <option value="avoid">{t('genomicLineage.reco.avoid')}</option>
                      </select>
                    </div>
                    <div className="form-group full-width"><label>{t('genomicLineage.reason')}</label><textarea value={pairForm.reason} onChange={e => setPairForm({ ...pairForm, reason: e.target.value })} /></div>
                  </div>
                  <FormErrorSummary form={pairChecks} />
                  <button type="submit" className="btn-primary" {...viewOnlyLock()}>{t('genomicLineage.createPair')}</button>
                </form>
              )}

              <div className="cards-grid">
                {pairs.map(p => (
                  <div key={p.id} className="card" style={{ borderLeft: `4px solid ${recColor(p.recommendation || (p as any).recommendation)}` }}>
                    <h3>♂ {p.sireName || (p as any).sire_name} × ♀ {p.damName || (p as any).dam_name}</h3>
                    <div className="card-meta">
                      <span className="badge" style={{ backgroundColor: recColor(p.recommendation || (p as any).recommendation) }}>{(p.recommendation || (p as any).recommendation).replace(/_/g, ' ')}</span>
                    </div>
                    <div className="card-stats">
                      <div><strong>{+(p.compatibilityScore || (p as any).compatibility_score)}</strong> {t('genomicLineage.compatibility')}</div>
                      <div><strong>{(+(p.predictedInbreeding || (p as any).predicted_inbreeding || 0)).toFixed(4)}</strong> {t('genomicLineage.predInbreeding')}</div>
                    </div>
                    {(p.reason) && <p className="card-note">{p.reason}</p>}
                  </div>
                ))}
                {!pairs.length && <div className="empty-state">{t('genomicLineage.noPairs')}</div>}
              </div>
            </div>
          )}
        </>
      )}

      <EditFieldsSheet
        open={!!editingProfile}
        title={t('recordActions.lineage.editProfile', { name: editingProfile?.animalName || (editingProfile as any)?.animal_name || '' })}
        fields={profileFields}
        initial={profileInitial(editingProfile)}
        onSave={values => apiService.updateGeneticProfile(editingProfile!.id, {
          generation: numOrUndefined(values.generation), inbreedingCoefficient: numOrUndefined(values.inbreedingCoefficient),
          breedPurityPct: numOrUndefined(values.breedPurityPct), dnaTestDate: textOrNull(values.dnaTestDate),
          dnaLab: textOrEmpty(values.dnaLab), dnaSampleId: textOrEmpty(values.dnaSampleId), notes: textOrEmpty(values.notes),
        })}
        onClose={() => setEditingProfile(null)}
        onDone={() => { setSuccessMsg(t('recordActions.saved')); fetchData() }}
      />
      <LineageTreeSheet
        open={!!treeFor}
        animalId={treeFor ? (pickField(treeFor, 'animalId') as string) : null}
        animalName={treeFor?.animalName || (treeFor as any)?.animal_name || ''}
        onClose={() => setTreeFor(null)}
      />
    </div>
  )
}

export default GenomicLineagePage
