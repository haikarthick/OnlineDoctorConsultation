import React, { useState, useEffect, useCallback } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, numberBetween, type FormSchema } from '../../forms'
import client from '../../services/api/client'
import { useSettings } from '../../context/SettingsContext'
import { useAutoRefresh } from '../../hooks/useAutoRefresh'

import { userMessage } from '../../utils/userMessage'
interface Medication {
  id: string
  name: string
  generic_name: string
  form: string
  strength: string
  unit: string
  supplier_id: string | null
  supplier_name?: string
  unit_cost: number
  selling_price: number
  min_stock_level: number
  reorder_point: number
  reorder_quantity: number
  manufacturer: string
  registration_number: string
  is_controlled: boolean
  is_active: boolean
  product_kind?: 'medicine' | 'diet' | 'supplement'
  /** As printed on the product label; null = not known. Information for the pharmacist: the vet's line is what the farm follows. */
  withdrawal_milk_days?: number | null
  withdrawal_meat_days?: number | null
}

interface Supplier { id: string; name: string }

interface Props {
  networkId: string
  pharmacyId?: string
}

const FORMS = ['tablet', 'capsule', 'syrup', 'injection', 'cream', 'drops', 'powder', 'paste', 'spray', 'other']

const emptyForm = () => ({
  name: '', generic_name: '', form: 'tablet', strength: '', unit: 'unit',
  supplier_id: '', unit_cost: 0, selling_price: 0, min_stock_level: 10,
  reorder_point: 20, reorder_quantity: 100, manufacturer: '',
  registration_number: '', is_controlled: false,
  product_kind: 'medicine' as 'medicine' | 'diet' | 'supplement',
  withdrawal_milk_days: '' as string, withdrawal_meat_days: '' as string,
})

export default function MedicationCatalog({ networkId }: Props) {
  const { t } = useTranslation()
  const { formatCurrency } = useSettings()
  const [meds, setMeds] = useState<Medication[]>([])
  const [filtered, setFiltered] = useState<Medication[]>([])
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [showModal, setShowModal] = useState(false)
  const [editing, setEditing] = useState<Medication | null>(null)
  const [form, setForm] = useState(emptyForm())
  const [saving, setSaving] = useState(false)
  const [modalError, setModalError] = useState('')

  const load = useCallback(async () => {
    try {
      const [medsRes, suppRes] = await Promise.all([
        client.get(`/networks/${networkId}/medications`),
        client.get(`/networks/${networkId}/suppliers`),
      ])
      setMeds(Array.isArray(medsRes.data) ? medsRes.data : [])
      setSuppliers(Array.isArray(suppRes.data) ? suppRes.data : [])
    } catch (err: any) {
      setError(userMessage(err, 'common.error'))
    } finally {
      setLoading(false)
    }
  }, [networkId, t])

  useEffect(() => { load() }, [load])
  useAutoRefresh('pharmacy-catalog', load, 60000)

  useEffect(() => {
    const q = search.toLowerCase()
    setFiltered(q
      ? meds.filter(m =>
          m.name?.toLowerCase().includes(q) ||
          m.generic_name?.toLowerCase().includes(q) ||
          m.manufacturer?.toLowerCase().includes(q)
        )
      : meds
    )
  }, [meds, search])

  const openAdd = () => {
    setEditing(null)
    setForm(emptyForm())
    setModalError('')
    setShowModal(true)
  }

  const openEdit = (med: Medication) => {
    setEditing(med)
    setForm({
      name: med.name || '',
      generic_name: med.generic_name || '',
      form: med.form || 'tablet',
      strength: med.strength || '',
      unit: med.unit || 'unit',
      supplier_id: med.supplier_id || '',
      unit_cost: med.unit_cost || 0,
      selling_price: med.selling_price || 0,
      min_stock_level: med.min_stock_level || 10,
      reorder_point: med.reorder_point || 20,
      reorder_quantity: med.reorder_quantity || 100,
      manufacturer: med.manufacturer || '',
      registration_number: med.registration_number || '',
      is_controlled: med.is_controlled || false,
      product_kind: med.product_kind || 'medicine',
      withdrawal_milk_days: med.withdrawal_milk_days == null ? '' : String(med.withdrawal_milk_days),
      withdrawal_meat_days: med.withdrawal_meat_days == null ? '' : String(med.withdrawal_meat_days),
    })
    setModalError('')
    setShowModal(true)
  }

  const schema: FormSchema = {
    name: { label: t('pharmacy.catalog.nameLabel'), rules: [required(t('pharmacy.catalog.nameLabel'))] },
    unit_cost: { label: t('pharmacy.catalog.unitCost'), rules: [numberBetween(t('pharmacy.catalog.unitCost'), 0, 100000000)] },
    selling_price: { label: t('pharmacy.catalog.sellingPrice'), rules: [numberBetween(t('pharmacy.catalog.sellingPrice'), 0, 100000000)] },
    withdrawal_milk_days: { label: t('pharmacy.catalog.withdrawalMilk'), rules: [numberBetween(t('pharmacy.catalog.withdrawalMilk'), 0, 365)] },
    withdrawal_meat_days: { label: t('pharmacy.catalog.withdrawalMeat'), rules: [numberBetween(t('pharmacy.catalog.withdrawalMeat'), 0, 365)] },
  }
  const checks = useFormErrors(schema, form as unknown as Record<string, unknown>)

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!checks.validate()) return
    setSaving(true)
    setModalError('')
    try {
      const payload = {
        ...form,
        supplier_id: form.supplier_id || null,
        unit_cost: parseFloat(String(form.unit_cost)) || 0,
        selling_price: parseFloat(String(form.selling_price)) || 0,
        min_stock_level: parseInt(String(form.min_stock_level)) || 10,
        reorder_point: parseInt(String(form.reorder_point)) || 20,
        reorder_quantity: parseInt(String(form.reorder_quantity)) || 100,
        // Label days only mean something for a medicine; empty = the label was not read (never 0 by default).
        withdrawal_milk_days: form.product_kind === 'medicine' && form.withdrawal_milk_days !== '' ? Number(form.withdrawal_milk_days) : null,
        withdrawal_meat_days: form.product_kind === 'medicine' && form.withdrawal_meat_days !== '' ? Number(form.withdrawal_meat_days) : null,
      }
      if (editing) {
        await client.patch(`/networks/${networkId}/medications/${editing.id}`, payload)
      } else {
        await client.post(`/networks/${networkId}/medications`, payload)
      }
      setShowModal(false)
      load()
    } catch (err: any) {
      setModalError(userMessage(err, 'common.error'))
    } finally {
      setSaving(false)
    }
  }

  const handleDeactivate = async (med: Medication) => {
    if (!window.confirm(t('pharmacy.catalog.confirmDeactivate', { name: med.name }))) return
    try {
      await client.patch(`/networks/${networkId}/medications/${med.id}`, { is_active: false })
      load()
    } catch (err: any) {
      setError(userMessage(err))
    }
  }

  return (
    <div>
      <div className="pharmacy-card">
        <div className="pharmacy-card-header">
          <h3>📋 {t('pharmacy.catalog.title')}</h3>
          <button type="button" className="module-btn primary small" onClick={openAdd}>
            + {t('pharmacy.catalog.addMedication')}
          </button>
        </div>

        {error && <div className="pharm-error">⚠️ {error} <button type="button" onClick={() => setError('')} className="si-540cb98a">✕</button></div>}

        <div className="pharmacy-filter-bar">
          <input
            className="pharmacy-search"
            placeholder={t('pharmacy.catalog.searchPlaceholder')}
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          <span className="si-6ac84057">
            {filtered.length} {t('pharmacy.catalog.medications')}
          </span>
        </div>

        {loading ? (
          <p className="si-43f86130">{t('common.loading')}</p>
        ) : filtered.length === 0 ? (
          <div className="pharmacy-empty">
            <div className="empty-icon">💊</div>
            <p>{search ? t('pharmacy.catalog.noResults') : t('pharmacy.catalog.empty')}</p>
            {!search && (
              <button type="button" className="module-btn primary si-66faea9d" onClick={openAdd}>
                + {t('pharmacy.catalog.addFirst')}
              </button>
            )}
          </div>
        ) : (
          <div className="pharmacy-table-wrap">
            <table className="pharmacy-table">
              <thead>
                <tr>
                  <th>{t('pharmacy.table.medication')}</th>
                  <th>{t('pharmacy.catalog.form')}</th>
                  <th>{t('pharmacy.catalog.supplier')}</th>
                  <th>{t('pharmacy.catalog.unitCost')}</th>
                  <th>{t('pharmacy.catalog.sellingPrice')}</th>
                  <th>{t('pharmacy.catalog.reorderPoint')}</th>
                  <th>{t('pharmacy.table.status')}</th>
                  <th>{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(med => (
                  <tr key={med.id} style={{ opacity: med.is_active ? 1 : 0.5 }}>
                    <td>
                      <strong>{med.name}</strong>
                      {med.generic_name && <br />}
                      {med.generic_name && <small className="si-40d2db53">{med.generic_name}</small>}
                      {med.is_controlled && (
                        <span className="pharm-badge si-4acb6c45">
                          {t('pharmacy.catalog.controlled')}
                        </span>
                      )}
                      {med.product_kind && med.product_kind !== 'medicine' && (
                        <span className="pharm-badge si-61bfaf4d">{t(`pharmacy.catalog.kind_${med.product_kind}`)}</span>
                      )}
                      {med.withdrawal_milk_days != null && (
                        <span className="pharm-badge si-61bfaf4d">{t('pharmacy.catalog.badgeMilk', { count: med.withdrawal_milk_days })}</span>
                      )}
                      {med.withdrawal_meat_days != null && (
                        <span className="pharm-badge si-61bfaf4d">{t('pharmacy.catalog.badgeMeat', { count: med.withdrawal_meat_days })}</span>
                      )}
                    </td>
                    <td>
                      <span className="si-ecf1d5e5">{med.form}</span>
                      {med.strength && <small className="si-1a0c0bfa">{med.strength}</small>}
                    </td>
                    <td>{med.supplier_name || <span className="si-c81ca09e">-</span>}</td>
                    <td>{formatCurrency(med.unit_cost)}</td>
                    <td>{formatCurrency(med.selling_price)}</td>
                    <td>{med.reorder_point} {med.unit}</td>
                    <td>
                      <span className={`pharm-badge ${med.is_active ? 'approved' : 'rejected'}`}>
                        {med.is_active ? t('common.active') : t('common.inactive')}
                      </span>
                    </td>
                    <td>
                      <div className="si-9f20fe5e">
                        <button type="button" className="module-btn small" onClick={() => openEdit(med)}>
                          {t('common.edit')}
                        </button>
                        {med.is_active && (
                          <button type="button" className="module-btn small si-bc631a4a" onClick={() => handleDeactivate(med)}>
                            {t('common.deactivate')}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Modal */}
      {showModal && (
        <div className="pharm-modal-overlay" onClick={() => setShowModal(false)}>
          <div className="pharm-modal si-053af531" onClick={e => e.stopPropagation()}>
            <div className="pharm-modal-header">
              <h2>{editing ? t('pharmacy.catalog.editTitle') : t('pharmacy.catalog.addTitle')}</h2>
              <button type="button" className="pharm-modal-close" onClick={() => setShowModal(false)}>✕</button>
            </div>
            {modalError && <div className="pharm-error">⚠️ {modalError}</div>}
            <form onSubmit={handleSave} noValidate>
              <RequiredLegend />
              {/* Basic info */}
              <div className="pharm-form-row">
                <FormField form={checks} name="name" groupClass="pharm-form-group" label={t('pharmacy.catalog.nameLabel')} required>
                  {p => <input {...p} value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                    placeholder={t('pharmacy.ui.eg', { x: 'Amoxicillin' })} />}
                </FormField>
                <div className="pharm-form-group">
                  <label>{t('pharmacy.catalog.genericName')}</label>
                  <input value={form.generic_name} onChange={e => setForm(f => ({ ...f, generic_name: e.target.value }))}
                    placeholder={t('pharmacy.ui.eg', { x: 'Amoxicillin trihydrate' })} />
                </div>
              </div>
              <div className="pharm-form-row">
                <div className="pharm-form-group">
                  <label>{t('pharmacy.catalog.form')}</label>
                  <select value={form.form} onChange={e => setForm(f => ({ ...f, form: e.target.value }))}>
                    {FORMS.map(f => <option key={f} value={f} className="si-ecf1d5e5">{f}</option>)}
                  </select>
                </div>
                <div className="pharm-form-group">
                  <label>{t('pharmacy.catalog.strength')}</label>
                  <input value={form.strength} onChange={e => setForm(f => ({ ...f, strength: e.target.value }))}
                    placeholder={t('pharmacy.ui.eg', { x: '250mg, 5mg/ml' })} />
                </div>
              </div>
              <div className="pharm-form-row">
                <div className="pharm-form-group">
                  <label>{t('pharmacy.catalog.unit')}</label>
                  <select value={form.unit} onChange={e => setForm(f => ({ ...f, unit: e.target.value }))}>
                    <option value="unit">{t('pharmacy.ui.unit.unit')}</option>
                    <option value="tablet">{t('pharmacy.ui.unit.tablet')}</option>
                    <option value="capsule">{t('pharmacy.ui.unit.capsule')}</option>
                    <option value="ml">ml</option>
                    <option value="g">g</option>
                    <option value="vial">{t('pharmacy.ui.unit.vial')}</option>
                    <option value="tube">{t('pharmacy.ui.unit.tube')}</option>
                    <option value="bottle">{t('pharmacy.ui.unit.bottle')}</option>
                    <option value="sachet">{t('pharmacy.ui.unit.sachet')}</option>
                  </select>
                </div>
                <div className="pharm-form-group">
                  <label>{t('pharmacy.catalog.supplier')}</label>
                  <select value={form.supplier_id} onChange={e => setForm(f => ({ ...f, supplier_id: e.target.value }))}>
                    <option value="">{t('pharmacy.catalog.noSupplier')}</option>
                    {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
              </div>

              {/* Pricing */}
              <div className="pharm-form-row">
                <FormField form={checks} name="unit_cost" groupClass="pharm-form-group" label={t('pharmacy.catalog.unitCost')}>
                  {p => <input {...p} type="number" inputMode="decimal" min="0" step="0.01" value={form.unit_cost}
                    onChange={e => setForm(f => ({ ...f, unit_cost: parseFloat(e.target.value) || 0 }))} />}
                </FormField>
                <FormField form={checks} name="selling_price" groupClass="pharm-form-group" label={t('pharmacy.catalog.sellingPrice')}>
                  {p => <input {...p} type="number" inputMode="decimal" min="0" step="0.01" value={form.selling_price}
                    onChange={e => setForm(f => ({ ...f, selling_price: parseFloat(e.target.value) || 0 }))} />}
                </FormField>
              </div>

              {/* Stock levels */}
              <div className="pharm-form-row">
                <div className="pharm-form-group">
                  <label>{t('pharmacy.catalog.minStockLevel')}</label>
                  <input type="number" inputMode="decimal" min="0" value={form.min_stock_level}
                    onChange={e => setForm(f => ({ ...f, min_stock_level: parseInt(e.target.value) || 0 }))} />
                </div>
                <div className="pharm-form-group">
                  <label>{t('pharmacy.catalog.reorderPoint')}</label>
                  <input type="number" inputMode="decimal" min="0" value={form.reorder_point}
                    onChange={e => setForm(f => ({ ...f, reorder_point: parseInt(e.target.value) || 0 }))} />
                </div>
                <div className="pharm-form-group">
                  <label>{t('pharmacy.catalog.reorderQty')}</label>
                  <input type="number" inputMode="decimal" min="1" value={form.reorder_quantity}
                    onChange={e => setForm(f => ({ ...f, reorder_quantity: parseInt(e.target.value) || 1 }))} />
                </div>
              </div>

              {/* Manufacturer */}
              <div className="pharm-form-row">
                <div className="pharm-form-group">
                  <label>{t('pharmacy.catalog.manufacturer')}</label>
                  <input value={form.manufacturer} onChange={e => setForm(f => ({ ...f, manufacturer: e.target.value }))} />
                </div>
                <div className="pharm-form-group">
                  <label>{t('pharmacy.catalog.registrationNumber')}</label>
                  <input value={form.registration_number} onChange={e => setForm(f => ({ ...f, registration_number: e.target.value }))}
                    placeholder={t('pharmacy.ui.regNo')} />
                </div>
              </div>

              {/* Livestock + controlled */}
              <div className="pharm-form-row">
                <div className="pharm-form-group">
                  <label>{t('pharmacy.catalog.productKind')}</label>
                  <select value={form.product_kind} onChange={e => setForm(f => ({ ...f, product_kind: e.target.value as 'medicine' | 'diet' | 'supplement' }))}>
                    <option value="medicine">{t('pharmacy.catalog.kind_medicine')}</option>
                    <option value="diet">{t('pharmacy.catalog.kind_diet')}</option>
                    <option value="supplement">{t('pharmacy.catalog.kind_supplement')}</option>
                  </select>
                </div>
                {form.product_kind === 'medicine' && (
                  <>
                    <FormField form={checks} name="withdrawal_milk_days" groupClass="pharm-form-group" label={t('pharmacy.catalog.withdrawalMilk')}>
                      {p => <input {...p} type="number" inputMode="numeric" min="0" max="365" value={form.withdrawal_milk_days}
                        onChange={e => setForm(f => ({ ...f, withdrawal_milk_days: e.target.value.replace(/\D/g, '').slice(0, 3) }))} />}
                    </FormField>
                    <FormField form={checks} name="withdrawal_meat_days" groupClass="pharm-form-group" label={t('pharmacy.catalog.withdrawalMeat')} hint={t('pharmacy.catalog.withdrawalNote')}>
                      {p => <input {...p} type="number" inputMode="numeric" min="0" max="365" value={form.withdrawal_meat_days}
                        onChange={e => setForm(f => ({ ...f, withdrawal_meat_days: e.target.value.replace(/\D/g, '').slice(0, 3) }))} />}
                    </FormField>
                  </>
                )}
                <div className="pharm-form-group si-86b7241a">
                  <label className="si-6fb0823b">
                    <input type="checkbox" checked={form.is_controlled}
                      onChange={e => setForm(f => ({ ...f, is_controlled: e.target.checked }))}
                      className="si-7f2e0347" />
                    {t('pharmacy.catalog.isControlled')}
                  </label>
                </div>
              </div>

              <FormErrorSummary form={checks} />
              <div className="pharm-modal-actions">
                <button type="button" className="module-btn" onClick={() => setShowModal(false)}>{t('common.cancel')}</button>
                <button type="submit" className="module-btn primary" disabled={saving} {...viewOnlyLock()}>
                  {saving ? t('common.saving') : t('common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
