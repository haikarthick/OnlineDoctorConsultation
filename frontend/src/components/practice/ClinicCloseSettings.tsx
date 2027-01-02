import React, { useState } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { useFormErrors, FormField, FormErrorSummary, required, minLength, ticked, type FormSchema } from '../../forms'
import './Practice.css'

/**
 * VPR-117: the clinic owner closes the clinic, and opens it again; its receipts stay in Desk, Money, Export (one place). Closing deletes nothing: the owner
 * keeps reading every record, the team's access is paused, families keep their animals and receipts, the public page goes away.
 */
interface Props { hospitalId: string; closedAt?: string | null; closedReason?: string | null; onChanged: () => void }

const ClinicCloseSettings: React.FC<Props> = ({ hospitalId, closedAt, closedReason, onChanged }) => {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [agree, setAgree] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const schema: FormSchema = {
    reason: { label: t('clinicDesk.close.reason'), rules: [required(t('clinicDesk.close.reason')), minLength(t('clinicDesk.close.reason'), 5)] },
    agree: { label: t('clinicDesk.close.confirm'), rules: [ticked('clinicDesk.close.confirmNeeded')] },
  }
  const form = useFormErrors(schema, { reason, agree: String(agree) })

  const close = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.validate()) return
    setBusy(true); setNote(null)
    try { await apiService.closeClinic(hospitalId, reason.trim()); setOpen(false); setReason(''); setAgree(false); onChanged() }
    catch (err) { setNote({ kind: 'error', text: userMessage(err, 'clinicDesk.close.failed') }) }
    finally { setBusy(false) }
  }
  const reopen = async () => {
    setBusy(true); setNote(null)
    try { await apiService.reopenClinic(hospitalId); onChanged() }
    catch (err) { setNote({ kind: 'error', text: userMessage(err, 'clinicDesk.close.failed') }) }
    finally { setBusy(false) }
  }

  return (
    <section className="module-card pl-root" aria-labelledby="pl-close-title">
      <h3 id="pl-close-title">{closedAt ? t('clinicDesk.close.closedTitle') : t('clinicDesk.close.title')}</h3>
      {closedAt ? (
        <>
          <p className="pl-note is-warning" role="status">{t('clinicDesk.close.closedNote', { reason: closedReason || '' })}</p>
          <div className="pl-actions">
            <button type="button" className="module-btn primary" disabled={busy} onClick={reopen}>{t('clinicDesk.close.reopen')}</button>
          </div>
          <p className="pl-help">{t('clinicDesk.close.whereReceipts')}</p>
        </>
      ) : (
        <>
          <p className="pl-help">{t('clinicDesk.close.hint')}</p>
          <p className="pl-help">{t('clinicDesk.close.whereReceipts')}</p>
          <div className="pl-actions">
            {!open && <button type="button" className="module-btn danger" onClick={() => setOpen(true)}>{t('clinicDesk.close.start')}</button>}
          </div>
          {open && (
            <form className="pl-form" onSubmit={close} noValidate>
              <FormField form={form} name="reason" groupClass="module-form-group" labelClassName="module-label" label={t('clinicDesk.close.reason')} required>
                {p => <textarea {...p} className="module-input" rows={2} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} />}
              </FormField>
              <FormField form={form} name="agree" variant="check" label={t('clinicDesk.close.confirm')} required>
                {p => <input {...p} type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} />}
              </FormField>
              <FormErrorSummary form={form} />
              <div className="pl-actions">
                <button type="button" className="module-btn" onClick={() => setOpen(false)}>{t('clinicDesk.close.cancel')}</button>
                <button type="submit" className="module-btn danger" disabled={busy} {...viewOnlyLock()}>{busy ? t('clinicDesk.close.closing') : t('clinicDesk.close.submit')}</button>
              </div>
            </form>
          )}
        </>
      )}
      {note && <p className={`pl-note${note.kind === 'error' ? ' is-error' : ''}`} role={note.kind === 'error' ? 'alert' : 'status'}>{note.text}</p>}
    </section>
  )
}

export default ClinicCloseSettings
