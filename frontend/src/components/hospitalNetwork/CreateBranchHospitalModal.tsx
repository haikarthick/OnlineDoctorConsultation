import React, { useState } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, email, mobile, type FormSchema } from '../../forms'
import apiService from '../../services/api'
import { BranchHospitalFormData } from './hospitalNetworksShared'

import { userMessage } from '../../utils/userMessage'
/** The stored value stays the English name; only what the person reads is translated. */
const specLabel = (t: any, spec: string) => t(`hospitalNetworks.mf.specialties.${spec.toLowerCase().replace(/ /g, '_')}`, { defaultValue: spec })
const SPECIALIZATION_OPTIONS = ['Cardiology', 'Surgery', 'Emergency', 'Orthopedics', 'Dermatology', 'Ophthalmology', 'Neurology', 'Oncology', 'Internal Medicine', 'General Practice']

const CreateBranchHospitalModal: React.FC<{
  networkId: string;
  onSuccess: () => void;
  onClose: () => void;
  t: any;
}> = ({ networkId, onSuccess, onClose, t }) => {
  const [form, setForm] = useState<BranchHospitalFormData>({
    name: '', hospitalType: 'multi_specialty', address: '', city: '',
    state: '', country: 'IN', postalCode: '', phone: '', email: '', description: '',
    operatingHours: '', specializations: []
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const schema: FormSchema = {
    name: { label: t('hospitalNetworks.mf.hospitalName'), rules: [required(t('hospitalNetworks.mf.hospitalName'))] },
    phone: { label: t('hospitalNetworks.mf.phone'), rules: [mobile] },
    email: { label: t('hospitalNetworks.mf.email'), rules: [email] },
  }
  const checks = useFormErrors(schema, form as unknown as Record<string, unknown>)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!checks.validate()) return
    setSaving(true)
    setError('')
    try {
      await apiService.createBranchHospital(networkId, form)
      onSuccess()
      onClose()
    } catch (err: any) {
      setError(userMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="hn-modal-overlay" onClick={onClose}>
      <div className="hn-modal si-dde6b9b9" onClick={e => e.stopPropagation()}>
        <div className="hn-modal-header">
          <h3>🏥 {t('hospitalNetworks.mf.branchCreateTitle')}</h3>
          <button type="button" className="hn-modal-close" onClick={onClose} aria-label={t('common.close')}>✕</button>
        </div>
        <form onSubmit={handleSubmit} noValidate className="si-3834fcb3">
          <div className="si-28fc7e41">
            {error && <div className="module-alert error si-af843d88">{error}</div>}
            <div className="module-form">
              <RequiredLegend />
              <FormField form={checks} name="name" groupClass="module-form-group" labelClassName="module-label" label={t('hospitalNetworks.mf.hospitalName')} required>
                {p => <input {...p} className="module-input" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder={t('hospitalNetworks.mf.hospitalNamePh')} />}
              </FormField>
              <div className="module-form-row">
                <div className="module-form-group">
                  <label className="module-label">{t('common.type')}</label>
                  <select className="module-input" value={form.hospitalType} onChange={e => setForm(f => ({ ...f, hospitalType: e.target.value }))}>
                    {['multi_specialty', 'specialty', 'clinic', 'emergency', 'referral'].map(k => <option key={k} value={k}>{t(`hospitalNetworks.mf.hospitalTypes.${k}`)}</option>)}
                  </select>
                </div>
                <FormField form={checks} name="phone" groupClass="module-form-group" labelClassName="module-label" label={t('hospitalNetworks.mf.phone')}>
                  {p => <input {...p} className="module-input" type="tel" inputMode="tel" value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} placeholder="+91 ..." />}
                </FormField>
              </div>
              <FormField form={checks} name="email" groupClass="module-form-group" labelClassName="module-label" label={t('hospitalNetworks.mf.email')}>
                {p => <input {...p} className="module-input" type="email" inputMode="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} placeholder="branch@hospital.com" />}
              </FormField>
              <div className="module-form-group">
                <label className="module-label">{t('hospitalNetworks.mf.address')}</label>
                <input className="module-input" value={form.address} onChange={e => setForm(f => ({ ...f, address: e.target.value }))} placeholder={t('hospitalNetworks.mf.streetPh')} />
              </div>
              <div className="module-form-row">
                <div className="module-form-group">
                  <label className="module-label">{t('hospitalNetworks.mf.city')}</label>
                  <input className="module-input" value={form.city} onChange={e => setForm(f => ({ ...f, city: e.target.value }))} placeholder={t('hospitalNetworks.mf.city')} />
                </div>
                <div className="module-form-group">
                  <label className="module-label">{t('hospitalNetworks.mf.state')}</label>
                  <input className="module-input" value={form.state} onChange={e => setForm(f => ({ ...f, state: e.target.value }))} placeholder={t('hospitalNetworks.mf.state')} />
                </div>
              </div>
              <div className="module-form-row">
                <div className="module-form-group">
                  <label className="module-label">{t('hospitalNetworks.mf.country')}</label>
                  <input className="module-input" value={form.country} onChange={e => setForm(f => ({ ...f, country: e.target.value }))} placeholder="IN" />
                </div>
                <div className="module-form-group">
                  <label className="module-label">{t('hospitalNetworks.mf.postalCode')}</label>
                  <input className="module-input" value={form.postalCode} onChange={e => setForm(f => ({ ...f, postalCode: e.target.value }))} placeholder="600001" />
                </div>
              </div>
              <div className="module-form-group">
                <label className="module-label">{t('common.description')} <span className="si-f7764c70">({t('common.optional')})</span></label>
                <textarea className="module-input" rows={2} value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} placeholder={t('hospitalNetworks.mf.branchDescPh')} />
              </div>
              <div className="module-form-group">
                <label className="module-label">{t('networkSettings.operatingHours')} <span className="si-f7764c70">({t('common.optional')})</span></label>
                <input
                  className="module-input"
                  value={form.operatingHours || ''}
                  onChange={e => setForm(f => ({ ...f, operatingHours: e.target.value }))}
                  placeholder={t('hospitalNetworks.operatingHoursPlaceholder')}
                />
              </div>
              <div className="module-form-group">
                <label className="module-label">{t('networkSettings.specializations')} <span className="si-f7764c70">({t('common.optional')})</span></label>
                <div className="si-4526a3dd">
                  {(form.specializations || []).map(spec => (
                    <span key={spec} className="si-bbabfb92">
                      {specLabel(t, spec)}
                      <button type="button" onClick={() => setForm(f => ({ ...f, specializations: (f.specializations || []).filter(s => s !== spec) }))} className="si-f021bb7e">×</button>
                    </span>
                  ))}
                </div>
                <div className="si-50c82988">
                  {SPECIALIZATION_OPTIONS.map(spec => (
                    <button
                      key={spec}
                      type="button"
                      onClick={() => setForm(f => ({
                        ...f,
                        specializations: (f.specializations || []).includes(spec)
                          ? (f.specializations || []).filter(s => s !== spec)
                          : [...(f.specializations || []), spec]
                      }))}
                      className={`hn-branch-spec-chip${(form.specializations || []).includes(spec) ? ' active' : ''}`}
                    >
                      {specLabel(t, spec)}
                    </button>
                  ))}
                </div>
                <p className="si-ada3b9d6">{t('hospitalNetworks.specializationsHint')}</p>
              </div>
            </div>
          </div>
          <div className="si-23022006">
            <FormErrorSummary form={checks} />
            <button type="button" className="module-btn" onClick={onClose}>{t('common.cancel')}</button>
            <button type="submit" className="module-btn primary" disabled={saving} {...viewOnlyLock()}>
              {saving ? `⏳ ${t('hospitalNetworks.mf.creating')}` : `🏥 ${t('hospitalNetworks.mf.branchCreateTitle')}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default CreateBranchHospitalModal
