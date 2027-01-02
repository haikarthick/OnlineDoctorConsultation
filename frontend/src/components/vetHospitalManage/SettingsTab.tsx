import React, { useState } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import type { TFunction } from 'i18next'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, email, mobile, type FormSchema } from '../../forms'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { compressImage } from '../../utils/imageCompress'
import '../clinicDesk/clinicDesk.css'
import type { VetHospital } from '../../types'
import { usePracticeTypes, practiceTypeLabel } from '../../hooks/usePracticeTypes'

interface Props {
  t: TFunction
  settingsForm: Partial<VetHospital>
  setSettingsForm: React.Dispatch<React.SetStateAction<Partial<VetHospital>>>
  onSubmit: (e: React.FormEvent) => void
}

const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/

const SettingsTab: React.FC<Props> = ({ t, settingsForm, setSettingsForm, onSubmit }) => {
  const schema: FormSchema = {
    name: { label: t('vetHospitals.form.hospitalName'), rules: [required(t('vetHospitals.form.hospitalName'))] },
    phone: { label: t('vetHospitals.form.phone'), rules: [mobile] },
    email: { label: t('vetHospitals.form.email'), rules: [email] },
    gstin: { label: t('clinicDesk.gstin'), rules: [v => (!v || GSTIN.test(v.trim()) ? null : { key: 'clinicDesk.gstinBad' })] },
  }
  const form = useFormErrors(schema, settingsForm as Record<string, unknown>)
  // the type decides what the practice needs (VPR-021): a practice with no fixed address is asked for none
  const types = usePracticeTypes()
  const current = types.find(x => x.key === settingsForm.hospitalType)
  const needsAddress = current?.needsAddress !== false
  const [logoBusy, setLogoBusy] = useState(false)
  const [logoError, setLogoError] = useState('')
  const pickLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setLogoBusy(true); setLogoError('')
    try {
      const res = await apiService.uploadImageFile(await compressImage(file), 'clinic-logos')
      const url = res.url || res.fileUrl
      if (url) setSettingsForm(f => ({ ...f, logoUrl: url })); else setLogoError(t('clinicDesk.logoFailed'))
    } catch (err) { setLogoError(userMessage(err, 'clinicDesk.logoFailed')) }
    finally { setLogoBusy(false) }
  }
  const submit = (e: React.FormEvent) => { e.preventDefault(); if (form.validate()) onSubmit(e) }
  return (
  <form onSubmit={submit} noValidate className="vh-form">
    <RequiredLegend />
    <h3 className="si-33c1a83e">{t('vetHospitalManage.settings.title')}</h3>
    <div className="form-row">
      <FormField form={form} name="name" label={t('vetHospitals.form.hospitalName')} required>
        {p => <input {...p} value={settingsForm.name || ''} onChange={e => setSettingsForm(f => ({ ...f, name: e.target.value }))} />}
      </FormField>
      <div className="form-group">
        <label>{t('common.type')}</label>
        <select value={settingsForm.hospitalType || 'clinic'} onChange={e => setSettingsForm(f => ({ ...f, hospitalType: e.target.value }))}>
          {types.filter(x => x.isActive || x.key === settingsForm.hospitalType).map(x => <option key={x.key} value={x.key}>{practiceTypeLabel(x.key, t, types)}</option>)}
        </select>
      </div>
    </div>
    <div className="form-group">
      <label>{t('vetHospitals.form.tagline')}</label>
      <input value={settingsForm.tagline || ''} onChange={e => setSettingsForm(f => ({ ...f, tagline: e.target.value }))} />
    </div>
    <div className="form-group">
      <label>{t('common.description')}</label>
      <textarea rows={3} value={settingsForm.description || ''} onChange={e => setSettingsForm(f => ({ ...f, description: e.target.value }))} />
    </div>
    <div className="form-row">
      <div className="form-group">
        <label>{t('vetHospitals.form.city')}</label>
        <input value={settingsForm.city || ''} onChange={e => setSettingsForm(f => ({ ...f, city: e.target.value }))} />
      </div>
      <div className="form-group">
        <label>{t('vetHospitals.form.state')}</label>
        <input value={settingsForm.state || ''} onChange={e => setSettingsForm(f => ({ ...f, state: e.target.value }))} />
      </div>
    </div>
    <div className="form-row">
      <FormField form={form} name="phone" label={t('vetHospitals.form.phone')}>
        {p => <input {...p} type="tel" inputMode="tel" autoComplete="tel" value={settingsForm.phone || ''} onChange={e => setSettingsForm(f => ({ ...f, phone: e.target.value }))} />}
      </FormField>
      <FormField form={form} name="email" label={t('vetHospitals.form.email')}>
        {p => <input {...p} type="email" inputMode="email" autoComplete="email" value={settingsForm.email || ''} onChange={e => setSettingsForm(f => ({ ...f, email: e.target.value }))} />}
      </FormField>
    </div>
    <div className="form-row">
      <div className="form-group">
        <label>{t('vetHospitals.form.website')}</label>
        <input value={settingsForm.website || ''} onChange={e => setSettingsForm(f => ({ ...f, website: e.target.value }))} />
      </div>
      {needsAddress ? (
        <div className="form-group">
          <label>{t('vetHospitalManage.settings.fullAddress')}</label>
          <input value={settingsForm.address || ''} onChange={e => setSettingsForm(f => ({ ...f, address: e.target.value }))} />
        </div>
      ) : <p className="cd-help">{t('practiceTypes.noAddressHint')}</p>}
    </div>
    {/* only the clinic's owner receives the GST number, so only the owner sees the field */}
    {settingsForm.gstin !== undefined && (
      <FormField form={form} name="gstin" label={t('clinicDesk.gstin')} hint={t('clinicDesk.gstinHint')}>
        {p => <input {...p} autoCapitalize="characters" maxLength={15} value={settingsForm.gstin || ''} onChange={e => setSettingsForm(f => ({ ...f, gstin: e.target.value.toUpperCase().replace(/\s/g, '') }))} />}
      </FormField>
    )}
    <div className="form-group">
      <label htmlFor="clinic-logo">{t('clinicDesk.logo')}</label>
      <div className="cd-logo-row">
        {settingsForm.logoUrl && <img src={settingsForm.logoUrl} alt={t('clinicDesk.logo')} className="cd-logo" />}
        <span className="cd-action cd-file">
          {logoBusy ? '⏳' : t('clinicDesk.logoChoose')}
          <input id="clinic-logo" type="file" accept="image/png,image/jpeg,image/webp" className="cd-file-input" disabled={logoBusy} onChange={pickLogo} />
        </span>
        {settingsForm.logoUrl && <button type="button" className="cd-more" onClick={() => setSettingsForm(f => ({ ...f, logoUrl: '' }))}>{t('clinicDesk.logoRemove')}</button>}
      </div>
      <p className="cd-help">{t('clinicDesk.logoHint')}</p>
      {logoError && <p className="cd-note is-error" role="alert">{logoError}</p>}
    </div>
    <div className="si-c8512b7d">
      <label className="vh-toggle si-5afcd5fa">
        <input type="checkbox" checked={!!settingsForm.hasEmergency} onChange={e => setSettingsForm(f => ({ ...f, hasEmergency: e.target.checked }))} />
        {t('vetHospitalManage.settings.hasEmergency')}
      </label>
      <label className="vh-toggle">
        <input type="checkbox" checked={!!settingsForm.is24Hours} onChange={e => setSettingsForm(f => ({ ...f, is24Hours: e.target.checked }))} />
        {t('vetHospitalManage.settings.open24h')}
      </label>
    </div>
    <FormErrorSummary form={form} />
    <div className="form-actions">
      <button type="submit" className="btn-primary" {...viewOnlyLock()}>{t('vetHospitalManage.settings.saveBtn')}</button>
    </div>
  </form>
  )
}

export default SettingsTab
