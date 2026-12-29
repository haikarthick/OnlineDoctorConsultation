import React, { useState } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, email, mobile, type FormSchema } from '../../forms'
import apiService from '../../services/api'
import { BranchHospitalFormData, NetworkHospital } from './hospitalNetworksShared'

import { userMessage } from '../../utils/userMessage'
const EditBranchHospitalModal: React.FC<{
  networkId: string;
  hospital: NetworkHospital;
  onSuccess: () => void;
  onClose: () => void;
  t: any;
}> = ({ networkId, hospital, onSuccess, onClose, t }) => {
  const [form, setForm] = useState<BranchHospitalFormData>({
    name: hospital.name || '',
    hospitalType: hospital.hospitalType || 'multi_specialty',
    address: '',
    city: hospital.city || '',
    state: hospital.state || '',
    country: 'IN',
    postalCode: '',
    phone: hospital.contactPhone || '',
    email: hospital.contactEmail || '',
    description: '',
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
    setSaving(true); setError('')
    try {
      await apiService.updateBranchHospital(networkId, hospital.id, form)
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
          <h3>✏️ {t('hospitalNetworks.mf.branchEditTitle')}</h3>
          <button type="button" className="hn-modal-close" onClick={onClose} aria-label={t('common.close')}>✕</button>
        </div>
        <form onSubmit={handleSubmit} noValidate className="si-3834fcb3">
          <div className="si-28fc7e41">
            {error && <div className="module-alert error si-af843d88">{error}</div>}
            <div className="module-form">
              <RequiredLegend />
              <FormField form={checks} name="name" groupClass="module-form-group" labelClassName="module-label" label={t('hospitalNetworks.mf.hospitalName')} required>
                {p => <input {...p} className="module-input" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />}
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
                {p => <input {...p} className="module-input" type="email" inputMode="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} />}
              </FormField>
              <div className="module-form-group">
                <label className="module-label">{t('hospitalNetworks.mf.address')}</label>
                <input className="module-input" value={form.address} onChange={e => setForm(f => ({ ...f, address: e.target.value }))} placeholder={t('hospitalNetworks.mf.streetPh')} />
              </div>
              <div className="module-form-row">
                <div className="module-form-group">
                  <label className="module-label">{t('hospitalNetworks.mf.city')}</label>
                  <input className="module-input" value={form.city} onChange={e => setForm(f => ({ ...f, city: e.target.value }))} />
                </div>
                <div className="module-form-group">
                  <label className="module-label">{t('hospitalNetworks.mf.state')}</label>
                  <input className="module-input" value={form.state} onChange={e => setForm(f => ({ ...f, state: e.target.value }))} />
                </div>
              </div>
              <div className="module-form-group">
                <label className="module-label">{t('common.description')} <span className="si-f7764c70">({t('common.optional')})</span></label>
                <textarea className="module-input" rows={2} value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} />
              </div>
              <FormErrorSummary form={checks} />
            </div>
          </div>
          <div className="si-de5a14e5">
            <button type="button" className="module-btn" onClick={onClose}>{t('common.cancel')}</button>
            <button type="submit" className="module-btn primary" disabled={saving} {...viewOnlyLock()}>
              {saving ? `⏳ ${t('common.saving')}` : `✏️ ${t('hospitalNetworks.mf.saveChanges')}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default EditBranchHospitalModal
