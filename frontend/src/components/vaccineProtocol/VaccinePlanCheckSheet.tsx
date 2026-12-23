import React, { useState } from 'react'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { businessToday } from '../../utils/businessDate'
import { BottomSheet } from '../mobile/BottomSheet'
import { useFormErrors, FormField, FormErrorSummary, required, minLength, type FormSchema } from '../../forms'

/**
 * Admin (English-only): record that a vet checked a vaccine plan's values (VPR-135). Kept as a history; nothing changes for families or
 * vets because of it. The server refuses a check without the vet's name and registration, or with a day in the future.
 */
export interface PlanCheck { protocolId: string; vetName: string; registration: string; checkedOn: string; note?: string; changedSince: boolean; checks: number }

const VaccinePlanCheckSheet: React.FC<{ plan: { id: string; name: string } | null; onClose: () => void; onSaved: (name: string) => void }> = ({ plan, onClose, onSaved }) => {
  const [f, setF] = useState({ vetName: '', registration: '', checkedOn: businessToday(), note: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const schema: FormSchema = {
    vetName: { label: "Checking vet's name", rules: [required("Checking vet's name"), minLength("Checking vet's name", 3)] },
    registration: { label: 'Registration number', rules: [required('Registration number'), minLength('Registration number', 3)] },
    checkedOn: { label: 'Day of the check', rules: [required('Day of the check')] },
  }
  const form = useFormErrors(schema, f)
  const put = (k: keyof typeof f, v: string) => setF(x => ({ ...x, [k]: v }))

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!plan || busy || !form.validate()) return
    setBusy(true); setError('')
    try {
      await apiService.adminRecordVaccinePlanCheck(plan.id, { vetName: f.vetName.trim(), registration: f.registration.trim(), checkedOn: f.checkedOn, note: f.note.trim() })
      setF({ vetName: '', registration: '', checkedOn: businessToday(), note: '' })
      onSaved(plan.name)
    } catch (err) { setError(userMessage(err, undefined, 'The check could not be saved. Nothing was changed. Try again.')) } finally { setBusy(false) }
  }

  return (
    <BottomSheet open={!!plan} title={plan ? `A vet's check: ${plan.name}` : ''} onClose={() => { if (!busy) onClose() }}>
      <form className="record-sheet" onSubmit={save} noValidate>
        <p>Write down which vet checked this plan&apos;s doses, ages and intervals. The plan&apos;s values are a vet&apos;s call; this records that one looked.</p>
        <FormField form={form} name="vetName" groupClass="record-sheet-field" label="Checking vet's name" required>
          {p => <input {...p} maxLength={150} value={f.vetName} onChange={e => put('vetName', e.target.value)} />}
        </FormField>
        <FormField form={form} name="registration" groupClass="record-sheet-field" label="Registration number (council and number)" required>
          {p => <input {...p} maxLength={80} value={f.registration} onChange={e => put('registration', e.target.value)} />}
        </FormField>
        <FormField form={form} name="checkedOn" groupClass="record-sheet-field" label="Day of the check" required>
          {p => <input {...p} type="date" max={businessToday()} value={f.checkedOn} onChange={e => put('checkedOn', e.target.value)} />}
        </FormField>
        <div className="record-sheet-field"><label htmlFor="vpc-note">Note (optional, e.g. what was changed on the vet&apos;s advice)</label>
          <textarea id="vpc-note" rows={2} maxLength={1000} value={f.note} onChange={e => put('note', e.target.value)} /></div>
        <FormErrorSummary form={form} />
        {error && <div className="record-sheet-error" role="alert">{error}</div>}
        <div className="record-sheet-buttons">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving...' : 'Save the check'}</button>
        </div>
      </form>
    </BottomSheet>
  )
}

export default VaccinePlanCheckSheet
