import React, { useState, useEffect } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, email, mobile, type FormSchema } from '../../forms'
import client from '../../services/api/client'

import { userMessage } from '../../utils/userMessage'
interface Pharmacy {
  id: string
  pharmacy_name: string
  network_id: string
  hospital_id: string
  is_primary_pharmacy: boolean
  phone?: string
  email?: string
  address?: string
  license_number?: string
  is_accepting_requests?: boolean
}

interface Props {
  pharmacy: Pharmacy
  networkId?: string
  onRefresh?: () => void
}

export default function PharmacySettings({ pharmacy, onRefresh }: Props) {
  const { t } = useTranslation()
  const [form, setForm] = useState({
    pharmacy_name: pharmacy.pharmacy_name || '',
    phone: '',
    email: '',
    address: '',
    license_number: '',
    is_accepting_requests: true,
    is_primary_pharmacy: pharmacy.is_primary_pharmacy || false,
  })
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  // what this person may change: the network admin everything, the pharmacist the day-to-day details (server decides)
  const [canManage, setCanManage] = useState(false)
  const [canEdit, setCanEdit] = useState(false)
  const schema: FormSchema = {
    pharmacy_name: { label: t('pharmacy.settings.nameLabel'), rules: [required(t('pharmacy.settings.nameLabel'))] },
    phone: { label: t('pharmacy.settings.phone'), rules: [mobile] },
    email: { label: t('pharmacy.settings.email'), rules: [email] },
  }
  const checks = useFormErrors(schema, form)

  // Load full pharmacy data to pre-populate all fields
  useEffect(() => {
    client.get(`/pharmacies/${pharmacy.id}`)
      .then(res => {
        const data = res.data || {}
        setCanManage(data.can_manage === true)
        setCanEdit(data.can_edit === true)
        setForm({
          pharmacy_name: data.pharmacy_name || pharmacy.pharmacy_name || '',
          phone: data.phone || '',
          email: data.email || '',
          address: data.address || '',
          license_number: data.license_number || '',
          is_accepting_requests: data.is_accepting_requests !== false,
          is_primary_pharmacy: data.is_primary_pharmacy || false,
        })
      })
      .catch(() => { /* use defaults if load fails */ })
      .finally(() => setLoading(false))
  }, [pharmacy.id])

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!checks.validate()) return
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      await client.patch(`/pharmacies/${pharmacy.id}`, form)
      setSuccess(t('pharmacy.settings.saved'))
      onRefresh?.()
    } catch (err: any) {
      setError(userMessage(err, 'common.error'))
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="pharmacy-card">
        <div className="pharmacy-card-header"><h3>⚙️ {t('pharmacy.settings.title')}</h3></div>
        <p className="si-43f86130">{t('common.loading')}</p>
      </div>
    )
  }

  return (
    <div className="pharmacy-card">
      <div className="pharmacy-card-header">
        <h3>⚙️ {t('pharmacy.settings.title')}</h3>
      </div>
      {error && <div className="pharm-error">⚠️ {error} <button type="button" onClick={() => setError('')} className="si-540cb98a">✕</button></div>}
      {success && <div className="si-b4b2a275">✅ {success}</div>}
      {!canEdit && !loading && <p id="pharmacy-settings-lock" className="alert alert-info">{t('pharmacy.settings.editOnly')}</p>}
      {canEdit && !canManage && <p id="pharmacy-settings-lock" className="alert alert-info">{t('pharmacy.settings.manageOnly')}</p>}
      <form onSubmit={handleSave} noValidate className="si-fd3355c4">
      <fieldset disabled={!canEdit} className="si-fieldset-plain">
        <RequiredLegend />
        <FormField form={checks} name="pharmacy_name" groupClass="pharm-form-group" label={t('pharmacy.settings.nameLabel')} required>
          {p => <input {...p} value={form.pharmacy_name} onChange={e => setForm(f => ({ ...f, pharmacy_name: e.target.value }))} />}
        </FormField>
        <div className="pharm-form-row">
          <FormField form={checks} name="phone" groupClass="pharm-form-group" label={t('pharmacy.settings.phone')}>
            {p => <input {...p} type="tel" inputMode="tel" autoComplete="tel" value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} placeholder="+91 XXXXX XXXXX" />}
          </FormField>
          <FormField form={checks} name="email" groupClass="pharm-form-group" label={t('pharmacy.settings.email')}>
            {p => <input {...p} type="email" inputMode="email" autoComplete="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} placeholder="pharmacy@example.com" />}
          </FormField>
        </div>
        <div className="pharm-form-group">
          <label>{t('pharmacy.settings.address')}</label>
          <textarea rows={2} value={form.address} onChange={e => setForm(f => ({ ...f, address: e.target.value }))} placeholder={t('pharmacy.settings.addressPlaceholder')} />
        </div>
        <div className="pharm-form-group">
          <label>{t('pharmacy.settings.licenseNumber')}</label>
          <input value={form.license_number} onChange={e => setForm(f => ({ ...f, license_number: e.target.value }))} placeholder={t('pharmacy.ui.eg', { x: 'PH/2024/001234' })} disabled={!canManage} aria-describedby={!canManage ? 'pharmacy-settings-lock' : undefined} />
        </div>
        <div className="si-f7d0e944">
          <label className="si-5b02de19">
            <input type="checkbox" checked={form.is_accepting_requests} onChange={e => setForm(f => ({ ...f, is_accepting_requests: e.target.checked }))} className="si-7f2e0347" />
            <span>
              <strong>{t('pharmacy.settings.acceptingRequests')}</strong>
              <small className="si-1a0c0bfa">{t('pharmacy.settings.acceptingRequestsNote')}</small>
            </span>
          </label>
          <label className="si-5b02de19">
            <input type="checkbox" checked={form.is_primary_pharmacy} onChange={e => setForm(f => ({ ...f, is_primary_pharmacy: e.target.checked }))} className="si-7f2e0347" disabled={!canManage} aria-describedby={!canManage ? 'pharmacy-settings-lock' : undefined} />
            <span>
              <strong>{t('pharmacy.settings.primaryPharmacy')}</strong>
              <small className="si-1a0c0bfa">{t('pharmacy.settings.primaryPharmacyNote')}</small>
            </span>
          </label>
        </div>
        </fieldset>
        <FormErrorSummary form={checks} />
        {canEdit && (
          <div className="si-6ef8ed8f">
            <button type="submit" className="module-btn primary" disabled={saving} {...viewOnlyLock()}>
              {saving ? `⏳ ${t('common.saving')}` : t('common.saveChanges')}
            </button>
          </div>
        )}
      </form>
    </div>
  )
}
