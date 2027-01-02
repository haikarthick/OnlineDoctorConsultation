import React, { useState, useEffect } from 'react'
import { viewOnlyLock } from '../hooks/useViewOnly'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, chosen, positiveNumber, notBefore, numberBetween, type FormSchema } from '../forms'
import apiService from '../services/api'
import './ModulePage.css'
import { useScrollToForm } from '../hooks/useScrollToForm'
import { Enterprise, ProductBatch, TraceabilityEvent } from '../types'
import MapView from '../components/MapView'
import { useTranslation } from 'react-i18next'

import { userMessage } from '../utils/userMessage'
import { appLocale } from '../utils/appLocale'
import { EditFieldsSheet, textOrEmpty, textOrNull, numOrUndefined, type SheetField } from '../components/mobile/RowActions'
import { BatchTraceSheet } from '../components/supplyChain/BatchTraceSheet'
import { ShareBatchSheet } from '../components/supplyChain/ShareBatchSheet'
import { BatchSourcePicker, EMPTY_SOURCE, sourcePayload, type BatchSource } from '../components/supplyChain/BatchSourcePicker'
import { sendWithWithdrawalConfirm } from '../utils/withdrawal'
import { businessToday } from '../utils/businessDate'
import { useMyFarmRole } from '../hooks/useMyFarmRole'
import { pickField, dateInput, fieldText, mayRecordOnFarm } from '../utils/recordForm'
const STATUS_COLORS: Record<string, string> = {
  in_production: '#3b82f6', quality_check: '#f59e0b', in_transit: '#8b5cf6', delivered: '#22c55e', recalled: '#ef4444'
}

const SupplyChainPage: React.FC = () => {
  const { t } = useTranslation()

  const [enterprises, setEnterprises] = useState<Enterprise[]>([])
  const [selectedEnterpriseId, setSelectedEnterpriseId] = useState('')
  const [noFarm, setNoFarm] = useState(false)
  const [batches, setBatches] = useState<ProductBatch[]>([])
  const [events, setEvents] = useState<TraceabilityEvent[]>([])
  const [sharingBatchId, setSharingBatchId] = useState<string | null>(null)
  const [dashboard, setDashboard] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState<'dashboard' | 'batches' | 'events'>('dashboard')
  const [showForm, setShowForm] = useState(false)
  const formRef = useScrollToForm(showForm)
  const [showEventForm, setShowEventForm] = useState(false)
  const [error, setError] = useState('')
  const [successMsg, setSuccessMsg] = useState('')
  const [editingBatch, setEditingBatch] = useState<ProductBatch | null>(null)
  const [tracingBatchId, setTracingBatchId] = useState<string | null>(null)
  const farmRole = useMyFarmRole(enterprises.find(en => en.id === selectedEnterpriseId))
  const mayChange = mayRecordOnFarm(farmRole)
  const statusLabel = (s: string) => t(`supplyChain.statuses.${s}`, { defaultValue: s })
  const eventLabel = (e: string) => t(`supplyChain.eventTypeNames.${e}`, { defaultValue: e })
  const batchFields: SheetField[] = [
    { key: 'status', label: t('common.status'), type: 'select', options: Object.keys(STATUS_COLORS).map(s => ({ value: s, label: statusLabel(s) })) },
    { key: 'quantity', label: t('supplyChain.qty'), type: 'number' },
    { key: 'qualityGrade', label: t('supplyChain.grade'), type: 'text' },
    { key: 'currentHolder', label: t('recordActions.supplyChain.currentHolder'), type: 'text' },
    { key: 'expiryDate', label: t('supplyChain.expiry'), type: 'date' },
    { key: 'description', label: t('common.description'), type: 'textarea' },
  ]
  const batchInitial = (b: ProductBatch | null): Record<string, string> => ({
    status: fieldText(b?.status) || 'in_production', quantity: fieldText(b?.quantity), qualityGrade: fieldText(pickField(b, 'qualityGrade')),
    currentHolder: fieldText(pickField(b, 'currentHolder')), expiryDate: dateInput(pickField(b, 'expiryDate')), description: fieldText(b?.description),
  })

  const [formData, setFormData] = useState({
    productType: '', description: '', quantity: '', unit: 'kg',
    productionDate: '', expiryDate: '', qualityGrade: '', currentHolder: ''
  })
  const [source, setSource] = useState<BatchSource>(EMPTY_SOURCE)
  const [eventForm, setEventForm] = useState({
    batchId: '', eventType: 'production', title: '', description: '', location: '',
    gpsLat: '', gpsLng: ''
  })

  useEffect(() => {
    const f = async () => {
      try {
        const res = await apiService.listEnterprises({ limit: 100 })
        const items = res.data?.items || []
        setEnterprises(items)
        setNoFarm(items.length === 0)
        if (items.length === 1) setSelectedEnterpriseId(items[0].id)
      } catch (err) { setError(userMessage(err, 'supplyChain.farmsFailed')) }
    }
    f()
  }, [])

  const fetchData = async () => {
    if (!selectedEnterpriseId) return
    try {
      setLoading(true)
      const [dashRes, batchRes, eventRes] = await Promise.all([
        apiService.getSupplyChainDashboard(selectedEnterpriseId),
        apiService.listBatches(selectedEnterpriseId),
        apiService.listTraceabilityEvents(selectedEnterpriseId)
      ])
      setDashboard(dashRes.data || null)
      setBatches(batchRes.data?.items || [])
      setEvents(eventRes.data?.items || [])
    } catch (e: any) { setError(userMessage(e, 'common.failedToLoad')) }
    finally { setLoading(false) }
  }

  useEffect(() => { setSource(EMPTY_SOURCE); fetchData() }, [selectedEnterpriseId])

  const batchSchema: FormSchema = {
    productType: { label: t('supplyChain.productType'), rules: [chosen(t('supplyChain.productType'))] },
    quantity: { label: t('supplyChain.quantity'), rules: [positiveNumber(t('supplyChain.quantity'))] },
    expiryDate: { label: t('supplyChain.expiryDate'), rules: [notBefore('productionDate', 'forms.expiryBeforeIssue')] },
  }
  const batchChecks = useFormErrors(batchSchema, { ...formData, productionDate: formData.productionDate || businessToday() })
  const eventSchema: FormSchema = {
    eventType: { label: t('supplyChain.eventType'), rules: [chosen(t('supplyChain.eventType'))] },
    title: { label: t('workforce.form.title'), rules: [required(t('workforce.form.title'))] },
    gpsLat: { label: t('supplyChain.gpsLat'), rules: [numberBetween(t('supplyChain.gpsLat'), -90, 90)] },
    gpsLng: { label: t('supplyChain.gpsLng'), rules: [numberBetween(t('supplyChain.gpsLng'), -180, 180)] },
  }
  const eventChecks = useFormErrors(eventSchema, eventForm)

  const handleCreateBatch = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(''); setSuccessMsg('')
    if (!batchChecks.validate()) return
    try {
      const payload = {
        ...sourcePayload(source, formData.productType),
        enterpriseId: selectedEnterpriseId,
        productType: formData.productType, description: formData.description || undefined,
        quantity: parseFloat(formData.quantity) || 0, unit: formData.unit || 'kg',
        productionDate: formData.productionDate || undefined, expiryDate: formData.expiryDate || undefined,
        qualityGrade: formData.qualityGrade || undefined, currentHolder: formData.currentHolder || undefined,
      }
      await sendWithWithdrawalConfirm(confirmWithdrawal => apiService.createBatch(selectedEnterpriseId, confirmWithdrawal ? { ...payload, confirmWithdrawal } : payload), t)
      setSource(EMPTY_SOURCE)
      setSuccessMsg(t('supplyChain.batchCreated'))
      setShowForm(false)
      setFormData({ productType: '', description: '', quantity: '', unit: 'kg', productionDate: '', expiryDate: '', qualityGrade: '', currentHolder: '' })
      fetchData()
    } catch (err: any) { setError(userMessage(err, 'common.failedToSave')) }
  }

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(''); setSuccessMsg('')
    if (!eventChecks.validate()) return
    try {
      await apiService.createTraceabilityEvent(selectedEnterpriseId, {
        enterpriseId: selectedEnterpriseId, batchId: eventForm.batchId || undefined,
        eventType: eventForm.eventType, title: eventForm.title,
        description: eventForm.description || undefined, location: eventForm.location || undefined,
        gpsLat: eventForm.gpsLat ? parseFloat(eventForm.gpsLat) : undefined,
        gpsLng: eventForm.gpsLng ? parseFloat(eventForm.gpsLng) : undefined,
      })
      setSuccessMsg(t('supplyChain.eventLogged'))
      setShowEventForm(false)
      setEventForm({ batchId: '', eventType: 'production', title: '', description: '', location: '', gpsLat: '', gpsLng: '' })
      fetchData()
    } catch (err: any) { setError(userMessage(err, 'common.failedToSave')) }
  }

  const handleVerifyEvent = async (id: string) => {
    try { await apiService.verifyTraceabilityEvent(id); setSuccessMsg(t('supplyChain.eventVerified')); fetchData() }
    catch { setError(t('supplyChain.failedVerify')) }
  }

  return (
    <div className="module-page">
      <div className="module-header">
        <h1>{t('supplyChain.pageTitle')}</h1>
        <p>{t('supplyChain.subtitle')}</p>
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
        <div className="empty-state">{t(noFarm ? 'supplyChain.noFarm' : 'supplyChain.selectEnterprise')}</div>
      ) : loading ? (
        <div className="loading-spinner">{t('supplyChain.loading')}</div>
      ) : (
        <>
          <div className="tab-bar">
            <button className={tab === 'dashboard' ? 'tab-active' : ''} onClick={() => setTab('dashboard')}>{t('supplyChain.tabs.dashboard')}</button>
            <button className={tab === 'batches' ? 'tab-active' : ''} onClick={() => setTab('batches')}>{t('supplyChain.tabs.batches')}</button>
            <button className={tab === 'events' ? 'tab-active' : ''} onClick={() => setTab('events')}>{t('supplyChain.tabs.events')}</button>
          </div>

          {tab === 'dashboard' && dashboard && (
            <div className="dashboard-grid">
              <div className="stat-card accent-blue">
                <div className="stat-value">{dashboard.summary?.totalBatches || 0}</div>
                <div className="stat-label">{t('supplyChain.stats.totalBatches')}</div>
              </div>
              <div className="stat-card accent-green">
                <div className="stat-value">{dashboard.summary?.activeBatches || 0}</div>
                <div className="stat-label">{t('supplyChain.stats.inProduction')}</div>
              </div>
              <div className="stat-card accent-orange">
                <div className="stat-value">{dashboard.summary?.expiringBatches || 0}</div>
                <div className="stat-label">{t('supplyChain.stats.expiring30d')}</div>
              </div>
              <div className="stat-card accent-purple">
                <div className="stat-value">{batches.filter(b => (b as any).shared).length}</div>
                <div className="stat-label">{t('supplyChain.share.stat')}</div>
              </div>

              {dashboard.batchStatusDistribution?.length > 0 && (
                <div className="card">
                  <h3>📦 {t('supplyChain.batchStatusDist')}</h3>
                  <div className="mini-chart-bar">
                    {dashboard.batchStatusDistribution.map((s: any, i: number) => (
                      <div key={i} className="bar-row">
                        <span className="bar-label">{statusLabel(s.status || '')}</span>
                        <div className="bar-track"><div className="bar-fill" style={{ width: `${(+s.count / Math.max(1, ...dashboard.batchStatusDistribution.map((x: any) => +x.count))) * 100}%`, backgroundColor: STATUS_COLORS[s.status] || '#6b7280' }} /></div>
                        <span className="bar-value">{s.count}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {dashboard.eventTypeCounts?.length > 0 && (
                <div className="card">
                  <h3>📋 {t('supplyChain.eventTypes90d')}</h3>
                  <div className="mini-chart-bar">
                    {dashboard.eventTypeCounts.map((et: any, i: number) => (
                      <div key={i} className="bar-row">
                        <span className="bar-label">{eventLabel(et.event_type)}</span>
                        <div className="bar-track"><div className="bar-fill" style={{ width: `${(+et.count / Math.max(1, ...dashboard.eventTypeCounts.map((x: any) => +x.count))) * 100}%` }} /></div>
                        <span className="bar-value">{et.count}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {dashboard.expiringBatches?.length > 0 && (
                <div className="card full-width">
                  <h3>⏰ {t('supplyChain.expiringSoon')}</h3>
                  <div className="data-table-container"><table className="data-table">
                    <thead><tr><th>{t('supplyChain.batchNum')}</th><th>{t('supplyChain.product')}</th><th>{t('supplyChain.expiry')}</th><th>{t('supplyChain.qty')}</th></tr></thead>
                    <tbody>{dashboard.expiringBatches.map((b: any, i: number) => (
                      <tr key={i}><td>{b.batch_number}</td><td>{t(`supplyChain.products.${b.product_type}`, { defaultValue: b.product_type })}</td>
                        <td className="si-a80c554d">{b.expiry_date ? new Date(b.expiry_date).toLocaleDateString(appLocale()) : '-'}</td><td>{b.quantity} {b.unit}</td></tr>
                    ))}</tbody>
                  </table></div>
                </div>
              )}
            </div>
          )}

          {tab === 'batches' && (
            <div>
              {mayChange && (
                <div className="section-toolbar">
                  <button className="btn-primary" onClick={() => setShowForm(!showForm)}>{showForm ? t('common.cancel') : t('supplyChain.createBatch')}</button>
                </div>
              )}

              {showForm && <div className="edit-form-overlay" onClick={() => { setShowForm(false) }} />}
              {showForm && (
                <div ref={formRef} className="edit-form-panel">
                <form className="module-form" onSubmit={handleCreateBatch} noValidate>
                  <RequiredLegend />
                  <div className="form-grid">
                    <FormField form={batchChecks} name="productType" label={t('supplyChain.productType')} required>
                      {p => (
                      <select {...p} value={formData.productType} onChange={e => setFormData({ ...formData, productType: e.target.value })}>
                        <option value="">{t('common.selectOption')}</option>
                        {['milk', 'meat', 'eggs', 'wool', 'honey', 'feed', 'medicine', 'semen', 'embryo', 'other'].map(tt => (
                          <option key={tt} value={tt}>{t(`supplyChain.products.${tt}`)}</option>
                        ))}
                      </select>
                      )}
                    </FormField>
                    <FormField form={batchChecks} name="quantity" label={t('supplyChain.quantity')}>
                      {p => <input {...p} type="number" inputMode="decimal" step="0.01" value={formData.quantity} onChange={e => setFormData({ ...formData, quantity: e.target.value })} />}
                    </FormField>
                    <div className="form-group"><label>{t('sustainability.unit')}</label><input value={formData.unit} onChange={e => setFormData({ ...formData, unit: e.target.value })} /></div>
                    <div className="form-group"><label>{t('supplyChain.productionDate')}</label><input type="date" max={businessToday()} value={formData.productionDate || businessToday()} onChange={e => setFormData({ ...formData, productionDate: e.target.value })} /></div>
                    <FormField form={batchChecks} name="expiryDate" label={t('supplyChain.expiryDate')}>
                      {p => <input {...p} type="date" value={formData.expiryDate} onChange={e => setFormData({ ...formData, expiryDate: e.target.value })} />}
                    </FormField>
                    <div className="form-group"><label>{t('supplyChain.qualityGrade')}</label><input value={formData.qualityGrade} onChange={e => setFormData({ ...formData, qualityGrade: e.target.value })} /></div>
                    <div className="form-group"><label>{t('supplyChain.currentHolder')}</label><input value={formData.currentHolder} onChange={e => setFormData({ ...formData, currentHolder: e.target.value })} /></div>
                    <div className="form-group full-width"><label>{t('common.description')}</label><textarea onChange={e => setFormData({ ...formData, description: e.target.value })} /></div>
                  </div>
                  <BatchSourcePicker enterpriseId={selectedEnterpriseId} productType={formData.productType} value={source} onChange={setSource} />
                  <FormErrorSummary form={batchChecks} />
                  {error && <div className="alert alert-error" role="alert">{error}</div>}
                  <button type="submit" className="btn-primary" {...viewOnlyLock()}>{t('supplyChain.createBatch')}</button>
                </form>
                </div>
              )}

              <div className="data-table-container"><table className="data-table">
                <thead><tr><th>{t('supplyChain.batchNum')}</th><th>{t('supplyChain.product')}</th><th>{t('supplyChain.qty')}</th><th>{t('supplyChain.grade')}</th><th>{t('common.status')}</th><th>{t('supplyChain.expiry')}</th><th>{t('common.actions')}</th></tr></thead>
                <tbody>
                  {batches.map(b => (
                    <tr key={b.id}>
                      <td><strong>{b.batchNumber || (b as any).batch_number}</strong></td>
                      <td>{t(`supplyChain.products.${b.productType || (b as any).product_type}`, { defaultValue: b.productType || (b as any).product_type })}</td>
                      <td>{b.quantity} {b.unit}</td>
                      <td>{b.qualityGrade || (b as any).quality_grade || '-'}</td>
                      <td><span className="badge" style={{ backgroundColor: STATUS_COLORS[b.status] || '#6b7280' }}>{statusLabel(b.status)}</span></td>
                      <td>{(b.expiryDate || (b as any).expiry_date) ? new Date(b.expiryDate || (b as any).expiry_date).toLocaleDateString(appLocale()) : '-'}</td>
                      <td>
                        <button className="btn-sm" onClick={() => setSharingBatchId(b.id)}>{(b as any).shared ? t('supplyChain.share.shared') : t('supplyChain.share.title')}</button>
                        <button className="btn-sm" onClick={() => setTracingBatchId(b.id)}>{t('recordActions.supplyChain.trace')}</button>
                        {mayChange && <button className="btn-sm" onClick={() => setEditingBatch(b)} aria-label={t('recordActions.editItem', { name: b.batchNumber || (b as any).batch_number })}>{t('recordActions.edit')}</button>}
                      </td>
                    </tr>
                  ))}
                  {!batches.length && <tr><td colSpan={7} className="empty-cell">{t('supplyChain.noBatches')}</td></tr>}
                </tbody>
              </table></div>
            </div>
          )}

          {tab === 'events' && (
            <div>
              {mayChange && (
                <div className="section-toolbar">
                  <button className="btn-primary" onClick={() => setShowEventForm(!showEventForm)}>{showEventForm ? t('common.cancel') : t('supplyChain.logEvent')}</button>
                </div>
              )}

              {showEventForm && (
                <form className="module-form" onSubmit={handleCreateEvent} noValidate>
                  <RequiredLegend />
                  <p className="si-f2fe0f46">💡 {t('supplyChain.gpsHint')}</p>
                  <div className="form-grid">
                    <div className="form-group"><label>{t('supplyChain.batch')}</label>
                      <select value={eventForm.batchId} onChange={e => setEventForm({ ...eventForm, batchId: e.target.value })}>
                        <option value="">{t('common.selectOption')}</option>
                        {batches.map(b => <option key={b.id} value={b.id}>{b.batchNumber || (b as any).batch_number}</option>)}
                      </select>
                    </div>
                    <FormField form={eventChecks} name="eventType" label={t('supplyChain.eventType')} required>
                      {p => (
                      <select {...p} value={eventForm.eventType} onChange={e => setEventForm({ ...eventForm, eventType: e.target.value })}>
                        {['birth', 'vaccination', 'treatment', 'inspection', 'transfer', 'production', 'quality_check', 'packaging', 'shipment', 'delivery', 'recall', 'disposal'].map(tt => (
                          <option key={tt} value={tt}>{eventLabel(tt)}</option>
                        ))}
                      </select>
                      )}
                    </FormField>
                    <FormField form={eventChecks} name="title" label={t('workforce.form.title')} required>
                      {p => <input {...p} value={eventForm.title} onChange={e => setEventForm({ ...eventForm, title: e.target.value })} />}
                    </FormField>
                    <div className="form-group"><label>{t('supplyChain.location')}</label><input value={eventForm.location} onChange={e => setEventForm({ ...eventForm, location: e.target.value })} /></div>
                    <FormField form={eventChecks} name="gpsLat" label={t('supplyChain.gpsLat')}>
                      {p => <input {...p} type="number" inputMode="decimal" step="0.000001" placeholder={t('supplyChain.clickMap')} value={eventForm.gpsLat} onChange={e => setEventForm({ ...eventForm, gpsLat: e.target.value })} />}
                    </FormField>
                    <FormField form={eventChecks} name="gpsLng" label={t('supplyChain.gpsLng')}>
                      {p => <input {...p} type="number" inputMode="decimal" step="0.000001" placeholder={t('supplyChain.clickMap')} value={eventForm.gpsLng} onChange={e => setEventForm({ ...eventForm, gpsLng: e.target.value })} />}
                    </FormField>
                    <div className="form-group full-width"><label>{t('common.description')}</label><textarea value={eventForm.description} onChange={e => setEventForm({ ...eventForm, description: e.target.value })} /></div>
                  </div>
                  <FormErrorSummary form={eventChecks} />
                  <button type="submit" className="btn-primary" {...viewOnlyLock()}>{t('supplyChain.logEvent')}</button>
                </form>
              )}

              {/* Traceability Route Map */}
              {(() => {
                const geoEvents = events.filter(ev => (ev.gpsLat || (ev as any).gps_lat) && (ev.gpsLng || (ev as any).gps_lng))
                return geoEvents.length > 0 || showEventForm ? (
                  <div className="si-3f5b50f7">
                    <div className="si-be8ac8a2">
                      <h3 className="si-44087c4b">🗺️ {t('supplyChain.mapTitle')}</h3>
                      <p className="si-7438976a">
                        {t('supplyChain.mapCount', { count: geoEvents.length })}
                        {showEventForm && ` · ${t('supplyChain.clickMap')}`}
                      </p>
                    </div>
                    <MapView
                      height={380}
                      markers={[
                        ...geoEvents.map((ev) => ({
                          id: ev.id,
                          lat: +(ev.gpsLat || (ev as any).gps_lat),
                          lng: +(ev.gpsLng || (ev as any).gps_lng),
                          color: ev.eventType === 'recall' || (ev as any).event_type === 'recall' ? '#ef4444'
                            : ev.eventType === 'delivery' || (ev as any).event_type === 'delivery' ? '#22c55e'
                            : ev.eventType === 'shipment' || (ev as any).event_type === 'shipment' ? '#8b5cf6'
                            : '#3b82f6',
                          popup: (
                            <div>
                              <strong>{ev.title}</strong><br />
                              <span className="si-756a9f21">{eventLabel(ev.eventType || (ev as any).event_type)}</span><br />
                              {ev.location && <span className="si-756a9f21">{ev.location}</span>}
                              {ev.batchNumber && <><br /><span className="si-6af9d82f">{t('supplyChain.batch')}: {ev.batchNumber}</span></>}
                            </div>
                          ),
                        })),
                        ...(eventForm.gpsLat && eventForm.gpsLng && showEventForm ? [{
                          id: 'new-trace-event',
                          lat: +eventForm.gpsLat,
                          lng: +eventForm.gpsLng,
                          color: '#ec4899',
                          pulse: true,
                          popup: <div><strong>{t('supplyChain.newLocation')}</strong></div>,
                        }] : []),
                      ]}
                      polylines={geoEvents.length > 1 ? [{
                        id: 'trace-route',
                        positions: geoEvents.map(ev => [+(ev.gpsLat || (ev as any).gps_lat), +(ev.gpsLng || (ev as any).gps_lng)] as [number, number]),
                        color: '#3b82f6',
                        weight: 2,
                        dashArray: '6, 4',
                      }] : []}
                      onClick={(lat, lng) => {
                        if (showEventForm) {
                          setEventForm(f => ({ ...f, gpsLat: lat.toFixed(6), gpsLng: lng.toFixed(6) }))
                        }
                      }}
                      fitToData={geoEvents.length > 0}
                    />
                  </div>
                ) : null
              })()}

              <div className="data-table-container"><table className="data-table">
                <thead><tr><th>{t('workforce.form.title')}</th><th>{t('common.type')}</th><th>{t('supplyChain.batch')}</th><th>{t('supplyChain.location')}</th><th>{t('supplyChain.verified')}</th><th>{t('common.date')}</th><th>{t('common.actions')}</th></tr></thead>
                <tbody>
                  {events.map(ev => (
                    <tr key={ev.id}>
                      <td><strong>{ev.title}</strong></td>
                      <td><span className="badge">{eventLabel(ev.eventType || (ev as any).event_type)}</span></td>
                      <td>{ev.batchNumber || (ev as any).batch_number || '-'}</td>
                      <td>{ev.location || '-'}</td>
                      <td>{(ev.verifiedBy || (ev as any).verified_by) ? <span className="badge badge-verified">✓ {t('supplyChain.verified')}</span> : <span className="badge badge-pending">{t('recordActions.supplyChain.unverified')}</span>}</td>
                      <td>{(ev.eventDate || (ev as any).event_date) ? new Date(ev.eventDate || (ev as any).event_date).toLocaleDateString(appLocale()) : '-'}</td>
                      <td>{mayChange && !(ev.verifiedBy || (ev as any).verified_by) && <button className="btn-sm" onClick={() => handleVerifyEvent(ev.id)}>{t('supplyChain.verify')}</button>}</td>
                    </tr>
                  ))}
                  {!events.length && <tr><td colSpan={7} className="empty-cell">{t('supplyChain.noEvents')}</td></tr>}
                </tbody>
              </table></div>
            </div>
          )}

        </>
      )}
      <EditFieldsSheet
        open={!!editingBatch}
        title={t('recordActions.supplyChain.editBatch', { batch: editingBatch?.batchNumber || (editingBatch as any)?.batch_number || '' })}
        fields={batchFields}
        initial={batchInitial(editingBatch)}
        onSave={values => apiService.updateBatch(editingBatch!.id, {
          status: values.status, quantity: numOrUndefined(values.quantity),
          qualityGrade: textOrEmpty(values.qualityGrade), currentHolder: textOrEmpty(values.currentHolder),
          expiryDate: textOrNull(values.expiryDate), description: textOrEmpty(values.description),
        })}
        onClose={() => setEditingBatch(null)}
        onDone={() => { setSuccessMsg(t('recordActions.saved')); fetchData() }}
      />
      <BatchTraceSheet open={!!tracingBatchId} batchId={tracingBatchId} enterpriseId={selectedEnterpriseId} mayRecord={mayChange}
        onClose={() => setTracingBatchId(null)} onRecorded={() => { void fetchData() }} />
      <ShareBatchSheet batchId={sharingBatchId} onClose={() => setSharingBatchId(null)} onChanged={() => { void fetchData() }} />
    </div>
  )
}

export default SupplyChainPage
