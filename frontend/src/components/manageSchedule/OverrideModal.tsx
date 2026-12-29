import React from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, isBlank, type FormSchema, type Rule } from '../../forms'

interface OverrideForm {
  overrideDate: string; overrideType: 'unavailable' | 'custom_hours'; startTime: string; endTime: string; slotDuration: number; reason: string
}

interface OverrideModalProps {
  show: boolean
  onClose: () => void
  overrideForm: OverrideForm
  setOverrideForm: (f: OverrideForm) => void
  todayStr: string
  submitting: boolean
  onSubmit: (e: React.FormEvent) => void
}

const OverrideModal: React.FC<OverrideModalProps> = ({
  show, onClose, overrideForm, setOverrideForm, todayStr, submitting, onSubmit
}) => {
  const { t } = useTranslation()
  // opening hours only matter when the day has custom hours
  const hoursNeeded = (label: string): Rule => (v, vals) => (vals.overrideType !== 'custom_hours' || !isBlank(v) ? null : { key: 'forms.required', params: { field: label } })
  const schema: FormSchema = {
    overrideDate: { label: t('manageSchedule.date'), rules: [required(t('manageSchedule.date'))] },
    startTime: { label: t('manageSchedule.startTime'), rules: [hoursNeeded(t('manageSchedule.startTime'))] },
    endTime: { label: t('manageSchedule.endTime'), rules: [hoursNeeded(t('manageSchedule.endTime'))] },
  }
  const form = useFormErrors(schema, overrideForm as unknown as Record<string, unknown>)
  const submit = (e: React.FormEvent) => { e.preventDefault(); if (form.validate()) onSubmit(e) }
  if (!show) return null
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h2>📅 {t('manageSchedule.dateOverrideTitle')}</h2>
          <button className="modal-close" onClick={onClose} aria-label={t('common.close')}>✕</button>
        </div>
        <div className="modal-body">
          <form onSubmit={submit} noValidate>
            <RequiredLegend />
            <FormField form={form} name="overrideDate" labelClassName="form-label" label={t('manageSchedule.date')} required>
              {p => <input {...p} className="form-input" type="date" value={overrideForm.overrideDate} min={todayStr}
                onChange={e => setOverrideForm({ ...overrideForm, overrideDate: e.target.value })} />}
            </FormField>
            <div className="form-group">
              <label className="form-label">{t('manageSchedule.overrideType')}</label>
              <div className="si-b1214800">
                <label className={`ms-radio-chip variant-danger ${overrideForm.overrideType === 'unavailable' ? 'is-selected' : ''}`}>
                  <input type="radio" name="overrideType" value="unavailable" checked={overrideForm.overrideType === 'unavailable'}
                    onChange={() => setOverrideForm({ ...overrideForm, overrideType: 'unavailable' })} />
                  <span>🚫 {t('manageSchedule.dayOff')}</span>
                </label>
                <label className={`ms-radio-chip variant-info ${overrideForm.overrideType === 'custom_hours' ? 'is-selected' : ''}`}>
                  <input type="radio" name="overrideType" value="custom_hours" checked={overrideForm.overrideType === 'custom_hours'}
                    onChange={() => setOverrideForm({ ...overrideForm, overrideType: 'custom_hours' })} />
                  <span>⚙️ {t('manageSchedule.customHours')}</span>
                </label>
              </div>
            </div>
            {overrideForm.overrideType === 'custom_hours' && (
              <>
                <div className="si-f23844fb">
                  <FormField form={form} name="startTime" labelClassName="form-label" label={t('manageSchedule.startTime')} required>
                    {p => <input {...p} className="form-input" type="time" value={overrideForm.startTime} onChange={e => setOverrideForm({ ...overrideForm, startTime: e.target.value })} />}
                  </FormField>
                  <FormField form={form} name="endTime" labelClassName="form-label" label={t('manageSchedule.endTime')} required>
                    {p => <input {...p} className="form-input" type="time" value={overrideForm.endTime} onChange={e => setOverrideForm({ ...overrideForm, endTime: e.target.value })} />}
                  </FormField>
                </div>
                <div className="form-group">
                  <label className="form-label">{t('manageSchedule.slotDuration')}</label>
                  <select className="form-input" value={overrideForm.slotDuration} onChange={e => setOverrideForm({ ...overrideForm, slotDuration: Number(e.target.value) })}>
                    {[15, 20, 30, 45, 60].map(m => <option key={m} value={m}>{m} {t('manageSchedule.minutes')}</option>)}
                  </select>
                </div>
              </>
            )}
            <div className="form-group">
              <label className="form-label">{t('manageSchedule.reason')}</label>
              <input className="form-input" value={overrideForm.reason} onChange={e => setOverrideForm({ ...overrideForm, reason: e.target.value })}
                placeholder={t('manageSchedule.reasonPlaceholder')} />
            </div>
            <FormErrorSummary form={form} />
            <div className="si-2afd2545">
              <button type="button" className="btn btn-outline" onClick={onClose}>{t('manageSchedule.cancel')}</button>
              <button type="submit" className="btn btn-primary" disabled={submitting} {...viewOnlyLock()}>{submitting ? t('manageSchedule.saving') : t('manageSchedule.saveOverride')}</button>
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}

export default OverrideModal
