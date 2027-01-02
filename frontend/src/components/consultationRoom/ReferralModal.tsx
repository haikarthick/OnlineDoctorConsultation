import React from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import { useFormErrors, FormField, FormErrorSummary, required, chosen, minLength, type FormSchema } from '../../forms'

export interface ReferralFormState {
  networkId: string
  fromHospitalId: string
  toHospitalId: string
  reason: string
  priority: string
  clinicalNotes: string
}

interface ReferralModalProps {
  referralForm: ReferralFormState
  onChangeForm: (updater: (f: ReferralFormState) => ReferralFormState) => void
  networksList: any[]
  networkHospitals: any[]
  referralError: string
  referralSubmitting: boolean
  onClose: () => void
  onSubmit: (e: React.FormEvent) => void
}

const ReferralModal: React.FC<ReferralModalProps> = ({
  referralForm, onChangeForm, networksList, networkHospitals, referralError, referralSubmitting,
  onClose, onSubmit
}) => {
  const { t } = useTranslation()
  const schema: FormSchema = {
    networkId: { label: t('networkReferrals.modal.network'), rules: [chosen(t('networkReferrals.modal.network'))] },
    fromHospitalId: { label: t('networkReferrals.fromHospital'), id: 'referral-from', rules: [chosen(t('networkReferrals.fromHospital'))] },
    toHospitalId: { label: t('networkReferrals.modal.receivingHospital'), rules: [chosen(t('networkReferrals.modal.receivingHospital'))] },
    reason: { label: t('networkReferrals.modal.reason'), rules: [required(t('networkReferrals.modal.reason')), minLength(t('networkReferrals.modal.reason'), 5)] },
  }
  const form = useFormErrors(schema, referralForm as unknown as Record<string, unknown>)
  const submit = (e: React.FormEvent) => { e.preventDefault(); if (form.validate()) onSubmit(e) }

  return (
    <div className="si-5044997e" onClick={onClose}>
      <div className="si-e6c98afe" onClick={e => e.stopPropagation()}>
        <div className="si-101fd1d0">
          <h3 className="si-44087c4b">🔄 {t('networkReferrals.createTitle')}</h3>
          <button onClick={onClose} className="si-30be827b" aria-label={t('common.close')}>✕</button>
        </div>
        {referralError && <div className="si-80ee1308">{referralError}</div>}
        <form onSubmit={submit} noValidate>
          <FormField form={form} name="networkId" groupClass="si-bab8e8bc" labelClassName="si-0402f865" label={t('networkReferrals.modal.network')} required>
            {p => (
            <select {...p} className="si-c8d05a40"
              value={referralForm.networkId} onChange={e => onChangeForm(f => ({ ...f, networkId: e.target.value, fromHospitalId: '', toHospitalId: '' }))}>
              <option value="">{t('networkReferrals.modal.selectNetwork')}</option>
              {networksList.map((n: any) => <option key={n.id} value={n.id}>{n.name}</option>)}
            </select>
            )}
          </FormField>
          <FormField form={form} name="fromHospitalId" groupClass="si-bab8e8bc" labelClassName="si-0402f865" label={t('networkReferrals.fromHospital')} required>
            {p => (
            <select {...p} className="si-c8d05a40" disabled={!referralForm.networkId}
              value={referralForm.fromHospitalId} onChange={e => onChangeForm(f => ({ ...f, fromHospitalId: e.target.value, toHospitalId: f.toHospitalId === e.target.value ? '' : f.toHospitalId }))}>
              <option value="">{t('networkReferrals.selectHospital')}</option>
              {networkHospitals.map((h: any) => <option key={h.id} value={h.id}>{h.name}</option>)}
            </select>
            )}
          </FormField>
          <FormField form={form} name="toHospitalId" groupClass="si-bab8e8bc" labelClassName="si-0402f865" required
            label={<>{t('networkReferrals.modal.receivingHospital')}{!referralForm.networkId && <span className="si-18d8dcb2">⚠️ {t('networkReferrals.modal.selectNetworkFirst')}</span>}</>}>
            {p => (
            <select {...p} className="si-c8d05a40"
              disabled={!referralForm.networkId}
              value={referralForm.toHospitalId} onChange={e => onChangeForm(f => ({ ...f, toHospitalId: e.target.value }))}>
              <option value="">{t('networkReferrals.selectHospital')}</option>
              {networkHospitals.filter((h: any) => h.id !== referralForm.fromHospitalId).map((h: any) => <option key={h.id} value={h.id}>{h.name}</option>)}
            </select>
            )}
          </FormField>
          <FormField form={form} name="reason" groupClass="si-bab8e8bc" labelClassName="si-0402f865" label={t('networkReferrals.modal.reason')} required>
            {p => <textarea {...p} className="si-d41674e2"
              rows={3} placeholder={t('networkReferrals.reasonPlaceholder')}
              value={referralForm.reason} onChange={e => onChangeForm(f => ({ ...f, reason: e.target.value }))} />}
          </FormField>
          <div className="si-bab8e8bc">
            <label className="si-0402f865">{t('networkReferrals.priority')}</label>
            <select className="si-c8d05a40"
              value={referralForm.priority} onChange={e => onChangeForm(f => ({ ...f, priority: e.target.value }))}>
              <option value="low">{t('networkReferrals.priority_levels.low')}</option>
              <option value="normal">{t('networkReferrals.priority_levels.normal')}</option>
              <option value="high">{t('networkReferrals.priority_levels.high')}</option>
              <option value="emergency">{t('networkReferrals.priority_levels.emergency')}</option>
            </select>
          </div>
          <div className="si-7e63ec4f">
            <label className="si-0402f865">{t('networkReferrals.clinicalNotes')}</label>
            <textarea className="si-d41674e2"
              rows={4} placeholder={t('networkReferrals.clinicalNotesPlaceholder')}
              value={referralForm.clinicalNotes} onChange={e => onChangeForm(f => ({ ...f, clinicalNotes: e.target.value }))} />
          </div>
          <p className="si-7dc8bae5">{t('networkReferrals.modal.requiredNote')}</p>
          <FormErrorSummary form={form} />
          <div className="si-b1214800">
            <button type="button" onClick={onClose} className="si-bf48a746">{t('common.cancel')}</button>
            <button type="submit" disabled={referralSubmitting} className="cr-referral-submit-btn" {...viewOnlyLock()}>
              {referralSubmitting ? `⏳ ${t('networkReferrals.sending')}` : `🔄 ${t('networkReferrals.send')}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default ReferralModal
