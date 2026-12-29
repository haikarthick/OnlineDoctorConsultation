import React, { useState, useEffect } from 'react'
import { viewOnlyLock } from '../hooks/useViewOnly'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, notBefore, type FormSchema } from '../forms'
import apiService from '../services/api'
import './ModulePage.css'
import { Enterprise, ComplianceDocument, ComplianceSummary } from '../types'
import { useTranslation } from 'react-i18next'
import { useScrollToForm } from '../hooks/useScrollToForm'

import { userMessage } from '../utils/userMessage'
import { appLocale } from '../utils/appLocale'
const STATUS_COLORS: Record<string, string> = {
  draft: '#94a3b8', active: '#22c55e', expired: '#ef4444', revoked: '#dc2626', pending_renewal: '#f97316'
}

const DOC_TYPES = [
  'movement_permit', 'vaccination_certificate', 'export_certificate',
  'health_certificate', 'inspection_report', 'license', 'insurance',
  'breeding_certificate', 'organic_certification', 'environmental_permit', 'other'
]

const ComplianceDocs: React.FC = () => {
  const { t } = useTranslation()

  const [enterprises, setEnterprises] = useState<Enterprise[]>([])
  const [selectedEnterpriseId, setSelectedEnterpriseId] = useState('')
  const [documents, setDocuments] = useState<ComplianceDocument[]>([])
  const [summary, setSummary] = useState<ComplianceSummary | null>(null)
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState<'documents' | 'summary'>('documents')
  const [showForm, setShowForm] = useState(false)
  const formRef = useScrollToForm(showForm)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [formData, setFormData] = useState({
    documentType: 'license', title: '', documentNumber: '',
    issuingAuthority: '', issueDate: '', expiryDate: '',
    status: 'draft', fileUrl: '', notes: ''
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
      } catch (e: any) { setEnterprises([]); setError(userMessage(e, 'common.failedToLoad')) }
    }
    fetchEnterprises()
  }, [])

  const fetchData = async () => {
    if (!selectedEnterpriseId) return
    try {
      setLoading(true)
      const [docsRes, summRes] = await Promise.all([
        apiService.listComplianceDocs(selectedEnterpriseId),
        apiService.getComplianceSummary(selectedEnterpriseId)
      ])
      setDocuments(docsRes.data?.items || [])
      setSummary(summRes.data || null)
    } catch (e: any) { setError(userMessage(e, 'common.failedToLoad')) }
    finally { setLoading(false) }
  }

  useEffect(() => { fetchData() }, [selectedEnterpriseId])

  const schema: FormSchema = {
    title: { label: t('complianceDocs.modal.title'), rules: [required(t('complianceDocs.modal.title'))] },
    expiryDate: { label: t('complianceDocs.modal.expiryDate'), rules: [notBefore('issueDate', 'forms.expiryBeforeIssue')] },
  }
  const checks = useFormErrors(schema, formData)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(''); setSuccessMsg('')
    if (!checks.validate()) return
    const payload: Record<string, unknown> = {
      enterpriseId: selectedEnterpriseId,
      ...formData,
      issueDate: formData.issueDate || undefined,
      expiryDate: formData.expiryDate || undefined,
    }
    try {
      if (editingId) {
        await apiService.updateComplianceDoc(editingId, payload)
        setSuccessMsg(t('complianceDocs.toasts.updated'))
      } else {
        await apiService.createComplianceDoc(selectedEnterpriseId, payload)
        setSuccessMsg(t('complianceDocs.toasts.created'))
      }
      setShowForm(false); setEditingId(null)
      resetForm()
      fetchData()
    } catch (err: any) {
      setError(userMessage(err, 'complianceDocs.toasts.saveFailed'))
    }
  }

  const resetForm = () => setFormData({ documentType: 'license', title: '', documentNumber: '', issuingAuthority: '', issueDate: '', expiryDate: '', status: 'draft', fileUrl: '', notes: '' })

  const handleVerify = async (id: string) => {
    try {
      await apiService.verifyComplianceDoc(id)
      setSuccessMsg(t('complianceDocs.toasts.verified'))
      fetchData()
    } catch { setError(t('complianceDocs.toasts.verifyFailed')) }
  }

  const handleDelete = async (id: string) => {
    if (!window.confirm(t('complianceDocs.toasts.deleteConfirm'))) return
    try {
      await apiService.deleteComplianceDoc(id)
      setSuccessMsg(t('complianceDocs.toasts.deleted'))
      fetchData()
    } catch { setError(t('complianceDocs.toasts.deleteFailed')) }
  }

  const startEdit = (doc: ComplianceDocument) => {
    setEditingId(doc.id)
    setFormData({
      documentType: doc.documentType, title: doc.title, documentNumber: doc.documentNumber || '',
      issuingAuthority: doc.issuingAuthority || '', issueDate: doc.issueDate?.split('T')[0] || '',
      expiryDate: doc.expiryDate?.split('T')[0] || '', status: doc.status,
      fileUrl: doc.fileUrl || '', notes: doc.notes || ''
    })
    setShowForm(true)
  }

  return (
    <div className="module-page">
      <div className="module-header">
        <h1>{t('complianceDocs.pageTitle')}</h1>
        <p>{t('complianceDocs.subtitle')}</p>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {successMsg && <div className="alert alert-success">{successMsg}</div>}

      <div className="enterprise-selector">
        <label>{t('complianceDocs.selectEnterprise')}</label>
        <select value={selectedEnterpriseId} onChange={e => setSelectedEnterpriseId(e.target.value)}>
          <option value="">{t('complianceDocs.selectPlaceholder')}</option>
          {enterprises.map(ent => <option key={ent.id} value={ent.id}>{ent.name}</option>)}
        </select>
      </div>

      {selectedEnterpriseId && (
        <>
          <div className="tab-bar">
            <button className={`tab-btn ${tab === 'documents' ? 'active' : ''}`} onClick={() => setTab('documents')}>{t('complianceDocs.tabs.documents')}</button>
            <button className={`tab-btn ${tab === 'summary' ? 'active' : ''}`} onClick={() => setTab('summary')}>{t('complianceDocs.tabs.summary')}</button>
            <button className="btn btn-primary" onClick={() => { setShowForm(!showForm); setEditingId(null); resetForm() }}>{t('complianceDocs.addDocument')}</button>
          </div>

          {showForm && <div className="edit-form-overlay" onClick={() => { setShowForm(false); setEditingId(null) }} />}
          {showForm && (
            <div ref={formRef} className="edit-form-panel">
            <form className="module-form" onSubmit={handleSubmit} noValidate>
              <RequiredLegend />
              <h3>{editingId ? t('complianceDocs.modal.editTitle') : t('complianceDocs.modal.createTitle')}</h3>
              <div className="form-grid">
                <FormField form={checks} name="title" label={t('complianceDocs.modal.title')} required>
                  {p => <input {...p} value={formData.title} onChange={e => setFormData({ ...formData, title: e.target.value })} />}
                </FormField>
                <div className="form-group">
                  <label>{t('complianceDocs.modal.type')}</label>
                  <select value={formData.documentType} onChange={e => setFormData({ ...formData, documentType: e.target.value })}>
                    {DOC_TYPES.map(t => <option key={t} value={t}>{t.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label>{t('complianceDocs.modal.number')}</label>
                  <input value={formData.documentNumber} onChange={e => setFormData({ ...formData, documentNumber: e.target.value })} />
                </div>
                <div className="form-group">
                  <label>{t('complianceDocs.modal.authority')}</label>
                  <input value={formData.issuingAuthority} onChange={e => setFormData({ ...formData, issuingAuthority: e.target.value })} />
                </div>
                <div className="form-group">
                  <label>{t('complianceDocs.modal.issueDate')}</label>
                  <input type="date" value={formData.issueDate} onChange={e => setFormData({ ...formData, issueDate: e.target.value })} />
                </div>
                <FormField form={checks} name="expiryDate" label={t('complianceDocs.modal.expiryDate')}>
                  {p => <input {...p} type="date" value={formData.expiryDate} onChange={e => setFormData({ ...formData, expiryDate: e.target.value })} />}
                </FormField>
                <div className="form-group">
                  <label>{t('complianceDocs.modal.status')}</label>
                  <select value={formData.status} onChange={e => setFormData({ ...formData, status: e.target.value })}>
                    {['draft', 'active', 'expired', 'revoked', 'pending_renewal'].map(s => <option key={s} value={s}>{s.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label>{t('complianceDocs.modal.fileUrl')}</label>
                  <input value={formData.fileUrl} onChange={e => setFormData({ ...formData, fileUrl: e.target.value })} />
                </div>
              </div>
              <div className="form-group">
                <label>{t('complianceDocs.modal.notes')}</label>
                <textarea rows={2} value={formData.notes} onChange={e => setFormData({ ...formData, notes: e.target.value })} />
              </div>
              <FormErrorSummary form={checks} />
              <div className="form-actions">
                <button type="submit" className="btn btn-primary" {...viewOnlyLock()}>{editingId ? t('complianceDocs.modal.updateBtn') : t('complianceDocs.modal.addBtn')}</button>
                <button type="button" className="btn btn-secondary" onClick={() => { setShowForm(false); setEditingId(null) }}>{t('complianceDocs.modal.cancelBtn')}</button>
              </div>
            </form>
            </div>
          )}

          {loading ? <p className="loading-text">{t('complianceDocs.loading')}</p> : tab === 'documents' ? (
            <div className="card full-width">
              <h3>{t('complianceDocs.table.title')}</h3>
              {documents.length === 0 ? <p className="empty-text">{t('complianceDocs.table.empty')}</p> : (
                <div className="data-table-container"><table className="data-table">
                  <thead><tr><th>{t('complianceDocs.table.headers.title')}</th><th>{t('complianceDocs.table.headers.type')}</th><th>{t('complianceDocs.table.headers.number')}</th><th>{t('complianceDocs.table.headers.authority')}</th><th>{t('complianceDocs.table.headers.expiry')}</th><th>{t('complianceDocs.table.headers.status')}</th><th>{t('complianceDocs.table.headers.verified')}</th><th>{t('complianceDocs.table.headers.actions')}</th></tr></thead>
                  <tbody>
                    {documents.map(d => {
                      const isExpiring = d.expiryDate && new Date(d.expiryDate) < new Date(Date.now() + 30 * 86400000)
                      const isExpired = d.expiryDate && new Date(d.expiryDate) < new Date()
                      return (
                        <tr key={d.id} className={isExpired ? 'row-danger' : isExpiring ? 'row-warning' : ''}>
                          <td><strong>{d.title}</strong></td>
                          <td>{(d.documentType || '').replace(/_/g, ' ')}</td>
                          <td>{d.documentNumber || '-'}</td>
                          <td>{d.issuingAuthority || '-'}</td>
                          <td>{d.expiryDate ? new Date(d.expiryDate).toLocaleDateString(appLocale()) : '-'}</td>
                          <td><span className="badge" style={{ background: STATUS_COLORS[d.status] || '#888' }}>{(d.status || '').replace(/_/g, ' ')}</span></td>
                          <td>{d.verifiedAt ? `✅ ${d.verifiedByName || ''}` : '-'}</td>
                          <td>
                            <button className="btn btn-sm" onClick={() => startEdit(d)}>{t('complianceDocs.table.edit')}</button>
                            {!d.verifiedAt && <button className="btn btn-sm btn-success" onClick={() => handleVerify(d.id)}>{t('complianceDocs.table.verify')}</button>}
                            <button className="btn btn-sm btn-danger" onClick={() => handleDelete(d.id)} {...viewOnlyLock()}>{t('complianceDocs.table.del')}</button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table></div>
              )}
            </div>
          ) : summary ? (
            <div className="dashboard-grid">
              <div className="card">
                <h3>{t('complianceDocs.summary.expiringSoon')}</h3>
                {(summary.expiringSoon || []).length === 0 ? <p className="empty-text">{t('complianceDocs.summary.noExpiring')}</p> : (
                  <ul className="alert-list">
                    {summary.expiringSoon.map(d => (
                      <li key={d.id} className="alert-item warning">
                        <strong>{d.title}</strong> {t('complianceDocs.summary.expiresPrefix')} {d.expiryDate ? new Date(d.expiryDate).toLocaleDateString(appLocale()) : ''}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="card">
                <h3>{t('complianceDocs.summary.expired')}</h3>
                {(summary.expired || []).length === 0 ? <p className="empty-text">{t('complianceDocs.summary.noExpired')}</p> : (
                  <ul className="alert-list">
                    {summary.expired.map(d => (
                      <li key={d.id} className="alert-item danger">
                        <strong>{d.title}</strong> {t('complianceDocs.summary.expiredPrefix')} {d.expiryDate ? new Date(d.expiryDate).toLocaleDateString(appLocale()) : ''}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="card">
                <h3>{t('complianceDocs.summary.byType')}</h3>
                <div className="data-table-container"><table className="data-table compact">
                  <thead><tr><th>{t('complianceDocs.summary.typeHeader')}</th><th>{t('complianceDocs.summary.countHeader')}</th></tr></thead>
                  <tbody>
                    {(summary.byType || []).map(t => (
                      <tr key={t.document_type}><td>{t.document_type.replace(/_/g, ' ')}</td><td>{t.count}</td></tr>
                    ))}
                  </tbody>
                </table></div>
              </div>

              <div className="card">
                <h3>{t('complianceDocs.summary.byStatus')}</h3>
                <div className="stats-row wrap">
                  {(summary.byStatus || []).map(s => (
                    <div key={s.status} className="stat-item" style={{ borderLeft: `4px solid ${STATUS_COLORS[s.status] || '#888'}` }}>
                      <span className="stat-value">{s.count}</span>
                      <span className="stat-label">{(s.status || '').replace(/_/g, ' ')}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}

export default ComplianceDocs
