import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { FormField, type FormErrors } from '../../forms'
import type { Place, StatePlace, DistrictPlace } from '../../services/api/modules/farmData'
import './farmData.css'

/** A place's name in the reader's language, from the admin's per-language labels; the official English name otherwise. */
export function placeName(p: Pick<Place, 'name' | 'labelHi' | 'labelKn' | 'labelMl' | 'labelTa' | 'labelTe'> | null | undefined, lang: string): string {
  if (!p) return ''
  const by: Record<string, string | null> = { hi: p.labelHi, kn: p.labelKn, ml: p.labelMl, ta: p.labelTa, te: p.labelTe }
  return by[lang.slice(0, 2)] || p.name
}

let statesCache: Promise<StatePlace[]> | null = null
const districtsCache = new Map<number, Promise<DistrictPlace[]>>()
/** The official lists, fetched once per page load. */
export function loadStates(): Promise<StatePlace[]> {
  statesCache = statesCache || apiService.listStates().catch(err => { statesCache = null; throw err })
  return statesCache
}
export function loadDistricts(stateCode: number): Promise<DistrictPlace[]> {
  if (!districtsCache.has(stateCode)) {
    districtsCache.set(stateCode, apiService.listDistricts(stateCode).catch(err => { districtsCache.delete(stateCode); throw err }))
  }
  return districtsCache.get(stateCode)!
}
const same = (a: string | null | undefined, b: string | null | undefined) => (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase()

/**
 * State and district of India, chosen from the official list (Local Government Directory; admins keep it in Master Data >
 * Places). One picker for every screen that names a place, so "same district" is the same district everywhere.
 * A district is offered only once a state is chosen; changing the state clears the district.
 */
export const PlacePicker: React.FC<{
  stateCode: number | null
  districtCode: number | null
  onChange: (next: { stateCode: number | null; districtCode: number | null; state: string; district: string }) => void
  /** Ask for the district too (a farm, an outbreak); off for a form that only needs the state. */
  withDistrict?: boolean
  required?: boolean
  idPrefix?: string
  /** The page's form checks: when given, the state and district are fields named `stateCode` and `districtCode` there (shared forms pattern). */
  form?: FormErrors
}> = ({ stateCode, districtCode, onChange, withDistrict = true, required = false, idPrefix = 'place', form }) => {
  const { t, i18n } = useTranslation()
  const [states, setStates] = useState<StatePlace[]>([])
  const [districts, setDistricts] = useState<DistrictPlace[]>([])
  const [loadFailed, setLoadFailed] = useState(false)

  useEffect(() => {
    loadStates().then(setStates).catch(() => setLoadFailed(true))
  }, [])

  useEffect(() => {
    if (!withDistrict || !stateCode) { setDistricts([]); return }
    let alive = true
    loadDistricts(stateCode)
      .then(d => { if (alive) setDistricts(d) })
      .catch(() => { if (alive) setLoadFailed(true) })
    return () => { alive = false }
  }, [stateCode, withDistrict])

  const lang = i18n.language || 'en'
  const pickState = (code: number | null) => {
    const s = states.find(x => x.code === code)
    onChange({ stateCode: code, districtCode: null, state: s?.name || '', district: '' })
  }
  const pickDistrict = (code: number | null) => {
    const s = states.find(x => x.code === stateCode)
    const d = districts.find(x => x.code === code)
    onChange({ stateCode, districtCode: code, state: s?.name || '', district: d?.name || '' })
  }

  const stateSelect = (extra?: object) => (
    <select {...extra} id={`${idPrefix}-state`} required={required && !form} value={stateCode ?? ''} onChange={e => pickState(e.target.value ? Number(e.target.value) : null)}>
      <option value="">{t('places.chooseState')}</option>
      {states.map(s => <option key={s.code} value={s.code}>{placeName(s, lang)}</option>)}
    </select>
  )
  const districtSelect = (extra?: object) => (
    <select {...extra} id={`${idPrefix}-district`} required={required && !form} disabled={!stateCode} value={districtCode ?? ''} onChange={e => pickDistrict(e.target.value ? Number(e.target.value) : null)}>
      <option value="">{stateCode ? t('places.chooseDistrict') : t('places.stateFirst')}</option>
      {districts.map(d => <option key={d.code} value={d.code}>{placeName(d, lang)}</option>)}
    </select>
  )

  return (
    <>
      {form ? (
        <FormField form={form} name="stateCode" label={t('places.state')} required={required}>{p => stateSelect(p)}</FormField>
      ) : (
        <div className="form-group">
          <label htmlFor={`${idPrefix}-state`}>{t('places.state')}{required ? ' *' : ''}</label>
          {stateSelect()}
        </div>
      )}
      {withDistrict && (form ? (
        <FormField form={form} name="districtCode" label={t('places.district')} required={required}>{p => districtSelect(p)}</FormField>
      ) : (
        <div className="form-group">
          <label htmlFor={`${idPrefix}-district`}>{t('places.district')}{required ? ' *' : ''}</label>
          {districtSelect()}
        </div>
      ))}
      {loadFailed && <p className="fd-hint" role="status">{t('places.loadFailed')}</p>}
    </>
  )
}

/**
 * The same picker for a form that keeps the place as NAMES (a marketplace listing): the names are matched to the
 * official list to show the choice, and the official names are what is saved. A name typed before the list existed
 * stays as it is until a new place is chosen.
 */
export const PlaceByNamePicker: React.FC<{
  state: string; district: string
  onChange: (next: { state: string; district: string }) => void
  withDistrict?: boolean; idPrefix?: string
}> = ({ state, district, onChange, withDistrict = true, idPrefix = 'place-name' }) => {
  const [codes, setCodes] = useState<{ stateCode: number | null; districtCode: number | null }>({ stateCode: null, districtCode: null })
  useEffect(() => {
    let alive = true
    loadStates().then(async list => {
      const s = list.find(x => same(x.name, state))
      if (!s) { if (alive) setCodes({ stateCode: null, districtCode: null }); return }
      const d = withDistrict && district ? (await loadDistricts(s.code).catch(() => [])).find(x => same(x.name, district)) : undefined
      if (alive) setCodes({ stateCode: s.code, districtCode: d?.code ?? null })
    }).catch(() => { /* the picker shows its own "could not load" line */ })
    return () => { alive = false }
  }, [state, district, withDistrict])
  return (
    <PlacePicker idPrefix={idPrefix} withDistrict={withDistrict} stateCode={codes.stateCode} districtCode={codes.districtCode}
      onChange={p => { setCodes({ stateCode: p.stateCode, districtCode: p.districtCode }); onChange({ state: p.state, district: p.district }) }} />
  )
}

export default PlacePicker
