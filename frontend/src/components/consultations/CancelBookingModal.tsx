import type { TFunction } from 'i18next'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { RefundPreview, type RefundPreviewData } from '../shared/RefundPreview'
import { useFormErrors, FormField, required, type FormSchema } from '../../forms'

interface Props {
  t: TFunction
  reason: string
  cancelError: string
  isVet: boolean
  isPetOwner: boolean
  refundLoading: boolean
  refundPreview: RefundPreviewData | null
  onClose: () => void
  onReasonChange: (reason: string) => void
  onConfirm: () => void
}

const CancelBookingModal = ({
  t, reason, cancelError, isVet, isPetOwner, refundLoading, refundPreview, onClose, onReasonChange, onConfirm,
}: Props) => {
  const reasonLabel = t('consultations.cancelModal.reasonLabel')
  const schema: FormSchema = { reason: { label: reasonLabel, rules: [required(reasonLabel)] } }
  const form = useFormErrors(schema, { reason })
  const reasonPresets = isVet
    ? (t('consultations.cancelModal.reasonPresetsVet', { returnObjects: true }) as string[])
    : (t('consultations.cancelModal.reasonPresetsPatient', { returnObjects: true }) as string[])

  return (
    <div className="si-10f9485f" onClick={onClose}>
      <div className="si-b6bf627f" onClick={e => e.stopPropagation()}>
        <div className="si-101fd1d0">
          <h2 className="si-670df8d2">{t('consultations.cancelModal.title')}</h2>
          <button type="button" onClick={onClose} className="si-60f45c55" aria-label={t('common.close')}>✕</button>
        </div>
        <div className="si-941430f8">
          {t('consultations.cancelModal.warning')}
        </div>

        {/* What comes back: the same block the grooming cancel dialog uses, numbers from the server */}
        {(isPetOwner || isVet) && <RefundPreview loading={refundLoading} preview={refundPreview} who={isVet ? 'patient' : 'self'} />}

        {/* Quick reason presets */}
        <div className="si-bab8e8bc">
          <label className="si-e68e52cd">{t('consultations.cancelModal.quickReasons')}</label>
          <div className="si-50c82988">
            {reasonPresets.map(r => (
              <button key={r}
                type="button"
                className={`btn btn-sm ${reason === r ? 'btn-primary' : 'btn-outline'} si-756a9f21`}
                onClick={() => onReasonChange(r)}
              >{r}</button>
            ))}
          </div>
        </div>

        <FormField form={form} name="reason" groupClass="si-7e63ec4f" labelClassName="si-e68e52cd" label={reasonLabel} required>
          {p => (
            <textarea
              {...p}
              placeholder={t('consultations.cancelModal.reasonPlaceholder')}
              value={reason}
              onChange={(e) => onReasonChange(e.target.value)}
              className="si-6c17b3f3"
            />
          )}
        </FormField>
        {cancelError && (
          <div className="si-919b5437">
            ⚠ {cancelError}
          </div>
        )}
        <div className="si-7be0b9bd">
          <button
            type="button"
            onClick={onClose}
            className="si-60c838b7"
          >{t('consultations.cancelModal.keepBooking')}</button>
          <button
            onClick={() => { if (form.validate()) onConfirm() }}
            className="consult-cancel-confirm-btn"
           {...viewOnlyLock()}>{t('consultations.cancelModal.confirmCancel')}</button>
        </div>
      </div>
    </div>
  )
}

export default CancelBookingModal
