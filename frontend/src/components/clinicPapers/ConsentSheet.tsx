import React, { useEffect, useState } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { BottomSheet } from '../mobile/BottomSheet'
import SignaturePad from './SignaturePad'
import ConsentList, { type Consent } from './ConsentList'

interface Props { hospitalId: string; clinicName: string; animal: { id: string; name: string; ownerName?: string }; onClose: () => void }
const KINDS = ['surgery', 'anaesthesia', 'euthanasia', 'other'] as const

/** Consent before surgery, anaesthesia or putting to sleep (VPR-132): read out, signed on the screen, and the owner is told at once. */
const ConsentSheet: React.FC<Props> = ({ hospitalId, clinicName, animal, onClose }) => {
  const { t } = useTranslation()
  const [f, setF] = useState({ kind: 'surgery', procedure: '', isOwner: 'yes', signedBy: animal.ownerName || '', signerPhone: '', relation: '', ownerAgreedHow: '' })
  const [signature, setSignature] = useState('')
  const [earlier, setEarlier] = useState<Consent[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (k: keyof typeof f, v: string) => setF(p => ({ ...p, [k]: v }))

  useEffect(() => { apiService.getClinicConsents(hospitalId, animal.id).then((r: any) => setEarlier(r.data || [])).catch(err => setError(userMessage(err, 'clinicDesk.loadFailed'))) }, [hospitalId, animal.id])

  const statement = t(f.kind === 'euthanasia' ? 'clinicPapers.statementEuthanasia' : 'clinicPapers.statement', { clinic: clinicName, name: animal.name, procedure: f.procedure.trim() || '...' })
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      await apiService.signClinicConsent(hospitalId, { animalId: animal.id, kind: f.kind, procedure: f.procedure, statement, signedBy: f.signedBy, signerPhone: f.signerPhone, signerIsOwner: f.isOwner === 'yes', relation: f.relation, ownerAgreedHow: f.ownerAgreedHow, signature })
      onClose()
    } catch (err) { setError(userMessage(err, 'clinicDesk.actionFailed')) }
    finally { setBusy(false) }
  }
  const field = (k: keyof typeof f, label: string, type = 'text') => (
    <div className="record-sheet-field"><label htmlFor={`cp-${k}`}>{label}</label><input id={`cp-${k}`} type={type} maxLength={300} value={f[k]} onChange={e => set(k, e.target.value)} /></div>
  )
  return (
    <BottomSheet open title={t('clinicPapers.consentFor', { name: animal.name })} onClose={busy ? () => {} : onClose}>
      <form className="record-sheet" onSubmit={submit} noValidate>
        <div className="record-sheet-field"><label htmlFor="cp-kind">{t('common.type')}</label>
          <select id="cp-kind" value={f.kind} onChange={e => set('kind', e.target.value)}>{KINDS.map(k => <option key={k} value={k}>{t(`clinicPapers.kinds.${k}`)}</option>)}</select>
        </div>
        {field('procedure', t('clinicPapers.procedure'))}
        <p className="cp-statement">{statement}</p>
        <div className="record-sheet-field"><label htmlFor="cp-isOwner">{t('clinicPapers.whoSigns')}</label>
          <select id="cp-isOwner" value={f.isOwner} onChange={e => setF(p => ({ ...p, isOwner: e.target.value, signedBy: e.target.value === 'yes' ? animal.ownerName || '' : '' }))}>
            <option value="yes">{t('clinicPapers.theOwner')}</option><option value="no">{t('clinicPapers.someoneElse')}</option>
          </select>
        </div>
        {field('signedBy', t('clinicPapers.signerName'))}
        {f.isOwner === 'no' && <>{field('relation', t('clinicVisits.relation'))}{field('signerPhone', t('clinicVisits.theirPhone'), 'tel')}{field('ownerAgreedHow', t('clinicPapers.ownerAgreedHow'))}</>}
        <div className="record-sheet-field"><span>{t('clinicPapers.signHere')}</span><SignaturePad label={t('clinicPapers.signHere')} clearLabel={t('clinicPapers.signAgain')} onChange={setSignature} /></div>
        {error && <div className="record-sheet-error" role="alert">{error}</div>}
        <div className="record-sheet-buttons">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>{t('recordActions.cancel')}</button>
          <button type="submit" className="btn-primary" disabled={busy} {...viewOnlyLock()}>{busy ? t('recordActions.saving') : t('clinicPapers.saveConsent')}</button>
        </div>
      </form>
      {earlier.length > 0 && <><h3 className="cd-title">{t('clinicPapers.earlier')}</h3><ConsentList rows={earlier} /></>}
    </BottomSheet>
  )
}

export default ConsentSheet
