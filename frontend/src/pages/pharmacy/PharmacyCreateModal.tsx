import { useState } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, mobile, type FormSchema } from '../../forms'
import client from '../../services/api/client'

import { userMessage } from '../../utils/userMessage'
export default function PharmacyCreateModal({
  networkId,
  onClose,
  onCreated,
  onError,
}: {
  networkId: string
  onClose: () => void
  onCreated: () => Promise<void>
  onError: (message: string) => void
}) {
  const { t } = useTranslation()
  const [createForm, setCreateForm] = useState({ pharmacy_name: '', license_number: '', phone: '', email: '', address: '' })
  const [creating, setCreating] = useState(false)
  const schema: FormSchema = {
    pharmacy_name: { label: t('pharmacy.empty.name'), rules: [required(t('pharmacy.empty.name'))] },
    phone: { label: t('pharmacy.empty.phone'), rules: [mobile] },
  }
  const form = useFormErrors(schema, createForm)

  return (
    <div className="pharm-modal-overlay" onClick={onClose}>
      <div className="pharm-modal" onClick={e => e.stopPropagation()}>
        <h3>{t('pharmacy.empty.createCta')}</h3>
        <form
          noValidate
          onSubmit={async e => {
            e.preventDefault()
            if (!form.validate()) return
            setCreating(true)
            try {
              await client.post(`/networks/${networkId}/pharmacies`, { ...createForm, is_primary_pharmacy: true })
              onClose()
              setCreateForm({ pharmacy_name: '', license_number: '', phone: '', email: '', address: '' })
              await onCreated()
            } catch (err: any) {
              onError(userMessage(err))
            } finally { setCreating(false) }
          }}
        >
          <RequiredLegend />
          <FormField form={form} name="pharmacy_name" groupClass="pharm-form-group" label={t('pharmacy.empty.name')} required>
            {p => <input {...p} value={createForm.pharmacy_name}
              onChange={e => setCreateForm(f => ({ ...f, pharmacy_name: e.target.value }))} />}
          </FormField>
          <div className="pharm-form-group">
            <label>{t('pharmacy.empty.licenseNumber')}</label>
            <input value={createForm.license_number}
              onChange={e => setCreateForm(f => ({ ...f, license_number: e.target.value }))} />
          </div>
          <FormField form={form} name="phone" groupClass="pharm-form-group" label={t('pharmacy.empty.phone')}>
            {p => <input {...p} type="tel" inputMode="tel" autoComplete="tel" value={createForm.phone}
              onChange={e => setCreateForm(f => ({ ...f, phone: e.target.value }))} />}
          </FormField>
          <div className="pharm-form-group">
            <label>{t('pharmacy.empty.address')}</label>
            <input value={createForm.address}
              onChange={e => setCreateForm(f => ({ ...f, address: e.target.value }))} />
          </div>
          <FormErrorSummary form={form} />
          <div className="pharm-modal-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button type="submit" className="btn btn-primary" disabled={creating} {...viewOnlyLock()}>
              {creating ? t('common.saving') : t('pharmacy.empty.createCta')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
