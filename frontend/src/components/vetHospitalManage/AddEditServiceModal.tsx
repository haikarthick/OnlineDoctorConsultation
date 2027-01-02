import React from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import type { TFunction } from 'i18next'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, numberBetween, type FormSchema } from '../../forms'
import type { HospitalService } from '../../types'
import { SERVICE_CATEGORIES } from './vetHospitalManageShared'

interface ServiceForm { serviceName: string; category: string; description: string; priceMin: string; priceMax: string; durationMinutes: string; requiresAppointment: boolean }

interface Props {
  t: TFunction
  show: boolean
  editService: HospitalService | null
  serviceForm: ServiceForm
  setServiceForm: React.Dispatch<React.SetStateAction<ServiceForm>>
  modalMsg: { text: string; isError: boolean } | null
  currency: string
  onClose: () => void
  onSubmit: (e: React.FormEvent) => void
}

const AddEditServiceModal: React.FC<Props> = ({ t, show, editService, serviceForm, setServiceForm, modalMsg, currency, onClose, onSubmit }) => {
  const schema: FormSchema = {
    serviceName: { label: t('vetHospitalManage.modal.serviceName'), rules: [required(t('vetHospitalManage.modal.serviceName'))] },
    priceMin: { label: t('vetHospitalManage.modal.minPrice', { currency }), rules: [numberBetween(t('vetHospitalManage.modal.minPrice', { currency }), 0, 100000000)] },
    priceMax: { label: t('vetHospitalManage.modal.maxPrice', { currency }), rules: [numberBetween(t('vetHospitalManage.modal.maxPrice', { currency }), 0, 100000000)] },
    durationMinutes: { label: t('vetHospitalManage.modal.duration'), rules: [numberBetween(t('vetHospitalManage.modal.duration'), 1, 1440)] },
  }
  const form = useFormErrors(schema, serviceForm as unknown as Record<string, unknown>)
  const submit = (e: React.FormEvent) => { e.preventDefault(); if (form.validate()) onSubmit(e) }
  if (!show) return null
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content si-197ba518" onClick={e => e.stopPropagation()}>
        <button type="button" className="modal-close" onClick={onClose} aria-label={t('common.close')}>✕</button>
        <h2>{editService ? t('vetHospitalManage.modal.editService') : t('vetHospitalManage.modal.addService')}</h2>
        <form onSubmit={submit} noValidate className="vh-form">
          <RequiredLegend />
          {modalMsg && <div className={`modal-alert ${modalMsg.isError ? 'error' : 'success'}`}>{modalMsg.text}</div>}
          <div className="form-row">
            <FormField form={form} name="serviceName" label={t('vetHospitalManage.modal.serviceName')} required>
              {p => <input {...p} value={serviceForm.serviceName} onChange={e => setServiceForm(f => ({ ...f, serviceName: e.target.value }))} placeholder={t('vetHospitalManage.modal.serviceHint')} />}
            </FormField>
            <div className="form-group">
              <label>{t('vetHospitalManage.modal.category')}</label>
              <select value={serviceForm.category} onChange={e => setServiceForm(f => ({ ...f, category: e.target.value }))}>
                {SERVICE_CATEGORIES.map(c => <option key={c} value={c}>{c.charAt(0).toUpperCase() + c.slice(1)}</option>)}
              </select>
            </div>
          </div>
          <div className="form-group">
            <label>{t('vetHospitalManage.modal.description')}</label>
            <textarea rows={2} value={serviceForm.description} onChange={e => setServiceForm(f => ({ ...f, description: e.target.value }))} />
          </div>
          <div className="form-row">
            <FormField form={form} name="priceMin" label={t('vetHospitalManage.modal.minPrice', { currency })}>
              {p => <input {...p} type="number" inputMode="decimal" value={serviceForm.priceMin} onChange={e => setServiceForm(f => ({ ...f, priceMin: e.target.value }))} min="0" />}
            </FormField>
            <FormField form={form} name="priceMax" label={t('vetHospitalManage.modal.maxPrice', { currency })}>
              {p => <input {...p} type="number" inputMode="decimal" value={serviceForm.priceMax} onChange={e => setServiceForm(f => ({ ...f, priceMax: e.target.value }))} min="0" />}
            </FormField>
          </div>
          <FormField form={form} name="durationMinutes" label={t('vetHospitalManage.modal.duration')}>
            {p => <input {...p} type="number" inputMode="decimal" value={serviceForm.durationMinutes} onChange={e => setServiceForm(f => ({ ...f, durationMinutes: e.target.value }))} min="5" step="5" />}
          </FormField>
          <label className="vh-toggle si-5afcd5fa">
            <input type="checkbox" checked={serviceForm.requiresAppointment} onChange={e => setServiceForm(f => ({ ...f, requiresAppointment: e.target.checked }))} />
            {t('vetHospitalManage.modal.requiresAppointment')}
          </label>
          <FormErrorSummary form={form} />
          <div className="form-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
            <button type="submit" className="btn-primary" {...viewOnlyLock()}>{editService ? t('vetHospitalManage.settings.saveBtn') : t('vetHospitalManage.modal.createService')}</button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default AddEditServiceModal
