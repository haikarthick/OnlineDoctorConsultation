import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../context/AuthContext'
import { useGroomingEnabled } from '../hooks/useGroomingEnabled'
import PasswordInput from '../components/PasswordInput'
import { WayToVetLogo } from '../components/WayToVetLogo'
import './Auth.css'

import { userMessage, serverErrorCode } from '../utils/userMessage'
import {
  useFormErrors, FormField, FormErrorSummary, PasswordChecklist, RequiredLegend,
  required, personName, email as emailRule, mobile, passwordRules, sameAs, ticked, minLength, numberBetween,
  cleanText, cleanEmail, type FormSchema,
} from '../forms'
import { SERVER_CODE_FIELD } from '../forms/serverFields'
import { firstError } from '../forms/rules'
import apiService from '../services/api'

/** FRM-024: a random id for this visit to the page, so a start and a finish can be matched without knowing who it was. */
function visitKey(): string {
  const KEY = 'waytovet.regVisit'
  try {
    const have = window.sessionStorage.getItem(KEY)
    if (have) return have
    const made = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID() : `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
    window.sessionStorage.setItem(KEY, made)
    return made
  } catch {
    return `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
  }
}
interface RegisterProps {
  onSwitchToLogin: () => void
  onGoHome?: () => void
}

/**
 * Roles a landing page may preselect via ?role=. Deliberately a whitelist rather
 * than trusting the query string - the value goes straight into the role field,
 * and only self-registerable roles belong here.
 */
const PRESELECTABLE_ROLES = ['pet_owner', 'farmer', 'veterinarian', 'corporate_admin', 'groomer']

export default function Register({ onSwitchToLogin, onGoHome }: RegisterProps) {
  const { register } = useAuth()
  const { t } = useTranslation()
  const [searchParams] = useSearchParams()
  const requestedRole = searchParams.get('role')
  const [formData, setFormData] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    password: '',
    confirmPassword: '',
    // "List your business" on the home page links here as ?role=groomer, so the
    // visitor lands on the right form instead of having to find the role again.
    role: requestedRole && PRESELECTABLE_ROLES.includes(requestedRole) ? requestedRole : 'pet_owner',
    // Vet-specific
    licenseNumber: '',
    yearsOfExperience: '',
    specializations: '',
    qualifications: '',
    clinicName: '',
    consultationFee: '',
  })
  const [message, setMessage] = useState('')
  const [messageType, setMessageType] = useState<'success' | 'error' | 'pending'>('error')
  const [loading, setLoading] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [acceptTerms, setAcceptTerms] = useState(false)

  // Grooming & Spa is dark-launched behind `grooming.enabled`; only offer the role when the
  // module is actually live, otherwise the account would land on a workspace that 404s.
  const { enabled: groomingEnabled } = useGroomingEnabled()

  const isVet = formData.role === 'veterinarian'
  const isCorporate = formData.role === 'corporate_admin'
  const isGroomer = formData.role === 'groomer'
  // groomer self-registers ACTIVE - verification happens per business, not per account
  // (migration 030 + UserService.createUser's pendingRoles list).
  const isPendingRole = isVet || isCorporate

  // If the flag flips off (or the probe resolves late) while 'groomer' is selected, fall back to
  // the default role so the form can never submit a role the backend will reject.
  useEffect(() => {
    if (!groomingEnabled && formData.role === 'groomer') {
      setFormData(prev => ({ ...prev, role: 'pet_owner' }))
    }
  }, [groomingEnabled, formData.role])

  // FRM-024: measuring only (field names, never values); best-effort, never shown to the person.
  const visit = useRef<string>('')
  const startedRef = useRef(false)
  const measure = (event: 'start' | 'refused' | 'finished', extra: { fields?: string[]; source?: 'form' | 'server' } = {}) => {
    if (!visit.current) visit.current = visitKey()
    void apiService.registrationEvent({ visitKey: visit.current, event, role: formData.role, ...extra })
  }

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target
    if (!startedRef.current && name !== 'role') { startedRef.current = true; measure('start') }
    setFormData(prev => ({ ...prev, [name]: value }))
  }

  // What each field needs, in the person's words (FRM-002/003). Built per render because the labels follow the language.
  const schema: FormSchema = {
    firstName: { id: 'reg-firstName', label: t('register.firstName'), rules: [required(t('register.firstName')), personName(t('register.firstName'))] },
    lastName: { id: 'reg-lastName', label: t('register.lastName'), rules: [personName(t('register.lastName'), 1)] },
    email: { id: 'reg-email', label: t('register.email'), rules: [required(t('register.email')), emailRule] },
    phone: { id: 'reg-phone', label: t('register.phone'), rules: [required(t('register.phone')), mobile] },
    ...(isVet ? { licenseNumber: { id: 'reg-license', label: t('register.licenseNumber'), rules: [required(t('register.licenseNumber')), minLength(t('register.licenseNumber'), 3)] } } : {}),
    ...(isVet ? { yearsOfExperience: { id: 'reg-experience', label: t('register.yearsExperience'), rules: [numberBetween(t('register.yearsExperience'), 0, 60)] } } : {}),
    ...(isVet ? { consultationFee: { id: 'reg-fee', label: t('register.consultationFee'), rules: [numberBetween(t('register.consultationFee'), 0, 1000000)] } } : {}),
    password: { id: 'reg-password', label: t('register.password'), rules: [passwordRules(t('register.password'))] },
    confirmPassword: { id: 'reg-confirmPassword', label: t('register.confirmPassword'), rules: [required(t('register.confirmPassword')), sameAs('password')] },
    terms: { id: 'reg-terms', label: t('register.termsLink'), rules: [ticked('register.validation.acceptTermsRequired')] },
  }
  const form = useFormErrors(schema, { ...formData, terms: String(acceptTerms) })

  // A message about the whole form (not one field) sits above the button the person just pressed and is brought into view.
  const messageRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (message && messageRef.current && typeof messageRef.current.scrollIntoView === 'function') {
      const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
      messageRef.current.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' })
    }
  }, [message])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (loading) return
    setMessage('')
    // Every field is checked at once; each bad one is marked and the first is in view (never a silent button).
    if (!form.validate()) {
      const values: Record<string, unknown> = { ...formData, terms: String(acceptTerms) }
      measure('refused', { fields: Object.keys(schema).filter(n => !!firstError(schema[n].rules, String(values[n] ?? ''), values)) })
      return
    }
    setLoading(true)

    try {
      const payload: any = {
        firstName: cleanText(formData.firstName),
        lastName: cleanText(formData.lastName),
        email: cleanEmail(formData.email),
        phone: formData.phone.trim(),
        password: formData.password,
        confirmPassword: formData.confirmPassword,
        role: formData.role,
        acceptTerms: true,
      }
      if (isVet) {
        payload.licenseNumber = formData.licenseNumber.trim()
        if (formData.yearsOfExperience) payload.yearsOfExperience = Number(formData.yearsOfExperience)
        if (formData.specializations) payload.specializations = formData.specializations.split(',').map((s: string) => s.trim()).filter(Boolean)
        if (formData.qualifications) payload.qualifications = formData.qualifications.split(',').map((s: string) => s.trim()).filter(Boolean)
        if (formData.clinicName) payload.clinicName = formData.clinicName.trim()
        if (formData.consultationFee) payload.consultationFee = Number(formData.consultationFee)
      }

      const result = await register(payload)

      measure('finished')
      // Backend returns { pending: true } for roles needing admin approval
      if (result?.pending) {
        setSubmitted(true)
        setMessageType('pending')
        setMessage('')
      } else {
        setMessageType('success')
        setMessage(t('register.success'))
      }
    } catch (error) {
      const text = userMessage(error, 'register.error')
      const code = serverErrorCode(error)
      const field = code ? SERVER_CODE_FIELD[code] : undefined
      measure('refused', { fields: [field && field in schema ? field : 'other'], source: 'server' })
      if (field && field in schema) {
        // e.g. "that email is already registered": said on the email field, where it can be fixed.
        form.setServerError(field, text)
      } else {
        setMessageType('error')
        setMessage(text)
      }
    } finally {
      setLoading(false)
    }
  }

  const roleOptions = [
    { value: 'pet_owner', label: t('register.rolePetOwner'), icon: '🐕', desc: t('register.rolePetOwnerDesc') },
    { value: 'farmer', label: t('register.roleFarmer'), icon: '🐄', desc: t('register.roleFarmerDesc') },
    { value: 'veterinarian', label: t('register.roleVet'), icon: '👨‍⚕️', desc: t('register.roleVetDesc') },
    { value: 'corporate_admin', label: t('register.roleCorporateAdmin'), icon: '🏥', desc: t('register.roleCorporateAdminDesc') },
    ...(groomingEnabled
      ? [{ value: 'groomer', label: t('register.roleGroomer'), icon: '💈', desc: t('register.roleGroomerDesc') }]
      : []),
  ]

  // After a pending-role submits successfully, show confirmation screen only
  if (submitted && isPendingRole) {
    return (
      <div className="auth-page register-page">
        <div className="register-wrapper si-9c74bdb1">
          <div className="register-form-panel si-63396e81">
            <div className="si-39f4be31" data-testid="registration-pending" role="status">
              <div className="si-fa85da6a">📋</div>
              <h2 className="si-3917559d">{t('register.pending.title')}</h2>
              <p className="si-936668ca">{t('register.pending.body')}</p>
              <button className="btn btn-primary" onClick={onSwitchToLogin}>{t('register.pending.backToLogin')}</button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="auth-page register-page">
      <div className="register-wrapper">
        {/* Left: Branding strip */}
        <div className="register-brand">
          <div className="register-brand-inner">
            <div className="register-logo">
              <WayToVetLogo size={56} variant="mark" title="waytovet" />
            </div>
            <h2>waytovet</h2>
            <p className="register-tagline">{t('register.tagline')}</p>
            <div className="register-features">
              <div className="register-feat"><span className="register-feat-icon">🩺</span><div><strong>{t('register.features.expertCare')}</strong><span>{t('register.features.expertCareDesc')}</span></div></div>
              <div className="register-feat"><span className="register-feat-icon">⚡</span><div><strong>{t('register.features.instantAccess')}</strong><span>{t('register.features.instantAccessDesc')}</span></div></div>
              <div className="register-feat"><span className="register-feat-icon">🔒</span><div><strong>{t('register.features.secure')}</strong><span>{t('register.features.secureDesc')}</span></div></div>
              <div className="register-feat"><span className="register-feat-icon">🏢</span><div><strong>{t('register.features.enterpriseReady')}</strong><span>{t('register.features.enterpriseReadyDesc')}</span></div></div>
              <div className="register-feat"><span className="register-feat-icon">🏥</span><div><strong>{t('register.features.hospitalNetwork')}</strong><span>{t('register.features.hospitalNetworkDesc')}</span></div></div>
            </div>
            <div className="register-trust">
              <span>{t('register.trust')}</span>
            </div>
          </div>
        </div>

        {/* Right: Registration form */}
        <div className="register-form-panel">
          <div className="register-form-topbar">
            {onGoHome && <button className="back-home-btn" onClick={onGoHome} title={t('login.backHome')}>{t('login.backHome')}</button>}
            <span className="register-topbar-login">{t('register.alreadyMember')} <button className="link-btn" onClick={onSwitchToLogin}>{t('register.signIn')}</button></span>
          </div>
          <div className="register-form-header">
            <h1>{t('register.title')}</h1>
            <p>{t('register.subtitle')}</p>
          </div>

          <form onSubmit={handleSubmit} className="register-form" aria-label={t('register.title')} noValidate>
            <RequiredLegend />

            {/* Name row */}
            <div className="form-row">
              <FormField form={form} name="firstName" label={t('register.firstName')} required>
                {p => <input {...p} type="text" placeholder={t('register.firstNamePlaceholder')} value={formData.firstName} onChange={handleChange} autoComplete="given-name" enterKeyHint="next" />}
              </FormField>
              <FormField form={form} name="lastName" label={t('register.lastName')}>
                {p => <input {...p} type="text" placeholder={t('register.lastNamePlaceholder')} value={formData.lastName} onChange={handleChange} autoComplete="family-name" enterKeyHint="next" />}
              </FormField>
            </div>

            {/* Email + Phone */}
            <div className="form-row">
              <FormField form={form} name="email" label={t('register.email')} required>
                {p => <input {...p} type="email" inputMode="email" placeholder={t('register.emailPlaceholder')} value={formData.email} onChange={handleChange} autoComplete="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="next" />}
              </FormField>
              <FormField form={form} name="phone" label={t('register.phone')} required>
                {p => <input {...p} type="tel" inputMode="tel" placeholder="98765 43210" value={formData.phone} onChange={handleChange} autoComplete="tel" enterKeyHint="next" />}
              </FormField>
            </div>

            {/* Role selector */}
            <fieldset className="form-group si-cb5809a5">
              <legend className="si-7d20e6f0">{t('register.roleTitle')}</legend>
              <div className="role-selector" role="radiogroup" aria-label={t('register.roleTitle')}>
                {roleOptions.map(opt => (
                  <label key={opt.value} className={`role-option ${formData.role === opt.value ? 'selected' : ''}`}>
                    <input type="radio" name="role" value={opt.value} checked={formData.role === opt.value} onChange={handleChange} />
                    <span className="role-icon" aria-hidden="true">{opt.icon}</span>
                    <span className="role-label">{opt.label}</span>
                    <span className="role-desc">{opt.desc}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            {/* Pending-approval notice banner */}
            {isPendingRole && (
              <div className="hospital-callout" role="note">
                <span className="hospital-callout-icon">ℹ️</span>
                <div className="hospital-callout-body">
                  <strong>{t('register.pending.noticeTitle')}</strong>
                  <p>
                    {t(isVet ? 'register.pending.noticeVet' : 'register.pending.noticeCorporate')}
                  </p>
                </div>
              </div>
            )}

            {/* Groomer next-steps notice - the account is active immediately; it is the BUSINESS
                that needs admin verification before it becomes publicly searchable. */}
            {isGroomer && (
              <div className="hospital-callout" role="note">
                <span className="hospital-callout-icon">💈</span>
                <div className="hospital-callout-body">
                  <strong>{t('register.groomerNoticeTitle')}</strong>
                  <p>{t('register.groomerNoticeBody')}</p>
                </div>
              </div>
            )}

            {/* Vet-specific fields (shown only when role = veterinarian) */}
            {isVet && (
              <div className="vet-fields">
                <FormField form={form} name="licenseNumber" label={t('register.licenseNumber')} required>
                  {p => <input {...p} type="text" placeholder="e.g. VET-MH-2024-00123" value={formData.licenseNumber} onChange={handleChange} autoCapitalize="characters" autoCorrect="off" spellCheck={false} enterKeyHint="next" />}
                </FormField>
                <div className="form-row">
                  <FormField form={form} name="yearsOfExperience" label={t('register.yearsExperience')} optional>
                    {p => <input {...p} type="number" inputMode="numeric" min="0" max="60" placeholder="5" value={formData.yearsOfExperience} onChange={handleChange} enterKeyHint="next" />}
                  </FormField>
                  <FormField form={form} name="consultationFee" label={t('register.consultationFee')} optional>
                    {p => <input {...p} type="number" inputMode="decimal" min="0" placeholder="500" value={formData.consultationFee} onChange={handleChange} enterKeyHint="next" />}
                  </FormField>
                </div>
                <FormField form={form} name="clinicName" label={t('register.clinicName')} optional>
                  {p => <input {...p} type="text" placeholder="City Animal Clinic" value={formData.clinicName} onChange={handleChange} autoComplete="organization" enterKeyHint="next" />}
                </FormField>
                <FormField form={form} name="specializations" label={<>{t('register.specializations')} <span className="si-dc842080">({t('register.commaSeparated')})</span></>} optional>
                  {p => <input {...p} type="text" placeholder="Small Animals, Surgery, Dentistry" value={formData.specializations} onChange={handleChange} enterKeyHint="next" />}
                </FormField>
                <FormField form={form} name="qualifications" label={<>{t('register.qualifications')} <span className="si-dc842080">({t('register.commaSeparated')})</span></>} optional>
                  {p => <input {...p} type="text" placeholder="BVSc, MVSc, PhD" value={formData.qualifications} onChange={handleChange} enterKeyHint="next" />}
                </FormField>
              </div>
            )}

            {/* Password row: the rules tick off live under the first field; paste and password managers work */}
            <div className="form-row">
              <FormField form={form} name="password" label={t('register.password')} required>
                {p => (
                  <>
                    <PasswordInput {...p} value={formData.password} onChange={handleChange} autoComplete="new-password" enterKeyHint="next" />
                    <PasswordChecklist value={formData.password} />
                  </>
                )}
              </FormField>
              <FormField form={form} name="confirmPassword" label={t('register.confirmPassword')} required>
                {p => <PasswordInput {...p} placeholder={t('register.confirmPasswordPlaceholder')} value={formData.confirmPassword} onChange={handleChange} autoComplete="new-password" enterKeyHint="done" />}
              </FormField>
            </div>

            {/* §17.2: policy acknowledgement - required before account creation; checked on submit like every field */}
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
                  {isVet && (
                    <>
                      {' '}{t('register.acceptAnd')}{' '}
                      <a href="/policies/doctor_agreement" target="_blank" rel="noopener noreferrer">{t('register.doctorAgreementLink')}</a>
                    </>
                  )}
                </>
              )}
            >
              {p => <input {...p} type="checkbox" checked={acceptTerms} onChange={(e) => setAcceptTerms(e.target.checked)} />}
            </FormField>

            {/* The button is never dead: pressing it with something missing says exactly what (FRM-001). */}
            <FormErrorSummary form={form} />
            {message && (
              <div
                ref={messageRef}
                className={`message ${messageType === 'pending' ? 'info' : messageType === 'success' ? 'success' : 'error'}`}
                role={messageType === 'error' ? 'alert' : 'status'}
              >
                {message}
              </div>
            )}

            <div className="ff-actions">
              <button type="submit" className="btn btn-primary register-submit" disabled={loading} aria-busy={loading}>
                {loading
                  ? <span className="btn-loading"><span className="spinner" aria-hidden="true" /> {t('register.creatingAccount')}</span>
                  : isPendingRole ? t('register.submitForReview') : t('register.createAccountBtn')
                }
              </button>
            </div>
          </form>

          <div className="register-footer">
            <span>{t('register.termsNote')}</span>
          </div>
        </div>
      </div>
    </div>
  )
}
