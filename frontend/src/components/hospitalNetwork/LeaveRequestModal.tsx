import React from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import { useFormDataErrors, FormField, FormErrorSummary, RequiredLegend, required, chosen, notBefore, type FormSchema } from '../../forms'

export interface LeaveRequestModalProps {
  onClose: () => void
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void
  /** The server's refusal, in words, shown above the buttons. */
  error?: string
  busy?: boolean
  t: (key: string) => string
}

const LeaveRequestModal: React.FC<LeaveRequestModalProps> = ({ onClose, onSubmit, error, busy, t }) => {
  const { t: tf } = useTranslation()
  const schema: FormSchema = {
    leave_type: { label: t('hospitalNetworks.leave.type'), rules: [chosen(t('hospitalNetworks.leave.type'))] },
    start_date: { label: tf('forms.fields.startDate'), rules: [required(tf('forms.fields.startDate'))] },
    end_date: { label: tf('forms.fields.endDate'), rules: [required(tf('forms.fields.endDate')), notBefore('start_date')] },
  }
  const { form, formProps, submit } = useFormDataErrors<HTMLFormElement>(schema)
  return (
    <div className="hn-modal-overlay" onClick={onClose}>
      <div className="hn-modal-content" onClick={e => e.stopPropagation()}>
        <div className="hn-modal-header">
          <h3>🏖️ {t('hospitalNetworks.leave.requestLeave')}</h3>
          <button type="button" className="hn-modal-close" onClick={onClose} aria-label={tf('common.close')}>✕</button>
        </div>
        <form {...formProps} noValidate onSubmit={submit(onSubmit)}>
          <RequiredLegend />
          <FormField form={form} name="leave_type" groupClass="module-form-group" labelClassName="module-label" label={t('hospitalNetworks.leave.type')} required>
            {p => (
            <select {...p} className="module-input">
              {['annual', 'sick', 'personal', 'maternity', 'paternity', 'unpaid', 'training', 'other'].map(k => (
                <option key={k} value={k}>{tf(`hospitalNetworks.leave.kinds.${k}`)}</option>
              ))}
            </select>
            )}
          </FormField>
          <div className="module-form-row">
            <FormField form={form} name="start_date" groupClass="module-form-group" labelClassName="module-label" label={tf('forms.fields.startDate')} required>
              {p => <input {...p} type="date" className="module-input" />}
            </FormField>
            <FormField form={form} name="end_date" groupClass="module-form-group" labelClassName="module-label" label={tf('forms.fields.endDate')} required>
              {p => <input {...p} type="date" className="module-input" />}
            </FormField>
          </div>
          <div className="module-form-group">
            <label className="module-label">{t('hospitalNetworks.transfers.reason')}</label>
            <textarea name="reason" className="module-input" rows={3} />
          </div>
          <FormErrorSummary form={form} />
          {error && <div className="alert alert-error" role="alert">{error}</div>}
          <div className="hn-modal-actions">
            <button type="button" className="module-btn" onClick={onClose}>{t('common.cancel')}</button>
            <button type="submit" className="module-btn primary" disabled={busy} {...viewOnlyLock()}>{busy ? tf('common.saving') : t('hospitalNetworks.leave.requestLeave')}</button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default LeaveRequestModal
