import React, { useState, useEffect } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import apiService from '../services/api'
import PasswordInput from '../components/PasswordInput'
import './AcceptHospitalInvite.css'

import { userMessage } from '../utils/userMessage'
import { useFormErrors, FormField, FormErrorSummary, PasswordChecklist, RequiredLegend, required, personName, mobile, passwordRules, sameAs, ticked, cleanText, type FormSchema } from '../forms'
interface InviteInfo {
  email: string
  name: string
  position: string
  networkName: string
  hospitalName?: string
}

export default function AcceptHospitalInvite() {
  const { t } = useTranslation()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const token = searchParams.get('token') || ''

  const [step, setStep] = useState<'validating' | 'form' | 'success' | 'error'>('validating')
  const [inviteInfo, setInviteInfo] = useState<InviteInfo | null>(null)
  const [errorMsg, setErrorMsg] = useState('')
  const [formError, setFormError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [values, setForm] = useState({ firstName: '', lastName: '', phone: '', password: '', confirmPassword: '' })
  const [acceptTerms, setAcceptTerms] = useState(false)
  const schema: FormSchema = {
    firstName: { id: 'invite-first', label: t('hospitalStaff.firstName'), rules: [required(t('hospitalStaff.firstName')), personName(t('hospitalStaff.firstName'))] },
    lastName: { id: 'invite-last', label: t('hospitalStaff.lastName'), rules: [required(t('hospitalStaff.lastName')), personName(t('hospitalStaff.lastName'))] },
    phone: { id: 'invite-phone', label: t('hospitalStaff.phone'), rules: [mobile] },
    password: { id: 'invite-password', label: t('hospitalStaff.password'), rules: [passwordRules(t('hospitalStaff.password'))] },
    confirmPassword: { id: 'invite-confirm', label: t('hospitalStaff.confirmPassword'), rules: [required(t('hospitalStaff.confirmPassword')), sameAs('password')] },
    terms: { id: 'invite-terms', label: t('register.termsLink'), rules: [ticked('register.validation.acceptTermsRequired')] },
  }
  const form = useFormErrors(schema, { ...values, terms: String(acceptTerms) })

  useEffect(() => {
    if (!token) {
      setErrorMsg('No invite token found. Please use the link from your invitation email.')
      setStep('error')
      return
    }
    apiService.getStaffInviteByToken(token)
      .then(res => {
        if (res.success && res.data) {
          setInviteInfo(res.data)
          const nameParts = (res.data.name || '').trim().split(' ')
          setForm(f => ({
            ...f,
            firstName: nameParts[0] || '',
            lastName: nameParts.slice(1).join(' ') || '',
          }))
          setStep('form')
        } else {
          setErrorMsg(res.message || 'Invalid or expired invite')
          setStep('error')
        }
      })
      .catch(e => {
        setErrorMsg(userMessage(e))
        setStep('error')
      })
  }, [token])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return
    setFormError('')
    if (!form.validate()) return
    setSubmitting(true)
    try {
      const res = await apiService.acceptStaffInvite({
        token,
        first_name: cleanText(values.firstName),
        last_name: cleanText(values.lastName),
        phone: values.phone.trim(),
        password: values.password,
        acceptTerms: true,
      })
      if (res.success) {
        setStep('success')
      } else {
        setFormError(res.message || 'Failed to create account')
      }
    } catch (e: any) {
      setFormError(userMessage(e))
    } finally {
      setSubmitting(false)
    }
  }

  if (step === 'validating') {
    return (
      <div className="invite-page">
        <div className="invite-card">
          <div className="invite-logo">🐾 waytovet</div>
          <div className="loading-spinner" />
          <p>{t('hospitalStaff.validatingInvite')}</p>
        </div>
      </div>
    )
  }

  if (step === 'error') {
    return (
      <div className="invite-page">
        <div className="invite-card">
          <div className="invite-logo">🐾 waytovet</div>
          <div className="invite-error-icon">⛔</div>
          <h2>{t('hospitalStaff.invalidInvite')}</h2>
          <p className="invite-error-msg">{errorMsg}</p>
          <p className="invite-hint">{t('hospitalStaff.contactAdmin')}</p>
          <button className="invite-btn" onClick={() => navigate('/login')}>{t('hospitalStaff.goToLogin')}</button>
        </div>
      </div>
    )
  }

  if (step === 'success') {
    return (
      <div className="invite-page">
        <div className="invite-card">
          <div className="invite-logo">🐾 waytovet</div>
          <div className="invite-success-icon">✅</div>
          <h2>{t('hospitalStaff.accountCreated')}</h2>
          <p>{t('hospitalStaff.accountCreatedDesc', { network: inviteInfo?.networkName })}</p>
          <button className="invite-btn" onClick={() => navigate('/login')}>{t('hospitalStaff.proceedToLogin')}</button>
        </div>
      </div>
    )
  }

  return (
    <div className="invite-page">
      <div className="invite-card">
        <div className="invite-logo">🐾 waytovet</div>
        <div className="invite-header">
          <h2>{t('hospitalStaff.acceptInviteTitle')}</h2>
          <p>{t('hospitalStaff.acceptInviteSubtitle', { network: inviteInfo?.networkName, hospital: inviteInfo?.hospitalName || inviteInfo?.networkName })}</p>
        </div>

        <div className="invite-info-box">
          <div className="invite-info-row">
            <span className="invite-info-label">{t('hospitalStaff.email')}</span>
            <span className="invite-info-val">{inviteInfo?.email}</span>
          </div>
          <div className="invite-info-row">
            <span className="invite-info-label">{t('hospitalStaff.position')}</span>
            <span className="invite-info-val">{inviteInfo?.position}</span>
          </div>
          <div className="invite-info-row">
            <span className="invite-info-label">{t('hospitalStaff.hospital')}</span>
            <span className="invite-info-val">{inviteInfo?.hospitalName || inviteInfo?.networkName}</span>
          </div>
        </div>

        <form className="invite-form" onSubmit={handleSubmit} noValidate>
          <RequiredLegend />

          <div className="invite-form-row">
            <FormField form={form} name="firstName" groupClass="invite-form-group" label={t('hospitalStaff.firstName')} required>
              {p => <input {...p} type="text" autoComplete="given-name" enterKeyHint="next" value={values.firstName} onChange={e => setForm(f => ({ ...f, firstName: e.target.value }))} />}
            </FormField>
            <FormField form={form} name="lastName" groupClass="invite-form-group" label={t('hospitalStaff.lastName')} required>
              {p => <input {...p} type="text" autoComplete="family-name" enterKeyHint="next" value={values.lastName} onChange={e => setForm(f => ({ ...f, lastName: e.target.value }))} />}
            </FormField>
          </div>

          <FormField form={form} name="phone" groupClass="invite-form-group" label={t('hospitalStaff.phone')} optional>
            {p => <input {...p} type="tel" inputMode="tel" autoComplete="tel" enterKeyHint="next" value={values.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} placeholder="+91 9876543210" />}
          </FormField>

          <div className="invite-form-group">
            <label htmlFor="invite-email">{t('hospitalStaff.email')} <em>({t('forms.prefilled')})</em></label>
            <input id="invite-email" type="email" value={inviteInfo?.email || ''} readOnly className="invite-input-readonly" />
          </div>

          <FormField form={form} name="password" groupClass="invite-form-group" label={t('hospitalStaff.password')} required>
            {p => (
              <>
                <PasswordInput {...p} autoComplete="new-password" enterKeyHint="next" value={values.password} onChange={e => setForm(f => ({ ...f, password: e.target.value }))} />
                <PasswordChecklist value={values.password} />
              </>
            )}
          </FormField>

          <FormField form={form} name="confirmPassword" groupClass="invite-form-group" label={t('hospitalStaff.confirmPassword')} required>
            {p => <PasswordInput {...p} autoComplete="new-password" enterKeyHint="done" value={values.confirmPassword} onChange={e => setForm(f => ({ ...f, confirmPassword: e.target.value }))} />}
          </FormField>

          <div className="invite-privacy-note">
            🔒 {t('hospitalStaff.privacyNote')}
          </div>

          <FormField
            form={form}
            name="terms"
            variant="check"
            required
            label={(
              <>
                {t('register.acceptPrefix')}{' '}
                <a href="/policies/terms" target="_blank" rel="noopener noreferrer">{t('register.termsLink')}</a>
                {' '}{t('register.acceptAnd')}{' '}
                <a href="/policies/privacy" target="_blank" rel="noopener noreferrer">{t('register.privacyLink')}</a>
              </>
            )}
          >
            {p => <input {...p} type="checkbox" checked={acceptTerms} onChange={e => setAcceptTerms(e.target.checked)} />}
          </FormField>

          <FormErrorSummary form={form} />


          <div className="ff-actions">
            {formError && <div className="invite-form-error" role="alert">{formError}</div>}
            <button type="submit" className="invite-btn" disabled={submitting}>
              {submitting ? t('hospitalStaff.creating') : t('hospitalStaff.createAccount')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
