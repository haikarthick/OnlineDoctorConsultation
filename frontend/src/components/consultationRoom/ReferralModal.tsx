import React from 'react'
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
    networkId: { label: 'Network', rules: [chosen('Network')] },
    fromHospitalId: { label: t('networkReferrals.fromHospital'), id: 'referral-from', rules: [chosen(t('networkReferrals.fromHospital'))] },
    toHospitalId: { label: 'Receiving Hospital', rules: [chosen('Receiving Hospital')] },
    reason: { label: 'Reason', rules: [required('Reason'), minLength('Reason', 5)] },
  }
  const form = useFormErrors(schema, referralForm as unknown as Record<string, unknown>)
  const submit = (e: React.FormEvent) => { e.preventDefault(); if (form.validate()) onSubmit(e) }

  return (
    <div className="si-5044997e" onClick={onClose}>
      <div className="si-e6c98afe" onClick={e => e.stopPropagation()}>
        <div className="si-101fd1d0">
          <h3 className="si-44087c4b">🔄 Refer Patient to Network Hospital</h3>
          <button onClick={onClose} className="si-30be827b">✕</button>
        </div>
        {referralError && <div className="si-80ee1308">{referralError}</div>}
        <form onSubmit={submit} noValidate>
          <FormField form={form} name="networkId" groupClass="si-bab8e8bc" labelClassName="si-0402f865" label="Network" required>
            {p => (
            <select {...p} className="si-c8d05a40"
              value={referralForm.networkId} onChange={e => onChangeForm(f => ({ ...f, networkId: e.target.value, fromHospitalId: '', toHospitalId: '' }))}>
              <option value="">- Select Network -</option>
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
            label={<>Receiving Hospital{!referralForm.networkId && <span className="si-18d8dcb2">⚠️ Select a network first</span>}</>}>
            {p => (
            <select {...p} className="si-c8d05a40"
              disabled={!referralForm.networkId}
              value={referralForm.toHospitalId} onChange={e => onChangeForm(f => ({ ...f, toHospitalId: e.target.value }))}>
              <option value="">- Select Hospital -</option>
              {networkHospitals.filter((h: any) => h.id !== referralForm.fromHospitalId).map((h: any) => <option key={h.id} value={h.id}>{h.name}</option>)}
            </select>
            )}
          </FormField>
          <FormField form={form} name="reason" groupClass="si-bab8e8bc" labelClassName="si-0402f865" label="Reason" required>
            {p => <textarea {...p} className="si-d41674e2"
              rows={3} placeholder="Reason for referral..."
              value={referralForm.reason} onChange={e => onChangeForm(f => ({ ...f, reason: e.target.value }))} />}
          </FormField>
          <div className="si-bab8e8bc">
            <label className="si-0402f865">Priority</label>
            <select className="si-c8d05a40"
              value={referralForm.priority} onChange={e => onChangeForm(f => ({ ...f, priority: e.target.value }))}>
              <option value="low">Low</option>
              <option value="normal">Normal</option>
              <option value="high">High</option>
              <option value="emergency">Emergency</option>
            </select>
          </div>
          <div className="si-7e63ec4f">
            <label className="si-0402f865">Clinical Notes (optional)</label>
            <textarea className="si-d41674e2"
              rows={4} placeholder="Include relevant history, diagnosis, what you need from the receiving hospital..."
              value={referralForm.clinicalNotes} onChange={e => onChangeForm(f => ({ ...f, clinicalNotes: e.target.value }))} />
          </div>
          <p className="si-7dc8bae5">* Required field</p>
          <FormErrorSummary form={form} />
          <div className="si-b1214800">
            <button type="button" onClick={onClose} className="si-bf48a746">Cancel</button>
            <button type="submit" disabled={referralSubmitting} className="cr-referral-submit-btn">
              {referralSubmitting ? '⏳ Sending...' : '🔄 Send Referral'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default ReferralModal
