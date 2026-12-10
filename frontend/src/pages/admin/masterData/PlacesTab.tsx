import React, { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../../services/api'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, isBlank, positiveNumber, type FormSchema, type Rule } from '../../../forms'
import { userMessage } from '../../../utils/userMessage'
import { BottomSheet } from '../../../components/mobile/BottomSheet'
import type { DistrictPlace, Place, StatePlace } from '../../../services/api/modules/farmData'
import '../../../components/places/farmData.css'

const LABELS = [['labelHi', 'हिन्दी'], ['labelKn', 'ಕನ್ನಡ'], ['labelMl', 'മലയാളം'], ['labelTa', 'தமிழ்'], ['labelTe', 'తెలుగు']] as const
type LabelKey = typeof LABELS[number][0]

/**
 * Master Data > Places: the states and districts of India, loaded from the official Local Government Directory
 * (lgdirectory.gov.in) by migration 090. Owner decision 2026-12-08: the admin keeps it up to date here - rename, add a
 * new district with its LGD code, add the name in each language, or hide one that was merged. A farm, a listing and an
 * outbreak notice all pick from this one list.
 */
const PlacesTab: React.FC<{ onError: (m: string) => void; onSuccess: (m: string) => void; clearMessages: () => void }> = ({ onError, onSuccess, clearMessages }) => {
  const { t } = useTranslation()
  const [states, setStates] = useState<StatePlace[]>([])
  const [stateCode, setStateCode] = useState<number | null>(null)
  const [districts, setDistricts] = useState<DistrictPlace[]>([])
  const [editing, setEditing] = useState<{ kind: 'states' | 'districts'; row: Place | null } | null>(null)
  const [form, setForm] = useState<{ code: string; name: string } & Record<LabelKey, string>>({ code: '', name: '', labelHi: '', labelKn: '', labelMl: '', labelTa: '', labelTe: '' })
  const [busy, setBusy] = useState(false)

  // the LGD code is asked only when a new district is added; renaming keeps the existing code
  const codeNeeded: Rule = v => (editing?.row || !isBlank(v) ? null : { key: 'forms.required', params: { field: t('places.admin.lgdCode') } })
  const schema: FormSchema = {
    code: { label: t('places.admin.lgdCode'), id: 'place-code', rules: [codeNeeded, positiveNumber(t('places.admin.lgdCode'))] },
    name: { label: t('places.admin.name'), id: 'place-name', rules: [required(t('places.admin.name'))] },
  }
  const checks = useFormErrors(schema, form)

  const loadStates = useCallback(() => {
    apiService.adminListStates().then(setStates).catch(err => onError(userMessage(err, 'common.errorLoading')))
  }, [onError])
  const loadDistricts = useCallback(() => {
    if (!stateCode) { setDistricts([]); return }
    apiService.adminListDistricts(stateCode).then(setDistricts).catch(err => onError(userMessage(err, 'common.errorLoading')))
  }, [stateCode, onError])
  useEffect(() => { loadStates() }, [loadStates])
  useEffect(() => { loadDistricts() }, [loadDistricts])

  const open = (kind: 'states' | 'districts', row: Place | null) => {
    clearMessages()
    setForm({ code: row ? String(row.code) : '', name: row?.name || '', labelHi: row?.labelHi || '', labelKn: row?.labelKn || '', labelMl: row?.labelMl || '', labelTa: row?.labelTa || '', labelTe: row?.labelTe || '' })
    setEditing({ kind, row })
  }
  const labels = () => Object.fromEntries(LABELS.map(([k]) => [k, form[k].trim() || null]))

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editing) return
    if (!checks.validate()) return
    setBusy(true)
    try {
      if (editing.row) await apiService.adminUpdatePlace(editing.kind, editing.row.code, { name: form.name.trim(), ...labels() })
      else await apiService.adminAddDistrict({ code: Number(form.code), stateCode: stateCode as number, name: form.name.trim(), ...labels() })
      setEditing(null)
      onSuccess(t('places.admin.saved'))
      if (editing.kind === 'states') loadStates(); else loadDistricts()
    } catch (err) { onError(userMessage(err, 'common.failedToSave')) }
    finally { setBusy(false) }
  }
  const toggle = async (kind: 'states' | 'districts', row: Place) => {
    clearMessages()
    try {
      await apiService.adminSetPlaceActive(kind, row.code, !row.isActive)
      onSuccess(t(row.isActive ? 'places.admin.hidden' : 'places.admin.shown', { name: row.name }))
      if (kind === 'states') loadStates(); else loadDistricts()
    } catch (err) { onError(userMessage(err, 'common.failedToSave')) }
  }

  const rows = (kind: 'states' | 'districts', list: Place[]) => (
    <div className="data-table-container">
      <table className="data-table">
        <thead><tr><th>{t('places.admin.code')}</th><th>{t('places.admin.name')}</th><th>{t('places.admin.otherNames')}</th><th /></tr></thead>
        <tbody>
          {list.map(p => (
            <tr key={p.code}>
              <td>{p.code}</td>
              <td>{p.name}{!p.isActive && <span className="fd-tag">{t('places.admin.hiddenTag')}</span>}</td>
              <td>{LABELS.filter(([k]) => p[k]).length}/5</td>
              <td>
                <div className="fd-row">
                  <button type="button" className="module-btn" onClick={() => open(kind, p)}>{t('common.edit')}</button>
                  <button type="button" className="module-btn" onClick={() => toggle(kind, p)}>{p.isActive ? t('places.admin.hide') : t('places.admin.show')}</button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )

  return (
    <div>
      <p className="fd-hint">{t('places.admin.intro')}</p>
      <div className="fd-row">
        <div className="module-form-group">
          <label className="module-label" htmlFor="places-state">{t('places.state')}</label>
          <select id="places-state" className="module-input" value={stateCode ?? ''} onChange={e => setStateCode(e.target.value ? Number(e.target.value) : null)}>
            <option value="">{t('places.admin.allStates')}</option>
            {states.map(s => <option key={s.code} value={s.code}>{s.name}{s.isActive ? '' : ` (${t('places.admin.hiddenTag')})`}</option>)}
          </select>
        </div>
        {stateCode && <button type="button" className="module-btn primary" onClick={() => open('districts', null)}>+ {t('places.admin.addDistrict')}</button>}
      </div>
      {stateCode ? rows('districts', districts) : rows('states', states)}

      <BottomSheet open={!!editing} title={editing?.row ? t('places.admin.editTitle', { name: editing.row.name }) : t('places.admin.addDistrict')} onClose={() => setEditing(null)}>
        <form onSubmit={save} noValidate>
          <RequiredLegend />
          {!editing?.row && (
            <FormField form={checks} name="code" label={t('places.admin.lgdCode')} required hint={t('places.admin.lgdHint')}>
              {p => <input {...p} type="number" inputMode="numeric" min={1} value={form.code} onChange={e => setForm({ ...form, code: e.target.value })} />}
            </FormField>
          )}
          <FormField form={checks} name="name" label={t('places.admin.name')} required>
            {p => <input {...p} maxLength={120} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />}
          </FormField>
          <div className="fd-langs">
            {LABELS.map(([k, name]) => (
              <div className="form-group" key={k}>
                <label htmlFor={`place-${k}`}>{name}</label>
                <input id={`place-${k}`} maxLength={120} value={form[k]} onChange={e => setForm({ ...form, [k]: e.target.value })} />
              </div>
            ))}
          </div>
          <FormErrorSummary form={checks} />
          <button type="submit" className="module-btn primary" disabled={busy}>{t('common.save')}</button>
        </form>
      </BottomSheet>
    </div>
  )
}

export default PlacesTab
