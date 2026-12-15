import { useState, useEffect, useRef } from 'react'
import { takeSessionEnded } from '../utils/returnPath'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../context/AuthContext'
import PasswordInput from '../components/PasswordInput'
import { WayToVetLogo } from '../components/WayToVetLogo'
import './Auth.css'

import { userMessage } from '../utils/userMessage'
import { useFormErrors, FormField, requiredMsg, emailOrMobile, cleanEmail, type FormSchema } from '../forms'
interface LoginProps {
  onSwitchToRegister: () => void
  onGoHome?: () => void
  onForgotPassword?: () => void
}

export default function Login({ onSwitchToRegister, onGoHome, onForgotPassword }: LoginProps) {
  const { login } = useAuth()
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState('')
  // Signed out because the session ended while working: explain, instead of silently showing sign-in.
  const [sessionEnded] = useState(takeSessionEnded)
  // Set when the credentials were CORRECT but the account is blocked (pending_approval /
  // frozen / suspended). That is not a mistake the user can fix by retrying, so it must not
  // be rendered as a red failure alongside "wrong password".
  const [accountStatus, setAccountStatus] = useState('')
  const [loading, setLoading] = useState(false)
  const [loggedIn, setLoggedIn] = useState(false)
  const [dbWaking, setDbWaking] = useState(false)
  const [retryCountdown, setRetryCountdown] = useState(0)
  const autoRetryRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => {
    return () => {
      if (autoRetryRef.current) clearTimeout(autoRetryRef.current)
      if (countdownRef.current) clearInterval(countdownRef.current)
    }
  }, [])

  const scheduleAutoRetry = (email: string, password: string, seconds: number) => {
    setRetryCountdown(seconds)
    if (countdownRef.current) clearInterval(countdownRef.current)
    countdownRef.current = setInterval(() => {
      setRetryCountdown(prev => {
        if (prev <= 1) {
          clearInterval(countdownRef.current!)
          return 0
        }
        return prev - 1
      })
    }, 1000)

    if (autoRetryRef.current) clearTimeout(autoRetryRef.current)
    autoRetryRef.current = setTimeout(() => attemptLogin(email, password, true), seconds * 1000)
  }

  // Both boxes are checked together when Sign In is pressed; each says what to do in the person's language (FRM-002/003/015).
  const schema: FormSchema = {
    identifier: { id: 'login-email', label: t('login.email'), rules: [requiredMsg('forms.loginIdRequired'), emailOrMobile('forms.loginIdFormat')] },
    password: { id: 'login-password', label: t('login.password'), rules: [requiredMsg('forms.loginPasswordRequired')] },
  }
  const form = useFormErrors(schema, { identifier: email, password })

  const attemptLogin = async (email: string, password: string, isAutoRetry = false) => {
    setLoading(true)
    if (!isAutoRetry) {
      setMessage('')
      setAccountStatus('')
      setDbWaking(false)
      setRetryCountdown(0)
      if (autoRetryRef.current) clearTimeout(autoRetryRef.current)
      if (countdownRef.current) clearInterval(countdownRef.current)
    }

    try {
      await login(email, password)
      setLoggedIn(true)
      setMessage(t('login.success'))
      setDbWaking(false)
    } catch (error) {
      const msg = userMessage(error, 'login.error')
      const status = (error as { accountStatus?: string })?.accountStatus || ''
      if (msg.toLowerCase().includes('database is not ready') || msg.toLowerCase().includes('not ready yet')) {
        setDbWaking(true)
        setMessage('')
        scheduleAutoRetry(email, password, 30)
      } else {
        setDbWaking(false)
        setAccountStatus(status)
        setMessage(msg)
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="auth-page login-page">
      <div className="login-wrapper">
        {/* Left brand panel */}
        <div className="login-brand">
          <div className="login-brand-inner">
            <div className="login-logo">
              <WayToVetLogo size={64} variant="mark" title="waytovet" />
            </div>
            <h2>waytovet</h2>
            <p className="login-tagline">{t('login.welcome')}</p>
            <div className="login-features">
              <div className="login-feat"><span className="login-feat-check">✓</span><span>{t('login.features.consultations')}</span></div>
              <div className="login-feat"><span className="login-feat-check">✓</span><span>{t('login.features.vets')}</span></div>
              <div className="login-feat"><span className="login-feat-check">✓</span><span>{t('login.features.response')}</span></div>
              <div className="login-feat"><span className="login-feat-check">✓</span><span>{t('login.features.security')}</span></div>
              <div className="login-feat"><span className="login-feat-check">✓</span><span>{t('login.features.records')}</span></div>
              <div className="login-feat"><span className="login-feat-check">✓</span><span>{t('login.features.hospitalNetwork')}</span></div>
            </div>
            <div className="login-trust">
              <span>{t('login.trust')}</span>
            </div>
          </div>
        </div>

        {/* Right form panel */}
        <div className="login-form-panel">
          <div className="login-topbar">
            {onGoHome && <button className="back-home-btn" onClick={onGoHome} title={t('login.backHome')}>{t('login.backHome')}</button>}
            <button className="browse-marketplace-link" onClick={() => navigate('/browse-marketplace')}>🏪 {t('publicMarketplace.homeCta.browseNow')}</button>
            <span className="login-topbar-register">{t('login.newHere')} <button className="link-btn" onClick={onSwitchToRegister}>{t('login.createAccount')}</button></span>
          </div>

          <div className="login-form-center">
            <div className="login-form-header">
              <h1>{t('login.title')}</h1>
              <p>{t('login.subtitle')}</p>
            </div>

            <div className="hospital-callout si-1cb81cae" role="note">
              <span className="hospital-callout-icon">🏥</span>
              <div className="hospital-callout-body">
                <strong>{t('login.hospitalStaffTitle')}</strong>
                <p>{t('login.hospitalStaffDesc')}</p>
              </div>
            </div>

            {dbWaking && (
              <div className="message db-waking" role="status" aria-live="polite">
                <span className="spinner si-50a892c0" aria-hidden="true" />
                {t('login.dbWakingUp', { countdown: retryCountdown })}
                <br />
                <small className="si-f340ef6a">{t('login.dbWakingUpNote')}</small>
              </div>
            )}

            {/* Credentials were right; the account is simply not usable yet. Rendered as its
                own panel because the single most important thing to communicate - especially
                for pending_approval - is that nothing is broken and there is nothing to retry.
                A red "Login failed" here is what drove people to register a second time. */}
            {message && accountStatus && (
              <div className="message account-status" role="status" aria-live="polite">
                <div className="account-status-icon" aria-hidden="true">
                  {accountStatus === 'pending_approval' ? '📋' : '🔒'}
                </div>
                <div className="account-status-body">
                  <strong className="account-status-title">
                    {accountStatus === 'pending_approval'
                      ? t('login.pendingTitle')
                      : t('login.blockedTitle')}
                  </strong>
                  <p className="account-status-text">{message}</p>
                  {accountStatus === 'pending_approval' && (
                    <p className="account-status-note">{t('login.pendingNoReRegister')}</p>
                  )}
                </div>
              </div>
            )}

            {sessionEnded && !message && (
              <div className="session-ended" role="status">{t('routeErrors.sessionExpired')}</div>
            )}

            {message && !accountStatus && (
              <div
                className={`message ${loggedIn ? 'success' : 'error'}`}
                role={loggedIn ? 'status' : 'alert'}
              >
                {message}
              </div>
            )}

            <form
              onSubmit={e => { e.preventDefault(); if (loading) return; if (!form.validate()) return; attemptLogin(cleanEmail(email), password) }}
              className="login-form"
              aria-label={t('login.signIn')}
              noValidate
            >
              <FormField form={form} name="identifier" label={t('login.email')}>
                {p => (
                  <input
                    {...p}
                    type="text"
                    inputMode="email"
                    placeholder={t('login.identifierPlaceholder')}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="next"
                  />
                )}
              </FormField>

              <FormField
                form={form}
                name="password"
                label={t('login.password')}
                labelAside={onForgotPassword && (
                  <button type="button" className="link-btn si-c87a3f67" onClick={onForgotPassword}>
                    {t('login.forgotPassword')}
                  </button>
                )}
              >
                {p => (
                  <PasswordInput
                    {...p}
                    placeholder={t('login.passwordPlaceholder')}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                    enterKeyHint="go"
                  />
                )}
              </FormField>

              <button type="submit" className="btn btn-primary login-submit" disabled={loading} aria-busy={loading}>
                {loading ? (
                  <span className="btn-loading"><span className="spinner" aria-hidden="true" /> {t('login.signingIn')}</span>
                ) : (
                  t('login.signIn')
                )}
              </button>
            </form>

            <div className="login-footer">
              <span>{t('login.noAccount')}</span>
              <button className="link-btn" onClick={onSwitchToRegister}>{t('login.createFree')}</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
