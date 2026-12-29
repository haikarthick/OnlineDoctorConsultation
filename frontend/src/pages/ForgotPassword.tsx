import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../services/api'
import { userMessage } from '../utils/userMessage'
import { useFormErrors, FormField, required, email as emailRule, cleanEmail, type FormSchema } from '../forms'
import './Auth.css'

interface ForgotPasswordProps {
  onGoToLogin: () => void
}

export default function ForgotPassword({ onGoToLogin }: ForgotPasswordProps) {
  const { t } = useTranslation()
  const [email, setEmail] = useState('')
  const [loading, setLoading] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState('')
  const schema: FormSchema = { email: { id: 'fp-email', label: t('forgotPassword.emailLabel'), rules: [required(t('forgotPassword.emailLabel')), emailRule] } }
  const form = useFormErrors(schema, { email })

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (loading) return
    if (!form.validate()) return
    setLoading(true)
    setError('')
    try {
      await apiService.forgotPassword(cleanEmail(email))
      setSubmitted(true)
    } catch (err) {
      // The server answers every address the same way, so a failure here (no connection, too many tries, a server fault)
      // says nothing about whether an account exists - and saying "sent" would leave the person waiting for nothing.
      setError(userMessage(err, 'common.failedToLoad'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-card si-b7fe9f74">
        <div className="si-28dc275c">
          <div className="si-a5ea92fb">🔑</div>
          <h1 className="si-2af23621">
            {t('forgotPassword.title')}
          </h1>
          <p className="si-5cc08d30">
            {t('forgotPassword.subtitle')}
          </p>
        </div>

        {submitted ? (
          <div>
            <div className="si-9a2d5efa">
              <div className="si-d34c4c42">✉️</div>
              <p className="si-dde48169">
                {t('forgotPassword.successTitle')}
              </p>
              <p className="si-0f7f24f4">
                {t('forgotPassword.successBody')}
              </p>
            </div>
            <p className="si-a4246cfc">
              {t('forgotPassword.spamHint')}
            </p>
            <button
              className="btn btn-outline si-7d984748"
             
              onClick={onGoToLogin}
            >
              ← {t('forgotPassword.backToLogin')}
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} noValidate>
            <FormField form={form} name="email" label={t('forgotPassword.emailLabel')} required className="si-478be2e9" labelClassName="si-701dd00b">
              {p => (
                <input
                  {...p}
                  type="email"
                  inputMode="email"
                  className="form-input si-3ebd46a5"
                  placeholder={t('register.emailPlaceholder')}
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  autoFocus
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="send"
                />
              )}
            </FormField>
            {error && <p className="cd-note is-error" role="alert">{error}</p>}
            <button
              type="submit"
              className="btn btn-primary si-9a254be0"
             
              disabled={loading}
              aria-busy={loading}
            >
              {loading ? (
                <span className="btn-loading">
                  <span className="spinner si-d47171fc" aria-hidden="true" />
                  {t('forgotPassword.sending')}
                </span>
              ) : t('forgotPassword.sendLink')}
            </button>
            <button
              type="button"
              className="link-btn si-db073708"
             
              onClick={onGoToLogin}
            >
              ← {t('forgotPassword.backToLogin')}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
