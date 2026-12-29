import React, { useState } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import type { TFunction } from 'i18next'
import LeaveRequestModal from './LeaveRequestModal'
import { appLocale } from '../../utils/appLocale'

export interface LeaveManagementTabProps {
  leaveRequests: any[]
  showLeaveModal: boolean
  onOpenLeaveModal: () => void
  onCloseLeaveModal: () => void
  onSubmitLeaveRequest: (e: React.FormEvent<HTMLFormElement>) => void
  onApproveLeave: (lr: any) => void
  /** reason: the decider's own words; may be empty */
  onRejectLeave: (lr: any, reason: string) => void
  notice?: { kind: 'success' | 'error'; text: string } | null
  onDismissNotice?: () => void
  formError?: string
  busy?: boolean
  t: TFunction
}

/** Leave kinds and steps, in the reader's language (the stored value is a code). */
const LEAVE_KINDS = ['annual', 'sick', 'personal', 'maternity', 'paternity', 'unpaid', 'training', 'other']

const LeaveManagementTab: React.FC<LeaveManagementTabProps> = ({
  leaveRequests, showLeaveModal, onOpenLeaveModal, onCloseLeaveModal,
  onSubmitLeaveRequest, onApproveLeave, onRejectLeave, notice, onDismissNotice, formError, busy, t,
}) => {
  const kindLabel = (k: string) => LEAVE_KINDS.includes(k) ? t(`hospitalNetworks.leave.kinds.${k}`) : k
  const [declining, setDeclining] = useState<string | null>(null)
  const [declineText, setDeclineText] = useState('')
  const stepLabel = (s: string) => ['pending', 'approved', 'rejected', 'cancelled'].includes(s) ? t(`hospitalNetworks.leave.steps.${s}`) : s
  return (
    <div className="hn-tab-content">
      <div className="hn-audit-header">
        <div>
          <h2 className="hn-audit-section-title">🏖️ {t('hospitalNetworks.leave.title')}</h2>
        </div>
        <button type="button" className="module-btn primary" onClick={onOpenLeaveModal}>
          + {t('hospitalNetworks.leave.requestLeave')}
        </button>
      </div>
      {notice && (
        <div className={`alert ${notice.kind === 'error' ? 'alert-error' : 'alert-success'}`} role={notice.kind === 'error' ? 'alert' : 'status'}>
          {notice.text}
          {onDismissNotice && <button type="button" className="module-btn small" onClick={onDismissNotice} aria-label={t('common.close')}>✕</button>}
        </div>
      )}
      {leaveRequests.length === 0 ? (
        <div className="hn-empty-state">
          <div className="hn-empty-icon">🏖️</div>
          <div className="hn-empty-title">{t('hospitalNetworks.leave.noRequests')}</div>
        </div>
      ) : (
        <div className="data-table-container">
          <table className="module-table">
            <thead>
              <tr>
                <th>{t('hospitalNetworks.leave.staffName')}</th>
                <th>{t('hospitalNetworks.leave.type')}</th>
                <th>{t('hospitalNetworks.leave.dates')}</th>
                <th>{t('hospitalNetworks.leave.status')}</th>
                <th>{t('hospitalNetworks.leave.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {leaveRequests.map((lr: any) => (
                <tr key={lr.id}>
                  <td>{lr.userName || '-'}</td>
                  <td><span className="module-badge">{kindLabel(lr.leave_type)}</span></td>
                  <td>{new Date(lr.start_date).toLocaleDateString(appLocale())} - {new Date(lr.end_date).toLocaleDateString(appLocale())}</td>
                  <td>
                    <span className={`module-badge ${lr.status === 'approved' ? 'badge-success' : lr.status === 'rejected' ? 'badge-error' : 'badge-pending'}`}>
                      {stepLabel(lr.status)}
                    </span>
                  </td>
                  <td>
                    {lr.status === 'pending' && declining === lr.id && (
                      <div className="hn-leave-decline">
                        <label className="module-label" htmlFor={`leave-decline-${lr.id}`}>{t('hospitalNetworks.leave.declineReason', { name: lr.userName || '' })}</label>
                        <textarea id={`leave-decline-${lr.id}`} className="module-input" rows={2} value={declineText} onChange={e => setDeclineText(e.target.value)} />
                        <div className="hn-leave-actions">
                          <button type="button" className="module-btn small" onClick={() => setDeclining(null)}>{t('common.cancel')}</button>
                          <button type="button" className="module-btn small danger" onClick={() => { onRejectLeave(lr, declineText); setDeclining(null) }} {...viewOnlyLock()}>❌ {t('hospitalNetworks.leave.rejectLeave')}</button>
                        </div>
                      </div>
                    )}
                    {lr.status === 'pending' && declining !== lr.id && (
                      <div className="hn-leave-actions">
                        <button type="button" className="module-btn small" onClick={() => onApproveLeave(lr)} aria-label={t('hospitalNetworks.leave.approveFor', { name: lr.userName || '' })} {...viewOnlyLock()}>✅ {t('hospitalNetworks.leave.approveLeave')}</button>
                        <button type="button" className="module-btn small" onClick={() => { setDeclineText(''); setDeclining(lr.id) }} aria-label={t('hospitalNetworks.leave.declineFor', { name: lr.userName || '' })} {...viewOnlyLock()}>❌ {t('hospitalNetworks.leave.rejectLeave')}</button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showLeaveModal && (
        <LeaveRequestModal onClose={onCloseLeaveModal} onSubmit={onSubmitLeaveRequest} error={formError} busy={busy} t={t} />
      )}
    </div>
  )
}

export default LeaveManagementTab
