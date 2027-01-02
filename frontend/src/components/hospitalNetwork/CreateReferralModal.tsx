import React, { useEffect, useState } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import type { TFunction } from 'i18next'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, chosen, minLength, requiredMsg, type FormSchema } from '../../forms'
import NetworkPatientPicker, { type NetworkPatient } from './NetworkPatientPicker'

export interface ReferralFormState {
  networkId: string; fromHospitalId: string; toHospitalId: string; toVetId: string
  animalId: string; reason: string; priority: string; clinicalNotes: string
}

export interface CreateReferralModalProps {
  networkId: string
  referralForm: ReferralFormState
  setReferralForm: React.Dispatch<React.SetStateAction<ReferralFormState>>
  referralNetworkHospitals: any[]
  referralError: string
  referralSubmitting: boolean
  onClose: () => void
  onSubmit: (e: React.FormEvent) => void
  t: TFunction
}

const PRIORITY_LEVELS = ['low', 'normal', 'high', 'emergency'] as const

const CreateReferralModal: React.FC<CreateReferralModalProps> = ({
  networkId, referralForm, setReferralForm, referralNetworkHospitals, referralError,
  referralSubmitting, onClose, onSubmit, t,
}) => {
  const [patient, setPatient] = useState<NetworkPatient | null>(null)
  // The form outlives this window: never send a patient chosen last time that the person can no longer see.
  useEffect(() => { setReferralForm(f => ({ ...f, animalId: '', fromHospitalId: '' })) }, [setReferralForm])
  const schema: FormSchema = {
    animalId: { label: t('hospitalNetworks.transfers.patient'), rules: [requiredMsg('hospitalNetworks.transfers.errPatient')] },
    fromHospitalId: { label: t('networkReferrals.fromHospital'), id: 'create-referral-from', rules: [chosen(t('networkReferrals.fromHospital'))] },
    toHospitalId: { label: t('networkReferrals.toHospital'), rules: [chosen(t('networkReferrals.toHospital'))] },
    reason: { label: t('networkReferrals.reason'), rules: [required(t('networkReferrals.reason')), minLength(t('networkReferrals.reason'), 5)] },
  }
  const form = useFormErrors(schema, referralForm as unknown as Record<string, unknown>)
  const submit = (e: React.FormEvent) => { e.preventDefault(); if (form.validate()) onSubmit(e) }
  const pickPatient = (p: NetworkPatient | null) => {
    setPatient(p)
    // The hospital the patient is at is filled in for the person; they can change it.
    setReferralForm(f => ({ ...f, animalId: p?.animalId || '', fromHospitalId: p?.branchHospitalId || '' }))
  }
  return (
    <div className="si-2140be19" onClick={onClose}>
      <div className="si-b212c540" onClick={e => e.stopPropagation()}>
        <div className="si-fe2d5bfb">
          <h3 className="si-44087c4b">{t('networkReferrals.createTitle')}</h3>
          <button type="button" onClick={onClose} className="si-30be827b" aria-label={t('common.close')}>✕</button>
        </div>
        {referralError && <div className="module-alert error si-bab8e8bc">{referralError}</div>}
        <form onSubmit={submit} noValidate>
          <RequiredLegend />
          <FormField form={form} name="animalId" groupClass="module-form-group" labelClassName="module-label" label={t('hospitalNetworks.transfers.patient')} required>
            {p => <NetworkPatientPicker fieldProps={p} networkId={networkId} patient={patient} onPick={pickPatient} t={t} />}
          </FormField>
          <FormField form={form} name="fromHospitalId" groupClass="module-form-group" labelClassName="module-label" label={t('networkReferrals.fromHospital')} required>
            {p => (
            <select
              {...p}
              className="module-input"
              value={referralForm.fromHospitalId}
              onChange={e => setReferralForm(f => ({ ...f, fromHospitalId: e.target.value, toHospitalId: f.toHospitalId === e.target.value ? '' : f.toHospitalId }))}
            >
              <option value="">{t('networkReferrals.selectHospital')}</option>
              {referralNetworkHospitals.map((h: any) => (
                <option key={h.id} value={h.id}>{h.name}</option>
              ))}
            </select>
            )}
          </FormField>
          <FormField form={form} name="toHospitalId" groupClass="module-form-group" labelClassName="module-label" label={t('networkReferrals.toHospital')} required>
            {p => (
            <select
              {...p}
              className="module-input"
              value={referralForm.toHospitalId}
              onChange={e => setReferralForm(f => ({ ...f, toHospitalId: e.target.value }))}
            >
              <option value="">{t('networkReferrals.selectHospital')}</option>
              {referralNetworkHospitals.filter((h: any) => h.id !== referralForm.fromHospitalId).map((h: any) => (
                <option key={h.id} value={h.id}>{h.name}</option>
              ))}
            </select>
            )}
          </FormField>
          <FormField form={form} name="reason" groupClass="module-form-group" labelClassName="module-label" label={t('networkReferrals.reason')} required>
            {p => (
            <textarea
              {...p}
              className="module-input"
              rows={3}
              placeholder={t('networkReferrals.reasonPlaceholder')}
              value={referralForm.reason}
              onChange={e => setReferralForm(f => ({ ...f, reason: e.target.value }))}
            />
            )}
          </FormField>
          <div className="module-form-row">
            <div className="module-form-group">
              <label className="module-label">{t('networkReferrals.priority')}</label>
              <select
                className="module-input"
                value={referralForm.priority}
                onChange={e => setReferralForm(f => ({ ...f, priority: e.target.value }))}
              >
                {PRIORITY_LEVELS.map(p => (
                  <option key={p} value={p}>{t(`networkReferrals.priority_levels.${p}`, p)}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="module-form-group">
            <label className="module-label">{t('networkReferrals.clinicalNotes')}</label>
            <textarea
              className="module-input"
              rows={4}
              placeholder={t('networkReferrals.clinicalNotesPlaceholder')}
              value={referralForm.clinicalNotes}
              onChange={e => setReferralForm(f => ({ ...f, clinicalNotes: e.target.value }))}
            />
          </div>
          <FormErrorSummary form={form} />
          <div className="si-961e4c67">
            <button type="button" className="module-btn" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button type="submit" className="module-btn primary" disabled={referralSubmitting} {...viewOnlyLock()}>
              {referralSubmitting ? `⏳ ${t('networkReferrals.sending')}` : `🔄 ${t('networkReferrals.send')}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default CreateReferralModal
