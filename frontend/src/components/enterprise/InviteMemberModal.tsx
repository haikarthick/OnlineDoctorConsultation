import React, { useState } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { BottomSheet } from '../mobile/BottomSheet'
import { ChipSelect } from '../mobile/ChipSelect'
import { userMessage } from '../../utils/userMessage'
import { InviteResult, InviteResultNotice } from './InviteResultNotice'
import { useFormErrors, FormField, FormErrorSummary, isBlank, mobile, email as emailRule, cleanText, cleanEmail, type FormSchema, type Rule } from '../../forms'

/**
 * Invite a person to the farm by mobile number and/or email, with a role. Nobody asks to join: the owner
 * (or a manager, for the roles below a manager) invites. The roles offered are the ones the signed-in
 * person may give - a manager is not offered "manager". On success it shows what happened (text sent or
 * not, email sent or not) and the link, so the invitation can still be shared by hand.
 */
export const InviteMemberModal: React.FC<{
  enterpriseId: string
  /** Role values the signed-in person may give. */
  roles: string[]
  onClose: () => void
  /** Called after an invitation was created, so the list can refresh. */
  onInvited: () => void
}> = ({ enterpriseId, roles, onClose, onInvited }) => {
  const { t } = useTranslation()
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [role, setRole] = useState(roles.includes('worker') ? 'worker' : roles[0] || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<InviteResult | null>(null)

  // Either a mobile number or an email is enough; the sentence sits on the phone box until one of them is given (FRM-017).
  const needContact: Rule = (v, vals) => (isBlank(v) && isBlank(vals.email) ? { key: 'farmTeam.needContact' } : mobile(v, vals))
  const schema: FormSchema = {
    phone: { id: 'invite-phone', label: t('farmTeam.phone'), rules: [needContact] },
    email: { id: 'invite-email', label: t('farmTeam.email'), rules: [emailRule] },
  }
  const form = useFormErrors(schema, { phone, email })

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setError('')
    if (!form.validate()) return
    setBusy(true)
    try {
      const res = await apiService.inviteToFarm(enterpriseId, { phone: phone.trim() || undefined, email: cleanEmail(email) || undefined, name: cleanText(name) || undefined, role })
      setResult({ ...res.data, who: cleanText(name) || phone.trim() || cleanEmail(email) })
      onInvited()
    } catch (err) {
      setError(userMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <BottomSheet open title={t('farmTeam.inviteTitle')} onClose={onClose}>
      {result ? (
        <div className="team-invite-sheet">
          <InviteResultNotice result={result} />
          <button type="button" className="btn btn-primary" onClick={onClose}>{t('mobileUi.close')}</button>
        </div>
      ) : (
        <form className="team-invite-sheet" onSubmit={submit} noValidate>
          <p className="team-invite-hint">{t('farmTeam.inviteHint')}</p>
          <FormField form={form} name="phone" label={t('farmTeam.phone')}>
            {p => <input {...p} className="module-input" type="tel" inputMode="tel" autoComplete="off" enterKeyHint="next" value={phone} onChange={e => setPhone(e.target.value)} placeholder="98765 43210" />}
          </FormField>
          <FormField form={form} name="email" label={t('farmTeam.email')}>
            {p => <input {...p} className="module-input" type="email" inputMode="email" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="next" value={email} onChange={e => setEmail(e.target.value)} placeholder="name@example.com" />}
          </FormField>
          <div className="form-group">
            <label htmlFor="invite-name">{t('farmTeam.name')}</label>
            <input id="invite-name" className="module-input" type="text" autoComplete="off" value={name} onChange={e => setName(e.target.value)} />
          </div>
          <ChipSelect
            label={t('farmTeam.role')}
            options={roles.map(r => ({ value: r, label: t(`farmTeam.roles.${r}`) }))}
            value={role}
            onChange={setRole}
          />
          {role && <p className="team-invite-role-help">{t(`farmTeam.roleHelp.${role}`)}</p>}
          <FormErrorSummary form={form} />
          {error && <div className="alert alert-error" role="alert">{error}</div>}
          <div className="team-invite-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose}>{t('farmTeam.cancel')}</button>
            <button type="submit" className="btn btn-primary" disabled={busy} {...viewOnlyLock()}>{busy ? t('farmTeam.sending') : t('farmTeam.send')}</button>
          </div>
        </form>
      )}
    </BottomSheet>
  )
}
