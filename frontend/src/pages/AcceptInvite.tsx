import React, { useState, useEffect } from 'react'
import { useSearchParams, useNavigate, Link } from 'react-router-dom'
import { vetHospitalApi } from '../services/api/vetHospitalApi'
import PasswordInput from '../components/PasswordInput'
import { useFormErrors, FormField, FormErrorSummary, PasswordChecklist, passwordRules, required, sameAs, type FormSchema } from '../forms'
import './ModulePage.css'
import './VetHospitals.css'
import { useTranslation } from 'react-i18next'

import { userMessage } from '../utils/userMessage'
const AcceptInvite: React.FC = () => {
  const { t } = useTranslation()

  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const token = searchParams.get('token') || ''

  const [invite, setInvite] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [success, setSuccess] = useState(false)

  useEffect(() => {
    if (!token) { setError(t('acceptInvite.noToken')); setLoading(false); return }
    const load = async () => {
      try {
        const data = await vetHospitalApi.getInviteByToken(token)
        setInvite(data)
      } catch (err: any) {
        setError(userMessage(err, 'acceptInvite.invalidInvite'))
      } finally { setLoading(false) }
    }
    load()
  }, [token])

  const schema: FormSchema = {
    password: { id: 'invite-password', label: t('acceptInvite.createPassword'), rules: [passwordRules(t('acceptInvite.createPassword'))] },
    confirmPassword: { id: 'invite-confirm', label: t('acceptInvite.confirmPassword'), rules: [required(t('acceptInvite.confirmPassword')), sameAs('password')] },
  }
  const form = useFormErrors(schema, { password, confirmPassword })

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.validate()) return
    setSubmitting(true); setError('')
    try {
      await vetHospitalApi.acceptInvite(token, password)
      setSuccess(true)
    } catch (err: any) {
      setError(userMessage(err, 'acceptInvite.failedToAccept'))
    } finally { setSubmitting(false) }
  }

  if (loading) return <div className="loading-container"><div className="loading-spinner" /></div>

  if (success) {
    return (
      <div className="module-page si-933750c9">
        <div className="hb-success-card">
          <div className="hb-success-icon">✓</div>
          <h2>{t('acceptInvite.successTitle')}</h2>
          <p>{t('acceptInvite.successMsg')}</p>
          <button className="btn-primary si-216c99b7" onClick={() => navigate('/login')}>
            {t('acceptInvite.goToLogin')}
          </button>
        </div>
      </div>
    )
  }

  if (error && !invite) {
    return (
      <div className="module-page si-933750c9">
        <div className="hb-success-card si-4b6b7fbc">
          <div className="si-fa85da6a">⚠️</div>
          <h2>{t('acceptInvite.inviteProblem')}</h2>
          <p className="si-50edd4e9">{error}</p>
          <Link to="/login" className="btn-secondary si-efc6e1eb">
            {t('acceptInvite.goToLogin')}
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="module-page si-8abe2a0f">
      <div className="si-e86e7760">
        <div className="hb-hospital-header si-4b6b7fbc">
          {invite?.hospital_logo_url
            ? <img src={invite.hospital_logo_url} alt="" className="si-8a8ea830" />
            : <div className="si-0da4ec20">🏥</div>}
          <h2 className="si-d5625334">{t('acceptInvite.joinTitle', { name: invite?.hospital_name })}</h2>
          <p className="si-21480c8e">
            You've been invited to join as <strong className="si-ecf1d5e5">{(invite?.hospital_role || 'staff').replace(/_/g, ' ')}</strong>
          </p>
          {invite?.hospital_city && <p className="si-5a75f861">📍 {invite.hospital_city}</p>}
        </div>

        <div className="hb-step-content si-6256dad9">
          <h3 className="si-ac75df06">{t('acceptInvite.setUpAccount')}</h3>
          <p className="si-2dd99463">
            Your email: <strong>{invite?.email}</strong>
          </p>

          {error && <div className="modal-alert error si-1cb81cae">⚠ {error}</div>}

          <form onSubmit={handleSubmit} noValidate className="si-7025369d">
            <FormField form={form} name="password" groupClass="hb-form-group" labelClassName="form-label" label={t('acceptInvite.createPassword')} required>
              {p => (
                <>
                  <PasswordInput
                    {...p}
                    className="form-input"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    placeholder={t('acceptInvite.minChars')}
                    autoComplete="new-password"
                  />
                  <PasswordChecklist value={password} />
                </>
              )}
            </FormField>
            <FormField form={form} name="confirmPassword" groupClass="hb-form-group" labelClassName="form-label" label={t('acceptInvite.confirmPassword')} required>
              {p => (
                <PasswordInput
                  {...p}
                  className="form-input"
                  value={confirmPassword}
                  onChange={e => setConfirmPassword(e.target.value)}
                  placeholder={t('acceptInvite.reEnterPassword')}
                  autoComplete="new-password"
                />
              )}
            </FormField>
            <FormErrorSummary form={form} />
            <button type="submit" className="btn-primary si-32d8ba6d" disabled={submitting}>
              {submitting ? t('acceptInvite.creatingAccount') : t('acceptInvite.acceptAndCreate')}
            </button>
          </form>

          <p className="si-f7973469">
            {t('acceptInvite.alreadyHaveAccount')} <Link to="/login" className="si-8cec8808">{t('acceptInvite.logIn')}</Link> {t('acceptInvite.instead')}
          </p>
        </div>
      </div>
    </div>
  )
}

export default AcceptInvite
