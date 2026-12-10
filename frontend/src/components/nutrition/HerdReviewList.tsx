import React, { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { useMasterData } from '../../context/MasterDataContext'
import { BottomSheet } from '../mobile/BottomSheet'
import HerdRationCard from './HerdRationCard'

interface Herd { groupId: string; name: string; species: string }

/** The herd half of the vet's review list (J6.4): each opens the same herd ration card used everywhere else. */
const HerdReviewList: React.FC<{ search: string; kind: string; onCount: (n: number) => void }> = ({ search, kind, onCount }) => {
  const { t } = useTranslation()
  const { speciesIcon } = useMasterData()
  const [herds, setHerds] = useState<Herd[]>([])
  const [open, setOpen] = useState<Herd | null>(null)

  const load = useCallback(() => {
    Promise.resolve(apiService.nutritionHerdReviews?.()).then((res: any) => setHerds(res?.data?.items || [])).catch(() => setHerds([]))
  }, [])
  useEffect(() => { load() }, [load])

  const shown = herds.filter(h => (!kind || h.species === kind) && h.name.toLowerCase().includes(search.toLowerCase()))
  useEffect(() => { onCount(shown.length) }, [shown.length, onCount])
  useEffect(() => () => onCount(0), [onCount])

  if (!shown.length && !open) return null
  return (
    <section aria-label={t('nutrition.queue.herds')}>
      <h3 className="nutri-card-title">{t('nutrition.queue.herds')}</h3>
      <ul className="nutri-list">
        {shown.map(h => (
          <li key={h.groupId} className="nutri-list-row">
            <span className="nutri-list-main"><span aria-hidden="true">{speciesIcon(h.species)}</span> {h.name}</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(h)}>{t('nutrition.queue.openHerd')}</button>
          </li>
        ))}
      </ul>
      <BottomSheet open={!!open} title={open?.name || ''} onClose={() => { setOpen(null); load() }}>
        {open && <HerdRationCard groupId={open.groupId} />}
      </BottomSheet>
    </section>
  )
}

export default HerdReviewList
