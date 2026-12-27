import React, { useEffect, useState } from 'react'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'

/**
 * FRM-024: how many people start and finish registration, and which field stops them most (admin-only, English).
 * Counted without personal data: a random id per visit, field names only (RegistrationFunnelService, migration 155).
 */
interface Funnel {
  days: number; started: number; finished: number; finishRate: number | null; accountsCreated: number
  byRole: Array<{ role: string; started: number; finished: number }>
  topFields: Array<{ field: string; visits: number; serverVisits: number }>
}

const FIELD_NAME: Record<string, string> = {
  firstName: 'First name', lastName: 'Last name', email: 'Email', phone: 'Mobile number', licenseNumber: 'Licence number',
  yearsOfExperience: 'Years of experience', consultationFee: 'Consultation fee', password: 'Password',
  confirmPassword: 'Confirm password', terms: 'Terms tick', other: 'Not about one field (e.g. no internet)',
}
const ROLE_NAME: Record<string, string> = {
  pet_owner: 'Pet owner', farmer: 'Farmer', veterinarian: 'Veterinarian', corporate_admin: 'Business', groomer: 'Groomer', unknown: 'Not known',
}
const PERIODS = [7, 30, 90]

const RegistrationFunnelCard: React.FC = () => {
  const [days, setDays] = useState(30)
  const [data, setData] = useState<Funnel | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    setError('')
    apiService.adminRegistrationFunnel(days)
      .then((d: Funnel) => { if (live) setData(d) })
      .catch((err: unknown) => { if (live) setError(userMessage(err, 'common.errorLoading')) })
    return () => { live = false }
  }, [days])

  return (
    <div className="card si-b4c2d096 reg-funnel">
      <div className="card-header"><h2>Registration: started and finished</h2></div>
      <div className="card-body">
        <div className="reg-funnel-periods" role="group" aria-label="Period">
          {PERIODS.map(p => (
            <button key={p} type="button" className={`btn btn-sm ${p === days ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={p === days} onClick={() => setDays(p)}>
              Last {p} days
            </button>
          ))}
        </div>
        {error ? <p className="alert alert-error" role="alert">{error}</p> : !data ? <p className="loading-text">Loading...</p> : (
          <>
            {data.started === 0 ? (
              <p className="empty-text">No one has opened the Register page and typed in the last {data.days} days. Accounts made in that time: {data.accountsCreated}.</p>
            ) : (
              <p>
                <strong>{data.started}</strong> started, <strong>{data.finished}</strong> finished
                {data.finishRate !== null && <> ({data.finishRate}%)</>}. Accounts made in that time: {data.accountsCreated}
                {' '}(this also counts accounts made by invite or at a clinic desk).
              </p>
            )}
            {data.byRole.length > 0 && (
              <>
                <h4>By who they said they are</h4>
                <ul className="reg-funnel-list">
                  {data.byRole.map(r => <li key={r.role}>{ROLE_NAME[r.role] || r.role}: {r.started} started, {r.finished} finished</li>)}
                </ul>
              </>
            )}
            <h4>Fields that stopped people most</h4>
            {data.topFields.length === 0 ? <p className="empty-text">No field has stopped anyone yet.</p> : (
              <ol className="reg-funnel-list">
                {data.topFields.map(f => (
                  <li key={f.field}>
                    {FIELD_NAME[f.field] || f.field}: {f.visits} {f.visits === 1 ? 'visit' : 'visits'}
                    {f.serverVisits > 0 && <> ({f.serverVisits} refused by the server, e.g. email already used)</>}
                  </li>
                ))}
              </ol>
            )}
            <p className="fd-hint">Counted without personal data: no names, emails, numbers or what was typed - only which field was marked when "Create account" was pressed. Kept 180 days.</p>
          </>
        )}
      </div>
    </div>
  )
}

export default RegistrationFunnelCard
