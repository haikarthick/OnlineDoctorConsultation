import { useCallback, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { firstError, isBlank, type Rule } from './rules'

/**
 * The one way a form tells a person what to fix (FRM-002, FRM-006, FRM-009, FRM-013).
 *
 *   const form = useFormErrors(schema, values)
 *   <form noValidate onSubmit={e => { e.preventDefault(); if (!form.validate()) return; save() }}>
 *
 * Behaviour (the same on every screen, so a person learns it once):
 *  - Nothing is shown while a person types for the first time and nothing is shown for a field they only passed through empty.
 *  - Leaving a field with something wrong in it marks that field.
 *  - Pressing submit checks EVERY field at once, marks each bad one, scrolls the first into the upper third of the screen
 *    (above the phone keyboard) and moves focus to it.
 *  - After a failed submit a field re-checks while the person types, and its message goes the moment it is right.
 *  - A refusal from the server about one field (email already used) is shown on that field until its value changes.
 *  - Nothing the person typed is ever cleared by a failed check.
 */
export interface FieldSpec {
  /** The field's name as the person reads it (already translated); used in messages and in the summary. */
  label: string
  rules: Rule[]
  /** A fixed DOM id (kept where tests and links already rely on it); otherwise one is generated. */
  id?: string
}
export type FormSchema = Record<string, FieldSpec>

export interface SummaryItem { name: string; id: string; label: string; message: string }

export interface FormErrors {
  /** Visible message per field name (already in the person's language). */
  errors: Record<string, string | undefined>
  /** True once submit has been pressed at least once. */
  submitted: boolean
  summary: SummaryItem[]
  idOf: (name: string) => string
  /** Check everything now; true when the form may be sent. On false the first bad field is in view and focused. */
  validate: (current?: Record<string, unknown>) => boolean
  /** Call when the person leaves a field. */
  blur: (name: string) => void
  /** Show the server's sentence on one field (cleared as soon as the person changes that field). */
  setServerError: (name: string, message: string) => void
  /** Scroll to a field and focus it. */
  jumpTo: (name: string) => void
  /** Forget everything (after a successful save, or when the form is reused). */
  reset: () => void
}

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'

/** Bring a field into view in the upper third of the screen (so the phone keyboard does not cover it) and focus it. */
export function focusField(id: string): void {
  const el = document.getElementById(id)
  if (!el) return
  const target = (el.closest('.ff-field') as HTMLElement | null) ?? el
  const reduce = typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION).matches
  if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' })
  try { (el as HTMLElement).focus({ preventScroll: true }) } catch { /* a non-focusable wrapper: the scroll was enough */ }
}

export function useFormErrors(schema: FormSchema, values: Record<string, unknown>): FormErrors {
  const { t } = useTranslation()
  const base = useId()
  const [submitted, setSubmitted] = useState(false)
  const [touched, setTouched] = useState<Record<string, boolean>>({})
  const [server, setServer] = useState<Record<string, { message: string; value: string }>>({})

  const idOf = useCallback((name: string) => schema[name]?.id ?? `${base}-${name}`, [base, schema])
  const asText = (name: string) => String(values[name] ?? '')

  const check = (name: string, now: Record<string, unknown> = values): string | undefined => {
    const spec = schema[name]
    if (!spec) return undefined
    const e = firstError(spec.rules, String(now[name] ?? ''), now)
    return e ? t(e.key, e.params as Record<string, unknown>) : undefined
  }

  const errors = useMemo(() => {
    const out: Record<string, string | undefined> = {}
    for (const name of Object.keys(schema)) {
      const srv = server[name]
      if (srv && srv.value === String(values[name] ?? '')) { out[name] = srv.message; continue }
      if (submitted || touched[name]) out[name] = check(name)
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schema, values, submitted, touched, server, t])

  const summary = useMemo<SummaryItem[]>(() => Object.keys(schema)
    .filter(name => errors[name])
    .map(name => ({ name, id: idOf(name), label: schema[name].label, message: errors[name] as string })), [errors, schema, idOf])

  const jumpTo = useCallback((name: string) => focusField(idOf(name)), [idOf])

  const validate = (current?: Record<string, unknown>) => {
    setSubmitted(true)
    const now = current ?? values
    const bad = Object.keys(schema).filter(name => !!check(name, now))
    // a server sentence still showing for an unchanged value also blocks sending again
    const stuck = Object.keys(server).filter(name => schema[name] && server[name].value === asText(name))
    const first = Object.keys(schema).find(name => bad.includes(name) || stuck.includes(name))
    if (first) {
      // after React paints the marks, so the field is already in its error state when it scrolls into view
      window.setTimeout(() => focusField(idOf(first)), 0)
      return false
    }
    return true
  }

  const blur = (name: string) => {
    // Passing through an empty field is not a mistake yet; only judge it once the person has typed or pressed submit.
    if (!submitted && isBlank(values[name])) return
    setTouched(prev => (prev[name] ? prev : { ...prev, [name]: true }))
  }

  const setServerError = (name: string, message: string) => {
    setServer(prev => ({ ...prev, [name]: { message, value: asText(name) } }))
    window.setTimeout(() => focusField(idOf(name)), 0)
  }

  const reset = () => { setSubmitted(false); setTouched({}); setServer({}) }

  return { errors, submitted, summary, idOf, validate, blur, setServerError, jumpTo, reset }
}
