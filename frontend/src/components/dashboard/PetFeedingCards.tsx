import React, { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { useAuth } from '../../context/AuthContext'
import { useMasterData } from '../../context/MasterDataContext'
import { useNutritionEnabled } from '../../hooks/useNutritionEnabled'
import { useFeedingLog } from '../../hooks/useFeedingLog'
import { FarmOutboxBanner } from '../farmRecords/FarmOutboxBanner'
import { formatKcal, progressPct } from '../nutrition/nutritionShared'

interface PetCard {
  id: string; name: string; species: string; eatenKcal: number; targetKcal: number | null
  weightKg: number | null; trend: 'up' | 'down' | 'steady' | null
  next: 'alerts' | 'waiting' | 'plan' | 'weigh' | 'feed' | 'ok'
}

const ARROWS = { up: '↑', down: '↓', steady: '→' }

/** Today's food as a ring. SVG attributes carry the value, so no inline style is needed. */
const Ring: React.FC<{ pct: number; label: string }> = ({ pct, label }) => (
  <svg className="nutri-ring" viewBox="0 0 36 36" role="img" aria-label={label}>
    <circle className="nutri-ring-track" cx="18" cy="18" r="15.915" />
    <circle className="nutri-ring-fill" cx="18" cy="18" r="15.915" strokeDasharray={`${pct} ${100 - pct}`} transform="rotate(-90 18 18)" />
    <text className="nutri-ring-text" x="18" y="21">{pct}%</text>
  </svg>
)

/**
 * The pet owner's home (NUT-121, J6.5): one card per pet - today's food, weight direction, one next thing to do. It
 * takes the place of the shared feeding summary; the two are never both shown. Every button opens that pet's own
 * Nutrition panel, the one place things are recorded. Food saved there without signal is also sent from here.
 */
const PetFeedingCards: React.FC = () => {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const { user } = useAuth()
  const { speciesIcon } = useMasterData()
  const { enabled } = useNutritionEnabled(!!user)
  const [data, setData] = useState<{ items: PetCard[]; more: number } | null>(null)

  const [failed, setFailed] = useState(false)
  const load = useCallback(() => {
    apiService.nutritionPetCards().then((res: any) => { setData(res?.data || null); setFailed(false) }).catch(() => setFailed(true))
  }, [])
  const { outbox } = useFeedingLog(load)
  useEffect(() => { if (enabled) load() }, [enabled, load])

  if (!enabled || (!data?.items?.length && !failed && !outbox.items.length)) return null
  return (
    <section className="dashboard-section">
      <div className="section-header">
        <h2 className="section-title">{t('nutrition.petCards.title')}</h2>
      </div>
      <FarmOutboxBanner items={outbox.items} waiting={outbox.waiting} onSendNow={() => { void outbox.flush() }} onDiscard={outbox.discard} onRetry={outbox.retry} />
      {failed && <p className="nutri-note is-warning" role="status">{t('nutrition.petCards.loadFailed')}</p>}
      <ul className="nutri-pet-cards">
        {(data?.items || []).map(p => (
          <li key={p.id} className="nutri-card">
            <div className="nutri-card-head">
              <h3 className="nutri-card-title"><span aria-hidden="true">{speciesIcon(p.species)}</span> {p.name}</h3>
              {p.targetKcal ? <Ring pct={progressPct(p.eatenKcal, p.targetKcal)} label={t('nutrition.today.progressLabel')} /> : null}
            </div>
            <p className="nutri-hint">
              {p.targetKcal
                ? t('nutrition.today.eatenOf', { eaten: formatKcal(p.eatenKcal, i18n.language), target: formatKcal(p.targetKcal, i18n.language) })
                : t('nutrition.summary.noPlan')}
            </p>
            <p className="nutri-list-meta">
              {p.weightKg === null ? t('nutrition.petCards.noWeight') : t('nutrition.petCards.weight', { kg: p.weightKg })}
              {p.trend ? ` ${ARROWS[p.trend]} ${t(`nutrition.petCards.trend.${p.trend}`)}` : ''}
            </p>
            <button type="button" className={`btn ${p.next === 'ok' || p.next === 'waiting' ? 'btn-secondary' : 'btn-primary'} nutri-wide-btn`}
              onClick={() => navigate(`/nutrition?animal=${p.id}`)}>
              {t(`nutrition.petCards.next.${p.next}`)}
            </button>
          </li>
        ))}
      </ul>
      {!!data && data.more > 0 && (
        <button type="button" className="btn btn-secondary nutri-wide-btn" onClick={() => navigate('/nutrition')}>
          {t('nutrition.petCards.more', { count: data.more })}
        </button>
      )}
    </section>
  )
}

export default PetFeedingCards
