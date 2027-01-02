import React, { useState, useEffect } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, requiredMsg, positiveNumber, type FormSchema } from '../../forms'
import client from '../../services/api/client'
import { useSettings } from '../../context/SettingsContext'

import { userMessage } from '../../utils/userMessage'
interface InventoryItem {
  id: string
  med_id: string
  medication_name?: string
  med_name?: string
  quantity: number
  unit: string
  min_stock_level: number
}

interface Supplier {
  id: string
  name: string
}

interface Props {
  pharmacyId: string
  networkId: string
  item: InventoryItem
  onClose: () => void
  onDone: () => void
}

export default function ReorderRequestModal({ pharmacyId, networkId, item, onClose, onDone }: Props) {
  const { t } = useTranslation()
  useSettings() // load settings context for currency consistency
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [form, setForm] = useState({
    supplier_id: '',
    requested_qty: Math.max(item.min_stock_level - item.quantity, 10),
    notes: '',
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const schema: FormSchema = {
    supplier_id: { label: t('pharmacy.reorder.supplier'), rules: [requiredMsg('pharmacy.reorder.supplierRequired')] },
    requested_qty: { label: t('pharmacy.reorder.quantity'), rules: [required(t('pharmacy.reorder.quantity')), positiveNumber(t('pharmacy.reorder.quantity'))] },
  }
  const checks = useFormErrors(schema, form as unknown as Record<string, unknown>)

  useEffect(() => {
    client.get(`/networks/${networkId}/suppliers`).then(res => {
      setSuppliers(res.data || [])
      if (res.data?.length > 0) setForm(f => ({ ...f, supplier_id: res.data[0].id }))
    }).catch(() => setError(t('pharmacy.reorder.suppliersLoadFailed')))
  }, [networkId, t])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!checks.validate()) return
    setSaving(true)
    setError('')
    try {
      await client.post(`/pharmacies/${pharmacyId}/reorders`, {
        med_id: item.med_id,
        supplier_id: form.supplier_id,
        requested_qty: form.requested_qty,
        notes: form.notes,
        triggered_by: 'manual',
      })
      onDone()
    } catch (err: any) {
      setError(userMessage(err, 'common.error'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="pharm-modal-overlay" onClick={onClose}>
      <div className="pharm-modal" onClick={e => e.stopPropagation()}>
        <div className="pharm-modal-header">
          <h2>🔄 {t('pharmacy.reorder.title')}</h2>
          <button type="button" className="pharm-modal-close" onClick={onClose} aria-label={t('common.close')}>✕</button>
        </div>

        <div className="si-b5128f08">
          <strong>{item.medication_name || item.med_name}</strong>
          <br />
          <span className="si-50edd4e9">{t('pharmacy.stock.currentQty')}: {item.quantity} {item.unit} · {t('pharmacy.table.minStock')}: {item.min_stock_level}</span>
        </div>

        {error && <div className="pharm-error">⚠️ {error}</div>}

        <form onSubmit={handleSubmit} noValidate>
          <RequiredLegend />
          <FormField form={checks} name="supplier_id" groupClass="pharm-form-group" label={t('pharmacy.reorder.supplier')} required>
            {p => (
            <select {...p} value={form.supplier_id} onChange={e => setForm(f => ({ ...f, supplier_id: e.target.value }))}>
              <option value="">{t('pharmacy.reorder.selectSupplier')}</option>
              {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            )}
          </FormField>
          <FormField form={checks} name="requested_qty" groupClass="pharm-form-group" label={t('pharmacy.reorder.quantity')} required>
            {p => <input {...p} type="number" inputMode="numeric" min="1" value={form.requested_qty} onChange={e => setForm(f => ({ ...f, requested_qty: parseInt(e.target.value) || 0 }))} />}
          </FormField>
          <div className="pharm-form-group">
            <label>{t('pharmacy.reorder.notes')}</label>
            <textarea rows={2} value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} placeholder={t('pharmacy.reorder.notesPlaceholder')} />
          </div>
          <FormErrorSummary form={checks} />
          <div className="pharm-modal-actions">
            <button type="button" className="module-btn" onClick={onClose}>{t('common.cancel')}</button>
            <button type="submit" className="module-btn primary" disabled={saving} {...viewOnlyLock()}>
              {saving ? `⏳ ${t('common.saving')}` : t('pharmacy.reorder.submit')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
