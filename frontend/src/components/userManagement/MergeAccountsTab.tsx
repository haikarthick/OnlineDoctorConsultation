import React, { useState } from 'react'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { useFormErrors, FormField, FormErrorSummary, required, minLength, type FormSchema } from '../../forms'
import '../familyNumbers/FamilyNumbers.css'

/**
 * Admin, Users: join two accounts of one family (VPR-157). English only (admin screen). The admin finds both people, picks
 * which account stays, and writes why; the folded account is archived, never deleted, and the family is told.
 */
interface Person { id: string; firstName?: string; lastName?: string; email?: string; phone?: string; role?: string; accountStatus?: string }

const who = (p: Person) => `${p.firstName || ''} ${p.lastName || ''}`.trim() || p.email || p.phone || p.id

const Finder: React.FC<{ title: string; picked: Person | null; onPick: (p: Person | null) => void; exclude?: string }> = ({ title, picked, onPick, exclude }) => {
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<Person[] | null>(null)
  const [error, setError] = useState('')
  const search = async () => {
    setError('')
    try {
      const r = await apiService.adminListUsers({ search: q.trim() })
      const items: Person[] = r.data?.items || (Array.isArray(r.data) ? r.data : [])
      setRows(items.filter(p => p.id !== exclude && (p.role === 'pet_owner' || p.role === 'farmer')).slice(0, 20))
    } catch (err) { setError(userMessage(err, undefined, 'People could not be searched. Check the connection and try again.')) }
  }
  if (picked) {
    return (
      <div className="fn-row"><span className="fn-label">{title}</span><strong>{who(picked)}</strong><span className="fn-tag">{picked.phone || picked.email}</span>
        <button type="button" className="module-btn" onClick={() => onPick(null)}>Change</button></div>
    )
  }
  return (
    <div className="fn-form">
      <span className="fn-label">{title}</span>
      <div className="fn-row">
        <input className="module-input" type="search" value={q} placeholder="Name, email or mobile number" aria-label={`${title}: search`}
          onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); search() } }} />
        <button type="button" className="module-btn" onClick={search}>Search</button>
      </div>
      {error && <p className="fn-note is-error" role="alert">{error}</p>}
      {rows && (rows.length === 0 ? <p className="fn-help">No pet owner or farmer matches. Only those accounts can be joined.</p> : (
        <ul className="fn-list">
          {rows.map(p => (
            <li key={p.id} className="fn-row"><span className="fn-phone">{who(p)}</span><span className="fn-tag">{p.phone || p.email}</span>
              {p.accountStatus && p.accountStatus !== 'active' && <span className="fn-tag">{p.accountStatus}</span>}
              <button type="button" className="module-btn" onClick={() => onPick(p)}>Choose</button></li>
          ))}
        </ul>
      ))}
    </div>
  )
}

const MergeAccountsTab: React.FC = () => {
  const [keep, setKeep] = useState<Person | null>(null)
  const [drop, setDrop] = useState<Person | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const schema: FormSchema = { reason: { label: 'Reason', rules: [required('Reason'), minLength('Reason', 10)] } }
  const form = useFormErrors(schema, { reason })

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!keep || !drop) { setNote({ kind: 'error', text: 'Choose both accounts first: the one that stays and the one joined into it.' }); return }
    if (!form.validate()) return
    setBusy(true); setNote(null)
    try {
      const r = await apiService.adminMergeUsers({ keepId: keep.id, dropId: drop.id, reason: reason.trim() })
      setNote({ kind: 'ok', text: `${who(drop)} was joined into ${who(keep)}: ${r.data?.moved ?? 0} entries moved. The family was told; the joined account is closed, not deleted.` })
      setKeep(null); setDrop(null); setReason('')
    } catch (err) {
      setNote({ kind: 'error', text: userMessage(err, undefined, 'The accounts could not be joined. Nothing was changed. Try again.') })
    } finally { setBusy(false) }
  }

  return (
    <form className="module-card fn-root" onSubmit={submit} noValidate aria-labelledby="merge-accounts-title">
      <h3 id="merge-accounts-title">Join two accounts of one family</h3>
      <p className="fn-help">For a family that made two accounts. Every animal, record and payment of the second account moves to the first. The second account is closed (it can be found under Closed) and its number becomes one of the family's other numbers. Only pet owner and farmer accounts can be joined.</p>
      <Finder title="Account that stays" picked={keep} onPick={setKeep} exclude={drop?.id} />
      <Finder title="Account joined into it" picked={drop} onPick={setDrop} exclude={keep?.id} />
      <FormField form={form} name="reason" groupClass="module-form-group" labelClassName="module-label" label="Reason" required
        hint="How you know they are one family, e.g. both numbers confirmed on a call. Kept in the audit log.">
        {p => <textarea {...p} className="module-input" rows={3} maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} />}
      </FormField>
      <FormErrorSummary form={form} />
      <button type="submit" className="module-btn primary" disabled={busy}>{busy ? 'Joining…' : 'Join the accounts'}</button>
      {note && <p className={`fn-note${note.kind === 'error' ? ' is-error' : ''}`} role={note.kind === 'error' ? 'alert' : 'status'}>{note.text}</p>}
    </form>
  )
}

export default MergeAccountsTab
