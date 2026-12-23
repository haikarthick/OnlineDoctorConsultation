import { useEffect, useState } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import type { TFunction } from 'i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { ChipSelect } from '../mobile/ChipSelect'

interface Twin { id: string; name: string; uniqueId: string; dateOfBirth?: string | null; breed?: string | null }

/**
 * VPR-049, the clinic's half: on a past patient, "Same animal as another record?" lists the owner's other records of the
 * same kind that are also this clinic's patients. The clinic asks; the owner sees it on My animals and decides. Nothing
 * is merged here. Shows nothing when there is no other record to ask about.
 */
export default function MergeProposal({ hospitalId, animalId, t }: { hospitalId: string; animalId: string; t: TFunction }) {
  const [twins, setTwins] = useState<Twin[] | null>(null)
  const [open, setOpen] = useState(false)
  const [other, setOther] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [sent, setSent] = useState(false)

  useEffect(() => {
    let live = true
    setTwins(null); setOpen(false); setSent(false); setMessage(''); setOther('')
    apiService.getClinicTwins(hospitalId, animalId)
      .then((r: unknown) => { if (live) setTwins(Array.isArray(r) ? r as Twin[] : []) })
      .catch(() => { if (live) setTwins([]) }) // asking is extra: the patient's records show without it
    return () => { live = false }
  }, [hospitalId, animalId])

  if (!twins || twins.length === 0) return null
  if (sent) return <p role="status" className="module-hint">{t('vetHospitalManage.past.merge.sent')}</p>

  const send = async () => {
    if (busy) return
    if (!other) { setMessage(t('vetHospitalManage.past.merge.pickFirst')); return }
    setBusy(true); setMessage('')
    try { await apiService.proposeAnimalMerge(hospitalId, animalId, other, reason); setSent(true) }
    catch (err) { setMessage(userMessage(err, 'vetHospitalManage.past.merge.failed')) }
    finally { setBusy(false) }
  }

  if (!open) {
    return <button type="button" className="btn btn-secondary" onClick={() => setOpen(true)}>{t('vetHospitalManage.past.merge.ask')}</button>
  }
  return (
    <div className="card">
      <strong>{t('vetHospitalManage.past.merge.ask')}</strong>
      <p className="module-hint">{t('vetHospitalManage.past.merge.hint')}</p>
      <ChipSelect label={t('vetHospitalManage.past.merge.which')} value={other} onChange={setOther}
        options={twins.map(x => ({ value: x.id, label: [x.name, x.uniqueId, x.breed, x.dateOfBirth?.slice(0, 10)].filter(Boolean).join(' · ') }))} />
      <div className="form-group">
        <label className="form-label" htmlFor="merge-reason">{t('vetHospitalManage.past.merge.reason')}</label>
        <input id="merge-reason" className="form-input" maxLength={300} value={reason} onChange={e => setReason(e.target.value)} />
      </div>
      {message && <p role="alert" className="module-hint">{message}</p>}
      <button type="button" className="btn btn-primary" aria-busy={busy} onClick={send} {...viewOnlyLock()}>{t('vetHospitalManage.past.merge.send')}</button>
      <button type="button" className="btn btn-secondary" onClick={() => { setOpen(false); setMessage('') }}>{t('vetHospitalManage.past.merge.cancel')}</button>
    </div>
  )
}
