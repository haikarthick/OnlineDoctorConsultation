import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import PasswordInput from '../PasswordInput'
import { BottomSheet } from '../mobile/BottomSheet'
import { viewOnlyLock, useViewOnly } from '../../hooks/useViewOnly'
import { useFormErrors, FormField, FormErrorSummary, PasswordChecklist, passwordRules, required, sameAs, type FormSchema } from '../../forms'
import { userMessage, serverErrorCode } from '../../utils/userMessage'
import { useAuth } from '../../context/AuthContext'
import '../mobile/ownerTools.css'

/** A refusal about one field is said on that field (FRM-009); the rest (locked, demo account, acting for someone) above the button. */
const CODE_FIELD: Record<string, 'currentPassword' | 'newPassword'> = {
  AU_PW_CURRENT_WRONG: 'currentPassword',
  AU_PW_CURRENT_MISSING: 'currentPassword',
  AU_PW_SAME: 'newPassword',
  VAL_PASSWORD_SHORT: 'newPassword',
  VAL_PASSWORD_MIX: 'newPassword',
  VAL_PASSWORD_STARTER: 'newPassword',
}

/**
 * Change password (CPW-001, CPW-008): every role, in Settings > Security. Current, new and the new one again, with the live
 * checklist. On success every other device is signed out and this one keeps going with the fresh sign-in the server sent back.
 * Nothing is queued offline: the person is told it was not changed, and what they typed stays (CPW-021).
 */
export function ChangePassword() {
  const { t } = useTranslation()
  const lock = useViewOnly()
  const { user } = useAuth()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const [v, setV] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' })

  const schema: FormSchema = {
    currentPassword: { id: 'cpw-current', label: t('accountTools.pwCurrent'), rules: [required(t('accountTools.pwCurrent'))] },
    newPassword: { id: 'cpw-new', label: t('accountTools.pwNew'), rules: [passwordRules(t('accountTools.pwNew'))] },
    confirmPassword: { id: 'cpw-confirm', label: t('accountTools.pwConfirm'), rules: [required(t('accountTools.pwConfirm')), sameAs('newPassword')] },
  }
  const form = useFormErrors(schema, v)
  const set = (name: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV(prev => ({ ...prev, [name]: e.target.value }))

  const start = () => { setError(''); setDone(false); form.reset(); setV({ currentPassword: '', newPassword: '', confirmPassword: '' }); setOpen(true) }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setError('')
    if (!form.validate()) return
    setBusy(true)
    try {
      const res = await apiService.changePassword(v.currentPassword, v.newPassword)
      // This device goes on with the sign-in made after the change; every earlier one (here and elsewhere) has ended.
      if (res?.data?.token) localStorage.setItem('authToken', res.data.token)
      if (res?.data?.refreshToken) localStorage.setItem('refreshToken', res.data.refreshToken)
      // The server dropped this device's live connection with the old sign-in: reconnect it now with the new one.
      window.dispatchEvent(new Event('waytovet:signin-renewed'))
      setOpen(false)
      setDone(true)
      setV({ currentPassword: '', newPassword: '', confirmPassword: '' })
      form.reset()
    } catch (err: any) {
      const code = serverErrorCode(err)
      const field = code ? CODE_FIELD[code] : undefined
      if (!err?.response) setError(t('accountTools.pwOffline'))
      else if (field) form.setServerError(field, userMessage(err, 'accountTools.pwFailed'))
      else setError(userMessage(err, 'accountTools.pwFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="cpw">
      {done && <p className="success-message" role="status">{t('accountTools.pwDone')}</p>}
      <button type="button" className="btn btn-primary" onClick={start} {...lock}>{t('settings.security.changePassword')}</button>
      <BottomSheet open={open} title={t('settings.security.changePassword')} onClose={() => { if (!busy) setOpen(false) }}>
        <form className="ot-sheet" onSubmit={submit} noValidate>
          {/* the account's user name, unseen, so the phone's password manager saves the new password against this account */}
          <input type="text" name="username" autoComplete="username" value={user?.email || user?.phone || ''} readOnly hidden />
          <FormField form={form} name="currentPassword" label={t('accountTools.pwCurrent')} required>
            {p => <PasswordInput {...p} className="form-input" value={v.currentPassword} onChange={set('currentPassword')} autoComplete="current-password" enterKeyHint="next" autoFocus />}
          </FormField>
          <FormField form={form} name="newPassword" label={t('accountTools.pwNew')} required>
            {p => (
              <>
                <PasswordInput {...p} className="form-input" value={v.newPassword} onChange={set('newPassword')} autoComplete="new-password" enterKeyHint="next" />
                <PasswordChecklist value={v.newPassword} />
              </>
            )}
          </FormField>
          <FormField form={form} name="confirmPassword" label={t('accountTools.pwConfirm')} required>
            {p => <PasswordInput {...p} className="form-input" value={v.confirmPassword} onChange={set('confirmPassword')} autoComplete="new-password" enterKeyHint="done" />}
          </FormField>
          <p className="ff-hint">{t('accountTools.pwForgot')}</p>
          <FormErrorSummary form={form} />
          {error && <div className="ot-error" role="alert">{error}</div>}
          <div className="ot-actions">
            <button type="button" className="module-btn" onClick={() => setOpen(false)} disabled={busy}>{t('common.cancel')}</button>
            <button type="submit" className="module-btn primary" aria-busy={busy} disabled={busy} {...viewOnlyLock()}>
              {busy ? t('accountTools.pwSaving') : t('settings.security.changePassword')}
            </button>
          </div>
        </form>
      </BottomSheet>
    </div>
  )
}

export default ChangePassword
