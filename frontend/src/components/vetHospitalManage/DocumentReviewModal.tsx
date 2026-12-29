import React from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import type { TFunction } from 'i18next'
import { useFormErrors, FormField, required, type FormSchema } from '../../forms'

interface ReviewForm { docId: string; status: 'approved' | 'rejected'; reason: string }

interface Props {
  t: TFunction
  reviewForm: ReviewForm | null
  setReviewForm: React.Dispatch<React.SetStateAction<ReviewForm | null>>
  modalMsg: { text: string; isError: boolean } | null
  onClose: () => void
  onSubmit: () => void
}

const DocumentReviewModal: React.FC<Props> = ({ t, reviewForm, setReviewForm, modalMsg, onClose, onSubmit }) => {
  const schema: FormSchema = { reason: { label: 'Rejection reason', rules: [(v, all) => (all.needsReason === 'true' ? required('Rejection reason')(v, all) : null)] } }
  const form = useFormErrors(schema, { reason: reviewForm?.reason ?? '', needsReason: String(reviewForm?.status === 'rejected') })
  if (!reviewForm) return null
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content si-3196bd33" onClick={e => e.stopPropagation()}>
        <button type="button" className="modal-close" onClick={onClose} aria-label={t('common.close')}>✕</button>
        <h2 className="si-33c1a83e">
          {reviewForm.status === 'approved' ? '✓ Approve Document' : '✗ Reject Document'}
        </h2>
        <p className="si-afed7db4">
          {reviewForm.status === 'approved'
            ? 'Are you sure you want to approve this document?'
            : 'Please provide a reason for rejection so the hospital owner can correct it.'}
        </p>
        {modalMsg && <div className={`modal-alert ${modalMsg.isError ? 'error' : 'success'}`}>{modalMsg.text}</div>}
        {reviewForm.status === 'rejected' && (
          <FormField form={form} name="reason" label="Rejection Reason" required>
            {p => (
            <textarea
              {...p}
              rows={3}
              placeholder="e.g. Document is blurry / expired / incorrect format"
              value={reviewForm.reason}
              onChange={e => setReviewForm(f => f ? { ...f, reason: e.target.value } : null)}
            />
            )}
          </FormField>
        )}
        <div className="form-actions">
          <button type="button" className="btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button
            type="button"
            className={reviewForm.status === 'approved' ? 'btn-primary' : 'btn-danger'}
            onClick={() => { if (form.validate()) onSubmit() }}
           {...viewOnlyLock()}>
            {reviewForm.status === 'approved' ? 'Approve' : 'Reject'}
          </button>
        </div>
      </div>
    </div>
  )
}

export default DocumentReviewModal
