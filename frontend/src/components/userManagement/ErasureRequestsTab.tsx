import React, { useCallback, useEffect, useState } from 'react'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { useSettings } from '../../context/SettingsContext'
import { BottomSheet } from '../mobile/BottomSheet'
import { useFormErrors, FormField, FormErrorSummary, required, minLength, type FormSchema } from '../../forms'
import '../familyNumbers/FamilyNumbers.css'
import '../clinicDesk/clinicDesk.css'

/**
 * Admin, Users: erasure requests (VPR-238). English only (admin screen). A request waits the days set in Admin > Settings; the person
 * can withdraw it until then. Erasing needs the legal check written down (who checked it, a reference); it replaces the person's
 * details and deletes no record. A written request (a letter, an email to support) is recorded here and waits the same days.
 */
interface Req {
  id: string; status: 'waiting' | 'withdrawn' | 'erased' | 'refused'; source: 'self' | 'admin'; reason?: string; requestedAt: string; dueAt: string; ready: boolean
  checkedBy?: string; reference?: string; decidedAt?: string; note?: string; name: string; email?: string; phone?: string; role: string
}
const WORDS: Record<Req['status'], string> = { waiting: 'Waiting', withdrawn: 'Withdrawn by the person', erased: 'Erased', refused: 'Refused' }
type Sheet = { kind: 'erase' | 'refuse'; req: Req } | { kind: 'start' } | null

const ErasureRequestsTab: React.FC = () => {
  const { formatDate } = useSettings()
  const [data, setData] = useState<{ requests: Req[]; selfRequest: boolean; waitDays: number } | null>(null)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [sheet, setSheet] = useState<Sheet>(null)
  const [f, setF] = useState({ checkedBy: '', reference: '', note: '', who: '' })
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState('')
  const put = (k: keyof typeof f, v: string) => setF(x => ({ ...x, [k]: v }))

  const schema: FormSchema = sheet?.kind === 'erase'
    ? { checkedBy: { label: 'Who checked it legally', rules: [required('Who checked it legally'), minLength('Who checked it legally', 3)] }, reference: { label: 'Reference', rules: [required('Reference'), minLength('Reference', 3)] } }
    : sheet?.kind === 'start'
      ? { who: { label: 'Email or phone of the account', rules: [required('Email or phone of the account')] }, note: { label: 'The written request', rules: [required('The written request'), minLength('The written request', 5)] } }
      : { note: { label: 'Reason', rules: [required('Reason'), minLength('Reason', 5)] } }
  const form = useFormErrors(schema, f)

  const load = useCallback(async () => {
    try { setData((await apiService.adminErasureRequests()).data); setError('') } catch (err) { setError(userMessage(err, undefined, 'Erasure requests could not be loaded. Check the connection and try again.')) }
  }, [])
  useEffect(() => { load() }, [load])

  const openSheet = (s: Sheet) => { setSheet(s); setF({ checkedBy: '', reference: '', note: '', who: '' }); setFormError('') }
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!sheet || busy || !form.validate()) return
    setBusy(true); setFormError('')
    try {
      if (sheet.kind === 'erase') { await apiService.adminEraseAccount(sheet.req.id, f.checkedBy.trim(), f.reference.trim(), f.note.trim()); setNote(`${sheet.req.name}'s details were erased. Their records stay, without their name.`) }
      else if (sheet.kind === 'refuse') { await apiService.adminRefuseErasure(sheet.req.id, f.note.trim()); setNote(`The request from ${sheet.req.name} was refused; they were told why.`) }
      else { await apiService.adminStartErasure(f.who.trim(), f.note.trim()); setNote('The written request is recorded. It waits the set days; the person was told.') }
      setSheet(null); await load()
    } catch (err) { setFormError(userMessage(err, undefined, 'That did not work. Nothing was changed. Try again.')) } finally { setBusy(false) }
  }

  if (!data) return error ? <p className="cd-note is-error" role="alert">{error}</p> : <div className="loading-spinner" />
  const field = (k: keyof typeof f, label: string, multi = false) => (
    <FormField form={form} name={k} groupClass="record-sheet-field" label={label} required>
      {p => multi ? <textarea {...p} rows={3} maxLength={1000} value={f[k]} onChange={e => put(k, e.target.value)} /> : <input {...p} maxLength={200} value={f[k]} onChange={e => put(k, e.target.value)} />}
    </FormField>
  )
  return (
    <section className="module-card fn-root" aria-label="Erasure requests">
      <h3>Erasure requests</h3>
      <p className="fn-help">Closing an account archives it; erasure replaces the person&apos;s name, email, phone and photo for good and ends their sign-in and sharing. Animal health records clinics must keep stay, without the name. A request waits {data.waitDays} day(s); people {data.selfRequest ? 'can' : 'cannot'} ask from their account page (Settings, Clinics and privacy). Pet owner and farmer accounts only.</p>
      {error && <p className="cd-note is-error" role="alert">{error}</p>}
      {note && <p className="cd-note" role="status">{note}</p>}
      <div className="module-actions"><button type="button" className="module-btn" onClick={() => openSheet({ kind: 'start' })}>Record a written request</button></div>
      {data.requests.length === 0 ? <p className="cd-note">No erasure request yet.</p> : (
        <ul className="cd-list">
          {data.requests.map(r => (
            <li key={r.id} className="cd-row">
              <div className="cd-who">
                <strong>{r.name}</strong> · {WORDS[r.status]}{r.status === 'waiting' ? (r.ready ? ', ready to erase' : `, until ${formatDate(r.dueAt)}`) : ''}
                <span className="cd-line">{[r.email, r.phone, r.role.replace('_', ' '), r.source === 'self' ? 'asked on their account page' : 'written request recorded by an admin'].filter(Boolean).join(' · ')}</span>
                <span className="cd-line">Asked {formatDate(r.requestedAt)}{r.reason ? ` · ${r.reason}` : ''}</span>
                {r.checkedBy && <span className="cd-line">Checked by {r.checkedBy} · reference {r.reference}{r.decidedAt ? ` · ${formatDate(r.decidedAt)}` : ''}</span>}
                {r.note && r.status !== 'erased' && <span className="cd-line">{r.note}</span>}
              </div>
              {r.status === 'waiting' && <>
                <button type="button" className="cd-action" onClick={() => openSheet({ kind: 'erase', req: r })}>Erase</button>
                <button type="button" className="cd-action" onClick={() => openSheet({ kind: 'refuse', req: r })}>Refuse</button>
              </>}
            </li>
          ))}
        </ul>
      )}
      <BottomSheet open={!!sheet} title={sheet?.kind === 'erase' ? `Erase ${sheet.req.name}` : sheet?.kind === 'refuse' ? `Refuse the request from ${sheet.req.name}` : 'Record a written request'} onClose={() => { if (!busy) setSheet(null) }}>
        <form className="record-sheet" onSubmit={save} noValidate>
          {sheet?.kind === 'erase' && <>
            <p>{sheet.req.ready ? 'This cannot be undone. The person can no longer sign in; what identifies them is replaced.' : `This request waits until ${formatDate(sheet.req.dueAt)}; the server refuses it before then.`}</p>
            {field('checkedBy', 'Who checked it legally')}
            {field('reference', 'Reference (letter, ticket or file number)')}
            <div className="record-sheet-field"><label htmlFor="er-note">Note (optional)</label><textarea id="er-note" rows={2} maxLength={1000} value={f.note} onChange={e => put('note', e.target.value)} /></div>
          </>}
          {sheet?.kind === 'refuse' && field('note', 'Reason (the person is told it)', true)}
          {sheet?.kind === 'start' && <>{field('who', 'Email or phone of the account')}{field('note', 'The written request (where it came from, its date)', true)}</>}
          <FormErrorSummary form={form} />
          {formError && <div className="record-sheet-error" role="alert">{formError}</div>}
          <div className="record-sheet-buttons">
            <button type="button" className="btn-secondary" onClick={() => setSheet(null)} disabled={busy}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving...' : sheet?.kind === 'erase' ? 'Erase now' : sheet?.kind === 'refuse' ? 'Refuse' : 'Record it'}</button>
          </div>
        </form>
      </BottomSheet>
    </section>
  )
}

export default ErasureRequestsTab
