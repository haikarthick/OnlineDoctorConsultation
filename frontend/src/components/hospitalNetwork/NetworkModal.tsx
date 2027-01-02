import React, { useState, useEffect } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, email, mobile, type FormSchema } from '../../forms'
import apiService from '../../services/api'
import { HospitalNetwork, EMPTY_NETWORK_FORM, NETWORK_TYPES } from './hospitalNetworksShared'

import { userMessage } from '../../utils/userMessage'
export interface NetworkModalProps {
  editing: HospitalNetwork | null
  onClose: () => void
  onSaved: (network: HospitalNetwork) => void
  t: (key: string, options?: Record<string, unknown>) => string
}

const NetworkModal: React.FC<NetworkModalProps> = ({ editing, onClose, onSaved, t }) => {
  const [form, setForm] = useState({ ...EMPTY_NETWORK_FORM })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (editing) {
      setForm({
        name: editing.name ?? '',
        legalName: editing.legalName ?? '',
        registrationNumber: editing.registrationNumber ?? '',
        taxId: editing.taxId ?? '',
        networkType: editing.networkType ?? 'private',
        country: editing.country ?? '',
        headquartersCity: editing.headquartersCity ?? '',
        headquartersState: editing.headquartersState ?? '',
        contactEmail: editing.contactEmail ?? '',
        contactPhone: editing.contactPhone ?? '',
        website: editing.website ?? '',
        dpoName: (editing as any).dpoName ?? '',
        dpoEmail: (editing as any).dpoEmail ?? '',
        dataResidencyRegion: (editing as any).dataResidencyRegion ?? '',
        idPrefix: editing.idPrefix ?? '',
      })
    } else {
      setForm({ ...EMPTY_NETWORK_FORM })
    }
  }, [editing])

  const schema: FormSchema = {
    name: { label: t('hospitalNetworks.mf.networkName'), rules: [required(t('hospitalNetworks.mf.networkName'))] },
    contactEmail: { label: t('networkSettings.contactEmail'), rules: [email] },
    contactPhone: { label: t('networkSettings.contactPhone'), rules: [mobile] },
    dpoEmail: { label: t('hospitalNetworks.mf.dpoEmail'), rules: [email] },
  }
  const checks = useFormErrors(schema, form as unknown as Record<string, unknown>)
  const set = (k: string, v: string) => setForm(f => ({ ...f, [k]: v }))

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!checks.validate()) return
    setSaving(true); setError('')
    try {
      let result: any
      if (editing) {
        result = await apiService.updateHospitalNetwork(editing.id, form)
      } else {
        result = await apiService.createHospitalNetwork(form)
      }
      onSaved(result.data ?? result)
    } catch (err: any) {
      setError(userMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="hn-modal-overlay" onClick={onClose}>
      <div className="hn-modal" onClick={e => e.stopPropagation()}>
        <div className="hn-modal-header">
          <h2>{editing ? t('hospitalNetworks.modal.editTitle') : t('hospitalNetworks.modal.createTitle')}</h2>
          <button type="button" className="hn-modal-close" onClick={onClose} aria-label={t('common.close')}>✕</button>
        </div>
        <div className="hn-modal-body">
          {error && <div className="module-alert error">{error}</div>}
          <form className="module-form" onSubmit={handleSubmit} noValidate>
            <RequiredLegend />
            <div className="module-form-row">
              <FormField form={checks} name="name" groupClass="module-form-group" labelClassName="module-label" label={t('hospitalNetworks.mf.networkName')} required>
                {p => <input {...p} className="module-input" value={form.name} onChange={e => set('name', e.target.value)} placeholder={t('hospitalNetworks.mf.networkNamePh')} />}
              </FormField>
              <div className="module-form-group">
                <label className="module-label">{t('hospitalNetworks.mf.legalName')}</label>
                <input className="module-input" value={form.legalName} onChange={e => set('legalName', e.target.value)} placeholder={t('hospitalNetworks.mf.legalNamePh')} />
              </div>
            </div>
            <div className="module-form-row">
              <div className="module-form-group">
                <label className="module-label">{t('hospitalNetworks.form.idPrefix')}</label>
                <input className="module-input" value={(form as any).idPrefix} onChange={e => set('idPrefix', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10))} placeholder={t('hospitalNetworks.mf.idPrefixPh')} maxLength={10} />
                <small className="si-fd547d99">{t('hospitalNetworks.form.idPrefixHint')}</small>
              </div>
            </div>
            <div className="module-form-row">
              <div className="module-form-group">
                <label className="module-label">{t('hospitalNetworks.mf.registrationNumber')}</label>
                <input className="module-input" value={form.registrationNumber} onChange={e => set('registrationNumber', e.target.value)} />
              </div>
              <div className="module-form-group">
                <label className="module-label">{t('hospitalNetworks.mf.taxId')}</label>
                <input className="module-input" value={form.taxId} onChange={e => set('taxId', e.target.value)} />
              </div>
            </div>
            <div className="module-form-row">
              <div className="module-form-group">
                <label className="module-label">{t('hospitalNetworks.mf.networkType')}</label>
                <select className="module-input" value={form.networkType} onChange={e => set('networkType', e.target.value)}>
                  {NETWORK_TYPES.map(nt => <option key={nt.value} value={nt.value}>{t(`hospitalNetworks.mf.networkTypes.${nt.value}`, { defaultValue: nt.label })}</option>)}
                </select>
              </div>
              <div className="module-form-group">
                <label className="module-label">{t('hospitalNetworks.mf.country')}</label>
                <input className="module-input" value={form.country} onChange={e => set('country', e.target.value)} placeholder={t('hospitalNetworks.mf.countryPh')} />
              </div>
            </div>
            <div className="module-form-row">
              <div className="module-form-group">
                <label className="module-label">{t('hospitalNetworks.mf.hqCity')}</label>
                <input className="module-input" value={form.headquartersCity} onChange={e => set('headquartersCity', e.target.value)} />
              </div>
              <div className="module-form-group">
                <label className="module-label">{t('hospitalNetworks.mf.hqState')}</label>
                <input className="module-input" value={form.headquartersState} onChange={e => set('headquartersState', e.target.value)} />
              </div>
            </div>
            <div className="module-form-row">
              <FormField form={checks} name="contactEmail" groupClass="module-form-group" labelClassName="module-label" label={t('networkSettings.contactEmail')}>
                {p => <input {...p} className="module-input" type="email" inputMode="email" value={form.contactEmail} onChange={e => set('contactEmail', e.target.value)} />}
              </FormField>
              <FormField form={checks} name="contactPhone" groupClass="module-form-group" labelClassName="module-label" label={t('networkSettings.contactPhone')}>
                {p => <input {...p} className="module-input" type="tel" inputMode="tel" value={form.contactPhone} onChange={e => set('contactPhone', e.target.value)} />}
              </FormField>
            </div>
            <div className="module-form-group">
              <label className="module-label">{t('networkSettings.website')}</label>
              <input className="module-input" value={form.website} onChange={e => set('website', e.target.value)} placeholder="https://" />
            </div>
            <div className="hn-section-title">{t('hospitalNetworks.mf.dataProtection')}</div>
            <div className="module-form-row">
              <div className="module-form-group">
                <label className="module-label">{t('hospitalNetworks.mf.dpoName')}</label>
                <input className="module-input" value={form.dpoName} onChange={e => set('dpoName', e.target.value)} placeholder={t('hospitalNetworks.mf.dpoNamePh')} />
              </div>
              <FormField form={checks} name="dpoEmail" groupClass="module-form-group" labelClassName="module-label" label={t('hospitalNetworks.mf.dpoEmail')}>
                {p => <input {...p} className="module-input" type="email" inputMode="email" value={form.dpoEmail} onChange={e => set('dpoEmail', e.target.value)} />}
              </FormField>
            </div>
            <div className="module-form-group">
              <label className="module-label">{t('hospitalNetworks.mf.dataResidency')}</label>
              <input className="module-input" value={form.dataResidencyRegion} onChange={e => set('dataResidencyRegion', e.target.value)} placeholder={t('hospitalNetworks.mf.dataResidencyPh')} />
            </div>
            <FormErrorSummary form={checks} />
            <div className="hn-modal-actions">
              <button type="button" className="module-btn" onClick={onClose}>{t('common.cancel')}</button>
              <button type="submit" className="module-btn primary" disabled={saving} {...viewOnlyLock()}>
                {saving ? t('common.saving') : (editing ? t('common.update') : t('common.create'))}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}

export default NetworkModal
