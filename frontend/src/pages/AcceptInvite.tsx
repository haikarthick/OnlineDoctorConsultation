import React, { useState, useEffect } from 'react'
import { useSearchParams, useNavigate, Link } from 'react-router-dom'
import { vetHospitalApi } from '../services/api/vetHospitalApi'
import PasswordInput from '../components/PasswordInput'
import { useFormErrors, FormField, FormErrorSummary, PasswordChecklist, passwordRules, required, sameAs, minLength, ticked, type FormSchema } from '../forms'
import './ModulePage.css'
import './VetHospitals.css'
import { useTranslation } from 'react-i18next'

import { userMessage } from '../utils/userMessage'

/**
 * Accept a clinic invitation. The server says what kind of account the invited email already has (VPR-001):
 *   none  - create a veterinarian account; it waits for an admin to check the registration number;
 *   vet   - the person signs in with their own password to join; nothing about them changes;
 *   other - the email belongs to another kind of account; nothing can change here, the screen says what to do instead.
 */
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
  const [licenseNumber, setLicenseNumber] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [success, setSuccess] = useState<null | { created: boolean; accountStatus: string }>(null)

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

  const kind: 'none' | 'vet' | 'other' = invite?.account_kind === 'vet' || invite?.account_kind === 'other' ? invite.account_kind : 'none'

  const schema: FormSchema = kind === 'vet'
    ? {
        password: { id: 'invite-password', label: t('acceptInvite.existingPassword'), rules: [required(t('acceptInvite.existingPassword'))] },
      }
    : {
        licenseNumber: { id: 'invite-license', label: t('acceptInvite.licenseNumber'), rules: [required(t('acceptInvite.licenseNumber')), minLength(t('acceptInvite.licenseNumber'), 3)] },
        password: { id: 'invite-password', label: t('acceptInvite.createPassword'), rules: [passwordRules(t('acceptInvite.createPassword'))] },
        confirmPassword: { id: 'invite-confirm', label: t('acceptInvite.confirmPassword'), rules: [required(t('acceptInvite.confirmPassword')), sameAs('password')] },
        terms: { id: 'invite-terms', label: t('register.termsLink'), rules: [ticked('register.validation.acceptTermsRequired')] },
      }
  const [acceptTerms, setAcceptTerms] = useState(false)
  const form = useFormErrors(schema, { password, confirmPassword, licenseNumber, terms: String(acceptTerms) })

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.validate()) return
    setSubmitting(true); setError('')
    try {
      const res = await vetHospitalApi.acceptInvite(token, password, kind === 'none' ? licenseNumber.trim() : undefined, kind === 'none' ? acceptTerms : undefined)
      setSuccess({ created: !!res?.created, accountStatus: String(res?.accountStatus || 'active') })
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
          <h2>{success.created ? t('acceptInvite.pendingTitle') : t('acceptInvite.joinedTitle', { name: invite?.hospital_name })}</h2>
          <p>{success.created
            ? t('acceptInvite.pendingMsg', { name: invite?.hospital_name })
            : success.accountStatus === 'pending_approval' ? t('acceptInvite.joinedPendingMsg')
            : success.accountStatus === 'frozen' || success.accountStatus === 'suspended' ? t('acceptInvite.joinedPausedMsg')
            : t('acceptInvite.joinedMsg')}</p>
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

  const roleLabel = t(`acceptInvite.roles.${invite?.hospital_role || 'staff'}`, { defaultValue: (invite?.hospital_role || 'staff').replace(/_/g, ' ') })

  if (kind === 'other') {
    return (
      <div className="module-page si-933750c9">
        <div className="hb-success-card si-4b6b7fbc">
          <div className="si-fa85da6a">ℹ️</div>
          <h2>{t('acceptInvite.otherAccountTitle')}</h2>
          <p className="si-50edd4e9">{t('acceptInvite.otherAccountMsg', { email: invite?.email, name: invite?.hospital_name })}</p>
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
            {t('acceptInvite.invitedAs')} <strong className="si-ecf1d5e5">{roleLabel}</strong>
          </p>
          {invite?.hospital_city && <p className="si-5a75f861">📍 {invite.hospital_city}</p>}
        </div>

        <div className="hb-step-content si-6256dad9">
          <h3 className="si-ac75df06">{kind === 'vet' ? t('acceptInvite.signInToJoin') : t('acceptInvite.setUpAccount')}</h3>
          <p className="si-2dd99463">
            {t('acceptInvite.yourEmail')} <strong>{invite?.email}</strong>
          </p>
          {kind === 'none' && <p className="si-2dd99463">{t('acceptInvite.approvalNote')}</p>}

          {error && <div className="modal-alert error si-1cb81cae">⚠ {error}</div>}

          <form onSubmit={handleSubmit} noValidate className="si-7025369d">
            {kind === 'none' && (
              <FormField form={form} name="licenseNumber" groupClass="hb-form-group" labelClassName="form-label" label={t('acceptInvite.licenseNumber')} required>
                {p => (
                  <input
                    {...p}
                    type="text"
                    className="form-input"
                    value={licenseNumber}
                    onChange={e => setLicenseNumber(e.target.value)}
                    placeholder={t('acceptInvite.licensePlaceholder')}
                    autoComplete="off"
                  />
                )}
              </FormField>
            )}
            <FormField form={form} name="password" groupClass="hb-form-group" labelClassName="form-label" label={kind === 'vet' ? t('acceptInvite.existingPassword') : t('acceptInvite.createPassword')} required>
              {p => (
                <>
                  <PasswordInput
                    {...p}
                    className="form-input"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    placeholder={kind === 'vet' ? '' : t('acceptInvite.minChars')}
                    autoComplete={kind === 'vet' ? 'current-password' : 'new-password'}
                  />
                  {kind === 'none' && <PasswordChecklist value={password} />}
                </>
              )}
            </FormField>
            {kind === 'none' && (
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
            )}
            {kind === 'none' && (
              <FormField form={form} name="terms" variant="check" required label={(
                <>
                  {t('register.acceptPrefix')}{' '}
                  <a href="/policies/terms" target="_blank" rel="noopener noreferrer">{t('register.termsLink')}</a>
                  {' '}{t('register.acceptAnd')}{' '}
                  <a href="/policies/privacy" target="_blank" rel="noopener noreferrer">{t('register.privacyLink')}</a>
                  {' '}{t('register.acceptAnd')}{' '}
                  <a href="/policies/doctor_agreement" target="_blank" rel="noopener noreferrer">{t('register.doctorAgreementLink')}</a>
                </>
              )}>
                {p => <input {...p} type="checkbox" checked={acceptTerms} onChange={e => setAcceptTerms(e.target.checked)} />}
              </FormField>
            )}
            <FormErrorSummary form={form} />
            <button type="submit" className="btn-primary si-32d8ba6d" disabled={submitting}>
              {submitting
                ? (kind === 'vet' ? t('acceptInvite.joining') : t('acceptInvite.creatingAccount'))
                : (kind === 'vet' ? t('acceptInvite.joinClinic') : t('acceptInvite.acceptAndCreate'))}
            </button>
          </form>

          {kind === 'vet' && (
            <p className="si-f7973469">
              <Link to="/forgot-password" className="si-8cec8808">{t('acceptInvite.forgotPassword')}</Link>
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

export default AcceptInvite
