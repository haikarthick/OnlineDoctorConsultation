import React from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, notBefore, type FormSchema } from '../../forms'

interface VacationForm { startDate: string; endDate: string; reason: string }

interface VacationModalProps {
  show: boolean
  onClose: () => void
  vacationForm: VacationForm
  setVacationForm: (f: VacationForm) => void
  todayStr: string
  submitting: boolean
  onSubmit: (e: React.FormEvent) => void
}

const VacationModal: React.FC<VacationModalProps> = ({
  show, onClose, vacationForm, setVacationForm, todayStr, submitting, onSubmit
}) => {
  const { t } = useTranslation()
  const schema: FormSchema = {
    startDate: { label: t('manageSchedule.startDate'), rules: [required(t('manageSchedule.startDate'))] },
    endDate: { label: t('manageSchedule.endDate'), rules: [required(t('manageSchedule.endDate')), notBefore('startDate')] },
  }
  const form = useFormErrors(schema, vacationForm as unknown as Record<string, unknown>)
  const submit = (e: React.FormEvent) => { e.preventDefault(); if (form.validate()) onSubmit(e) }
  if (!show) return null
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h2>🏖️ {t('manageSchedule.vacationLeave')}</h2>
          <button className="modal-close" onClick={onClose} aria-label={t('common.close')}>✕</button>
        </div>
        <div className="modal-body">
          <div className="card si-a9e61de4">
            <p className="si-272ffbdb">
              {t('manageSchedule.vacationInfoText')}
            </p>
          </div>
          <form onSubmit={submit} noValidate>
            <RequiredLegend />
            <div className="si-f23844fb">
              <FormField form={form} name="startDate" labelClassName="form-label" label={t('manageSchedule.startDate')} required>
                {p => <input {...p} className="form-input" type="date" value={vacationForm.startDate} min={todayStr}
                  onChange={e => setVacationForm({ ...vacationForm, startDate: e.target.value })} />}
              </FormField>
              <FormField form={form} name="endDate" labelClassName="form-label" label={t('manageSchedule.endDate')} required>
                {p => <input {...p} className="form-input" type="date" value={vacationForm.endDate} min={vacationForm.startDate || todayStr}
                  onChange={e => setVacationForm({ ...vacationForm, endDate: e.target.value })} />}
              </FormField>
            </div>
            <div className="form-group">
              <label className="form-label">{t('manageSchedule.reason')}</label>
              <input className="form-input" value={vacationForm.reason} onChange={e => setVacationForm({ ...vacationForm, reason: e.target.value })}
                placeholder={t('manageSchedule.vacationReasonPlaceholder')} />
            </div>
            {vacationForm.startDate && vacationForm.endDate && (
              <div className="si-80778f39">
                📅 {t('manageSchedule.daysWillBeMarked', { count: Math.max(1, Math.ceil((new Date(vacationForm.endDate).getTime() - new Date(vacationForm.startDate).getTime()) / 86400000) + 1) })}
              </div>
            )}
            <FormErrorSummary form={form} />
            <div className="si-2afd2545">
              <button type="button" className="btn btn-outline" onClick={onClose}>{t('manageSchedule.cancel')}</button>
              <button type="submit" className="btn btn-primary" disabled={submitting} {...viewOnlyLock()}>{submitting ? t('manageSchedule.setting') : t('manageSchedule.setVacationBtn')}</button>
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}

export default VacationModal
