import React, { useState } from 'react'
import type { User } from './userManagementShared'
import { useFormErrors, FormField, required, type FormSchema } from '../../forms'
import apiService from '../../services/api'
import { leaveHandoff, type AccessInfo } from '../../utils/accessSession'
import { userMessage } from '../../utils/userMessage'

interface Props { user: User | null; mode: 'view' | 'act'; onClose: () => void }

const CATEGORIES: Array<[string, string]> = [
  ['asked_by_phone', 'The person asked support by phone'],
  ['complaint', 'A complaint or a problem report'],
  ['data_fix', 'A data fix'],
  ['verification', 'Checking something for verification'],
  ['other', 'Something else (explain below)'],
]

/** Admin screen (English only). Opens a person's account in a NEW tab, read-only (view) or as the person (act), with a reason and the admin's own password. */
const AccessStartModal: React.FC<Props> = ({ user, mode, onClose }) => {
  const [category, setCategory] = useState('asked_by_phone')
  const [reason, setReason] = useState('')
  const [password, setPassword] = useState('')
  const [informed, setInformed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const schema: FormSchema = {
    reason: { label: 'Reason', rules: [required('Reason')] },
    password: { label: 'Your password', rules: [required('Your password')] },
  }
  const form = useFormErrors(schema, { reason, password })
  if (!user) return null
  const acting = mode === 'act'

  const start = async () => {
    if (busy || !form.validate()) return
    setBusy(true); setError('')
    const tab = window.open('', '_blank') // opened on the click so the browser allows it
    try {
      const r: any = await apiService.adminStartAccess({ personId: user.id, mode, category, reason, password, informedByPhone: informed })
      const d = r?.data
      const info: AccessInfo = {
        sessionId: d.session.id, mode, expiresAt: d.session.expiresAt, adminFirstName: d.session.admin.firstName,
        person: { id: d.session.person.id, firstName: d.session.person.firstName, lastName: d.session.person.lastName, role: d.session.person.role, language: d.session.person.language },
      }
      leaveHandoff(d.token, info)
      if (tab) tab.location.href = '/access/enter'
      onClose()
    } catch (err) {
      tab?.close()
      setError(userMessage(err, 'accountArchive.downloadFailed'))
    } finally { setBusy(false) }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal si-3196bd33" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{acting ? '🎭 Act as' : '👁 View as'} {user.firstName} {user.lastName}</h2>
          <button className="modal-close" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="modal-body">
          {acting ? (
            <p className="si-c3b93ebb">You will work in this account as the person, for up to 30 minutes, in a new tab. The person is told. Everything you add or change is marked "entered by platform support". You cannot change their password, email, mobile number or consents, touch any money, or (for a vet) write prescriptions, records or certificates.</p>
          ) : (
            <p className="si-c3b93ebb">You will see this account exactly as the person sees it, read only, for up to 60 minutes, in a new tab. Nothing can be changed. Every request is written to the access log.</p>
          )}
          <div className="form-group">
            <label htmlFor="access-category">Why</label>
            <select id="access-category" className="form-input" value={category} onChange={e => setCategory(e.target.value)}>
              {CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <FormField form={form} name="reason" groupClass="form-group si-66faea9d" label="Reason (at least 15 characters, kept in the access log)" required>
            {p => <textarea {...p} className="form-input" rows={3} value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. The farmer phoned and asked us to add today's milk records" />}
          </FormField>
          <FormField form={form} name="password" groupClass="form-group si-66faea9d" label="Your own password, to confirm it is you" required>
            {p => <input {...p} className="form-input" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} />}
          </FormField>
          {acting && (
            <label className="si-c3b93ebb">
              <input type="checkbox" checked={informed} onChange={e => setInformed(e.target.checked)} /> The person was informed by phone (only needed when they have no email or mobile number on file)
            </label>
          )}
          {error && <div className="alert alert-error" role="alert">{error}</div>}
          <div className="si-f5f9f5f6">
            <button className="btn btn-outline" onClick={onClose}>Cancel</button>
            <button className={`btn ${acting ? 'btn-danger' : 'btn-primary'}`} disabled={busy} onClick={start}>{busy ? 'Opening...' : acting ? '🎭 Start acting' : '👁 Start viewing'}</button>
          </div>
        </div>
      </div>
    </div>
  )
}

export default AccessStartModal
