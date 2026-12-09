import { useCallback, useEffect, useRef, useState } from 'react'
import { useFormErrors, type FormErrors, type FormSchema } from './useFormErrors'

/**
 * The same behaviour as `useFormErrors` for a form whose inputs are NOT controlled (they have a `name` and the page reads
 * them with `new FormData(form)` on submit). It keeps a copy of the current values for the checks; the inputs keep their own.
 *
 *   const { form, formProps, submit } = useFormDataErrors(schema)
 *   <form {...formProps} onSubmit={submit(handleSave)}>
 *
 * `formProps` carries `noValidate`, the ref and the change listeners. `submit(fn)` checks every field first and calls `fn` only when all are right.
 */
function readValues(el: HTMLFormElement | null): Record<string, string> {
  const out: Record<string, string> = {}
  if (!el) return out
  for (const control of Array.from(el.elements) as HTMLInputElement[]) {
    if (!control.name) continue
    if (control.type === 'checkbox') out[control.name] = control.checked ? 'true' : ''
    else if (control.type === 'radio') { if (control.checked) out[control.name] = control.value }
    else out[control.name] = control.value
  }
  return out
}

export function useFormDataErrors<E extends HTMLFormElement = HTMLFormElement>(schema: FormSchema) {
  const ref = useRef<E>(null)
  const [values, setValues] = useState<Record<string, unknown>>({})
  const form: FormErrors = useFormErrors(schema, values)
  const sync = useCallback(() => setValues(prev => {
    const next = readValues(ref.current)
    const keys = Object.keys(next)
    return keys.length === Object.keys(prev).length && keys.every(k => prev[k] === next[k]) ? prev : next
  }), [])
  // pick up the defaults the inputs start with (a select's first option, a pre-filled date)
  useEffect(() => { sync() })
  const submit = (handler: (e: React.FormEvent<E>) => void) => (e: React.FormEvent<E>) => {
    e.preventDefault()
    // validate() reads the values of the last render; the inputs are the truth at this moment
    const now = readValues(ref.current)
    setValues(now)
    if (!form.validate(now)) return
    handler(e)
  }
  return { form, submit, formProps: { ref, noValidate: true as const, onChange: sync, onInput: sync } }
}
