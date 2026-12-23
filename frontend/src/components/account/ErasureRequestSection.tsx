import React, { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { useSettings } from '../../context/SettingsContext'
import { useFormErrors, FormField, FormErrorSummary, required, type FormSchema } from '../../forms'

/**
 * VPR-238: asking for erasure, on the Close my account page. Closing archives; erasure replaces the person's details for good, after a
 * waiting time in which they can withdraw it. Pet owner and farmer accounts only; Admin > Settings decides whether people can ask here.
 */
interface Status { allowed: boolean; selfRequest: boolean; waitDays: number; request: { id: string; dueAt: string; source: string } | null }

const ErasureRequestSection: React.FC = () => {
  const { t } = useTranslation()
  const { formatDate } = useSettings()
  const [status, setStatus] = useState<Status | null>(null)
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const schema: FormSchema = { erasePassword: { label: t('accountArchive.password'), rules: [required(t('accountArchive.password'))] } }
  const form = useFormErrors(schema, { erasePassword: password })

  const load = useCallback(async () => {
    try { setStatus((await apiService.accountErasureStatus()).data) } catch (err) { setNote({ kind: 'error', text: userMessage(err, 'accountArchive.erase.failed') }) }
  }, [])
  useEffect(() => { load() }, [load])

  const ask = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy || !form.validate()) return
    setBusy(true); setNote(null)
    try {
      const r = (await apiService.requestAccountErasure(password, reason.trim())).data
      setOpen(false); setPassword(''); setReason('')
      setNote({ kind: 'ok', text: t('accountArchive.erase.asked', { date: formatDate(r.dueAt) }) })
      await load()
    } catch (err) { setNote({ kind: 'error', text: userMessage(err, 'accountArchive.erase.failed') }) } finally { setBusy(false) }
  }
  const withdraw = async () => {
    if (busy) return
    setBusy(true); setNote(null)
    try { await apiService.withdrawAccountErasure(); setNote({ kind: 'ok', text: t('accountArchive.erase.withdrawn') }); await load() }
    catch (err) { setNote({ kind: 'error', text: userMessage(err, 'accountArchive.erase.failed') }) } finally { setBusy(false) }
  }

  if (!status || !status.allowed) return note ? <div className="alert alert-error" role="alert">{note.text}</div> : null
  return (
    <div className="settings-section" aria-labelledby="erase-title">
      <h2 id="erase-title">{t('accountArchive.erase.title')}</h2>
      {status.request ? (
        <>
          <p role="status">{t('accountArchive.erase.waiting', { date: formatDate(status.request.dueAt) })}</p>
          <div className="module-actions">
            <button type="button" className="btn btn-outline" disabled={busy} onClick={withdraw}>{busy ? t('accountArchive.erase.withdrawing') : t('accountArchive.erase.withdraw')}</button>
          </div>
        </>
      ) : (
        <>
          <p>{t('accountArchive.erase.what')}</p>
          <p>{t('accountArchive.erase.keeps')}</p>
          {!status.selfRequest ? <p role="status">{t('accountArchive.erase.off')}</p> : !open ? (
            <>
              <p>{t('accountArchive.erase.wait', { count: status.waitDays })}</p>
              <div className="module-actions"><button type="button" className="btn btn-outline" onClick={() => setOpen(true)}>{t('accountArchive.erase.start')}</button></div>
            </>
          ) : (
            <form onSubmit={ask} noValidate>
              <p>{t('accountArchive.erase.wait', { count: status.waitDays })}</p>
              <FormField form={form} name="erasePassword" label={t('accountArchive.password')} required>
                {p => <input {...p} className="form-input" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} />}
              </FormField>
              <div className="form-group">
                <label htmlFor="erase-reason">{t('accountArchive.erase.reason')}</label>
                <textarea id="erase-reason" className="form-input" rows={2} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} />
              </div>
              <FormErrorSummary form={form} />
              <div className="module-actions">
                <button type="button" className="btn btn-outline" onClick={() => setOpen(false)}>{t('accountArchive.cancel')}</button>
                <button type="submit" className="btn btn-danger" disabled={busy}>{busy ? t('accountArchive.erase.asking') : t('accountArchive.erase.submit')}</button>
              </div>
            </form>
          )}
        </>
      )}
      {note && <div className={`alert ${note.kind === 'error' ? 'alert-error' : 'alert-success'}`} role={note.kind === 'error' ? 'alert' : 'status'}>{note.text}</div>}
    </div>
  )
}

export default ErasureRequestSection
