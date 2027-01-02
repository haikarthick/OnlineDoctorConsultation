import React, { useState } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, positiveNumber, type FormSchema } from '../../forms'
import client from '../../services/api/client'
import { StockHistory } from './StockHistory'


import { userMessage } from '../../utils/userMessage'
interface InventoryItem {
  id: string
  med_id: string
  medication_name?: string
  med_name?: string
  batch_number: string
  quantity: number
  unit: string
}

interface Props {
  pharmacyId: string
  item: InventoryItem
  onClose: () => void
  onDone: () => void
}

const TYPES = ['add', 'remove', 'correct', 'expire', 'damage', 'return'] as const

export default function StockAdjustmentModal({ pharmacyId, item, onClose, onDone }: Props) {
  const { t } = useTranslation()
  const [form, setForm] = useState({
    adjustment_type: 'add' as typeof TYPES[number],
    adjustment_qty: 1,
    reason: '',
    batch_number: item.batch_number,
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const schema: FormSchema = {
    adjustment_qty: { label: t('pharmacy.stock.quantity'), rules: [required(t('pharmacy.stock.quantity')), positiveNumber(t('pharmacy.stock.quantity'))] },
    reason: { label: t('pharmacy.stock.reason'), rules: [required(t('pharmacy.stock.reason'))] },
  }
  const checks = useFormErrors(schema, form as unknown as Record<string, unknown>)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!checks.validate()) return
    setSaving(true)
    setError('')
    try {
      await client.post(`/pharmacies/${pharmacyId}/stock-adjustments`, {
        med_id: item.med_id,
        ...form,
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
          <h2>📦 {t('pharmacy.stock.adjustTitle')}</h2>
          <button type="button" className="pharm-modal-close" onClick={onClose} aria-label={t('common.close')}>✕</button>
        </div>

        <div className="si-b5128f08">
          <strong>{item.medication_name || item.med_name}</strong> - {t('pharmacy.table.batch')}: {item.batch_number}
          <br />
          <span className="si-50edd4e9">{t('pharmacy.stock.currentQty')}: {item.quantity} {item.unit}</span>
        </div>

        {error && <div className="pharm-error">⚠️ {error}</div>}

        <form onSubmit={handleSubmit} noValidate>
          <RequiredLegend />
          <div className="pharm-form-group">
            <label>{t('pharmacy.stock.adjustmentType')}</label>
            <select value={form.adjustment_type} onChange={e => setForm(f => ({ ...f, adjustment_type: e.target.value as any }))}>
              {TYPES.map(typ => (
                <option key={typ} value={typ}>{t(`pharmacy.stock.types.${typ}`)}</option>
              ))}
            </select>
          </div>
          <div className="pharm-form-row">
            <FormField form={checks} name="adjustment_qty" groupClass="pharm-form-group" label={t('pharmacy.stock.quantity')} required>
              {p => <input {...p} type="number" inputMode="numeric" min="1" value={form.adjustment_qty} onChange={e => setForm(f => ({ ...f, adjustment_qty: parseInt(e.target.value) || 0 }))} />}
            </FormField>
            <div className="pharm-form-group">
              <label>{t('pharmacy.table.batch')}</label>
              <input value={form.batch_number} onChange={e => setForm(f => ({ ...f, batch_number: e.target.value }))} />
            </div>
          </div>
          <FormField form={checks} name="reason" groupClass="pharm-form-group" label={t('pharmacy.stock.reason')} required>
            {p => <textarea {...p} rows={2} value={form.reason} onChange={e => setForm(f => ({ ...f, reason: e.target.value }))} placeholder={t('pharmacy.stock.reasonPlaceholder')} />}
          </FormField>
          <FormErrorSummary form={checks} />
          <div className="pharm-modal-actions">
            <button type="button" className="module-btn" onClick={onClose}>{t('common.cancel')}</button>
            <button type="submit" className="module-btn primary" disabled={saving} {...viewOnlyLock()}>
              {saving ? `⏳ ${t('common.saving')}` : t('pharmacy.stock.submit')}
            </button>
          </div>
        </form>
        <StockHistory pharmacyId={pharmacyId} medId={item.med_id} />
      </div>
    </div>
  )
}
