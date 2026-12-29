import React from 'react'
import type { HospitalDocument } from '../../types'
import { DOC_LABELS, REQUIRED_DOC_TYPES, EXPIRY_DOC_TYPES } from '../../types'
import type { DocType } from '../../types/hospital'
import { businessToday } from '../../utils/businessDate'
import { useTranslation } from 'react-i18next'
import { appLocale } from '../../utils/appLocale'

interface Props {
  userRole: string | undefined
  documents: HospitalDocument[]
  docUploading: Record<string, boolean>
  docError: Record<string, string>
  expiryDates: Record<string, string>
  fileInputRefs: React.MutableRefObject<Record<string, HTMLInputElement | null>>
  onExpiryChange: (docType: DocType, value: string) => void
  onFileSelected: (docType: DocType, file: File) => Promise<void>
  onViewDoc: (docId: string, name: string) => void
  onSetReviewForm: (docId: string, status: 'approved' | 'rejected') => void
  /** the documents this kind of practice is asked for (practice_types, VPR-021); the others may still be uploaded */
  requiredDocs: DocType[]
}

const DocumentsTab: React.FC<Props> = ({ userRole, documents, docUploading, docError, expiryDates, fileInputRefs, onExpiryChange, onFileSelected, onViewDoc, onSetReviewForm, requiredDocs }) => {
  const { t } = useTranslation()
  // the paper's name in the reader's language; the English list stays the fallback
  const docName = (dt: DocType) => t(`vetHospitalManage.docs.types.${dt}`, { defaultValue: DOC_LABELS[dt] })
  return (
  <div className="doc-tab-root">
    <div className="doc-tab-header">
      <div>
        <h3 className="si-44087c4b">{t('vetHospitalManage.docs.title')}</h3>
        <p className="si-47869ba9">
          {t('vetHospitalManage.docs.intro')}
        </p>
      </div>
      <div className="doc-progress-pill">
        {documents.filter(d => d.status === 'approved' && requiredDocs.includes(d.docType)).length} / {requiredDocs.length} {t('vetHospitalManage.docs.approvedCount')}
      </div>
    </div>

    <div className="doc-cards-grid">
      {[...requiredDocs, ...REQUIRED_DOC_TYPES.filter(x => !requiredDocs.includes(x))].map(dt => {
        const existing = documents.find(d => d.docType === dt)
        const needsExpiry = EXPIRY_DOC_TYPES.includes(dt)
        const isUploading = docUploading[dt] || false
        const errMsg = docError[dt] || ''

        return (
          <div key={dt} className={`doc-card${existing ? ` doc-status-${existing.status}` : ' doc-status-missing'}`}>
            <div className="doc-card-top">
              <div>
                <div className="doc-type-label">{docName(dt)}{!requiredDocs.includes(dt) && <span className="doc-expiry-hint"> ({t('vetHospitalManage.docs.optional')})</span>}</div>
                {needsExpiry && <div className="doc-expiry-hint">{t('vetHospitalManage.docs.expiryNeeded')}</div>}
              </div>
              <span className={`doc-status-badge ${existing ? existing.status : 'missing'}`}>
                {existing ? (
                  existing.status === 'pending_review' ? `⏳ ${t('vetHospitalManage.docs.pending')}`
                  : existing.status === 'approved' ? `✓ ${t('vetHospitalManage.docs.approved')}`
                  : `✗ ${t('vetHospitalManage.docs.rejected')}`
                ) : `⬆ ${t('vetHospitalManage.docs.notUploaded')}`}
              </span>
            </div>

            {existing && (
              <div className="doc-file-info">
                <span className="doc-file-icon">📄</span>
                <span className="doc-file-name">{existing.fileName}</span>
                {existing.expiryDate && (
                  <span className={`doc-expiry-tag ${new Date(existing.expiryDate) < new Date() ? 'expired' : ''}`}>
                    {t('vetHospitalManage.docs.expires')}: {new Date(existing.expiryDate).toLocaleDateString(appLocale())}
                  </span>
                )}
                <button
                  type="button"
                  className="doc-view-link si-4fac113b"
                  onClick={() => onViewDoc(existing.id, existing.fileName)}
                >{t('vetHospitalManage.docs.view')}</button>
              </div>
            )}

            {existing?.rejectionReason && (
              <div className="doc-rejection-reason">
                <strong>{t('vetHospitalManage.docs.reason')}:</strong> {existing.rejectionReason}
              </div>
            )}

            {existing?.reviewerName && existing.status !== 'pending_review' && (
              <div className="doc-reviewer">
                {existing.status === 'approved' ? '✓' : '✗'} {t('vetHospitalManage.docs.reviewedBy', { name: existing.reviewerName })}
              </div>
            )}

            {/* Upload / Re-upload (owner or vet) */}
            {userRole !== 'admin' && existing?.status !== 'approved' && (
              <div className="doc-upload-area">
                {needsExpiry && (
                  <div className="form-group si-882b1663">
                    <label className="si-168b6e99" htmlFor={`doc-expiry-${dt}`}>{t('vetHospitalManage.docs.expiryDate')}</label>
                    <input
                      id={`doc-expiry-${dt}`}
                      type="date"
                      className="doc-expiry-input"
                      value={expiryDates[dt] || ''}
                      min={businessToday()}
                      onChange={e => onExpiryChange(dt, e.target.value)}
                    />
                  </div>
                )}
                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png"
                  ref={el => { fileInputRefs.current[dt] = el }}
                  className="si-d6a2f871"
                  onChange={async e => {
                    const file = e.target.files?.[0]
                    if (!file) return
                    await onFileSelected(dt, file)
                    if (fileInputRefs.current[dt]) fileInputRefs.current[dt]!.value = ''
                  }}
                />
                <button
                  type="button"
                  className="btn-upload-doc"
                  disabled={isUploading}
                  aria-label={`${existing ? t('vetHospitalManage.docs.reupload') : t('vetHospitalManage.docs.upload')}: ${docName(dt)}`}
                  onClick={() => fileInputRefs.current[dt]?.click()}
                >
                  {isUploading ? t('vetHospitalManage.docs.uploading') : existing ? t('vetHospitalManage.docs.reupload') : t('vetHospitalManage.docs.upload')}
                </button>
                {errMsg && <div className="doc-err-msg" role="alert">{errMsg}</div>}
              </div>
            )}

            {/* Admin review buttons */}
            {userRole === 'admin' && existing && existing.status === 'pending_review' && (
              <div className="doc-admin-review">
                <button
                  className="btn-approve-doc"
                  onClick={() => onSetReviewForm(existing.id, 'approved')}
                >
                  ✓ Approve
                </button>
                <button
                  className="btn-reject-doc"
                  onClick={() => onSetReviewForm(existing.id, 'rejected')}
                >
                  ✗ Reject
                </button>
              </div>
            )}
          </div>
        )
      })}
    </div>

    {/* Admin pending review summary */}
    {userRole === 'admin' && (
      <div className="doc-admin-summary card">
        <h4 className="si-33c1a83e">Admin Actions</h4>
        <p className="si-936796c2">
          Review each document above. When the {requiredDocs.length} documents this kind of practice is asked for are approved, it is activated automatically.
        </p>
        <div className="doc-admin-counts">
          <span className="dac-item approved">{documents.filter(d => d.status === 'approved').length} Approved</span>
          <span className="dac-item pending">{documents.filter(d => d.status === 'pending_review').length} Pending</span>
          <span className="dac-item rejected">{documents.filter(d => d.status === 'rejected').length} Rejected</span>
          <span className="dac-item missing">{requiredDocs.filter(x => !documents.some(d => d.docType === x)).length} Not Uploaded</span>
        </div>
      </div>
    )}
  </div>
  )
}

export default DocumentsTab
