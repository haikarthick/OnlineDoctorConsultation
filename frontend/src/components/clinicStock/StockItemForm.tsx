import React, { useState } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { BottomSheet } from '../mobile/BottomSheet'
import { STOCK_KINDS, STOCK_UNITS, type StockItem } from './stockTypes'

interface Props { hospitalId: string; item: StockItem | null; onClose: () => void; onSaved: () => void }
const TAX = [0, 5, 12, 18, 28]
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v))

/** One form for a new item (with its first delivery) and for changing one. Only the name and the unit must be filled. */
const StockItemForm: React.FC<Props> = ({ hospitalId, item, onClose, onSaved }) => {
  const { t } = useTranslation()
  const [f, setF] = useState({
    name: item?.name || '', genericName: item?.genericName || '', strength: item?.strength || '', unit: item?.unit || 'tablet', kind: item?.kind || 'medicine',
    price: str(item?.price || ''), taxRate: str(item?.taxRate || 0), lowAt: str(item?.lowAt || ''), packName: item?.packName || '', unitsPerPack: str(item?.unitsPerPack),
    daysAfterOpening: str(item?.daysAfterOpening), controlled: !!item?.controlled, milkDays: str(item?.milkDays), meatDays: str(item?.meatDays), manufacturer: item?.manufacturer || '',
    quantity: '', batch: '', expiry: '',
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (k: keyof typeof f, v: string | boolean) => setF(p => ({ ...p, [k]: v }))
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!f.name.trim()) { setError(t('serverMessages.DESK_STOCK_ITEM')); return }
    setBusy(true); setError('')
    try {
      if (item) await apiService.changeClinicStockItem(hospitalId, item.id, f)
      else await apiService.addClinicStockItem(hospitalId, f)
      onSaved()
    } catch (err) { setError(userMessage(err, 'clinicDesk.actionFailed')) } finally { setBusy(false) }
  }
  const field = (k: keyof typeof f, label: string, more: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className="record-sheet-field"><label htmlFor={`cs-${k}`}>{label}</label><input id={`cs-${k}`} value={String(f[k])} maxLength={200} onChange={e => set(k, e.target.value)} {...more} /></div>
  )
  const num = { type: 'number', inputMode: 'decimal' as const, min: '0', step: 'any' }
  return (
    <BottomSheet open title={item ? t('clinicStock.change') : t('clinicStock.newItem')} onClose={busy ? () => {} : onClose}>
      <form className="record-sheet" onSubmit={submit} noValidate>
        <div className="cv-chips" role="group" aria-label={t('common.type')}>
          {STOCK_KINDS.map(k => <button key={k} type="button" aria-pressed={f.kind === k} className={`cv-chip${f.kind === k ? ' is-on' : ''}`} onClick={() => set('kind', k)}>{t(`clinicStock.kinds.${k}`)}</button>)}
        </div>
        {field('name', t('clinicStock.item'), { placeholder: t('clinicStock.itemExample') })}
        <div className="cv-pair">
          {field('strength', t('clinicStock.strength'), { placeholder: '5 mg/ml' })}
          <div className="record-sheet-field"><label htmlFor="cs-unit">{t('clinicStock.unit')}</label>
            <select id="cs-unit" value={f.unit} onChange={e => set('unit', e.target.value)}>{STOCK_UNITS.map(u => <option key={u} value={u}>{t(`clinicStock.units.${u}`)}</option>)}</select></div>
          {field('price', t('clinicStock.price'), num)}
        </div>
        {!item && (
          <div className="cv-pair">
            {field('quantity', t('clinicStock.howManyNow'), num)}
            {field('batch', t('clinicStock.batch'))}
            {field('expiry', t('clinicStock.expiry'), { type: 'date' })}
          </div>
        )}
        <details>
          <summary className="cd-more">{t('clinicVisits.more')}</summary>
          <div className="record-sheet">
            {field('genericName', t('clinicStock.salt'))}
            <div className="cv-pair">
              {field('packName', t('clinicStock.packName'), { placeholder: t('clinicStock.packExample') })}
              {field('unitsPerPack', t('clinicStock.unitsPerPack'), num)}
              {field('lowAt', t('clinicStock.lowAt'), num)}
            </div>
            <div className="cv-pair">
              {field('daysAfterOpening', t('clinicStock.daysAfterOpening'), num)}
              {field('milkDays', t('clinicStock.milkLabel'), num)}
              {field('meatDays', t('clinicStock.meatLabel'), num)}
            </div>
            <div className="record-sheet-field"><label htmlFor="cs-tax">{t('clinicVisits.taxRate')}</label>
              <select id="cs-tax" value={f.taxRate} onChange={e => set('taxRate', e.target.value)}>{TAX.map(r => <option key={r} value={r}>{r}%</option>)}</select></div>
            {field('manufacturer', t('clinicStock.maker'))}
            <label className="cs-check"><input type="checkbox" checked={f.controlled} onChange={e => set('controlled', e.target.checked)} /> {t('clinicStock.controlledAsk')}</label>
          </div>
        </details>
        {error && <div className="record-sheet-error" role="alert">{error}</div>}
        <div className="record-sheet-buttons">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>{t('recordActions.cancel')}</button>
          <button type="submit" className="btn-primary" disabled={busy} {...viewOnlyLock()}>{busy ? t('recordActions.saving') : t('clinicStock.save')}</button>
        </div>
      </form>
    </BottomSheet>
  )
}

export default StockItemForm
