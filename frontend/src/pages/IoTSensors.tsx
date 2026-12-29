import React, { useState, useEffect } from 'react'
import { viewOnlyLock } from '../hooks/useViewOnly'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, chosen, isBlank, type FormSchema, type Rule } from '../forms'
import apiService from '../services/api'
import './ModulePage.css'
import { useScrollToForm } from '../hooks/useScrollToForm'
import { Enterprise, IoTSensor, SensorReading } from '../types'
import { useTranslation } from 'react-i18next'

import { userMessage } from '../utils/userMessage'
import { appLocale } from '../utils/appLocale'
import { RowActions, ConfirmDeleteSheet, EditFieldsSheet, textOrEmpty, numOrUndefined, type SheetField } from '../components/mobile/RowActions'
import { useMyFarmRole } from '../hooks/useMyFarmRole'
import { pickField, fieldText } from '../utils/recordForm'
import { BottomSheet } from '../components/mobile/BottomSheet'
import { API_BASE_URL } from '../services/api/core'
import '../components/places/farmData.css'
const SENSOR_ICONS: Record<string, string> = {
  temperature: '🌡️', humidity: '💧', weight: '⚖️', activity: '🏃', air_quality: '🌬️',
  heart_rate: '💓', water_flow: '🚿', gps: '📍', camera: '📷', pressure: '🔵',
  milk_meter: '🥛', feed_scale: '🌾', pond_thermometer: '🐟',
}
const SENSOR_TYPES = Object.keys(SENSOR_ICONS)
/** These write Daily records (NUT-240..244): milk, feed, or a pond's water temperature, for what they are set to. */
const RECORD_DEVICES = ['milk_meter', 'feed_scale', 'pond_thermometer']
const isRecordDevice = (type: string | undefined) => RECORD_DEVICES.includes(String(type || ''))
/** The units a record device may send (the server refuses others): never free text, or 5200 ml would be 5200 litres. */
const DEVICE_UNITS: Record<string, string[]> = { milk_meter: ['L', 'kg', 'ml'], feed_scale: ['kg', 'g'], pond_thermometer: ['°C', '°F'] }

const IoTSensorPage: React.FC = () => {
  const { t } = useTranslation()

  const [enterprises, setEnterprises] = useState<Enterprise[]>([])
  const [selectedEnterpriseId, setSelectedEnterpriseId] = useState('')
  const [sensors, setSensors] = useState<IoTSensor[]>([])
  const [dashboard, setDashboard] = useState<any>(null)
  const [readings, setReadings] = useState<SensorReading[]>([])
  const [selectedSensor, setSelectedSensor] = useState<string>('')
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState<'dashboard' | 'sensors' | 'readings'>('dashboard')
  const [showForm, setShowForm] = useState(false)
  const formRef = useScrollToForm(showForm)
  const [showReadingForm, setShowReadingForm] = useState(false)
  const [error, setError] = useState('')
  const [successMsg, setSuccessMsg] = useState('')
  const [editingSensor, setEditingSensor] = useState<IoTSensor | null>(null)
  const [deletingSensor, setDeletingSensor] = useState<IoTSensor | null>(null)
  const farmRole = useMyFarmRole(enterprises.find(en => en.id === selectedEnterpriseId))
  // Devices belong to the farm: its owner or a manager adds, changes, connects or stops one (manage_farm on the server).
  const mayChange = farmRole === 'owner' || farmRole === 'manager'
  const [animals, setAnimals] = useState<Array<{ id: string; name: string }>>([])
  const [groups, setGroups] = useState<Array<{ id: string; name: string }>>([])
  const [feeds, setFeeds] = useState<Array<{ id: string; feedName: string }>>([])
  const [keyShown, setKeyShown] = useState<{ sensorName: string; key: string; address: string } | null>(null)
  const [stopping, setStopping] = useState<IoTSensor | null>(null)
  const [busyId, setBusyId] = useState('')
  const sensorFields: SheetField[] = [
    { key: 'sensorName', label: t('iotSensors.sensorName'), type: 'text', required: true },
    { key: 'sensorType', label: t('iotSensors.sensorType'), type: 'select', options: SENSOR_TYPES.map(st => ({ value: st, label: `${SENSOR_ICONS[st]} ${t('devices.types.' + st, { defaultValue: st.replace(/_/g, ' ') })}` })) },
    { key: 'status', label: t('common.status'), type: 'select', options: ['active', 'inactive', 'maintenance', 'offline'].map(s => ({ value: s, label: s })) },
    { key: 'minThreshold', label: t('iotSensors.minThreshold'), type: 'number' },
    { key: 'maxThreshold', label: t('iotSensors.maxThreshold'), type: 'number' },
    { key: 'readingIntervalSeconds', label: t('iotSensors.readingInterval'), type: 'number', step: '1' },
  ]
  const sensorInitial = (s: IoTSensor | null): Record<string, string> => ({
    sensorName: fieldText(pickField(s, 'sensorName')), sensorType: fieldText(pickField(s, 'sensorType')) || 'temperature',
    status: fieldText(s?.status) || 'active', minThreshold: fieldText(pickField(s, 'minThreshold')),
    maxThreshold: fieldText(pickField(s, 'maxThreshold')), readingIntervalSeconds: fieldText(pickField(s, 'readingIntervalSeconds')),
  })

  const [formData, setFormData] = useState({
    sensorType: 'temperature', sensorName: '', serialNumber: '', manufacturer: '',
    unit: '°C', minThreshold: '', maxThreshold: '', readingIntervalSeconds: '300',
    animalId: '', groupId: '', feedId: '', readingKind: 'per_reading',
  })
  const [readingForm, setReadingForm] = useState({ sensorId: '', value: '', unit: '' })

  useEffect(() => {
    const f = async () => {
      try {
        const res = await apiService.listEnterprises({ limit: 100 })
        const items = res.data?.items || []
        setEnterprises(items)
        if (items.length === 1) setSelectedEnterpriseId(items[0].id)
      } catch (e: any) { setEnterprises([]); setError(userMessage(e, 'common.failedToLoad')) }
    }
    f()
  }, [])

  const fetchData = async () => {
    if (!selectedEnterpriseId) return
    try {
      setLoading(true)
      const [dashRes, sensorRes] = await Promise.all([
        apiService.getSensorDashboard(selectedEnterpriseId),
        apiService.listSensors(selectedEnterpriseId)
      ])
      setDashboard(dashRes.data || null)
      setSensors(sensorRes.data?.items || [])
    } catch (e: any) { setError(userMessage(e, 'common.failedToLoad')) }
    finally { setLoading(false) }
  }

  useEffect(() => { fetchData() }, [selectedEnterpriseId])
  useEffect(() => {
    if (!selectedEnterpriseId) return
    apiService.listEnterpriseAnimals(selectedEnterpriseId, { limit: 500 })
      .then((r: any) => setAnimals((r?.data?.items || r?.data || []).map((a: any) => ({ id: a.id, name: a.name || a.tagNumber || a.tag_number || a.id }))))
      .catch(() => setAnimals([]))
    apiService.listAnimalGroups(selectedEnterpriseId, { limit: 200 })
      .then((r: any) => setGroups((r?.data?.items || r?.data || []).map((g: any) => ({ id: g.id, name: g.name }))))
      .catch(() => setGroups([]))
    apiService.listFeeds(selectedEnterpriseId)
      .then((r: any) => setFeeds((r?.data?.items || []).map((f: any) => ({ id: f.id, feedName: f.feedName }))))
      .catch(() => setFeeds([]))
  }, [selectedEnterpriseId])

  const [replacing, setReplacing] = useState<IoTSensor | null>(null)
  const connect = async (s: IoTSensor) => {
    setReplacing(null)
    setError(''); setSuccessMsg(''); setBusyId(s.id)
    try {
      const res = await apiService.issueDeviceKey(s.id)
      setKeyShown({ sensorName: (s as any).sensor_name || s.sensorName, key: res.key, address: `${window.location.origin}${API_BASE_URL}/device-readings` })
      fetchData()
    } catch (err: any) { setError(userMessage(err, 'common.failedToSave')) }
    finally { setBusyId('') }
  }
  const stopDevice = async () => {
    if (!stopping) return
    setError(''); setBusyId(stopping.id)
    try {
      await apiService.stopDevice(stopping.id)
      setSuccessMsg(t('devices.stopped'))
      setStopping(null)
      fetchData()
    } catch (err: any) { setError(userMessage(err, 'common.failedToSave')) }
    finally { setBusyId('') }
  }

  const fetchReadings = async (sensorId: string) => {
    setSelectedSensor(sensorId)
    setTab('readings')
    try {
      const res = await apiService.listSensorReadings(sensorId)
      setReadings(res.data?.items || [])
    } catch (e: any) { setReadings([]); setError(userMessage(e, 'common.failedToLoad')) }
  }

  // a feed scale needs its feed, a pond thermometer needs its pond; other kinds never show those fields
  const neededFor = (kind: string, label: string): Rule => (v, vals) => (vals.sensorType !== kind || !isBlank(v) ? null : { key: 'forms.choose', params: { field: label } })
  const sensorSchema: FormSchema = {
    sensorName: { label: t('iotSensors.sensorName'), rules: [required(t('iotSensors.sensorName'))] },
    feedId: { label: t('devices.whichFeed'), id: 'dev-feed', rules: [neededFor('feed_scale', t('devices.whichFeed'))] },
    groupId: { label: t('devices.whichPond'), id: 'dev-pond', rules: [neededFor('pond_thermometer', t('devices.whichPond'))] },
  }
  const sensorChecks = useFormErrors(sensorSchema, formData)
  const readingSchema: FormSchema = {
    sensorId: { label: t('iotSensors.sensor'), rules: [chosen(t('iotSensors.sensor'))] },
    value: { label: t('iotSensors.value'), rules: [required(t('iotSensors.value')), (v: string) => (Number.isFinite(Number(v.trim())) ? null : { key: 'forms.required', params: { field: t('iotSensors.value') } })] },
  }
  const readingChecks = useFormErrors(readingSchema, readingForm)

  const handleCreateSensor = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(''); setSuccessMsg('')
    if (!sensorChecks.validate()) return
    try {
      await apiService.createSensor(selectedEnterpriseId, {
        enterpriseId: selectedEnterpriseId, sensorType: formData.sensorType,
        sensorName: formData.sensorName, serialNumber: formData.serialNumber || undefined,
        manufacturer: formData.manufacturer || undefined, unit: formData.unit || undefined,
        minThreshold: formData.minThreshold ? parseFloat(formData.minThreshold) : undefined,
        maxThreshold: formData.maxThreshold ? parseFloat(formData.maxThreshold) : undefined,
        readingIntervalSeconds: parseInt(formData.readingIntervalSeconds) || 300,
        ...(isRecordDevice(formData.sensorType) ? {
          animalId: formData.sensorType === 'milk_meter' ? formData.animalId || undefined : undefined,
          groupId: formData.groupId || undefined,
          feedId: formData.sensorType === 'feed_scale' ? formData.feedId || undefined : undefined,
          readingKind: formData.sensorType === 'milk_meter' ? formData.readingKind : 'per_reading',
        } : {}),
      })
      setSuccessMsg(t('iotSensors.sensorRegistered'))
      setShowForm(false)
      setFormData({ sensorType: 'temperature', sensorName: '', serialNumber: '', manufacturer: '', unit: '°C', minThreshold: '', maxThreshold: '', readingIntervalSeconds: '300', animalId: '', groupId: '', feedId: '', readingKind: 'per_reading' })
      fetchData()
    } catch (err: any) { setError(userMessage(err, 'common.failedToSave')) }
  }

  const handleRecordReading = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(''); setSuccessMsg('')
    if (!readingChecks.validate()) return
    try {
      await apiService.recordSensorReading(selectedEnterpriseId, {
        enterpriseId: selectedEnterpriseId, sensorId: readingForm.sensorId,
        value: parseFloat(readingForm.value), unit: readingForm.unit || undefined,
      })
      setSuccessMsg(t('iotSensors.readingRecorded'))
      setShowReadingForm(false)
      if (selectedSensor) fetchReadings(selectedSensor)
      fetchData()
    } catch (err: any) { setError(userMessage(err, 'common.failedToSave')) }
  }

  return (
    <div className="module-page">
      <div className="module-header">
        <h1>{t('iotSensors.pageTitle')}</h1>
        <p>{t('iotSensors.subtitle')}</p>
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
        <div className="empty-state">{t('iotSensors.selectEnterprise')}</div>
      ) : loading ? (
        <div className="loading-spinner">{t('iotSensors.loading')}</div>
      ) : (
        <>
          <div className="tab-bar">
            <button className={tab === 'dashboard' ? 'tab-active' : ''} onClick={() => setTab('dashboard')}>{t('iotSensors.tabs.dashboard')}</button>
            <button className={tab === 'sensors' ? 'tab-active' : ''} onClick={() => setTab('sensors')}>{t('iotSensors.tabs.sensors')}</button>
            <button className={tab === 'readings' ? 'tab-active' : ''} onClick={() => setTab('readings')}>{t('iotSensors.tabs.readings')}</button>
          </div>

          {tab === 'dashboard' && dashboard && (
            <div className="dashboard-grid">
              <div className="stat-card accent-blue">
                <div className="stat-value">{dashboard.summary?.totalSensors || 0}</div>
                <div className="stat-label">{t('iotSensors.stats.totalSensors')}</div>
              </div>
              <div className="stat-card accent-green">
                <div className="stat-value">{dashboard.summary?.activeSensors || 0}</div>
                <div className="stat-label">{t('common.active')}</div>
              </div>
              <div className="stat-card accent-red">
                <div className="stat-value">{dashboard.summary?.anomaliesLast24h || 0}</div>
                <div className="stat-label">{t('iotSensors.stats.anomalies24h')}</div>
              </div>
              <div className="stat-card accent-orange">
                <div className="stat-value">{dashboard.lowBatterySensors?.length || 0}</div>
                <div className="stat-label">{t('iotSensors.stats.lowBattery')}</div>
              </div>

              {dashboard.byType?.length > 0 && (
                <div className="card">
                  <h3>📊 {t('iotSensors.sensorsByType')}</h3>
                  <div className="mini-chart-bar">
                    {dashboard.byType.map((st: any, i: number) => (
                      <div key={i} className="bar-row">
                        <span className="bar-label">{SENSOR_ICONS[st.sensor_type] || '📟'} {st.sensor_type}</span>
                        <div className="bar-track"><div className="bar-fill" style={{ width: `${(+st.count / Math.max(1, ...(dashboard.byType || []).map((x: any) => +x.count))) * 100}%` }} /></div>
                        <span className="bar-value">{st.count}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {dashboard.avgReadings24h?.length > 0 && (
                <div className="card">
                  <h3>📈 {t('iotSensors.avgReadings24h')}</h3>
                  <div className="data-table-container"><table className="data-table compact">
                    <thead><tr><th>{t('common.type')}</th><th>{t('iotSensors.avg')}</th><th>{t('iotSensors.min')}</th><th>{t('iotSensors.max')}</th><th>{t('iotSensors.tabs.readings')}</th></tr></thead>
                    <tbody>{dashboard.avgReadings24h.map((r: any, i: number) => (
                      <tr key={i}>
                        <td>{SENSOR_ICONS[r.sensor_type] || ''} {r.sensor_type}</td>
                        <td>{(+r.avg_val).toFixed(1)}</td><td>{(+r.min_val).toFixed(1)}</td>
                        <td>{(+r.max_val).toFixed(1)}</td><td>{r.readings}</td>
                      </tr>
                    ))}</tbody>
                  </table></div>
                </div>
              )}

              {dashboard.recentAnomalies?.length > 0 && (
                <div className="card full-width">
                  <h3>🚨 {t('iotSensors.recentAnomalies')}</h3>
                  <div className="data-table-container"><table className="data-table">
                    <thead><tr><th>{t('iotSensors.sensor')}</th><th>{t('common.type')}</th><th>{t('iotSensors.value')}</th><th>{t('iotSensors.anomaly')}</th><th>{t('iotSensors.time')}</th></tr></thead>
                    <tbody>{dashboard.recentAnomalies.slice(0, 10).map((a: any, i: number) => (
                      <tr key={i} className="si-cbcacd9b">
                        <td>{a.sensor_name}</td><td>{a.sensor_type}</td>
                        <td><strong>{(+a.value).toFixed(2)}</strong> {a.sensor_unit || a.unit}</td>
                        <td><span className="badge badge-critical">{a.anomaly_type}</span></td>
                        <td>{a.recorded_at ? new Date(a.recorded_at).toLocaleString(appLocale()) : '-'}</td>
                      </tr>
                    ))}</tbody>
                  </table></div>
                </div>
              )}

              {dashboard.lowBatterySensors?.length > 0 && (
                <div className="card full-width">
                  <h3>🔋 {t('iotSensors.lowBatterySensors')}</h3>
                  <div className="cards-grid">
                    {dashboard.lowBatterySensors.map((s: any, i: number) => (
                      <div key={i} className="card" style={{ borderLeft: `4px solid ${+s.battery_level < 10 ? '#ef4444' : '#f97316'}` }}>
                        <h4>{s.sensor_name}</h4>
                        <div className="card-stats">
                          <div>{s.sensor_type}</div>
                          <div style={{ color: +s.battery_level < 10 ? '#ef4444' : '#f97316', fontWeight: 'bold' }}>{s.battery_level}%</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'sensors' && (
            <div>
              <div className="section-toolbar">
                {mayChange && <button className="btn-primary" onClick={() => setShowForm(!showForm)}>{showForm ? t('common.cancel') : t('iotSensors.registerSensor')}</button>}
                {sensors.some(s => !isRecordDevice((s as any).sensor_type || s.sensorType)) && (
                  <button className="btn-secondary" onClick={() => setShowReadingForm(!showReadingForm)}>{showReadingForm ? t('common.cancel') : t('iotSensors.recordReading')}</button>
                )}
              </div>
              <p className="fd-hint">{mayChange ? t('devices.intro') : t('devices.ownerOnly')}</p>

              {showForm && <div className="edit-form-overlay" onClick={() => { setShowForm(false) }} />}
              {showForm && (
                <div ref={formRef} className="edit-form-panel">
                <form className="module-form" onSubmit={handleCreateSensor} noValidate>
                  <RequiredLegend />
                  <div className="form-grid">
                    <div className="form-group"><label>{t('iotSensors.sensorType')} *</label>
                      <select value={formData.sensorType} onChange={e => setFormData({ ...formData, sensorType: e.target.value, unit: DEVICE_UNITS[e.target.value]?.[0] ?? (e.target.value === 'temperature' ? '°C' : ''), readingKind: 'per_reading' })}>
                        {SENSOR_TYPES.map(st => (
                          <option key={st} value={st}>{SENSOR_ICONS[st]} {t('devices.types.' + st, { defaultValue: st.replace(/_/g, ' ') })}</option>
                        ))}
                      </select>
                    </div>
                    <FormField form={sensorChecks} name="sensorName" label={t('iotSensors.sensorName')} required>
                      {p => <input {...p} value={formData.sensorName} onChange={e => setFormData({ ...formData, sensorName: e.target.value })} />}
                    </FormField>
                    <div className="form-group"><label>{t('iotSensors.serialNumber')}</label><input value={formData.serialNumber} onChange={e => setFormData({ ...formData, serialNumber: e.target.value })} /></div>
                    <div className="form-group"><label>{t('iotSensors.manufacturer')}</label><input value={formData.manufacturer} onChange={e => setFormData({ ...formData, manufacturer: e.target.value })} /></div>
                    <div className="form-group"><label htmlFor="dev-unit">{t('iotSensors.unit')}</label>
                      {DEVICE_UNITS[formData.sensorType]
                        ? <select id="dev-unit" value={formData.unit} onChange={e => setFormData({ ...formData, unit: e.target.value })}>
                            {DEVICE_UNITS[formData.sensorType].map(u => <option key={u} value={u}>{u}</option>)}
                          </select>
                        : <input id="dev-unit" value={formData.unit} onChange={e => setFormData({ ...formData, unit: e.target.value })} />}
                    </div>
                    <div className="form-group"><label>{t('iotSensors.minThreshold')}</label><input type="number" inputMode="decimal" step="0.01" value={formData.minThreshold} onChange={e => setFormData({ ...formData, minThreshold: e.target.value })} /></div>
                    <div className="form-group"><label>{t('iotSensors.maxThreshold')}</label><input type="number" inputMode="decimal" step="0.01" value={formData.maxThreshold} onChange={e => setFormData({ ...formData, maxThreshold: e.target.value })} /></div>
                    <div className="form-group"><label>{t('iotSensors.readingInterval')}</label><input type="number" inputMode="decimal" value={formData.readingIntervalSeconds} onChange={e => setFormData({ ...formData, readingIntervalSeconds: e.target.value })} /></div>
                    {formData.sensorType === 'milk_meter' && (
                      <>
                        <div className="form-group"><label htmlFor="dev-animal">{t('devices.whichAnimal')}</label>
                          <select id="dev-animal" value={formData.animalId} onChange={e => setFormData({ ...formData, animalId: e.target.value, groupId: e.target.value ? '' : formData.groupId })}>
                            <option value="">{t('devices.noneChosen')}</option>
                            {animals.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                          </select>
                        </div>
                        <div className="form-group"><label htmlFor="dev-group">{t('devices.orWhichGroup')}</label>
                          <select id="dev-group" value={formData.groupId} onChange={e => setFormData({ ...formData, groupId: e.target.value, animalId: e.target.value ? '' : formData.animalId })}>
                            <option value="">{t('devices.noneChosen')}</option>
                            {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                          </select>
                        </div>
                      </>
                    )}
                    {formData.sensorType === 'feed_scale' && (
                      <>
                        <FormField form={sensorChecks} name="feedId" label={t('devices.whichFeed')} required>
                          {p => (
                          <select {...p} value={formData.feedId} onChange={e => setFormData({ ...formData, feedId: e.target.value })}>
                            <option value="">{t('devices.noneChosen')}</option>
                            {feeds.map(f => <option key={f.id} value={f.id}>{f.feedName}</option>)}
                          </select>
                          )}
                        </FormField>
                        <div className="form-group"><label htmlFor="dev-feed-group">{t('devices.feedForGroup')}</label>
                          <select id="dev-feed-group" value={formData.groupId} onChange={e => setFormData({ ...formData, groupId: e.target.value })}>
                            <option value="">{t('devices.wholeFarm')}</option>
                            {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                          </select>
                        </div>
                      </>
                    )}
                    {formData.sensorType === 'pond_thermometer' && (
                      <FormField form={sensorChecks} name="groupId" label={t('devices.whichPond')} required>
                        {p => (
                        <select {...p} value={formData.groupId} onChange={e => setFormData({ ...formData, groupId: e.target.value })}>
                          <option value="">{t('devices.noneChosen')}</option>
                          {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                        </select>
                        )}
                      </FormField>
                    )}
                    {formData.sensorType === 'milk_meter' && (
                      <div className="form-group"><label htmlFor="dev-kind">{t('devices.readingKind')}</label>
                        <select id="dev-kind" value={formData.readingKind} onChange={e => setFormData({ ...formData, readingKind: e.target.value })}>
                          <option value="per_reading">{t('devices.kinds.per_reading')}</option>
                          <option value="running_total">{t('devices.kinds.running_total')}</option>
                        </select>
                      </div>
                    )}
                  </div>
                  {isRecordDevice(formData.sensorType) && <p className="fd-hint">{t(formData.sensorType === 'pond_thermometer' ? 'devices.pondHint' : 'devices.recordsHint')}</p>}
                  <FormErrorSummary form={sensorChecks} />
                  <button type="submit" className="btn-primary" {...viewOnlyLock()}>{t('iotSensors.registerSensor')}</button>
                </form>
                </div>
              )}

              {showReadingForm && (
                <form className="module-form" onSubmit={handleRecordReading} noValidate>
                  <RequiredLegend />
                  <div className="form-grid">
                    <FormField form={readingChecks} name="sensorId" label={t('iotSensors.sensor')} required>
                      {p => (
                      <select {...p} value={readingForm.sensorId} onChange={e => setReadingForm({ ...readingForm, sensorId: e.target.value })}>
                        <option value="">{t('iotSensors.selectSensor')}</option>
                        {sensors.filter(s => !isRecordDevice((s as any).sensor_type || s.sensorType)).map(s => <option key={s.id} value={s.id}>{(s as any).sensor_name || s.sensorName} ({(s as any).sensor_type || s.sensorType})</option>)}
                      </select>
                      )}
                    </FormField>
                    <FormField form={readingChecks} name="value" label={t('iotSensors.value')} required>
                      {p => <input {...p} type="number" inputMode="decimal" step="0.01" value={readingForm.value} onChange={e => setReadingForm({ ...readingForm, value: e.target.value })} />}
                    </FormField>
                    <div className="form-group"><label>{t('iotSensors.unit')}</label><input value={readingForm.unit} onChange={e => setReadingForm({ ...readingForm, unit: e.target.value })} /></div>
                  </div>
                  <FormErrorSummary form={readingChecks} />
                  <button type="submit" className="btn-primary" {...viewOnlyLock()}>{t('iotSensors.recordReading')}</button>
                </form>
              )}

              <div className="cards-grid">
                {sensors.map(s => {
                  const sName = (s as any).sensor_name || s.sensorName
                  const sType = (s as any).sensor_type || s.sensorType
                  const sStat = s.status
                  const sBat = (s as any).battery_level ?? s.batteryLevel
                  return (
                    <div key={s.id} className="card" style={{ borderLeft: `4px solid ${sStat === 'active' ? '#22c55e' : sStat === 'maintenance' ? '#f97316' : '#6b7280'}` }}>
                      <h3>{SENSOR_ICONS[sType] || '📟'} {sName}</h3>
                      <div className="card-meta">
                        <span className={`badge badge-${sStat}`}>{sStat}</span>
                        <span className="badge">{sType}</span>
                      </div>
                      <div className="card-stats">
                        {(s as any).serial_number && <div>SN: {(s as any).serial_number}</div>}
                        {sBat != null && <div>🔋 {sBat}%</div>}
                        {isRecordDevice(sType) && (
                          <div>{t('devices.measures', { what: (s as any).animal_name || (s as any).group_name || (s as any).feed_name || '-' })}{(s as any).feed_name && (s as any).group_name ? ` · ${(s as any).group_name}` : ''}</div>
                        )}
                        {(s as any).has_key && <div><span className="fd-tag fd-tag--device">{t('devices.connected')}</span></div>}
                        {((s as any).last_reading_at || s.lastReadingAt) && <div>{t('iotSensors.ui.last')} {new Date((s as any).last_reading_at || s.lastReadingAt!).toLocaleString(appLocale())}</div>}
                      </div>
                      <div className="card-footer">
                        <button className="btn-sm" onClick={() => fetchReadings(s.id)}>{t('iotSensors.viewReadings')}</button>
                        {mayChange && (
                          <button className="btn-sm" disabled={busyId === s.id} onClick={() => ((s as any).has_key ? setReplacing(s) : connect(s))}>
                            {(s as any).has_key ? t('devices.replaceKey') : t('devices.connect')}
                          </button>
                        )}
                        {mayChange && (s as any).has_key && <button className="btn-sm" disabled={busyId === s.id} onClick={() => setStopping(s)}>{t('devices.stop')}</button>}
                        {mayChange && <RowActions name={sName} onEdit={() => setEditingSensor(s)} onDelete={() => setDeletingSensor(s)} />}
                      </div>
                    </div>
                  )
                })}
                {!sensors.length && <div className="empty-state">{t('iotSensors.noSensors')}</div>}
              </div>
            </div>
          )}

          {tab === 'readings' && (
            <div>
              <div className="section-toolbar">
                {sensors.length > 0 && (
                  <select value={selectedSensor} onChange={e => { if (e.target.value) fetchReadings(e.target.value) }}>
                    <option value="">{t('iotSensors.selectSensor')}</option>
                    {sensors.map(s => <option key={s.id} value={s.id}>{(s as any).sensor_name || s.sensorName}</option>)}
                  </select>
                )}
              </div>
              <div className="data-table-container"><table className="data-table">
                <thead><tr><th>{t('iotSensors.value')}</th><th>{t('iotSensors.unit')}</th><th>{t('iotSensors.anomaly')}</th><th>{t('common.type')}</th><th>{t('iotSensors.recordedAt')}</th></tr></thead>
                <tbody>
                  {readings.map(r => (
                    <tr key={r.id} style={{ backgroundColor: (r.isAnomaly || (r as any).is_anomaly) ? 'rgba(239,68,68,0.05)' : undefined }}>
                      <td><strong>{(+r.value).toFixed(2)}</strong></td>
                      <td>{r.unit}</td>
                      <td>{(r.isAnomaly || (r as any).is_anomaly) ? <span className="badge badge-critical">{t('iotSensors.ui.yes')}</span> : '-'}</td>
                      <td>{(r.anomalyType || (r as any).anomaly_type) || '-'}</td>
                      <td>{(r.recordedAt || (r as any).recorded_at) ? new Date(r.recordedAt || (r as any).recorded_at).toLocaleString(appLocale()) : '-'}</td>
                    </tr>
                  ))}
                  {!readings.length && <tr><td colSpan={5} className="empty-cell">{t('iotSensors.noReadings')}</td></tr>}
                </tbody>
              </table></div>
            </div>
          )}
        </>
      )}

      <BottomSheet open={!!keyShown} title={t('devices.keyTitle', { name: keyShown?.sensorName || '' })} onClose={() => setKeyShown(null)}>
        <p>{t('devices.keyOnce')}</p>
        <p><strong>{t('devices.keyLabel')}</strong></p>
        <div className="fd-key">{keyShown?.key}</div>
        <p><strong>{t('devices.addressLabel')}</strong></p>
        <div className="fd-key">{keyShown?.address}</div>
        <p className="fd-hint">{t('devices.howToSend')}</p>
        <div className="fd-row">
          <button type="button" className="btn btn-secondary" onClick={() => { void navigator.clipboard?.writeText(keyShown?.key || ''); setSuccessMsg(t('devices.copied')) }}>{t('devices.copyKey')}</button>
          <button type="button" className="btn btn-primary" onClick={() => setKeyShown(null)}>{t('devices.done')}</button>
        </div>
      </BottomSheet>
      <BottomSheet open={!!replacing} title={t('devices.replaceTitle', { name: (replacing as any)?.sensor_name || replacing?.sensorName || '' })} onClose={() => setReplacing(null)}>
        <p>{t('devices.replaceBody')}</p>
        <button type="button" className="btn btn-primary" disabled={!!busyId} onClick={() => replacing && connect(replacing)}>{t('devices.replaceKey')}</button>
      </BottomSheet>
      <BottomSheet open={!!stopping} title={t('devices.stopTitle', { name: (stopping as any)?.sensor_name || stopping?.sensorName || '' })} onClose={() => setStopping(null)}>
        <p>{t('devices.stopBody')}</p>
        <button type="button" className="btn btn-danger" disabled={!!busyId} onClick={stopDevice}>{t('devices.stop')}</button>
      </BottomSheet>
      <EditFieldsSheet
        open={!!editingSensor}
        title={t('recordActions.iot.editSensor')}
        fields={sensorFields}
        initial={sensorInitial(editingSensor)}
        onSave={values => apiService.updateSensor(editingSensor!.id, {
          sensorName: textOrEmpty(values.sensorName), sensorType: values.sensorType, status: values.status,
          minThreshold: numOrUndefined(values.minThreshold, true), maxThreshold: numOrUndefined(values.maxThreshold, true),
          readingIntervalSeconds: numOrUndefined(values.readingIntervalSeconds),
        })}
        onClose={() => setEditingSensor(null)}
        onDone={() => { setSuccessMsg(t('recordActions.saved')); fetchData() }}
      />
      <ConfirmDeleteSheet
        open={!!deletingSensor}
        name={(deletingSensor as any)?.sensor_name || deletingSensor?.sensorName || ''}
        what={t('recordActions.iot.sensorWhat')}
        onConfirm={() => apiService.deleteSensor(deletingSensor!.id)}
        onClose={() => setDeletingSensor(null)}
        onDone={() => { setSuccessMsg(t('recordActions.deleted')); setSelectedSensor(''); setReadings([]); fetchData() }}
      />
    </div>
  )
}

export default IoTSensorPage
