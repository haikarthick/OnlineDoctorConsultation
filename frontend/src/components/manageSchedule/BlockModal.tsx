import React from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, isBlank, type FormSchema, type Rule } from '../../forms'
import { DAYS, DAY_LABELS } from './manageScheduleShared'

interface BlockForm {
  blockDate: string; startTime: string; endTime: string; reason: string; isRecurring: boolean; recurringDay: string
}

interface BlockModalProps {
  show: boolean
  onClose: () => void
  blockForm: BlockForm
  setBlockForm: (f: BlockForm) => void
  todayStr: string
  submitting: boolean
  onSubmit: (e: React.FormEvent) => void
}

const BlockModal: React.FC<BlockModalProps> = ({
  show, onClose, blockForm, setBlockForm, todayStr, submitting, onSubmit
}) => {
  const { t } = useTranslation()
  // the date only matters for a one-time block; a weekly block uses the day of the week
  const dateNeeded: Rule = (v, vals) => (vals.isRecurring || !isBlank(v) ? null : { key: 'forms.required', params: { field: t('manageSchedule.date') } })
  const schema: FormSchema = {
    blockDate: { label: t('manageSchedule.date'), rules: [dateNeeded] },
    startTime: { label: t('manageSchedule.blockStart'), rules: [required(t('manageSchedule.blockStart'))] },
    endTime: { label: t('manageSchedule.blockEnd'), rules: [required(t('manageSchedule.blockEnd'))] },
  }
  const form = useFormErrors(schema, blockForm as unknown as Record<string, unknown>)
  const submit = (e: React.FormEvent) => { e.preventDefault(); if (form.validate()) onSubmit(e) }
  if (!show) return null
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h2>⏰ {t('manageSchedule.blockTimeSlot')}</h2>
          <button className="modal-close" onClick={onClose} aria-label={t('common.close')}>✕</button>
        </div>
        <div className="modal-body">
          <form onSubmit={submit} noValidate>
            <RequiredLegend />
            <div className="form-group">
              <label className="form-label">{t('manageSchedule.blockType')}</label>
              <div className="si-b1214800">
                <label className={`ms-radio-chip variant-info ${!blockForm.isRecurring ? 'is-selected' : ''}`}>
                  <input type="radio" name="blockType" checked={!blockForm.isRecurring}
                    onChange={() => setBlockForm({ ...blockForm, isRecurring: false })} />
                  <span>📌 {t('manageSchedule.oneTime')}</span>
                </label>
                <label className={`ms-radio-chip variant-success ${blockForm.isRecurring ? 'is-selected' : ''}`}>
                  <input type="radio" name="blockType" checked={blockForm.isRecurring}
                    onChange={() => setBlockForm({ ...blockForm, isRecurring: true })} />
                  <span>🔄 {t('manageSchedule.everyWeek')}</span>
                </label>
              </div>
            </div>
            {blockForm.isRecurring ? (
              <div className="form-group">
                <label className="form-label">{t('manageSchedule.dayOfWeek')}</label>
                <select className="form-input" value={blockForm.recurringDay} onChange={e => setBlockForm({ ...blockForm, recurringDay: e.target.value })}>
                  {DAYS.map(d => <option key={d} value={d}>{DAY_LABELS[d]}</option>)}
                </select>
              </div>
            ) : (
              <FormField form={form} name="blockDate" labelClassName="form-label" label={t('manageSchedule.date')} required>
                {p => <input {...p} className="form-input" type="date" value={blockForm.blockDate} min={todayStr}
                  onChange={e => setBlockForm({ ...blockForm, blockDate: e.target.value })} />}
              </FormField>
            )}
            <div className="si-f23844fb">
              <FormField form={form} name="startTime" labelClassName="form-label" label={t('manageSchedule.blockStart')} required>
                {p => <input {...p} className="form-input" type="time" value={blockForm.startTime} onChange={e => setBlockForm({ ...blockForm, startTime: e.target.value })} />}
              </FormField>
              <FormField form={form} name="endTime" labelClassName="form-label" label={t('manageSchedule.blockEnd')} required>
                {p => <input {...p} className="form-input" type="time" value={blockForm.endTime} onChange={e => setBlockForm({ ...blockForm, endTime: e.target.value })} />}
              </FormField>
            </div>
            <div className="form-group">
              <label className="form-label">{t('manageSchedule.reason')}</label>
              <input className="form-input" value={blockForm.reason} onChange={e => setBlockForm({ ...blockForm, reason: e.target.value })}
                placeholder={t('manageSchedule.blockReasonPlaceholder')} />
            </div>
            <FormErrorSummary form={form} />
            <div className="si-2afd2545">
              <button type="button" className="btn btn-outline" onClick={onClose}>{t('manageSchedule.cancel')}</button>
              <button type="submit" className="btn btn-primary" disabled={submitting} {...viewOnlyLock()}>{submitting ? t('manageSchedule.saving') : t('manageSchedule.createBlock')}</button>
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}

export default BlockModal
