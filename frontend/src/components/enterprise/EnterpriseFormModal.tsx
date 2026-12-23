import React from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import type { TFunction } from 'i18next'
import MapView from '../MapView'
import { PlacePicker } from '../places/PlacePicker'
import { Enterprise, EnterpriseType, ENTERPRISE_TYPE_LABELS } from '../../types'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, chosen, mobile, email as emailRule, type FormSchema } from '../../forms'

export interface EnterpriseFormData {
  name: string
  enterpriseType: EnterpriseType
  description: string
  address: string
  city: string
  state: string
  /** From the official list (migration 090): the district decides feed prices near you and outbreak advice. */
  stateCode: number | null
  districtCode: number | null
  country: string
  postalCode: string
  totalArea: string
  areaUnit: string
  licenseNumber: string
  regulatoryId: string
  taxId: string
  phone: string
  email: string
  website: string
  gpsLatitude: string
  gpsLongitude: string
}

// ─── Create/edit enterprise modal — the long address/contact/location form ───
export const EnterpriseFormModal: React.FC<{
  formRef: React.RefObject<HTMLDivElement>
  editingEnterprise: Enterprise | null
  formData: EnterpriseFormData
  error: string
  t: TFunction
  onChange: (updater: (f: EnterpriseFormData) => EnterpriseFormData) => void
  onSubmit: (e: React.FormEvent) => void
  onCancel: () => void
}> = ({ formRef, editingEnterprise, formData, error, t, onChange, onSubmit, onCancel }) => {
  // The farm's name and type are needed; a phone or email, if given, must look right. Each says so on its own box (FRM-017).
  const schema: FormSchema = {
    name: { label: t('enterpriseManagement.form.name'), rules: [required(t('enterpriseManagement.form.name'))] },
    enterpriseType: { label: t('enterpriseManagement.form.type'), rules: [chosen(t('enterpriseManagement.form.type'))] },
    phone: { label: t('enterpriseManagement.form.phone'), rules: [mobile] },
    email: { label: t('enterpriseManagement.form.email'), rules: [emailRule] },
  }
  const form = useFormErrors(schema, formData as unknown as Record<string, unknown>)
  const submit = (e: React.FormEvent) => { e.preventDefault(); if (form.validate()) onSubmit(e) }
  return (
    <>
      <div className="edit-form-overlay" onClick={onCancel} />
      <div ref={formRef} className="edit-form-panel">
        <h2>{editingEnterprise ? t('enterpriseManagement.modal.editTitle') : t('enterpriseManagement.modal.createTitle')}</h2>
        <form onSubmit={submit} noValidate>
          <RequiredLegend />

          <div className="si-ec24da01">
            <FormField form={form} name="name" className="si-06af062a" label={t('enterpriseManagement.form.name')} required>
              {p => <input {...p} type="text" autoComplete="organization" value={formData.name} onChange={e => onChange(f => ({ ...f, name: e.target.value }))} />}
            </FormField>

            <FormField form={form} name="enterpriseType" label={t('enterpriseManagement.form.type')} required>
              {p => (
                <select {...p} value={formData.enterpriseType} onChange={e => onChange(f => ({ ...f, enterpriseType: e.target.value as EnterpriseType }))}>
                  <option value="">{t('enterpriseManagement.form.selectType')}</option>
                  {Object.keys(ENTERPRISE_TYPE_LABELS).map(k => (
                    <option key={k} value={k}>{t(`enterpriseManagement.types.${k}`)}</option>
                  ))}
                </select>
              )}
            </FormField>

            <FormField form={form} name="phone" label={t('enterpriseManagement.form.phone')}>
              {p => <input {...p} type="tel" inputMode="tel" autoComplete="tel" value={formData.phone} onChange={e => onChange(f => ({ ...f, phone: e.target.value }))} />}
            </FormField>

            <div className="form-group si-06af062a">
              <label>{t('enterpriseManagement.form.description')}</label>
              <textarea rows={2} value={formData.description} onChange={e => onChange(f => ({ ...f, description: e.target.value }))} />
            </div>

            <div className="form-group si-06af062a">
              <label>{t('enterpriseManagement.form.address')}</label>
              <input type="text" value={formData.address} onChange={e => onChange(f => ({ ...f, address: e.target.value }))} />
            </div>

            <div className="form-group">
              <label>{t('enterpriseManagement.form.city')}</label>
              <input type="text" value={formData.city} onChange={e => onChange(f => ({ ...f, city: e.target.value }))} />
            </div>

            <PlacePicker
              idPrefix="farm-place"
              stateCode={formData.stateCode}
              districtCode={formData.districtCode}
              onChange={p => onChange(f => ({ ...f, stateCode: p.stateCode, districtCode: p.districtCode, state: p.state || f.state }))}
            />
            {!formData.districtCode && <p className="fd-hint si-06af062a">{t('places.whyDistrict')}</p>}

            <div className="form-group">
              <label>{t('enterpriseManagement.form.country')}</label>
              <input type="text" value={formData.country} onChange={e => onChange(f => ({ ...f, country: e.target.value }))} />
            </div>

            <div className="form-group">
              <label>{t('enterpriseManagement.form.postalCode')}</label>
              <input type="text" value={formData.postalCode} onChange={e => onChange(f => ({ ...f, postalCode: e.target.value }))} />
            </div>

            <div className="form-group">
              <label>{t('enterpriseManagement.form.totalArea')}</label>
              <div className="si-6fdaaf49">
                <input type="number" inputMode="decimal" step="0.01" value={formData.totalArea} onChange={e => onChange(f => ({ ...f, totalArea: e.target.value }))} className="si-6acd75e8" />
                <select value={formData.areaUnit} onChange={e => onChange(f => ({ ...f, areaUnit: e.target.value }))} className="si-fccc6ec7">
                  <option value="acres">{t('enterpriseManagement.form.acres')}</option>
                  <option value="hectares">{t('enterpriseManagement.form.hectares')}</option>
                  <option value="sqft">{t('enterpriseManagement.form.sqft')}</option>
                  <option value="sqm">{t('enterpriseManagement.form.sqm')}</option>
                </select>
              </div>
            </div>

            <FormField form={form} name="email" label={t('enterpriseManagement.form.email')}>
              {p => <input {...p} type="email" inputMode="email" autoComplete="email" autoCapitalize="none" value={formData.email} onChange={e => onChange(f => ({ ...f, email: e.target.value }))} />}
            </FormField>

            <div className="form-group">
              <label>{t('enterpriseManagement.form.license')}</label>
              <input type="text" value={formData.licenseNumber} onChange={e => onChange(f => ({ ...f, licenseNumber: e.target.value }))} />
            </div>

            <div className="form-group">
              <label>{t('enterpriseManagement.form.regulatoryId')}</label>
              <input type="text" value={formData.regulatoryId} onChange={e => onChange(f => ({ ...f, regulatoryId: e.target.value }))} />
            </div>

            <div className="form-group">
              <label>{t('enterpriseManagement.form.taxId')}</label>
              <input type="text" value={formData.taxId} onChange={e => onChange(f => ({ ...f, taxId: e.target.value }))} />
            </div>

            <div className="form-group">
              <label>{t('enterpriseManagement.form.website')}</label>
              <input type="url" value={formData.website} onChange={e => onChange(f => ({ ...f, website: e.target.value }))} placeholder="https://" />
            </div>

            <div className="form-group">
              <label>{t('enterpriseManagement.form.gpsLat')}</label>
              <input type="number" inputMode="decimal" step="0.000001" placeholder={t('enterpriseManagement.form.clickMap')} value={formData.gpsLatitude} onChange={e => onChange(f => ({ ...f, gpsLatitude: e.target.value }))} />
            </div>
            <div className="form-group">
              <label>{t('enterpriseManagement.form.gpsLng')}</label>
              <input type="number" inputMode="decimal" step="0.000001" placeholder={t('enterpriseManagement.form.clickMap')} value={formData.gpsLongitude} onChange={e => onChange(f => ({ ...f, gpsLongitude: e.target.value }))} />
            </div>

            <div className="form-group si-06af062a">
              <label>{t('enterpriseManagement.form.setOnMap')}</label>
              <div className="si-acec1d66">
                <MapView
                  height={200}
                  markers={formData.gpsLatitude && formData.gpsLongitude ? [{
                    id: 'ent-form-loc',
                    lat: +formData.gpsLatitude,
                    lng: +formData.gpsLongitude,
                    color: '#3b82f6',
                    pulse: true,
                    popup: <div><strong>{formData.name || t('enterpriseManagement.form.fallbackName')}</strong></div>,
                  }] : []}
                  onClick={(lat, lng) => onChange(f => ({ ...f, gpsLatitude: lat.toFixed(6), gpsLongitude: lng.toFixed(6) }))}
                  center={formData.gpsLatitude && formData.gpsLongitude ? [+formData.gpsLatitude, +formData.gpsLongitude] : undefined}
                  zoom={formData.gpsLatitude ? 13 : undefined}
                />
              </div>
            </div>
          </div>

          <FormErrorSummary form={form} />
          {error && <div className="alert alert-error" role="alert">{error}</div>}
          <div className="si-9a4d96fa">
            <button type="button" className="btn btn-secondary" onClick={onCancel}>{t('common.cancel')}</button>
            <button type="submit" className="btn btn-primary" {...viewOnlyLock()}>{editingEnterprise ? t('enterpriseManagement.form.save') : t('enterpriseManagement.form.create')}</button>
          </div>
        </form>
      </div>
    </>
  )
}
