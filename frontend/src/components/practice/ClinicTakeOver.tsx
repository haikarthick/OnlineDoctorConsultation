import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useFormErrors, FormField, FormErrorSummary, required, type FormSchema } from '../../forms'
import './Practice.css'

/**
 * VPR-118, the buyer's side: a vet types the code the clinic's owner gave them, sees which clinic it is, and accepts it. Shown on the clinic
 * list (a vet with no clinic yet) and in a clinic's settings. The server refuses, in plain words, anyone who cannot take a clinic over.
 */
interface Preview { clinic: string; city: string; fromName: string; adminApproval: boolean }

const ClinicTakeOver: React.FC<{ startOpen?: boolean }> = ({ startOpen = false }) => {
  const { t } = useTranslation()
  const [open, setOpen] = useState(startOpen)
  const [typed, setTyped] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const schema: FormSchema = { code: { label: t('clinicDesk.sale.codeLabel'), rules: [required(t('clinicDesk.sale.codeLabel'))] } }
  const form = useFormErrors(schema, { code: typed })

  const run = async (work: () => Promise<void>) => {
    setBusy(true); setNote(null)
    try { await work() } catch (err) { setNote({ kind: 'error', text: userMessage(err, 'clinicDesk.sale.failed') }) } finally { setBusy(false) }
  }
  const check = (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.validate()) return
    run(async () => { setPreview((await apiService.previewClinicSale(typed)).data) })
  }
  const accept = () => run(async () => {
    const r = (await apiService.acceptClinicSale(typed)).data
    setPreview(null); setTyped('')
    if (r.waiting) setNote({ kind: 'ok', text: t('clinicDesk.sale.acceptedWaiting', { clinic: r.clinic }) })
    else { setNote({ kind: 'ok', text: t('clinicDesk.sale.acceptedDone', { clinic: r.clinic }) }); window.setTimeout(() => window.location.assign('/vet-hospitals/manage'), 1200) }
  })

  return (
    <section className="module-card pl-root" aria-labelledby="pl-take-title">
      <h3 id="pl-take-title">{t('clinicDesk.sale.takeTitle')}</h3>
      {!open ? (
        <div className="pl-actions"><button type="button" className="module-btn" onClick={() => setOpen(true)}>{t('clinicDesk.sale.takeStart')}</button></div>
      ) : (
        <>
          <p className="pl-help">{t('clinicDesk.sale.takeHow')}</p>
          {!preview ? (
            <form className="pl-form" onSubmit={check} noValidate>
              <FormField form={form} name="code" groupClass="module-form-group" labelClassName="module-label" label={t('clinicDesk.sale.codeLabel')} required>
                {p => <input {...p} className="module-input" autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={12} value={typed} onChange={e => setTyped(e.target.value.toUpperCase())} />}
              </FormField>
              <FormErrorSummary form={form} />
              <div className="pl-actions"><button type="submit" className="module-btn" disabled={busy}>{busy ? t('clinicDesk.sale.checking') : t('clinicDesk.sale.check')}</button></div>
            </form>
          ) : (
            <div className="pl-form">
              <p className="pl-note" role="status">{t('clinicDesk.sale.previewLine', { clinic: preview.clinic, city: preview.city || '-', from: preview.fromName || '-' })}</p>
              <p className="pl-help">{t(preview.adminApproval ? 'clinicDesk.sale.previewApproval' : 'clinicDesk.sale.previewNow')}</p>
              <div className="pl-actions">
                <button type="button" className="module-btn" onClick={() => setPreview(null)}>{t('clinicDesk.sale.back')}</button>
                <button type="button" className="module-btn primary" disabled={busy} onClick={accept} {...viewOnlyLock()}>{busy ? t('clinicDesk.sale.accepting') : t('clinicDesk.sale.accept')}</button>
              </div>
            </div>
          )}
        </>
      )}
      {note && <p className={`pl-note${note.kind === 'error' ? ' is-error' : ''}`} role={note.kind === 'error' ? 'alert' : 'status'}>{note.text}</p>}
    </section>
  )
}

export default ClinicTakeOver
