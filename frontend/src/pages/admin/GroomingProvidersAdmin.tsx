import React, { useState, useEffect, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { useFormErrors, FormField, required, type FormSchema } from '../../forms'
import { useSettings } from '../../context/SettingsContext'
import '../../styles/modules.css'

import { userMessage } from '../../utils/userMessage'
interface Props { onNavigate: (path: string) => void }

type StatusFilter = 'pending' | 'verified' | 'rejected' | 'suspended'
/** 'disputes' is a different kind of view, so it sits outside the provider status filter. */
type View = StatusFilter | 'disputes'

const DISPUTE_STATUSES = ['under_review', 'resolved', 'partially_refunded', 'rejected'] as const

const GroomingProvidersAdmin: React.FC<Props> = () => {
  const { t } = useTranslation()
  const { formatCurrency } = useSettings()
  const [filter, setFilter] = useState<View>('pending')
  const [items, setItems] = useState<any[]>([])
  const [disputes, setDisputes] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [rejectModal, setRejectModal] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const rejectLabel = t('groomingAdmin.rejectReasonLabel')
  const rejectSchema: FormSchema = { reason: { label: rejectLabel, rules: [required(rejectLabel)] } }
  const rejectForm = useFormErrors(rejectSchema, { reason })
  const [recon, setRecon] = useState<any>(null)
  const [report, setReport] = useState<any>(null)
  // Dispute response modal
  const [disputeModal, setDisputeModal] = useState<any | null>(null)
  const [disputeStatus, setDisputeStatus] = useState<string>('under_review')
  const [disputeNote, setDisputeNote] = useState('')
  const [disputeRefund, setDisputeRefund] = useState('')
  // Earnings drill-down, opened before settling so the amount is not a guess
  const [earningsFor, setEarningsFor] = useState<any | null>(null)
  const [earnings, setEarnings] = useState<any | null>(null)
  const [earningsLoading, setEarningsLoading] = useState(false)

  const load = useCallback(async () => {
    try {
      setLoading(true); setErr('')
      if (filter === 'disputes') {
        const res = await apiService.adminListGroomingDisputes()
        setDisputes(Array.isArray(res.data) ? res.data : [])
      } else {
        const res = await apiService.adminListGroomingProviders(filter)
        setItems(Array.isArray(res.data) ? res.data : [])
      }
    } catch (e: any) { setErr(userMessage(e)) } finally { setLoading(false) }
  }, [filter])
  useEffect(() => { load() }, [load])
  useEffect(() => { apiService.adminGroomingReconciliation().then(r => setRecon(r.data)).catch(() => {}) }, [msg])
  useEffect(() => { apiService.getGroomingPlatformReport().then(r => setReport(r.data)).catch(() => {}) }, [msg])

  const settle = async (id: string) => {
    const ref = prompt(t('groomingAdmin.settlePrompt')); if (ref === null) return
    try { setBusy(id); const r = await apiService.adminSettleGrooming(id, { method: 'bank_transfer', reference: ref || undefined }); flash(t('groomingAdmin.settled', { amount: formatCurrency(Number(r.data?.netPaid || 0)) })); setEarningsFor(null); load() }
    catch (e: any) { setErr(userMessage(e)) } finally { setBusy(null) }
  }

  // Settling used to be a bare prompt() for a payment reference with no view of
  // what was actually owed. This opens the provider's ledger first.
  const openEarnings = async (provider: any) => {
    setEarningsFor(provider); setEarnings(null); setEarningsLoading(true)
    try {
      const r = await apiService.adminGroomingProviderEarnings(provider.id)
      setEarnings(r.data || null)
    } catch (e: any) { setErr(userMessage(e)); setEarningsFor(null) }
    finally { setEarningsLoading(false) }
  }

  const openDispute = (d: any) => {
    setDisputeModal(d)
    setDisputeStatus(d.status === 'open' ? 'under_review' : d.status)
    setDisputeNote(d.resolutionNote || '')
    setDisputeRefund('')
  }

  const submitDispute = async () => {
    if (!disputeModal) return
    const payload: any = { status: disputeStatus }
    if (disputeNote.trim()) payload.resolutionNote = disputeNote.trim()
    // Only send a refund when the outcome is a partial refund - the backend
    // books it as a negative earnings adjustment against the provider.
    if (disputeStatus === 'partially_refunded') {
      const amt = Number(disputeRefund)
      if (!Number.isFinite(amt) || amt <= 0) { setErr(t('groomingAdmin.disputes.refundRequired')); return }
      payload.refundAmount = amt
    }
    try {
      setBusy(disputeModal.id)
      await apiService.respondGroomingDispute(disputeModal.id, payload)
      setDisputeModal(null)
      flash(t('groomingAdmin.disputes.updated'))
      load()
    } catch (e: any) { setErr(userMessage(e)) }
    finally { setBusy(null) }
  }

  const flash = (m: string) => { setMsg(m); setTimeout(() => setMsg(''), 3000) }
  const verify = async (id: string) => { try { setBusy(id); await apiService.adminVerifyGroomingProvider(id); flash(t('groomingAdmin.verified')); load() } catch (e: any) { setErr(userMessage(e)) } finally { setBusy(null) } }
  const suspend = async (id: string) => { const r = prompt(t('groomingAdmin.suspendReason')); if (!r) return; try { setBusy(id); await apiService.adminSuspendGroomingProvider(id, r); flash(t('groomingAdmin.suspended')); load() } catch (e: any) { setErr(userMessage(e)) } finally { setBusy(null) } }
  const doReject = async () => { if (!reason.trim() || !rejectModal) return; try { setBusy(rejectModal); await apiService.adminRejectGroomingProvider(rejectModal, reason.trim()); setRejectModal(null); setReason(''); flash(t('groomingAdmin.rejected')); load() } catch (e: any) { setErr(userMessage(e)) } finally { setBusy(null) } }

  return (
    <div className="module-page">
      <div className="module-header"><h1>💈 {t('groomingAdmin.title')}</h1></div>
      <p className="si-edc77e88">{t('groomingAdmin.subtitle')}</p>
      {recon && (
        <div className="module-card metric-strip">
          <div><div className="metric-value">{formatCurrency(Number(recon.orders?.collected || 0))}</div><div className="slot-hint">{t('groomingAdmin.collected')}</div></div>
          <div><div className="metric-value is-success">{formatCurrency(Number(recon.orders?.commission || 0))}</div><div className="slot-hint">{t('groomingAdmin.commission')}</div></div>
          <div><div className="metric-value is-warning">{formatCurrency(Number(recon.payableNow || 0))}</div><div className="slot-hint">{t('groomingAdmin.payableNow')}</div></div>
          <div><div className="metric-value is-info">{formatCurrency(Number(recon.totalSettled || 0))}</div><div className="slot-hint">{t('groomingAdmin.settledTotal')}</div></div>
        </div>
      )}
      {report?.moat && (
        <div className="module-card metric-strip is-accent">
          <div><div className="metric-value">{report.moat.escalationRatePct}%</div><div className="slot-hint">{t('groomingReport.escalationRate')}</div></div>
          <div><div className="metric-value">{report.moat.wellnessNudgeConversionPct}%</div><div className="slot-hint">{t('groomingReport.wellnessConversion')}</div></div>
          <div><div className="metric-value">{report.disputes?.open || 0}</div><div className="slot-hint">{t('groomingReport.openDisputes')}</div></div>
        </div>
      )}
      {msg && <div className="module-alert success">{msg}</div>}
      {err && <div className="module-alert error">{err}</div>}

      <div className="module-tabs si-7e63ec4f">
        {(['pending', 'verified', 'rejected', 'suspended'] as StatusFilter[]).map(s => (
          <button key={s} className={`module-tab${filter === s ? ' active' : ''}`} onClick={() => setFilter(s)}>{t(`groomingAdmin.tab.${s}`)}</button>
        ))}
        {/* The open-dispute count was already shown in the metric strip above with
            no way to act on it - /grooming/admin/disputes had no caller at all. */}
        <button className={`module-tab${filter === 'disputes' ? ' active' : ''}`} onClick={() => setFilter('disputes')}>
          ⚖️ {t('groomingAdmin.tab.disputes')}
          {(report?.disputes?.open || 0) > 0 && <span className="tab-badge">{report.disputes.open}</span>}
        </button>
      </div>

      {filter === 'disputes' ? (
        loading ? <div className="loading-container"><div className="loading-spinner" /></div>
          : disputes.length === 0 ? <div className="empty-state"><div className="si-0067e898">⚖️</div><p>{t('groomingAdmin.disputes.empty')}</p></div>
            : (
              <div className="data-table-container">
                <table className="data-table">
                  <thead><tr>
                    <th>{t('groomingAdmin.disputes.order')}</th>
                    <th>{t('groomingAdmin.business')}</th>
                    <th>{t('groomingAdmin.disputes.reason')}</th>
                    <th>{t('groomingAdmin.disputes.requested')}</th>
                    <th>{t('groomingAdmin.disputes.status')}</th>
                    <th>{t('groomingAdmin.actions')}</th>
                  </tr></thead>
                  <tbody>
                    {disputes.map(d => (
                      <tr key={d.id}>
                        <td>
                          <strong>{d.orderNumber || '-'}</strong>
                          <div className="si-48a0b045">{formatCurrency(Number(d.grandTotal || 0))}</div>
                        </td>
                        <td>{d.providerName || '-'}<div className="si-48a0b045">{d.customerEmail || ''}</div></td>
                        <td className="si-af971f42">
                          <div>{d.reason}</div>
                          {d.comments && <div className="slot-hint">{d.comments}</div>}
                        </td>
                        <td>{d.requestedResolution || '-'}</td>
                        <td><span className={`status-badge status-${d.status}`}>{t(`groomingAdmin.disputes.st.${d.status}`)}</span></td>
                        <td>
                          <div className="order-row-actions">
                            <button className="btn btn-sm btn-primary" disabled={busy === d.id} onClick={() => openDispute(d)}>
                              {t('groomingAdmin.disputes.respond')}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
      ) : loading ? <div className="loading-container"><div className="loading-spinner" /></div>
        : items.length === 0 ? <div className="empty-state"><div className="si-0067e898">💈</div><p>{t('groomingAdmin.empty', { status: t(`groomingAdmin.tab.${filter}`) })}</p></div>
          : (
            <div className="data-table-container">
              <table className="data-table">
                <thead><tr>
                  <th>{t('groomingAdmin.business')}</th><th>{t('groomingAdmin.owner')}</th><th>{t('groomingAdmin.type')}</th>
                  <th>{t('groomingAdmin.legal')}</th><th>{t('groomingAdmin.actions')}</th>
                </tr></thead>
                <tbody>
                  {items.map(p => (
                    <tr key={p.id}>
                      <td>
                        <strong>{p.businessName}</strong>
                        <div className="si-48a0b045">{p.contactPhone || ''} {p.contactEmail || ''}</div>
                        {p.offersMobile && <span className="si-a5de6cea">🚐 {t('groomingAdmin.mobile')}</span>}
                      </td>
                      <td>{p.ownerFirstName} {p.ownerLastName}<div className="si-48a0b045">{p.ownerEmail}</div></td>
                      <td>{t(`grooming.type.${p.providerType}`)}</td>
                      <td className="si-af971f42">
                        {p.legalName && <div>{p.legalName}</div>}
                        {p.pan && <div>PAN: {p.pan}</div>}
                        {p.gstin && <div>GSTIN: {p.gstin}</div>}
                        {p.payoutUpi && <div>UPI: {p.payoutUpi}</div>}
                      </td>
                      <td>
                        <div className="order-row-actions">
                          {filter !== 'verified' && <button className="btn btn-sm btn-primary" disabled={busy === p.id} onClick={() => verify(p.id)}>{busy === p.id ? '…' : t('groomingAdmin.verify')}</button>}
                          {filter === 'pending' && <button className="btn btn-sm btn-outline" disabled={busy === p.id} onClick={() => { setRejectModal(p.id); setReason('') }}>{t('groomingAdmin.reject')}</button>}
                          {filter === 'verified' && <button className="btn btn-sm btn-primary" disabled={busy === p.id} onClick={() => openEarnings(p)}>{t('groomingAdmin.settle')}</button>}
                          {filter === 'verified' && <button className="btn btn-sm btn-outline" disabled={busy === p.id} onClick={() => suspend(p.id)}>{t('groomingAdmin.suspend')}</button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

      {/* Earnings ledger - what is actually owed, before committing a payout */}
      {earningsFor && (
        <div className="modal-overlay" onClick={() => setEarningsFor(null)}>
          <div className="modal si-3196bd33" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h2>💰 {earningsFor.businessName}</h2>
              <button className="modal-close" onClick={() => setEarningsFor(null)}>✕</button>
            </div>
            <div className="modal-body">
              {earningsLoading ? <div className="loading-container"><div className="loading-spinner" /></div>
                : !earnings ? <p className="empty-state">{t('groomingAdmin.earnings.none')}</p>
                  : (
                    <>
                      <div className="metric-strip">
                        <div><div className="metric-value is-success">{formatCurrency(Number(earnings.summary?.available || 0))}</div><div className="slot-hint">{t('groomingEarnings.available')}</div></div>
                        <div><div className="metric-value is-warning">{formatCurrency(Number(earnings.summary?.clearing || 0))}</div><div className="slot-hint">{t('groomingEarnings.clearing')}</div></div>
                        <div><div className="metric-value">{formatCurrency(Number(earnings.summary?.paid || 0))}</div><div className="slot-hint">{t('groomingEarnings.paid')}</div></div>
                        <div><div className="metric-value is-info">{formatCurrency(Number(earnings.summary?.commission || 0))}</div><div className="slot-hint">{t('groomingAdmin.commission')}</div></div>
                      </div>
                      <p className="slot-hint">{t('groomingAdmin.earnings.settleHint')}</p>
                      <div className="si-f5f9f5f6">
                        <button className="btn btn-outline" onClick={() => setEarningsFor(null)}>{t('groomingAdmin.cancel')}</button>
                        <button
                          className="btn btn-primary"
                          disabled={busy === earningsFor.id || Number(earnings.summary?.available || 0) <= 0}
                          onClick={() => settle(earningsFor.id)}
                        >{t('groomingAdmin.settle')}</button>
                      </div>
                    </>
                  )}
            </div>
          </div>
        </div>
      )}

      {/* Dispute response */}
      {disputeModal && (
        <div className="modal-overlay" onClick={() => setDisputeModal(null)}>
          <div className="modal si-3196bd33" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h2>⚖️ {t('groomingAdmin.disputes.respondTitle')}</h2>
              <button className="modal-close" onClick={() => setDisputeModal(null)}>✕</button>
            </div>
            <div className="modal-body">
              <p className="slot-hint">
                {disputeModal.orderNumber} · {disputeModal.providerName} · {formatCurrency(Number(disputeModal.grandTotal || 0))}
              </p>
              <div className="form-group">
                <label className="form-label">{t('groomingAdmin.disputes.reason')}</label>
                <p>{disputeModal.reason}{disputeModal.comments ? ` - ${disputeModal.comments}` : ''}</p>
              </div>
              <div className="form-group">
                <label className="form-label">{t('groomingAdmin.disputes.outcome')}</label>
                <select className="form-input" value={disputeStatus} onChange={e => setDisputeStatus(e.target.value)}>
                  {DISPUTE_STATUSES.map(s => (
                    <option key={s} value={s}>{t(`groomingAdmin.disputes.st.${s}`)}</option>
                  ))}
                </select>
              </div>
              {disputeStatus === 'partially_refunded' && (
                <div className="form-group">
                  <label className="form-label">{t('groomingAdmin.disputes.refundAmount')}</label>
                  <input
                    className="form-input" type="number" inputMode="decimal" min="0" step="0.01"
                    value={disputeRefund} onChange={e => setDisputeRefund(e.target.value)}
                    placeholder="0.00"
                  />
                  <p className="slot-hint">{t('groomingAdmin.disputes.refundHint')}</p>
                </div>
              )}
              <div className="form-group">
                <label className="form-label">{t('groomingAdmin.disputes.note')}</label>
                <textarea className="form-input" rows={3} value={disputeNote} onChange={e => setDisputeNote(e.target.value)}
                  placeholder={t('groomingAdmin.disputes.notePlaceholder')} />
              </div>
              <div className="si-f5f9f5f6">
                <button className="btn btn-outline" onClick={() => setDisputeModal(null)}>{t('groomingAdmin.cancel')}</button>
                <button className="btn btn-primary" disabled={busy === disputeModal.id} onClick={submitDispute}>
                  {busy === disputeModal.id ? '…' : t('groomingAdmin.disputes.submit')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {rejectModal && (
        <div className="modal-overlay" onClick={() => setRejectModal(null)}>
          <div className="modal si-3196bd33" onClick={e => e.stopPropagation()}>
            <div className="modal-header"><h2>{t('groomingAdmin.rejectTitle')}</h2><button className="modal-close" onClick={() => setRejectModal(null)}>✕</button></div>
            <div className="modal-body">
              <FormField form={rejectForm} name="reason" label={rejectLabel} required>
                {p => <textarea {...p} className="form-input" rows={3} value={reason} onChange={e => setReason(e.target.value)} placeholder={t('groomingAdmin.rejectReasonPlaceholder')} />}
              </FormField>
              <div className="si-f5f9f5f6">
                <button className="btn btn-outline" onClick={() => setRejectModal(null)}>{t('groomingAdmin.cancel')}</button>
                <button className="btn btn-primary" disabled={busy === rejectModal} onClick={() => { if (rejectForm.validate()) doReject() }}>{t('groomingAdmin.confirmReject')}</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default GroomingProvidersAdmin
