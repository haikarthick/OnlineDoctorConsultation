import React, { useCallback, useEffect, useState } from 'react'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { useFormErrors, FormField, FormErrorSummary, required, minLength, type FormSchema } from '../../forms'
import '../publicPages/PublicPageSettings.css'

/**
 * Admin -> Vet hospitals -> Public pages (VPR-128). English-only admin screen (docs/modules/admin-language.md). Every vet and clinic
 * page with its state; take a page down with a reason, or put it back. The vet is told in their own language (coded notice).
 */
interface Row { kind: 'vet' | 'clinic'; id: string; name: string; slug: string; on: boolean; verified: boolean; accountOpen: boolean; downReason?: string | null; downAt?: string | null; live: boolean }

const stateOf = (r: Row) => r.downAt ? 'Taken down' : !r.accountOpen ? 'Account closed' : !r.verified ? 'Waiting for verification' : !r.on ? 'Switched off by the vet' : 'Live'

const PublicPagesAdminTab: React.FC = () => {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [q, setQ] = useState('')
  const [error, setError] = useState('')
  const [target, setTarget] = useState<Row | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState('')

  const load = useCallback(async (term = '') => {
    setError('')
    try { setRows((await apiService.getAdminPublicPages(term)).data || []) }
    catch (err) { setError(userMessage(err, undefined, 'The list of public pages could not be loaded. Check the connection and try again.')) }
  }, [])
  useEffect(() => { load() }, [load])

  const schema: FormSchema = { reason: { label: 'Reason', rules: [required('Reason'), minLength('Reason', 10)] } }
  const form = useFormErrors(schema, { reason })

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!target || !form.validate()) return
    setBusy(true); setError('')
    try {
      await apiService.setAdminPublicPageDown(target.kind, target.id, !target.downAt, reason.trim())
      setDone(target.downAt ? `${target.name}: page put back. The vet was told.` : `${target.name}: page taken down. The vet was told the reason.`)
      setTarget(null); setReason('')
      await load(q)
    } catch (err) {
      setError(userMessage(err, undefined, 'The change could not be saved. Try again.'))
    } finally { setBusy(false) }
  }

  return (
    <div className="module-card pps-root">
      <p className="module-subtitle">Vet and clinic pages anyone can open. A page is live only when the vet or clinic is verified, its account is open, and it is switched on.</p>
      <div className="pps-actions">
        <input className="module-input" type="search" value={q} placeholder="Search a name or page address" aria-label="Search public pages"
          onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') load(q) }} />
        <button type="button" className="module-btn primary" onClick={() => load(q)}>Search</button>
      </div>
      {error && <div className="module-alert error" role="alert">{error}</div>}
      {done && <div className="module-alert success" role="status">{done}</div>}
      {!rows ? <p>Loading…</p> : rows.length === 0 ? <p>No public pages match.</p> : (
        <div className="pps-table">
          <table className="module-table">
            <thead><tr><th>Page</th><th>Kind</th><th>State</th><th></th></tr></thead>
            <tbody>
              {rows.map(r => (
                <tr key={`${r.kind}-${r.id}`}>
                  <td><strong>{r.name}</strong><br /><a href={r.kind === 'vet' ? `/vet/${r.slug}` : `/clinic/${r.slug}`} target="_blank" rel="noopener noreferrer">/{r.kind}/{r.slug}</a>
                    {r.downReason && <div className="pps-help">Reason: {r.downReason}</div>}</td>
                  <td>{r.kind === 'vet' ? 'Vet' : 'Clinic'}</td>
                  <td>{stateOf(r)}</td>
                  <td><button type="button" className={`module-btn${r.downAt ? '' : ' danger'}`} onClick={() => { setTarget(r); setReason(''); setDone('') }}>
                    {r.downAt ? 'Put back' : 'Take down'}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {target && (
        <form className="module-card pps-root" onSubmit={submit} noValidate aria-labelledby="pp-admin-form-title">
          <h3 id="pp-admin-form-title">{target.downAt ? `Put back the page of ${target.name}` : `Take down the page of ${target.name}`}</h3>
          <p className="pps-help">{target.downAt ? 'The vet is told the page is shown again, with this note.' : 'The vet is shown this reason in their own language notice and by email.'}</p>
          <FormField form={form} name="reason" groupClass="module-form-group" labelClassName="module-label" label="Reason" required>
            {p => <textarea {...p} className="module-input" rows={3} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} />}
          </FormField>
          <FormErrorSummary form={form} />
          <div className="pps-actions">
            <button type="button" className="module-btn" onClick={() => setTarget(null)}>Cancel</button>
            <button type="submit" className={`module-btn${target.downAt ? ' primary' : ' danger'}`} disabled={busy}>{busy ? 'Saving…' : target.downAt ? 'Put back' : 'Take down'}</button>
          </div>
        </form>
      )}
    </div>
  )
}

export default PublicPagesAdminTab
