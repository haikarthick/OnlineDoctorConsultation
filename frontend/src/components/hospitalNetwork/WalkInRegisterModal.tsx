import React from 'react'
import type { TFunction } from 'i18next'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, chosen, email, mobile, type FormSchema } from '../../forms'
import { NetworkHospital } from './hospitalNetworksShared'

export interface WalkInRegisterFormState {
  patientName: string; patientPhone: string; patientEmail: string
  animalName: string; animalSpecies: string; animalBreed: string
  reasonForVisit: string; hospitalId: string; consentCollected: boolean
}

export interface WalkInRegisterModalProps {
  walkInForm: WalkInRegisterFormState
  setWalkInForm: React.Dispatch<React.SetStateAction<WalkInRegisterFormState>>
  walkInLoading: boolean
  walkInSuccess: string
  networkHospitals: NetworkHospital[]
  onClose: () => void
  onSubmit: (e: React.FormEvent) => void
  t: TFunction
}

const WalkInRegisterModal: React.FC<WalkInRegisterModalProps> = ({
  walkInForm, setWalkInForm, walkInLoading, walkInSuccess, networkHospitals, onClose, onSubmit, t,
}) => {
  const L = {
    name: t('hospitalNetworks.patients.invitePatientName', 'Patient Name'),
    phone: t('hospitalNetworks.patients.invitePhone', 'Phone'),
    email: t('hospitalNetworks.patients.inviteEmail', 'Email'),
    animal: t('hospitalNetworks.patients.inviteAnimalName', 'Animal Name'),
    species: t('hospitalNetworks.patients.inviteSpecies', 'Species'),
    hospital: t('hospitalNetworks.detail.hospital', 'Hospital'),
  }
  const schema: FormSchema = {
    patientName: { label: L.name, rules: [required(L.name)] },
    patientPhone: { label: L.phone, rules: [mobile] },
    patientEmail: { label: L.email, rules: [email] },
    animalName: { label: L.animal, rules: [required(L.animal)] },
    animalSpecies: { label: L.species, rules: [chosen(L.species)] },
    hospitalId: { label: L.hospital, rules: [chosen(L.hospital)] },
  }
  const form = useFormErrors(schema, walkInForm as unknown as Record<string, unknown>)
  const submit = (e: React.FormEvent) => { e.preventDefault(); if (form.validate()) onSubmit(e) }
  return (
    <div className="hn-modal-overlay" onClick={onClose}>
      <div className="hn-modal hn-modal-sm" onClick={e => e.stopPropagation()}>
        <div className="hn-modal-header">
          <h2>🏥 {t('hospitalNetworks.patients.registerWalkInTitle', 'Register Walk-In Patient')}</h2>
          <button type="button" className="hn-modal-close" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="hn-modal-body">
          {walkInSuccess ? (
            <div className="module-alert success">✅ {t('hospitalNetworks.patients.walkInSuccess', 'Patient registered!')} ID: {walkInSuccess}</div>
          ) : (
            <form onSubmit={submit} noValidate>
              <RequiredLegend />
              <p className="module-form-helper si-676930d7">
                {t('hospitalNetworks.patients.walkInHelperText', 'Register a walk-in patient for immediate treatment. No invite or account needed. Patient can be given online access later.')}
              </p>
              <FormField form={form} name="patientName" groupClass="module-form-group" labelClassName="module-label" label={L.name} required>
                {p => <input {...p} className="module-input" value={walkInForm.patientName} onChange={e => setWalkInForm(f => ({ ...f, patientName: e.target.value }))} />}
              </FormField>
              <div className="module-form-row">
                <FormField form={form} name="patientPhone" groupClass="module-form-group" labelClassName="module-label" label={L.phone}>
                  {p => <input {...p} className="module-input" type="tel" inputMode="tel" autoComplete="off" value={walkInForm.patientPhone} onChange={e => setWalkInForm(f => ({ ...f, patientPhone: e.target.value }))} />}
                </FormField>
                <FormField form={form} name="patientEmail" groupClass="module-form-group" labelClassName="module-label" label={L.email} optional>
                  {p => <input {...p} className="module-input" type="email" inputMode="email" autoComplete="off" value={walkInForm.patientEmail} onChange={e => setWalkInForm(f => ({ ...f, patientEmail: e.target.value }))} />}
                </FormField>
              </div>
              <div className="module-form-row">
                <FormField form={form} name="animalName" groupClass="module-form-group" labelClassName="module-label" label={L.animal} required>
                  {p => <input {...p} className="module-input" value={walkInForm.animalName} onChange={e => setWalkInForm(f => ({ ...f, animalName: e.target.value }))} />}
                </FormField>
                <FormField form={form} name="animalSpecies" groupClass="module-form-group" labelClassName="module-label" label={L.species} required>
                  {p => (
                  <select {...p} className="module-input" value={walkInForm.animalSpecies} onChange={e => setWalkInForm(f => ({ ...f, animalSpecies: e.target.value }))}>
                    <option value="">{t('common.select', '- Select -')}</option>
                    <option value="dog">Dog</option><option value="cat">Cat</option>
                    <option value="cattle">Cattle</option><option value="horse">Horse</option>
                    <option value="bird">Bird</option><option value="other">Other</option>
                  </select>
                  )}
                </FormField>
              </div>
              <div className="module-form-row">
                <div className="module-form-group">
                  <label className="module-label">{t('hospitalNetworks.patients.breed', 'Breed')} ({t('common.optional', 'optional')})</label>
                  <input className="module-input" value={walkInForm.animalBreed} onChange={e => setWalkInForm(f => ({ ...f, animalBreed: e.target.value }))} />
                </div>
                <FormField form={form} name="hospitalId" groupClass="module-form-group" labelClassName="module-label" label={L.hospital} required>
                  {p => (
                  <select {...p} className="module-input" value={walkInForm.hospitalId} onChange={e => setWalkInForm(f => ({ ...f, hospitalId: e.target.value }))}>
                    <option value="">{t('common.select', '- Select -')}</option>
                    {networkHospitals.map(h => <option key={h.id} value={h.id}>{h.name}</option>)}
                  </select>
                  )}
                </FormField>
              </div>
              <div className="module-form-group">
                <label className="module-label">{t('hospitalNetworks.patients.reasonForVisit', 'Reason for Visit')}</label>
                <textarea className="module-input si-3f7753b6" rows={2} value={walkInForm.reasonForVisit} onChange={e => setWalkInForm(f => ({ ...f, reasonForVisit: e.target.value }))} />
              </div>
              <div className="module-form-group si-66faea9d">
                <label className="si-901f8e47">
                  <input
                    type="checkbox"
                    checked={walkInForm.consentCollected}
                    onChange={e => setWalkInForm(f => ({ ...f, consentCollected: e.target.checked }))}
                    className="si-f9badade"
                  />
                  <span className="si-0c1df75e">
                    {t('hospitalNetworks.patients.consentCollected', 'Patient consent has been collected in person')}
                    <span className="si-3fb91c19">
                      ({t('hospitalNetworks.patients.consentCollectedHint', 'Check if owner signed consent form or gave verbal consent')})
                    </span>
                  </span>
                </label>
                {!walkInForm.consentCollected && (
                  <p className="si-513c70eb">
                    ⚠️ {t('hospitalNetworks.patients.consentPendingWarning', 'Without consent, the animal will be registered as "Pending Consent" and the owner must accept before full access is granted.')}
                  </p>
                )}
              </div>
              <FormErrorSummary form={form} />
              <div className="hn-modal-actions">
                <button type="button" className="module-btn" onClick={onClose}>{t('common.cancel', 'Cancel')}</button>
                <button type="submit" className="module-btn primary" disabled={walkInLoading}>
                  {walkInLoading ? '⏳ ' + t('common.saving', 'Saving...') : t('hospitalNetworks.patients.registerNow', 'Register & Start Treatment')}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}

export default WalkInRegisterModal
