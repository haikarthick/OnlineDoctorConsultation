import React from 'react'
import type { TFunction } from 'i18next'
import MapView from '../MapView'
import { PlacePicker } from '../places/PlacePicker'
import { Enterprise, EnterpriseType, ENTERPRISE_TYPE_LABELS } from '../../types'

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
  return (
    <>
      <div className="edit-form-overlay" onClick={onCancel} />
      <div ref={formRef} className="edit-form-panel">
        <h2>{editingEnterprise ? t('enterpriseManagement.modal.editTitle') : t('enterpriseManagement.modal.createTitle')}</h2>
        <form onSubmit={onSubmit}>
          {error && <div className="alert alert-error">{error}</div>}

          <div className="si-ec24da01">
            <div className="form-group si-06af062a">
              <label>{t('enterpriseManagement.form.name')}</label>
              <input type="text" value={formData.name} onChange={e => onChange(f => ({ ...f, name: e.target.value }))} required />
            </div>

            <div className="form-group">
              <label>{t('enterpriseManagement.form.type')}</label>
              <select value={formData.enterpriseType} onChange={e => onChange(f => ({ ...f, enterpriseType: e.target.value as EnterpriseType }))} required>
                <option value="">{t('enterpriseManagement.form.selectType')}</option>
                {Object.keys(ENTERPRISE_TYPE_LABELS).map(k => (
                  <option key={k} value={k}>{t(`enterpriseManagement.types.${k}`)}</option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label>{t('enterpriseManagement.form.phone')}</label>
              <input type="tel" value={formData.phone} onChange={e => onChange(f => ({ ...f, phone: e.target.value }))} />
            </div>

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

            <div className="form-group">
              <label>{t('enterpriseManagement.form.email')}</label>
              <input type="email" value={formData.email} onChange={e => onChange(f => ({ ...f, email: e.target.value }))} />
            </div>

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

          <div className="si-9a4d96fa">
            <button type="button" className="btn btn-secondary" onClick={onCancel}>{t('common.cancel')}</button>
            <button type="submit" className="btn btn-primary">{editingEnterprise ? t('enterpriseManagement.form.save') : t('enterpriseManagement.form.create')}</button>
          </div>
        </form>
      </div>
    </>
  )
}
