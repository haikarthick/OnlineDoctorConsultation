import React from 'react'
import { useTranslation } from 'react-i18next'
import PasswordInput from '../PasswordInput'
import type { User } from './userManagementShared'
import { useFormErrors, FormField, PasswordChecklist, passwordRules, type FormSchema } from '../../forms'

interface ResetPasswordModalProps {
  showResetPasswordModal: User | null
  setShowResetPasswordModal: (u: User | null) => void
  resetPasswordMsg: string
  resetPasswordValue: string
  setResetPasswordValue: (v: string) => void
  resetPasswordSaving: boolean
  /** A refusal, shown inside this window (the page behind it is covered). */
  resetPasswordError: string
  onConfirm: () => void
}

const ResetPasswordModal: React.FC<ResetPasswordModalProps> = ({
  showResetPasswordModal, setShowResetPasswordModal, resetPasswordMsg, resetPasswordValue,
  setResetPasswordValue, resetPasswordSaving, resetPasswordError, onConfirm,
}) => {
  const { t } = useTranslation()
  const label = t('userManagement.resetPasswordLabel')
  // The one password rule, the same as registration and the server (CPW-005).
  const schema: FormSchema = { password: { label, rules: [passwordRules(label)] } }
  const form = useFormErrors(schema, { password: resetPasswordValue })
  if (!showResetPasswordModal) return null
  return (
    <div className="modal-overlay" onClick={() => setShowResetPasswordModal(null)}>
      <div className="modal si-25615047" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h2>🔒 {t('userManagement.resetPasswordTitle')} - {showResetPasswordModal.firstName} {showResetPasswordModal.lastName}</h2>
          <button className="modal-close" onClick={() => setShowResetPasswordModal(null)}>✕</button>
        </div>
        <div className="modal-body">
          {resetPasswordMsg && <div className="module-alert success si-bab8e8bc" role="status">{resetPasswordMsg}</div>}
          {resetPasswordError && <div className="module-alert error" role="alert">{resetPasswordError}</div>}
          <FormField form={form} name="password" label={label} required>
            {p => (
              <PasswordInput
                {...p}
                className="form-input"
                value={resetPasswordValue}
                onChange={e => setResetPasswordValue(e.target.value)}
                autoComplete="new-password"
              />
            )}
          </FormField>
          <PasswordChecklist value={resetPasswordValue} />
          <div className="si-f5f9f5f6">
            <button className="btn btn-outline" onClick={() => setShowResetPasswordModal(null)}>{t('userManagement.cancel')}</button>
            <button
              className="btn btn-primary"
              disabled={resetPasswordSaving}
              onClick={() => { if (form.validate()) onConfirm() }}
            >
              {resetPasswordSaving ? t('userManagement.saving') : t('userManagement.resetPasswordBtn')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

export default ResetPasswordModal
