import React from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { appLocale } from '../../utils/appLocale'

export interface MethaneEstimate {
  estimate: true; days: number; dryMatterKg: number; feedWithoutTypeKg: number; sharedFeedKg?: number
  methaneKg: number | null; milkKg: number; gramsPerKgMilk: number | null; missing: 'feed' | 'milk' | null
}

/**
 * Methane worked out from the feed and milk the farm already records (NUT-022, J3.1). Nothing to type; always marked
 * Estimate; when something is missing it says what to add and opens Daily records.
 */
export const MethaneCard: React.FC<{ methane: MethaneEstimate | null | undefined }> = ({ methane }) => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  if (!methane) return null
  const n = (v: number) => v.toLocaleString(appLocale(), { maximumFractionDigits: 1 })
  return (
    <section className="module-card" aria-label={t('sustainability.methane.title')}>
      <div className="nutri-card-head">
        <h3>🌿 {t('sustainability.methane.title')}</h3>
        <span className="nutri-pill is-watch">{t('sustainability.methane.estimate')}</span>
      </div>
      {methane.methaneKg === null ? (
        !(methane.sharedFeedKg && methane.sharedFeedKg > 0) && <p className="nutri-hint">{t('sustainability.methane.noFeed', { days: methane.days })}</p>
      ) : (
        <>
          {methane.gramsPerKgMilk !== null && <p className="nutri-big">{t('sustainability.methane.perKgMilk', { grams: n(methane.gramsPerKgMilk) })}</p>}
          <p className="nutri-hint">{t('sustainability.methane.total', { kg: n(methane.methaneKg), days: methane.days, dm: n(methane.dryMatterKg) })}</p>
          {methane.missing === 'milk' && <p className="nutri-hint">{t('sustainability.methane.noMilk')}</p>}
        </>
      )}
      {!!methane.sharedFeedKg && methane.sharedFeedKg > 0 && <p className="nutri-hint">{t('sustainability.methane.sharedLeftOut', { kg: n(methane.sharedFeedKg) })}</p>}
      {methane.feedWithoutTypeKg > 0 && <p className="nutri-hint">{t('sustainability.methane.leftOut', { kg: n(methane.feedWithoutTypeKg) })}</p>}
      {methane.missing && (
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => navigate('/farm-records')}>{t('sustainability.methane.addRecords')}</button>
      )}
      <p className="nutri-list-meta">{t('sustainability.methane.how')}</p>
    </section>
  )
}

export default MethaneCard
