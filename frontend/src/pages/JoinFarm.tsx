import React, { useEffect, useState } from 'react'
import { resetOnFarmTeamCache } from '../hooks/useOnFarmTeam'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import apiService from '../services/api'
import { useAuth } from '../context/AuthContext'
import PasswordInput from '../components/PasswordInput'
import { userMessage } from '../utils/userMessage'
import { useFormErrors, FormField, FormErrorSummary, PasswordChecklist, RequiredLegend, required, personName, email as emailRule, passwordRules, cleanText, cleanEmail, type FormSchema } from '../forms'
import './ModulePage.css'

interface Preview {
  farmName: string; role: string; inviterName: string | null; inviteeName: string | null
  problem: string | null; problemCode?: string | null; hasAccount: boolean; sentTo: string | null; byPhone: boolean; byEmail: boolean
}

/**
 * The page an invitation link opens (public). It shows who invited the person to which farm and as what,
 * then the one thing they can do next:
 *   - already signed in            -> accept or decline
 *   - has an account, signed out   -> sign in (and come straight back here)
 *   - no account                   -> create one (the link proves they hold the number / email it went to)
 * Anything wrong with the link (expired, cancelled, used) is said in words, with what to do.
 */
const JoinFarm: React.FC = () => {
  const { t } = useTranslation()
  const [params] = useSearchParams()
  const token = params.get('token') || ''
  const navigate = useNavigate()
  const location = useLocation()
  const { isAuthenticated, login } = useAuth()

  const [preview, setPreview] = useState<Preview | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<'joined' | 'declined' | null>(null)
  const [first, setFirst] = useState('')
  const [last, setLast] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  // The create-account form: each box says what it needs, nothing goes dead (FRM-001/002/016).
  const schema: FormSchema = {
    first: { id: 'join-first', label: t('farmTeam.join.firstName'), rules: [required(t('farmTeam.join.firstName')), personName(t('farmTeam.join.firstName'))] },
    last: { id: 'join-last', label: t('farmTeam.join.lastName'), rules: [personName(t('farmTeam.join.lastName'), 1)] },
    email: { id: 'join-email', label: t('farmTeam.join.email'), rules: [emailRule] },
    password: { id: 'join-password', label: t('farmTeam.join.password'), rules: [passwordRules(t('farmTeam.join.password'))] },
  }
  const form = useFormErrors(schema, { first, last, email, password })

  useEffect(() => {
    if (!token) { setLoading(false); return }
    apiService.previewFarmInvitation(token)
      .then((res: any) => setPreview(res.data))
      .catch(err => setError(userMessage(err)))
      .finally(() => setLoading(false))
  }, [token])

  const role = preview ? t(`farmTeam.roles.${preview.role}`, { defaultValue: preview.role }) : ''
  const sentence = preview
    ? (preview.inviterName
      ? t('farmTeam.join.invitedBy', { inviter: preview.inviterName, farm: preview.farmName, role })
      : t('farmTeam.join.invitedNoName', { farm: preview.farmName, role }))
    : ''

  const answer = async (accept: boolean) => {
    setBusy(true); setError('')
    try {
      if (accept) { await apiService.acceptFarmInvitation(token); resetOnFarmTeamCache() }
      else await apiService.declineFarmInvitation(token)
      setDone(accept ? 'joined' : 'declined')
    } catch (err) {
      setError(userMessage(err))
    } finally { setBusy(false) }
  }

  const register = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setError('')
    if (!form.validate()) return
    setBusy(true)
    try {
      const res = await apiService.registerFromFarmInvitation({ token, firstName: cleanText(first), lastName: cleanText(last), password, email: cleanEmail(email) || undefined })
      // The account exists and they are on the farm: sign them in with the number / email the invitation went to.
      await login(res.data.identifier, password)
    } catch (err) {
      setError(userMessage(err))
      setBusy(false)
    }
  }

  const goHome = () => navigate(isAuthenticated ? '/dashboard' : '/')

  if (loading) return <div className="module-page"><div className="loading-spinner">{t('farmTeam.join.loading')}</div></div>

  return (
    <div className="module-page join-farm">
      <div className="card join-farm-card">
        <h1 className="join-farm-title">🐄 {t('farmTeam.join.title')}</h1>

        {!token && <p role="alert">{t('farmTeam.join.noToken')}</p>}
        {error && !preview && <p role="alert">{error}</p>}

        {preview && done === 'joined' && (
          <>
            <p className="join-farm-ok" role="status">✓ {t('farmTeam.join.joined', { farm: preview.farmName })}</p>
            <button type="button" className="btn btn-primary" onClick={() => navigate('/enterprises')}>{t('farmTeam.join.openFarm')}</button>
          </>
        )}
        {preview && done === 'declined' && (
          <>
            <p role="status">{t('farmTeam.join.declined')}</p>
            <button type="button" className="btn btn-secondary" onClick={goHome}>{t('farmTeam.join.home')}</button>
          </>
        )}

        {preview && !done && (
          <>
            <p className="join-farm-sentence">{sentence}</p>
            {preview.sentTo && <p className="join-farm-sent">{t('farmTeam.join.sentTo', { to: preview.sentTo })}</p>}

            {preview.problem ? (
              <>
                <p role="alert">{preview.problemCode ? t(`serverMessages.${preview.problemCode}`) : preview.problem}</p>
                <button type="button" className="btn btn-secondary" onClick={goHome}>{t('farmTeam.join.home')}</button>
              </>
            ) : (
              <>
                {error && <div className="alert alert-error" role="alert">{error}</div>}

                {isAuthenticated && (
                  <div className="join-farm-actions">
                    <button type="button" className="btn btn-primary" disabled={busy} onClick={() => answer(true)}>{busy ? t('farmTeam.join.working') : t('farmTeam.join.accept')}</button>
                    <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => answer(false)}>{t('farmTeam.join.decline')}</button>
                  </div>
                )}

                {!isAuthenticated && preview.hasAccount && (
                  <>
                    <p>{t('farmTeam.join.haveAccount')}</p>
                    <button type="button" className="btn btn-primary" onClick={() => navigate('/login', { state: { from: location } })}>{t('farmTeam.join.signIn')}</button>
                  </>
                )}

                {!isAuthenticated && !preview.hasAccount && (
                  <form className="join-farm-form" onSubmit={register} noValidate>
                    <h2 className="join-farm-subtitle">{t('farmTeam.join.createTitle')}</h2>
                    <RequiredLegend />
                    <FormField form={form} name="first" label={t('farmTeam.join.firstName')} required>
                      {p => <input {...p} className="module-input" type="text" autoComplete="given-name" enterKeyHint="next" value={first} onChange={e => setFirst(e.target.value)} />}
                    </FormField>
                    <FormField form={form} name="last" label={t('farmTeam.join.lastName')}>
                      {p => <input {...p} className="module-input" type="text" autoComplete="family-name" enterKeyHint="next" value={last} onChange={e => setLast(e.target.value)} />}
                    </FormField>
                    {!preview.byEmail && (
                      <FormField form={form} name="email" label={t('farmTeam.join.email')} optional>
                        {p => <input {...p} className="module-input" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="next" value={email} onChange={e => setEmail(e.target.value)} />}
                      </FormField>
                    )}
                    <FormField form={form} name="password" label={t('farmTeam.join.password')} required>
                      {p => (
                        <>
                          <PasswordInput {...p} value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" enterKeyHint="done" />
                          <PasswordChecklist value={password} />
                        </>
                      )}
                    </FormField>
                    <FormErrorSummary form={form} />

                    <div className="ff-actions">
                      <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? t('farmTeam.join.working') : t('farmTeam.join.create')}</button>
                    </div>
                  </form>
                )}
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}

export default JoinFarm
