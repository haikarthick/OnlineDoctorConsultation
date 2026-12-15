import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { ChipSelect } from '../mobile/ChipSelect'

/** Where a product batch came from (TRC-001): the one answer the withdrawal check needs. */
export interface BatchSource { kind: 'group' | 'animals' | 'all' | ''; groupId: string; animalIds: string[] }
export const EMPTY_SOURCE: BatchSource = { kind: '', groupId: '', animalIds: [] }

/** "All milking / laying animals" only makes sense for produce that is collected again and again. */
const COLLECTED = ['milk', 'eggs']

export function sourcePayload(source: BatchSource, productType: string): Record<string, unknown> {
  if (source.kind === 'group' && source.groupId) return { sourceGroupId: source.groupId }
  if (source.kind === 'animals' && source.animalIds.length) return { sourceAnimalIds: source.animalIds }
  if (source.kind === 'all' && COLLECTED.includes(productType)) return { sourceAll: true }
  return {}
}

interface Props {
  enterpriseId: string
  productType: string
  value: BatchSource
  onChange: (value: BatchSource) => void
}

const SHOWN = 30

export const BatchSourcePicker: React.FC<Props> = ({ enterpriseId, productType, value, onChange }) => {
  const { t } = useTranslation()
  const [groups, setGroups] = useState<any[]>([])
  const [animals, setAnimals] = useState<any[]>([])
  const [search, setSearch] = useState('')

  useEffect(() => {
    let active = true
    apiService.listAnimalGroups(enterpriseId, { limit: 200 })
      .then((r: any) => { if (active) setGroups(r?.data?.items || []) }).catch(() => { if (active) setGroups([]) })
    apiService.listEnterpriseAnimals(enterpriseId, { limit: 500 })
      .then((r: any) => { if (active) setAnimals(r?.data?.items || []) }).catch(() => { if (active) setAnimals([]) })
    return () => { active = false }
  }, [enterpriseId])

  const options = [
    { value: 'group' as const, label: t('supplyChain.source.group') },
    { value: 'animals' as const, label: t('supplyChain.source.animals') },
    ...(COLLECTED.includes(productType) ? [{ value: 'all' as const, label: t('supplyChain.source.all') }] : []),
  ]
  const label = (a: any) => [a.name, a.uniqueId || a.unique_id].filter(Boolean).join(' · ')
  const wanted = search.trim().toLowerCase()
  const matches = animals.filter(a => !wanted || label(a).toLowerCase().includes(wanted))
  // What is already chosen stays visible whatever is searched for.
  const shown = [...animals.filter(a => value.animalIds.includes(a.id)), ...matches.filter(a => !value.animalIds.includes(a.id)).slice(0, SHOWN)]
  const toggle = (id: string) => onChange({ ...value, animalIds: value.animalIds.includes(id) ? value.animalIds.filter(x => x !== id) : [...value.animalIds, id] })

  return (
    <div className="batch-source">
      <ChipSelect label={t('supplyChain.source.title')} options={options} value={value.kind} onChange={kind => onChange({ ...value, kind })} />
      {value.kind === 'group' && (
        <div className="form-group">
          <label htmlFor="batch-source-group">{t('supplyChain.source.chooseGroup')}</label>
          <select id="batch-source-group" value={value.groupId} onChange={e => onChange({ ...value, groupId: e.target.value })}>
            <option value="">{t('common.selectOption')}</option>
            {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </div>
      )}
      {value.kind === 'animals' && (
        <div className="form-group">
          <label htmlFor="batch-source-find">{t('supplyChain.source.find')} ({t('supplyChain.source.chosen', { count: value.animalIds.length })})</label>
          <input id="batch-source-find" type="search" value={search} onChange={e => setSearch(e.target.value)} />
          {animals.length === 0 && <p>{t('supplyChain.source.none')}</p>}
          <div className="chip-select-chips">
            {shown.map(a => (
              <button key={a.id} type="button" className={`choice-chip ${value.animalIds.includes(a.id) ? 'is-selected' : ''}`}
                aria-pressed={value.animalIds.includes(a.id)} onClick={() => toggle(a.id)}>{label(a)}</button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
