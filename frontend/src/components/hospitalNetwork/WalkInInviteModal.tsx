import React from 'react'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, email, mobile, type FormSchema } from '../../forms'
import { WalkInInviteForm } from './hospitalNetworksShared'

export interface WalkInInviteModalProps {
  inviteForm: WalkInInviteForm
  setInviteForm: React.Dispatch<React.SetStateAction<WalkInInviteForm>>
  inviteLoading: boolean
  inviteSuccess: boolean
  /** The link the patient can open; shown after the invitation is created. */
  inviteUrl?: string
  onClose: () => void
  onSubmit: (e: React.FormEvent) => void
  t: (key: string) => string
}

const WalkInInviteModal: React.FC<WalkInInviteModalProps> = ({
  inviteForm, setInviteForm, inviteLoading, inviteSuccess, inviteUrl, onClose, onSubmit, t,
}) => {
  const [copied, setCopied] = React.useState(false)
  const schema: FormSchema = {
    patientName: { label: t('hospitalNetworks.patients.invitePatientName'), rules: [required(t('hospitalNetworks.patients.invitePatientName'))] },
    patientEmail: { label: t('hospitalNetworks.patients.inviteEmail'), rules: [required(t('hospitalNetworks.patients.inviteEmail')), email] },
    patientPhone: { label: t('hospitalNetworks.patients.invitePhone'), rules: [mobile] },
  }
  const form = useFormErrors(schema, inviteForm as unknown as Record<string, unknown>)
  const submit = (e: React.FormEvent) => { e.preventDefault(); if (form.validate()) onSubmit(e) }
  const copy = () => {
    if (!inviteUrl) return
    navigator.clipboard?.writeText(inviteUrl).then(() => setCopied(true)).catch(() => setCopied(false))
  }
  return (
    <div className="hn-modal-overlay" onClick={onClose}>
      <div className="hn-modal hn-modal-sm" onClick={e => e.stopPropagation()}>
        <div className="hn-modal-header">
          <h2>{t('hospitalNetworks.patients.inviteTitle')}</h2>
          <button type="button" className="hn-modal-close" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="hn-modal-body">
          {inviteSuccess ? (
            <>
              <div className="module-alert success">{t('hospitalNetworks.patients.inviteSuccess')}</div>
              {inviteUrl && (
                <div className="module-form-group">
                  <label className="module-label">{t('walkInInvite.shareLink')}</label>
                  <input className="module-input" readOnly value={inviteUrl} onFocus={e => e.currentTarget.select()} />
                  <button type="button" className="module-btn" onClick={copy}>{copied ? t('walkInInvite.copied') : t('walkInInvite.copy')}</button>
                  <p className="hn-hint">{t('walkInInvite.shareHint')}</p>
                </div>
              )}
            </>
          ) : (
            <form onSubmit={submit} noValidate>
              <RequiredLegend />
              <FormField form={form} name="patientName" groupClass="module-form-group" labelClassName="module-label" label={t('hospitalNetworks.patients.invitePatientName')} required>
                {p => <input {...p} className="module-input" value={inviteForm.patientName} onChange={e => setInviteForm(f => ({ ...f, patientName: e.target.value }))} />}
              </FormField>
              <FormField form={form} name="patientEmail" groupClass="module-form-group" labelClassName="module-label" label={t('hospitalNetworks.patients.inviteEmail')} required>
                {p => <input {...p} className="module-input" type="email" inputMode="email" autoComplete="email" value={inviteForm.patientEmail} onChange={e => setInviteForm(f => ({ ...f, patientEmail: e.target.value }))} />}
              </FormField>
              <FormField form={form} name="patientPhone" groupClass="module-form-group" labelClassName="module-label" label={t('hospitalNetworks.patients.invitePhone')}>
                {p => <input {...p} className="module-input" type="tel" inputMode="tel" autoComplete="tel" value={inviteForm.patientPhone} onChange={e => setInviteForm(f => ({ ...f, patientPhone: e.target.value }))} />}
              </FormField>
              <div className="module-form-row">
                <div className="module-form-group">
                  <label className="module-label">{t('hospitalNetworks.patients.inviteAnimalName')}</label>
                  <input className="module-input" value={inviteForm.animalName} onChange={e => setInviteForm(f => ({ ...f, animalName: e.target.value }))} />
                </div>
                <div className="module-form-group">
                  <label className="module-label">{t('hospitalNetworks.patients.inviteSpecies')}</label>
                  <select className="module-input" value={inviteForm.animalSpecies} onChange={e => setInviteForm(f => ({ ...f, animalSpecies: e.target.value }))}>
                    <option value="">-</option>
                    <option value="dog">Dog</option>
                    <option value="cat">Cat</option>
                    <option value="cattle">Cattle</option>
                    <option value="horse">Horse</option>
                    <option value="bird">Bird</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              </div>
              <div className="module-form-group">
                <label className="module-label">{t('hospitalNetworks.patients.inviteMessage')}</label>
                <textarea className="module-input si-3f7753b6" rows={3} value={inviteForm.message} onChange={e => setInviteForm(f => ({ ...f, message: e.target.value }))} />
              </div>
              <FormErrorSummary form={form} />
              <div className="hn-modal-actions">
                <button type="button" className="module-btn" onClick={onClose}>{t('common.cancel')}</button>
                <button type="submit" className="module-btn primary" disabled={inviteLoading}>
                  {inviteLoading ? t('common.saving') : t('hospitalNetworks.patients.inviteSend')}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}

export default WalkInInviteModal
