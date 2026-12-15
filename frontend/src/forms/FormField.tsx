import React from 'react'
import { useTranslation } from 'react-i18next'
import type { FormErrors } from './useFormErrors'
import { PASSWORD_RULES } from './rules'
import './forms.css'

/**
 * One labelled field with its mark, hint and message - the same on every screen (FRM-002, FRM-004, FRM-008).
 *
 *   <FormField form={form} name="email" label={t('register.email')} required>
 *     {p => <input {...p} type="email" value={v.email} onChange={onChange} autoComplete="email" inputMode="email" />}
 *   </FormField>
 *
 * `p` carries the id, name, blur handler and the aria attributes; the input keeps its own value and onChange.
 * The wrapper keeps the `form-group` class so each page's existing label and input look still applies.
 */
export interface FieldInputProps {
  id: string
  name: string
  onBlur: () => void
  'aria-invalid'?: true
  'aria-describedby'?: string
  'aria-required'?: true
}

interface FormFieldProps {
  form: FormErrors
  name: string
  label: React.ReactNode
  /** Must be filled in: shows the * mark. */
  required?: boolean
  /** Said "Optional" beside the label (use on forms where most fields are required). */
  optional?: boolean
  /** A short line under the field that stays visible, e.g. the format. */
  hint?: React.ReactNode
  /** Something that sits beside the label, e.g. a "Forgot password?" link (never inside the label). */
  labelAside?: React.ReactNode
  /** A page's own label class, so a screen keeps its look when it moves onto the pattern. */
  labelClassName?: string
  /** The wrapper's base class; `form-group` unless a page's own group class (e.g. `invite-form-group`) keeps its look. */
  groupClass?: string
  /** `check` puts the control before its label (a tick box with a sentence). */
  variant?: 'field' | 'check'
  className?: string
  children: (p: FieldInputProps) => React.ReactNode
}

export const FormField: React.FC<FormFieldProps> = ({ form, name, label, required, optional, hint, labelAside, labelClassName, groupClass = 'form-group', variant = 'field', className, children }) => {
  const { t } = useTranslation()
  const id = form.idOf(name)
  const message = form.errors[name]
  const errId = `${id}-err`
  const hintId = `${id}-hint`
  const describedBy = [message ? errId : '', hint ? hintId : ''].filter(Boolean).join(' ') || undefined

  const props: FieldInputProps = {
    id,
    name,
    onBlur: () => form.blur(name),
    ...(message ? { 'aria-invalid': true as const } : {}),
    ...(describedBy ? { 'aria-describedby': describedBy } : {}),
    ...(required ? { 'aria-required': true as const } : {}),
  }

  const mark = required
    ? <span className="ff-req" aria-hidden="true"> *</span>
    : optional ? <span className="ff-opt"> ({t('forms.optional')})</span> : null

  const msg = (
    <div className="ff-msg" aria-live="polite">
      {message && (
        <p id={errId} className="ff-error">
          <svg className="ff-error-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
          <span>{message}</span>
        </p>
      )}
    </div>
  )

  const cls = `ff-field ${variant === 'check' ? 'ff-check' : groupClass}${message ? ' ff-invalid' : ''}${className ? ` ${className}` : ''}`

  if (variant === 'check') {
    return (
      <div className={cls}>
        <label className="ff-check-label" htmlFor={id}>
          {children(props)}
          <span>{label}{mark}</span>
        </label>
        {msg}
      </div>
    )
  }
  return (
    <div className={cls}>
      {labelAside
        ? <div className="ff-label-row"><label htmlFor={id} className={labelClassName}>{label}{mark}</label>{labelAside}</div>
        : <label htmlFor={id} className={labelClassName}>{label}{mark}</label>}
      {children(props)}
      {hint && <p id={hintId} className="ff-hint">{hint}</p>}
      {msg}
    </div>
  )
}

/** The password rules as a live checklist: each line ticks as the person types, so they see what is still missing. */
export const PasswordChecklist: React.FC<{ value: string }> = ({ value }) => {
  const { t } = useTranslation()
  return (
    <ul className="ff-pw" aria-label={t('forms.pw.title')}>
      {PASSWORD_RULES.map(r => {
        const met = r.test(value)
        return (
          <li key={r.id} className={met ? 'ff-pw-met' : ''}>
            <span className="ff-pw-dot" aria-hidden="true">{met ? '✓' : '○'}</span>
            <span>{t(r.key)}</span>
            <span className="ff-sr">{met ? t('forms.pw.met') : t('forms.pw.notMet')}</span>
          </li>
        )
      })}
    </ul>
  )
}

/**
 * Where the form's marks are explained: one line near the top ("* means you must fill this in").
 * Show it on any form that has required fields marked with *.
 */
export const RequiredLegend: React.FC = () => {
  const { t } = useTranslation()
  return <p className="ff-legend">{t('forms.legend')}</p>
}

/**
 * Put this just above the submit button. When two or more things need fixing it lists them, each a tap target that
 * jumps to its field - the person has just pressed the button below it, so this is where they look. One mistake needs no
 * list: focus already took them to it.
 */
export const FormErrorSummary: React.FC<{ form: FormErrors; minItems?: number }> = ({ form, minItems = 2 }) => {
  const { t } = useTranslation()
  if (!form.submitted || form.summary.length < minItems) return null
  return (
    <div className="ff-summary" role="alert">
      <p className="ff-summary-title">{t('forms.summary', { count: form.summary.length })}</p>
      <ul>
        {form.summary.map(item => (
          <li key={item.name}>
            <button type="button" className="ff-summary-link" onClick={() => form.jumpTo(item.name)}>
              {item.label}
              <span className="ff-sr">: {item.message}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
