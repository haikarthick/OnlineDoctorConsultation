import React from 'react'
import { FormField } from '../../forms'
import type { FormErrors } from '../../forms'
import type { FieldInputProps } from '../../forms'

/**
 * A field of the herd-medical modals on the shared forms pattern: keeps this module's own `hm-field` / `hm-field-label`
 * look and puts the message, the * mark and the aria attributes on it (FRM-017). `half` is the width class used inside a row.
 */
export const HmField: React.FC<{
  form: FormErrors
  name: string
  label: React.ReactNode
  required?: boolean
  /** Extra class for a field inside an `hm-field-row` (its width). */
  rowClass?: string
  children: (p: FieldInputProps) => React.ReactNode
}> = ({ form, name, label, required, rowClass, children }) => (
  <FormField form={form} name={name} label={label} required={required} groupClass={rowClass || 'hm-field'} labelClassName="hm-field-label">
    {children}
  </FormField>
)

export default HmField
