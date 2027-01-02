import React, { useCallback, useEffect, useState } from 'react'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { useSettings } from '../../context/SettingsContext'
import { BottomSheet } from '../mobile/BottomSheet'

/**
 * Admin (English-only): clinic sales waiting for a decision, and the last ones decided (VPR-118). Approving hands the clinic to the buyer
 * with its records, plan and team; refusing needs a reason, which both vets are told. Admin > Settings decides whether sales wait here.
 */
interface Sale {
  id: string; status: 'waiting_admin' | 'done' | 'refused'; createdAt: string; acceptedAt?: string; decidedAt?: string; note?: string
  hospitalId: string; clinic: string; city?: string; seller: string; buyer: string; buyerEmail?: string; buyerRegistration?: string; buyerCouncil?: string; buyerVerified?: boolean; patients: number
}
const WORDS: Record<Sale['status'], string> = { waiting_admin: 'Waiting for you', done: 'Handed over', refused: 'Refused' }

const ClinicSalesPanel: React.FC = () => {
  const { formatDate } = useSettings()
  const [sales, setSales] = useState<Sale[] | null>(null)
  const [error, setError] = useState('')
  const [refusing, setRefusing] = useState<Sale | null>(null)
  const [reason, setReason] = useState('')
  const [formError, setFormError] = useState('')
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState('')

  const load = useCallback(async () => {
    try { setSales((await apiService.adminListClinicSales()).data); setError('') } catch (err) { setError(userMessage(err)) }
  }, [])
  useEffect(() => { load() }, [load])

  const decide = async (s: Sale, approve: boolean, why = '') => {
    setBusy(s.id); setError(''); setNote(''); setFormError('')
    try {
      await apiService.adminDecideClinicSale(s.id, approve, why)
      setRefusing(null); setReason('')
      setNote(approve ? `${s.clinic} now belongs to ${s.buyer}. Both vets and the team were told.` : `The sale of ${s.clinic} was refused; both vets were told why.`)
      await load()
    } catch (err) { (approve ? setError : setFormError)(userMessage(err)) } finally { setBusy('') }
  }
  const refuse = (e: React.FormEvent) => {
    e.preventDefault()
    if (!refusing) return
    if (reason.trim().length < 5) { setFormError('Write a reason of at least 5 characters. Both vets are told it.'); return }
    decide(refusing, false, reason.trim())
  }

  if (!sales) return error ? <p className="cd-note is-error" role="alert">{error}</p> : null
  const waiting = sales.filter(s => s.status === 'waiting_admin')
  if (!sales.length) return null
  return (
    <section className="cd-panel" aria-label="Clinic sales">
      <h3>Clinic sales{waiting.length ? ` (${waiting.length} waiting)` : ''}</h3>
      <p className="cd-help">A clinic keeps its records, plan, team and page when it changes owner; only the owner changes. Check the buyer&apos;s registration before approving.</p>
      {error && <p className="cd-note is-error" role="alert">{error}</p>}
      {note && <p className="cd-note" role="status">{note}</p>}
      <ul className="cd-list">
        {sales.map(s => (
          <li key={s.id} className="cd-row">
            <div className="cd-who">
              <strong>{s.clinic}{s.city ? `, ${s.city}` : ''}</strong> · {WORDS[s.status]}
              <span className="cd-line">From {s.seller} to {s.buyer}{s.buyerEmail ? ` (${s.buyerEmail})` : ''} · {s.patients} patient(s)</span>
              <span className="cd-line">Buyer registration: {s.buyerRegistration ? `${s.buyerRegistration}${s.buyerCouncil ? `, ${s.buyerCouncil}` : ''}` : 'none'} · {s.buyerVerified ? 'checked' : 'not checked'}</span>
              <span className="cd-line">{s.acceptedAt ? `Accepted ${formatDate(s.acceptedAt)}` : `Started ${formatDate(s.createdAt)}`}{s.decidedAt ? ` · decided ${formatDate(s.decidedAt)}` : ''}{s.note ? ` · ${s.note}` : ''}</span>
            </div>
            {s.status === 'waiting_admin' && <>
              <button type="button" className="cd-action" disabled={busy === s.id} onClick={() => decide(s, true)}>Approve</button>
              <button type="button" className="cd-action" disabled={busy === s.id} onClick={() => { setRefusing(s); setReason(''); setFormError('') }}>Refuse</button>
            </>}
          </li>
        ))}
      </ul>
      <BottomSheet open={!!refusing} title={refusing ? `Refuse the sale of ${refusing.clinic}` : ''} onClose={() => { if (!busy) setRefusing(null) }}>
        <form className="record-sheet" onSubmit={refuse} noValidate>
          <div className="record-sheet-field">
            <label htmlFor="cs-refuse">Reason (both vets are told it)</label>
            <textarea id="cs-refuse" rows={3} maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} />
          </div>
          {formError && <div className="record-sheet-error" role="alert">{formError}</div>}
          <div className="record-sheet-buttons">
            <button type="button" className="btn-secondary" onClick={() => setRefusing(null)} disabled={!!busy}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={!!busy}>{busy ? 'Saving...' : 'Refuse the sale'}</button>
          </div>
        </form>
      </BottomSheet>
    </section>
  )
}

export default ClinicSalesPanel
