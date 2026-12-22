import React, { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { useAuth } from '../../context/AuthContext'
import { useFarmRecordsEnabled } from '../../hooks/useFarmRecordsEnabled'
import { localIsoDate } from '../mobile/DateQuick'
import { RecordEntrySheet } from './RecordEntrySheet'
import type { RecordSubject } from './recordShared'

interface BreedingRow {
  id: string
  breedingMethod: string
  breedingDate: string
  expectedDueDate: string | null
  status: string
  pregnancyCheckDate: string | null
  sireName?: string | null
  technicianName?: string | null
}

const day = (d: string | null | undefined) => (d ? String(d).slice(0, 10) : '')

/**
 * VPR-137: the farm cow's breeding history beside the consultation, and the vet's own work on it - a mating / AI
 * or a pregnancy check - written into the farm's breeding records through the same entry sheet the farm team uses.
 * The server answers only someone who may see this animal; for an animal that is not on a farm, while daily
 * records are switched off, or when the farm profile offers no breeding for it, this renders nothing.
 */
export const VetBreedingCard: React.FC<{ animalId: string }> = ({ animalId }) => {
  const { t } = useTranslation()
  const { user } = useAuth()
  const { enabled } = useFarmRecordsEnabled(!!user)
  const [data, setData] = useState<{ mayRecord: boolean; subject: RecordSubject | null; items: BreedingRow[] } | null>(null)
  const [entry, setEntry] = useState<'insemination' | 'pregnancy_check' | null>(null)

  const load = useCallback(() => {
    if (!enabled) { setData(null); return () => {} }
    let active = true
    apiService.animalBreeding(animalId)
      .then((res: any) => { if (active) setData(res?.data?.onFarm ? res.data : null) })
      .catch(() => { if (active) setData(null) })
    return () => { active = false }
  }, [animalId, enabled])
  useEffect(() => load(), [load])

  const female = String(data?.subject?.gender || '').toLowerCase() === 'female'
  if (!data?.subject || (!female && data.items.length === 0)) return null
  const open = data.items.find(r => r.status === 'bred' || r.status === 'confirmed_pregnant')

  return (
    <section className="recent-farm-records vet-breeding" aria-label={t('farmRecords.vetBreeding.title')}>
      <h4 className="recent-farm-records-title">{t('farmRecords.vetBreeding.title')}</h4>
      {data.items.length === 0 ? (
        <p className="recent-farm-records-hint">{t('farmRecords.vetBreeding.empty')}</p>
      ) : (
        <ul className="recent-farm-records-list">
          {data.items.map(r => (
            <li key={r.id} className="recent-farm-record">
              <strong>{t(`breedingManager.statuses.${r.status}`, { defaultValue: r.status })}</strong>{' '}
              <span>· {t(`breedingManager.methods.${r.breedingMethod}`, { defaultValue: r.breedingMethod })} {day(r.breedingDate)}</span>
              {r.status === 'confirmed_pregnant' && r.expectedDueDate && (
                <span className="recent-farm-record-latest"> · {t('farmRecords.vetBreeding.dueOn', { date: day(r.expectedDueDate) })}</span>
              )}
              {r.technicianName && <span className="recent-farm-record-latest"> · {t('farmRecords.vetBreeding.by', { name: r.technicianName })}</span>}
            </li>
          ))}
        </ul>
      )}
      {data.mayRecord && female && (
        <div className="vet-breeding-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEntry('insemination')}>{t('farmRecords.vetBreeding.recordMating')}</button>
          {open?.status === 'bred' && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEntry('pregnancy_check')}>{t('farmRecords.vetBreeding.recordCheck')}</button>
          )}
        </div>
      )}
      <p className="recent-farm-records-hint">{t('farmRecords.vetBreeding.hint')}</p>
      {entry && (
        <RecordEntrySheet
          subject={data.subject}
          date={localIsoDate()}
          records={[]}
          initialType={entry}
          onlyTypes={[entry]}
          onClose={() => setEntry(null)}
          onSaved={() => { setEntry(null); load() }}
          onQueued={() => setEntry(null)}
        />
      )}
    </section>
  )
}

export default VetBreedingCard
