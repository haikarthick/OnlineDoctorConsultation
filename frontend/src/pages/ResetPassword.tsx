import { useState, useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import apiService from '../services/api'
import PasswordInput from '../components/PasswordInput'
import { useFormErrors, FormField, PasswordChecklist, passwordRules, required, sameAs, type FormSchema } from '../forms'
import './Auth.css'

import { userMessage } from '../utils/userMessage'
interface ResetPasswordProps {
  onGoToLogin: () => void
}

type PageState = 'validating' | 'invalid' | 'form' | 'success'

export default function ResetPassword({ onGoToLogin }: ResetPasswordProps) {
  const { t } = useTranslation()
  const [searchParams] = useSearchParams()
  const token = searchParams.get('token') || ''

  const [pageState, setPageState] = useState<PageState>('validating')
  const [invalidReason, setInvalidReason] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!token || token.length !== 64 || !/^[0-9a-fA-F]+$/.test(token)) {
      setInvalidReason(t('resetPassword.invalidToken'))
      setPageState('invalid')
      return
    }
    apiService.validateResetToken(token)
      .then(res => {
        if (res.valid) {
          setPageState('form')
        } else {
          const reasons: Record<string, string> = {
            expired: t('resetPassword.reasonExpired'),
            already_used: t('resetPassword.reasonUsed'),
            not_found: t('resetPassword.reasonInvalid'),
          }
          setInvalidReason(reasons[res.reason] || t('resetPassword.reasonInvalid'))
          setPageState('invalid')
        }
      })
      .catch(() => {
        setInvalidReason(t('resetPassword.reasonInvalid'))
        setPageState('invalid')
      })
  }, [token, t])

  const schema: FormSchema = {
    newPassword: { id: 'rp-password', label: t('resetPassword.newPasswordLabel'), rules: [passwordRules(t('resetPassword.newPasswordLabel'))] },
    confirmPassword: { id: 'rp-confirm', label: t('resetPassword.confirmPasswordLabel'), rules: [required(t('resetPassword.confirmPasswordLabel')), sameAs('newPassword')] },
  }
  const form = useFormErrors(schema, { newPassword, confirmPassword })

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (loading) return
    setError('')
    if (!form.validate()) return
    setLoading(true)
    try {
      await apiService.resetPassword(token, newPassword)
      setPageState('success')
    } catch (err: any) {
      setError(userMessage(err, 'resetPassword.genericError'))
    } finally {
      setLoading(false)
    }
  }

  const cardStyle: React.CSSProperties = {
    maxWidth: 440, width: '100%', margin: '0 auto',
    background: '#fff', borderRadius: 16,
    boxShadow: '0 20px 60px rgba(0,0,0,0.15)', padding: '40px 36px',
  }

  if (pageState === 'validating') {
    return (
      <div className="auth-page">
        <div style={cardStyle}>
          <div className="si-5a54a33c">
            <div className="loading-spinner si-9ad92aa9" />
            <p className="si-98734f9a">{t('resetPassword.validating')}</p>
          </div>
        </div>
      </div>
    )
  }

  if (pageState === 'invalid') {
    return (
      <div className="auth-page">
        <div style={cardStyle}>
          <div className="si-28dc275c">
            <div className="si-a5ea92fb">⚠️</div>
            <h1 className="si-7b1d1b94">
              {t('resetPassword.linkInvalidTitle')}
            </h1>
            <p className="si-6f3b9b7b">{invalidReason}</p>
          </div>
          <button
            className="btn btn-primary si-2f93d373"
           
            onClick={() => onGoToLogin()}
          >
            {t('resetPassword.requestNewLink')}
          </button>
          <button
            type="button"
            className="link-btn si-db073708"
           
            onClick={onGoToLogin}
          >
            ← {t('resetPassword.backToLogin')}
          </button>
        </div>
      </div>
    )
  }

  if (pageState === 'success') {
    return (
      <div className="auth-page">
        <div style={cardStyle}>
          <div className="si-1425bff3">
            <div className="si-a5ea92fb">✅</div>
            <h1 className="si-fc510996">
              {t('resetPassword.successTitle')}
            </h1>
            <p className="si-83c162f4">
              {t('resetPassword.successBody')}
            </p>
          </div>
          <button
            className="btn btn-primary si-7d984748"
           
            onClick={onGoToLogin}
          >
            {t('resetPassword.goToLogin')}
          </button>
        </div>
      </div>
    )
  }

  // pageState === 'form'
  return (
    <div className="auth-page">
      <div style={cardStyle}>
        <div className="si-28dc275c">
          <div className="si-a5ea92fb">🔒</div>
          <h1 className="si-2af23621">
            {t('resetPassword.title')}
          </h1>
          <p className="si-5cc08d30">
            {t('resetPassword.subtitle')}
          </p>
        </div>

        <form onSubmit={handleSubmit} noValidate>
          <FormField form={form} name="newPassword" label={t('resetPassword.newPasswordLabel')} required className="si-7e63ec4f" labelClassName="si-701dd00b">
            {p => (
              <>
                <PasswordInput {...p} className="form-input" value={newPassword} onChange={e => setNewPassword(e.target.value)} autoFocus autoComplete="new-password" enterKeyHint="next" />
                <PasswordChecklist value={newPassword} />
              </>
            )}
          </FormField>

          <FormField form={form} name="confirmPassword" label={t('resetPassword.confirmPasswordLabel')} required className="si-af65fe13" labelClassName="si-701dd00b">
            {p => <PasswordInput {...p} className="form-input" value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} autoComplete="new-password" enterKeyHint="done" />}
          </FormField>

          {error && (
            <div className="message error si-7e63ec4f" role="alert">{error}</div>
          )}

          <button
            type="submit"
            className="btn btn-primary si-9a254be0"
           
            disabled={loading}
            aria-busy={loading}
          >
            {loading ? (
              <span className="btn-loading">
                <span className="spinner si-d47171fc" aria-hidden="true" />
                {t('resetPassword.resetting')}
              </span>
            ) : t('resetPassword.resetBtn')}
          </button>

          <button
            type="button"
            className="link-btn si-db073708"
           
            onClick={onGoToLogin}
          >
            ← {t('resetPassword.backToLogin')}
          </button>
        </form>
      </div>
    </div>
  )
}
