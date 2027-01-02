import React, { useState } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import type { TFunction } from 'i18next'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, requiredMsg, required, chosen, type FormSchema } from '../../forms'
import apiService from '../../services/api'
import NetworkPatientPicker, { type NetworkPatient } from './NetworkPatientPicker'
import { userMessage } from '../../utils/userMessage'

export interface StartTransferModalProps {
  networkId: string
  /** The network's hospitals (id + name). */
  hospitals: Array<{ id?: string; hospital_id?: string; hospitalId?: string; name?: string; hospitalName?: string }>
  onClose: () => void
  onStarted: () => void
  t: TFunction
}

const hid = (h: StartTransferModalProps['hospitals'][number]) => h.hospital_id || h.hospitalId || h.id || ''
const hname = (h: StartTransferModalProps['hospitals'][number]) => h.name || h.hospitalName || ''

/**
 * Start moving a patient from one hospital of the network to another: search the network's own patients, the hospital they are at
 * is filled in for you, choose where they go and say why. The server re-checks everything (the patient must be an active patient of
 * this network and at that hospital), and the owner is told when the move is completed.
 */
const StartTransferModal: React.FC<StartTransferModalProps> = ({ networkId, hospitals, onClose, onStarted, t }) => {
  const [patient, setPatient] = useState<NetworkPatient | null>(null)
  const [fromId, setFromId] = useState('')
  const [toId, setToId] = useState('')
  const [reason, setReason] = useState('')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const schema: FormSchema = {
    patient: { label: t('hospitalNetworks.transfers.patient'), rules: [requiredMsg('hospitalNetworks.transfers.errPatient')] },
    fromId: { label: t('hospitalNetworks.transfers.from'), rules: [chosen(t('hospitalNetworks.transfers.from'))] },
    toId: { label: t('hospitalNetworks.transfers.to'), rules: [chosen(t('hospitalNetworks.transfers.to'))] },
    reason: { label: t('hospitalNetworks.transfers.reason'), rules: [required(t('hospitalNetworks.transfers.reason'))] },
  }
  const form = useFormErrors(schema, { patient: patient?.animalId ?? '', fromId, toId, reason })

  const pick = (p: NetworkPatient | null) => { setPatient(p); setFromId(p?.branchHospitalId || '') }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.validate() || !patient) return
    setBusy(true); setError('')
    try {
      await apiService.createPatientTransfer(networkId, { fromHospitalId: fromId, toHospitalId: toId, animalId: patient.animalId, reason: reason.trim(), clinicalNotes: notes.trim() || undefined })
      onStarted()
    } catch (err) {
      setError(userMessage(err, 'hospitalNetworks.transfers.startFailed'))
    } finally { setBusy(false) }
  }

  return (
    <div className="hn-modal-overlay" onClick={onClose}>
      <div className="hn-modal hn-modal-sm" onClick={e => e.stopPropagation()}>
        <div className="hn-modal-header">
          <h2>{t('hospitalNetworks.transfers.startTitle')}</h2>
          <button type="button" className="hn-modal-close" onClick={onClose} aria-label={t('common.close')}>✕</button>
        </div>
        <form className="hn-modal-body" onSubmit={submit} noValidate>
          <RequiredLegend />
          <FormField form={form} name="patient" groupClass="module-form-group" labelClassName="module-label" label={t('hospitalNetworks.transfers.patient')} required>
            {p => <NetworkPatientPicker fieldProps={p} networkId={networkId} patient={patient} onPick={pick} t={t} />}
          </FormField>
          <FormField form={form} name="fromId" groupClass="module-form-group" labelClassName="module-label" label={t('hospitalNetworks.transfers.from')} required>
            {p => (
            <select {...p} className="module-input" value={fromId} onChange={e => setFromId(e.target.value)}>
              <option value="">{t('hospitalNetworks.transfers.choose')}</option>
              {hospitals.map(h => <option key={hid(h)} value={hid(h)}>{hname(h)}</option>)}
            </select>
            )}
          </FormField>
          <FormField form={form} name="toId" groupClass="module-form-group" labelClassName="module-label" label={t('hospitalNetworks.transfers.to')} required>
            {p => (
            <select {...p} className="module-input" value={toId} onChange={e => setToId(e.target.value)}>
              <option value="">{t('hospitalNetworks.transfers.choose')}</option>
              {hospitals.filter(h => hid(h) !== fromId).map(h => <option key={hid(h)} value={hid(h)}>{hname(h)}</option>)}
            </select>
            )}
          </FormField>
          <FormField form={form} name="reason" groupClass="module-form-group" labelClassName="module-label" label={t('hospitalNetworks.transfers.reason')} required>
            {p => <input {...p} className="module-input" value={reason} maxLength={300} onChange={e => setReason(e.target.value)} placeholder={t('hospitalNetworks.transfers.reasonPlaceholder')} />}
          </FormField>
          <div className="module-form-group">
            <label className="module-label">{t('hospitalNetworks.transfers.notes')}</label>
            <textarea className="module-input" rows={2} value={notes} onChange={e => setNotes(e.target.value)} />
          </div>
          <p className="hn-hint">{t('hospitalNetworks.transfers.ownerTold')}</p>
          <FormErrorSummary form={form} />
          {error && <div className="module-alert error" role="alert">{error}</div>}
          <div className="hn-modal-actions">
            <button type="button" className="module-btn" onClick={onClose}>{t('common.cancel')}</button>
            <button type="submit" className="module-btn primary" disabled={busy} {...viewOnlyLock()}>{busy ? t('common.saving') : t('hospitalNetworks.transfers.submit')}</button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default StartTransferModal
