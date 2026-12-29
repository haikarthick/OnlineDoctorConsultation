import React, { useState, useEffect } from 'react'
import { viewOnlyLock } from '../hooks/useViewOnly'
import apiService from '../services/api'
import './ModulePage.css'
import { Enterprise, AlertRule, AlertEvent } from '../types'
import { useTranslation } from 'react-i18next'
import { useScrollToForm } from '../hooks/useScrollToForm'
import { useAutoRefresh } from '../hooks/useAutoRefresh'

import { userMessage } from '../utils/userMessage'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, type FormSchema, type Rule } from '../forms'
import { appLocale } from '../utils/appLocale'
const SEVERITY_COLORS: Record<string, string> = { info: '#3b82f6', warning: '#f97316', critical: '#ef4444' }
const RULE_TYPES = ['vaccination_due', 'breeding_due', 'low_feed_stock', 'document_expiry', 'health_threshold', 'custom']

const AlertCenter: React.FC = () => {
  const { t } = useTranslation()

  const [enterprises, setEnterprises] = useState<Enterprise[]>([])
  const [selectedEnterpriseId, setSelectedEnterpriseId] = useState('')
  const [rules, setRules] = useState<AlertRule[]>([])
  const [events, setEvents] = useState<AlertEvent[]>([])
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState<'events' | 'rules'>('events')
  const [showRuleForm, setShowRuleForm] = useState(false)
  const formRef = useScrollToForm(showRuleForm)
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null)
  const [ruleFormData, setRuleFormData] = useState({
    name: '', ruleType: 'vaccination_due', severity: 'warning' as string,
    conditions: '{}'
  })
  const [error, setError] = useState('')
  const [successMsg, setSuccessMsg] = useState('')

  useEffect(() => {
    const fetchEnterprises = async () => {
      try {
        const res = await apiService.listEnterprises({ limit: 100 })
        const items = res.data?.items || []
        setEnterprises(items)
        if (items.length === 1) setSelectedEnterpriseId(items[0].id)
      } catch { setEnterprises([]) }
    }
    fetchEnterprises()
  }, [])

  const fetchData = async () => {
    if (!selectedEnterpriseId) return
    try {
      setLoading(true)
      const [rulesRes, eventsRes] = await Promise.all([
        apiService.listAlertRules(selectedEnterpriseId),
        apiService.listAlertEvents(selectedEnterpriseId)
      ])
      setRules(rulesRes.data?.items || [])
      setEvents(eventsRes.data?.items || [])
    } catch { /* silently fail */ }
    finally { setLoading(false) }
  }

  useEffect(() => { fetchData() }, [selectedEnterpriseId])
  useAutoRefresh('alerts', fetchData)

  const validJson: Rule = v => { try { JSON.parse(v); return null } catch { return { key: 'alertCenter.toasts.invalidJson' } } }
  const ruleSchema: FormSchema = {
    name: { label: t('alertCenter.ruleModal.name'), rules: [required(t('alertCenter.ruleModal.name'))] },
    conditions: { label: t('alertCenter.ruleModal.conditions'), rules: [validJson] },
  }
  const ruleChecks = useFormErrors(ruleSchema, ruleFormData)

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(''); setSuccessMsg('')
    if (!ruleChecks.validate()) return
    let conditions: any
    try { conditions = JSON.parse(ruleFormData.conditions) } catch { setError(t('alertCenter.toasts.invalidJson')); return }
    const payload = {
      enterpriseId: selectedEnterpriseId, name: ruleFormData.name,
      ruleType: ruleFormData.ruleType, severity: ruleFormData.severity,
      conditions
    }
    try {
      if (editingRuleId) {
        await apiService.updateAlertRule(editingRuleId, payload)
        setSuccessMsg(t('alertCenter.toasts.ruleUpdated'))
      } else {
        await apiService.createAlertRule(selectedEnterpriseId, payload)
        setSuccessMsg(t('alertCenter.toasts.ruleCreated'))
      }
      setShowRuleForm(false); setEditingRuleId(null)
      setRuleFormData({ name: '', ruleType: 'vaccination_due', severity: 'warning', conditions: '{}' })
      fetchData()
    } catch (err: any) {
      setError(userMessage(err, 'alertCenter.toasts.saveFailed'))
    }
  }

  const handleToggleRule = async (id: string, current: boolean) => {
    try {
      await apiService.toggleAlertRule(id, !current)
      setSuccessMsg(t(!current ? 'alertCenter.toasts.ruleEnabled' : 'alertCenter.toasts.ruleDisabled'))
      fetchData()
    } catch { setError(t('alertCenter.toasts.toggleFailed')) }
  }

  const handleDeleteRule = async (id: string) => {
    if (!window.confirm(t('alertCenter.toasts.deleteConfirm'))) return
    try {
      await apiService.deleteAlertRule(id)
      setSuccessMsg(t('alertCenter.toasts.ruleDeleted'))
      fetchData()
    } catch { setError(t('alertCenter.toasts.deleteFailed')) }
  }

  const handleMarkRead = async (id: string) => {
    try {
      await apiService.markAlertRead(id)
      fetchData()
    } catch { /* */ }
  }

  const handleMarkAllRead = async () => {
    try {
      await apiService.markAllAlertsRead(selectedEnterpriseId)
      setSuccessMsg(t('alertCenter.toasts.allRead'))
      fetchData()
    } catch { setError(t('alertCenter.toasts.readFailed')) }
  }

  const handleAcknowledge = async (id: string) => {
    try {
      await apiService.acknowledgeAlert(id)
      setSuccessMsg(t('alertCenter.toasts.acknowledged'))
      fetchData()
    } catch { setError(t('alertCenter.toasts.acknowledgeFailed')) }
  }

  const handleRunChecks = async () => {
    try {
      const res = await apiService.runAlertChecks(selectedEnterpriseId)
      const count = res.data?.triggered || 0
      setSuccessMsg(t('alertCenter.toasts.checksComplete', { count }))
      fetchData()
    } catch (err: any) {
      setError(userMessage(err, 'alertCenter.toasts.checksFailed'))
    }
  }

  const startEditRule = (rule: AlertRule) => {
    setEditingRuleId(rule.id)
    setRuleFormData({
      name: rule.name, ruleType: rule.ruleType, severity: rule.severity,
      conditions: JSON.stringify(rule.conditions || {}, null, 2)
    })
    setShowRuleForm(true)
  }

  const unreadCount = events.filter(e => !e.isRead).length

  return (
    <div className="module-page">
      <div className="module-header">
        <h1>{t('alertCenter.pageTitle')}</h1>
        <p>{t('alertCenter.subtitle')}</p>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {successMsg && <div className="alert alert-success">{successMsg}</div>}

      <div className="enterprise-selector">
        <label>{t('alertCenter.selectEnterprise')}</label>
        <select value={selectedEnterpriseId} onChange={e => setSelectedEnterpriseId(e.target.value)}>
          <option value="">{t('alertCenter.selectDefault')}</option>
          {enterprises.map(ent => <option key={ent.id} value={ent.id}>{ent.name}</option>)}
        </select>
      </div>

      {selectedEnterpriseId && (
        <>
          <div className="tab-bar">
            <button className={`tab-btn ${tab === 'events' ? 'active' : ''}`} onClick={() => setTab('events')}>
              {t('alertCenter.tabs.events')} {unreadCount > 0 && <span className="badge badge-danger si-b4c2e3bc">{unreadCount}</span>}
            </button>
            <button className={`tab-btn ${tab === 'rules' ? 'active' : ''}`} onClick={() => setTab('rules')}>{t('alertCenter.tabs.rules')} ({rules.length})</button>
            <button className="btn btn-primary" onClick={handleRunChecks}>{t('alertCenter.runChecks')}</button>
            {tab === 'events' && events.length > 0 && <button className="btn btn-secondary" onClick={handleMarkAllRead} {...viewOnlyLock()}>{t('alertCenter.markAllRead')}</button>}
            {tab === 'rules' && <button className="btn btn-primary" onClick={() => { setShowRuleForm(!showRuleForm); setEditingRuleId(null) }}>{t('alertCenter.newRule')}</button>}
          </div>

          {showRuleForm && <div className="edit-form-overlay" onClick={() => { setShowRuleForm(false); setEditingRuleId(null) }} />}
          {showRuleForm && (
            <div ref={formRef} className="edit-form-panel">
            <form className="module-form" onSubmit={handleCreateRule} noValidate>
              <RequiredLegend />
              <h3>{editingRuleId ? t('alertCenter.ruleModal.editTitle') : t('alertCenter.ruleModal.createTitle')}</h3>
              <div className="form-grid">
                <FormField form={ruleChecks} name="name" label={t('alertCenter.ruleModal.name')} required>
                  {p => <input {...p} value={ruleFormData.name} onChange={e => setRuleFormData({ ...ruleFormData, name: e.target.value })} />}
                </FormField>
                <div className="form-group">
                  <label>{t('alertCenter.ruleModal.type')}</label>
                  <select value={ruleFormData.ruleType} onChange={e => setRuleFormData({ ...ruleFormData, ruleType: e.target.value })}>
                    {RULE_TYPES.map(t => <option key={t} value={t}>{t.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label>{t('alertCenter.ruleModal.severity')}</label>
                  <select value={ruleFormData.severity} onChange={e => setRuleFormData({ ...ruleFormData, severity: e.target.value })}>
                    {['info', 'warning', 'critical'].map(s => <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>)}
                  </select>
                </div>
              </div>
              <FormField form={ruleChecks} name="conditions" label={t('alertCenter.ruleModal.conditions')} hint={t('alertCenter.ui.examples', { a: '{"daysAhead": 14}', b: '{"minScore": 50}', interpolation: { escapeValue: false } })}>
                {p => <textarea {...p} rows={4} value={ruleFormData.conditions} onChange={e => setRuleFormData({ ...ruleFormData, conditions: e.target.value })} className="si-d70e5ad0" />}
              </FormField>
              <FormErrorSummary form={ruleChecks} />
              <div className="form-actions">
                <button type="submit" className="btn btn-primary" {...viewOnlyLock()}>{editingRuleId ? t('alertCenter.ruleModal.updateBtn') : t('alertCenter.ruleModal.createBtn')}</button>
                <button type="button" className="btn btn-secondary" onClick={() => { setShowRuleForm(false); setEditingRuleId(null) }}>{t('common.cancel')}</button>
              </div>
            </form>
            </div>
          )}

          {loading ? <p className="loading-text">{t('common.loading')}</p> : tab === 'events' ? (
            <div className="card full-width">
              <h3>{t('alertCenter.events.title')}</h3>
              {events.length === 0 ? <p className="empty-text">{t('alertCenter.events.empty')}</p> : (
                <div className="alert-events-list">
                  {events.map(ev => (
                    <div key={ev.id} className={`alert-event-card ${!ev.isRead ? 'unread' : ''} severity-${ev.severity}`}>
                      <div className="alert-event-header">
                        <span className="badge" style={{ background: SEVERITY_COLORS[ev.severity] }}>{ev.severity}</span>
                        <strong>{ev.title}</strong>
                        <span className="alert-event-time">{ev.createdAt ? new Date(ev.createdAt).toLocaleString(appLocale()) : '-'}</span>
                      </div>
                      <p className="alert-event-message">{ev.message}</p>
                      <div className="alert-event-meta">
                        {ev.ruleName && <span>{t('alertCenter.events.rule')} {ev.ruleName}</span>}
                        {ev.animalName && <span>{t('alertCenter.events.animal')} {ev.animalName}</span>}
                        {ev.acknowledgedByName && <span>{t('alertCenter.events.acknowledgedBy')} {ev.acknowledgedByName}</span>}
                      </div>
                      <div className="alert-event-actions">
                        {!ev.isRead && <button className="btn btn-sm" onClick={() => handleMarkRead(ev.id)} {...viewOnlyLock()}>{t('alertCenter.events.markRead')}</button>}
                        {!ev.acknowledgedBy && <button className="btn btn-sm btn-secondary" onClick={() => handleAcknowledge(ev.id)}>{t('alertCenter.events.acknowledge')}</button>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="card full-width">
              <h3>{t('alertCenter.rules.title')}</h3>
              {rules.length === 0 ? <p className="empty-text">{t('alertCenter.rules.empty')}</p> : (
                <div className="data-table-container"><table className="data-table">
                  <thead><tr><th>{t('alertCenter.rules.headers.name')}</th><th>{t('alertCenter.rules.headers.type')}</th><th>{t('alertCenter.rules.headers.severity')}</th><th>{t('alertCenter.rules.headers.status')}</th><th>{t('alertCenter.rules.headers.actions')}</th></tr></thead>
                  <tbody>
                    {rules.map(r => (
                      <tr key={r.id}>
                        <td><strong>{r.name}</strong></td>
                        <td>{(r.ruleType || '').replace(/_/g, ' ')}</td>
                        <td><span className="badge" style={{ background: SEVERITY_COLORS[r.severity] }}>{r.severity}</span></td>
                        <td>
                          <button className={`btn btn-sm ${r.isEnabled ? 'btn-success' : 'btn-secondary'}`} onClick={() => handleToggleRule(r.id, r.isEnabled)}>
                            {r.isEnabled ? t('common.enabled') : t('common.disabled')}
                          </button>
                        </td>
                        <td>
                          <button className="btn btn-sm" onClick={() => startEditRule(r)}>{t('common.edit')}</button>
                          <button className="btn btn-sm btn-danger" onClick={() => handleDeleteRule(r.id)} {...viewOnlyLock()}>{t('alertCenter.rules.del')}</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table></div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}

export default AlertCenter
