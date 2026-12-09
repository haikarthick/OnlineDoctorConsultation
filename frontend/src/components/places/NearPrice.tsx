import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { useSettings } from '../../context/SettingsContext'
import type { NearPrices } from '../../services/api/modules/farmData'
import { placeName } from './PlacePicker'
import './farmData.css'

/** One request per farm and feed set while the screen is open. */
const cache = new Map<string, Promise<NearPrices>>()
export function loadNearPrices(enterpriseId: string, ingredientIds: string[]): Promise<NearPrices> {
  const ids = [...new Set(ingredientIds)].sort()
  const key = `${enterpriseId}:${ids.join(',')}`
  if (!cache.has(key)) {
    // An answer with no district is not kept: once the farm's district is added, the next look asks again.
    cache.set(key, apiService.feedPricesNearYou(enterpriseId, ids)
      .then(d => { if (!d.district) cache.delete(key); return d })
      .catch(err => { cache.delete(key); throw err }))
  }
  return cache.get(key)!
}

/** "2026-10" -> "Oct 2026" in the reader's language. */
export function monthName(ym: string, lang: string): string {
  const [y, m] = ym.split('-').map(Number)
  if (!y || !m) return ym
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(lang, { month: 'short', year: 'numeric', timeZone: 'UTC' })
}

/**
 * What other farms in the same district paid for this feed (NUT-229..233, owner decision 2026-12-08): from their own
 * restock records, per kg, only when enough different farms bought it (the admin sets how many, never below 3) and
 * only months are shown, so no one farm's purchase can be picked out. Without a district, it says how to get one.
 */
export const NearPrice: React.FC<{ enterpriseId: string; ingredientId: string | null | undefined; compact?: boolean }> = ({ enterpriseId, ingredientId, compact }) => {
  const { t, i18n } = useTranslation()
  const { formatCurrency } = useSettings()
  const [data, setData] = useState<NearPrices | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!enterpriseId || !ingredientId) return
    let alive = true
    setFailed(false)
    loadNearPrices(enterpriseId, [ingredientId]).then(d => { if (alive) setData(d) }).catch(() => { if (alive) setFailed(true) })
    return () => { alive = false }
  }, [enterpriseId, ingredientId])

  if (!enterpriseId) return null
  if (!ingredientId) return compact ? null : <p className="fd-hint">{t('feedPrices.linkFeedFirst')}</p>
  // In a list of feeds (the ration builder) only a real price is shown: the same "add your district" or "not enough
  // farms" line under every feed would bury the list, and a link out would lose the ration being built.
  if (failed) return compact ? null : <p className="fd-hint" role="status">{t('feedPrices.loadFailed')}</p>
  if (!data) return null
  if (!data.district) {
    return compact ? null : <p className="fd-hint">{t('feedPrices.needDistrict')} <Link to={`/enterprises?edit=${enterpriseId}`}>{t('feedPrices.openFarm')}</Link></p>
  }
  const where = placeName(data.districtPlace ?? { name: data.district, labelHi: null, labelKn: null, labelMl: null, labelTa: null, labelTe: null }, i18n.language || 'en')
  const item = data.items.find(x => x.ingredientId === ingredientId)
  if (!item) return compact ? null : <p className="fd-hint">{t('feedPrices.notEnough', { district: where, count: data.minOwners, days: data.days })}</p>
  const lang = i18n.language || 'en'
  const span = item.fromMonth === item.toMonth ? monthName(item.fromMonth, lang) : `${monthName(item.fromMonth, lang)} – ${monthName(item.toMonth, lang)}`
  return (
    <p className="fd-hint" role="note">
      {t('feedPrices.nearYou', { price: formatCurrency(item.pricePerKg), district: where, count: item.owners, months: span })}
    </p>
  )
}

export default NearPrice
