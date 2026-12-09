import React, { useState } from 'react'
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
    name: { label: 'Hospital Name', rules: [required('Hospital Name')] },
    phone: { label: 'Phone', rules: [mobile] },
    email: { label: 'Email', rules: [email] },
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
          <h3>✏️ Edit Branch Hospital</h3>
          <button type="button" className="hn-modal-close" onClick={onClose}>✕</button>
        </div>
        <form onSubmit={handleSubmit} noValidate className="si-3834fcb3">
          <div className="si-28fc7e41">
            {error && <div className="module-alert error si-af843d88">{error}</div>}
            <div className="module-form">
              <RequiredLegend />
              <FormField form={checks} name="name" groupClass="module-form-group" labelClassName="module-label" label="Hospital Name" required>
                {p => <input {...p} className="module-input" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />}
              </FormField>
              <div className="module-form-row">
                <div className="module-form-group">
                  <label className="module-label">Type</label>
                  <select className="module-input" value={form.hospitalType} onChange={e => setForm(f => ({ ...f, hospitalType: e.target.value }))}>
                    <option value="multi_specialty">Multi Specialty</option>
                    <option value="specialty">Specialty</option>
                    <option value="clinic">Clinic</option>
                    <option value="emergency">Emergency</option>
                    <option value="referral">Referral</option>
                  </select>
                </div>
                <FormField form={checks} name="phone" groupClass="module-form-group" labelClassName="module-label" label="Phone">
                  {p => <input {...p} className="module-input" type="tel" inputMode="tel" value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} placeholder="+91 ..." />}
                </FormField>
              </div>
              <FormField form={checks} name="email" groupClass="module-form-group" labelClassName="module-label" label="Email">
                {p => <input {...p} className="module-input" type="email" inputMode="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} />}
              </FormField>
              <div className="module-form-group">
                <label className="module-label">Address</label>
                <input className="module-input" value={form.address} onChange={e => setForm(f => ({ ...f, address: e.target.value }))} placeholder="Street address" />
              </div>
              <div className="module-form-row">
                <div className="module-form-group">
                  <label className="module-label">City</label>
                  <input className="module-input" value={form.city} onChange={e => setForm(f => ({ ...f, city: e.target.value }))} />
                </div>
                <div className="module-form-group">
                  <label className="module-label">State</label>
                  <input className="module-input" value={form.state} onChange={e => setForm(f => ({ ...f, state: e.target.value }))} />
                </div>
              </div>
              <div className="module-form-group">
                <label className="module-label">Description <span className="si-f7764c70">(optional)</span></label>
                <textarea className="module-input" rows={2} value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} />
              </div>
              <FormErrorSummary form={checks} />
            </div>
          </div>
          <div className="si-de5a14e5">
            <button type="button" className="module-btn" onClick={onClose}>{t('common.cancel')}</button>
            <button type="submit" className="module-btn primary" disabled={saving}>
              {saving ? '⏳ Saving...' : '✏️ Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default EditBranchHospitalModal
