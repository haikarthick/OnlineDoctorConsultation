import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { useAuth } from '../../context/AuthContext'
import { useSettings } from '../../context/SettingsContext'
import { useNutritionEnabled } from '../../hooks/useNutritionEnabled'

interface Farm {
  id: string; name: string; feedCost: number | null; milkLitres: number; eggs: number
  unpricedFeed: number; costPerLitre: number | null; costPerEgg: number | null; mixedOutput: boolean; animals: number
  condition: { thin: number; good: number; heavy: number; notScored: number }
}

/** One card per farm (NUT-021), shown when the person has two or more to compare. Tapping a card opens that farm. */
export const FarmComparison: React.FC<{ onOpen: (farmId: string) => void }> = ({ onOpen }) => {
  const { t } = useTranslation()
  const { user } = useAuth()
  const { formatCurrency } = useSettings()
  const { enabled } = useNutritionEnabled(!!user)
  const [data, setData] = useState<{ days: number; farms: Farm[] } | null>(null)

  useEffect(() => {
    if (!enabled) return
    let active = true
    apiService.nutritionFarmComparison().then((res: any) => { if (active) setData(res?.data || null) }).catch(() => { if (active) setData(null) })
    return () => { active = false }
  }, [enabled])

  if (!enabled || !data || data.farms.length < 2) return null
  return (
    <section className="farm-compare" aria-label={t('nutrition.compare.title')}>
      <h2>{t('nutrition.compare.title')}</h2>
      <p className="nutri-hint">{t('nutrition.compare.period', { days: data.days })}</p>
      <ul className="nutri-pet-cards">
        {data.farms.map(f => (
          <li key={f.id} className="nutri-card">
            <h3 className="nutri-card-title">{f.name}</h3>
            <p className="nutri-big">{f.feedCost === null ? t('nutrition.compare.noFeed') : t('nutrition.compare.feedCost', { cost: formatCurrency(f.feedCost) })}</p>
            {f.unpricedFeed > 0 && <p className="nutri-hint">{t('nutrition.compare.unpriced', { count: f.unpricedFeed })}</p>}
            {f.costPerLitre !== null && <p>{t('nutrition.compare.perLitre', { cost: formatCurrency(f.costPerLitre), litres: f.milkLitres })}</p>}
            {f.costPerEgg !== null && <p>{t('nutrition.compare.perEgg', { cost: formatCurrency(f.costPerEgg), eggs: f.eggs })}</p>}
            {f.mixedOutput && <p className="nutri-hint">{t('nutrition.compare.mixed')}</p>}
            {f.costPerLitre === null && f.costPerEgg === null && !f.mixedOutput && <p className="nutri-hint">{t('nutrition.compare.noOutput')}</p>}
            <p className="nutri-list-meta">
              {f.condition.notScored === f.animals
                ? t('nutrition.compare.noScores', { count: f.animals })
                : t('nutrition.compare.condition', f.condition)}
            </p>
            <button type="button" className="btn btn-secondary nutri-wide-btn" onClick={() => onOpen(f.id)}>{t('nutrition.compare.open')}</button>
          </li>
        ))}
      </ul>
    </section>
  )
}

export default FarmComparison
