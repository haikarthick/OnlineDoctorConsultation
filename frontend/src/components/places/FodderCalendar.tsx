import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { useMasterData } from '../../context/MasterDataContext'
import { userMessage } from '../../utils/userMessage'
import type { FodderEntry, PlaceNames, Texts } from '../../services/api/modules/farmData'
import { placeName } from './PlacePicker'
import './farmData.css'

/** Admin-written text in the reader's language; English (always filled) otherwise. */
export function localText(texts: Texts | null | undefined, lang: string): string {
  if (!texts) return ''
  return texts[lang.slice(0, 2) as keyof Texts] || texts.en || ''
}

/**
 * Fodder calendar (NUT-234/235): what to sow or buy each month in the farm's state, for the kinds of animals it keeps.
 * Written by the admin from an official source (shown with each line). This month first, then the rest of the year.
 */
export const FodderCalendar: React.FC<{ enterpriseId: string }> = ({ enterpriseId }) => {
  const { t, i18n } = useTranslation()
  const { resolveLabel } = useMasterData()
  const [data, setData] = useState<{ state: string | null; statePlace?: PlaceNames | null; missing: 'state' | null; items: FodderEntry[] } | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    setError('')
    apiService.farmFodderCalendar(enterpriseId)
      .then(d => { if (alive) setData(d) })
      .catch(err => { if (alive) setError(userMessage(err, 'fodder.loadFailed')) })
    return () => { alive = false }
  }, [enterpriseId])

  const lang = i18n.language || 'en'
  if (error) return <div className="alert alert-error" role="alert">{error}</div>
  if (!data) return <p className="loading-text">{t('common.loading')}</p>
  if (data.missing === 'state') {
    return <div className="fd-note fd-note--quiet"><p>{t('fodder.needState')}</p><Link className="btn btn-secondary btn-sm" to={`/enterprises?edit=${enterpriseId}`}>{t('feedPrices.openFarm')}</Link></div>
  }
  const stateName = placeName(data.statePlace ?? { name: data.state || '', labelHi: null, labelKn: null, labelMl: null, labelTa: null, labelTe: null }, lang)
  if (!data.items.length) return <p className="empty-text">{t('fodder.none', { state: stateName })}</p>

  const thisMonth = new Date().getMonth() + 1
  const months = Array.from({ length: 12 }, (_, i) => ((thisMonth - 1 + i) % 12) + 1)
  const monthLabel = (m: number) => new Date(Date.UTC(2000, m - 1, 1)).toLocaleDateString(lang, { month: 'long', timeZone: 'UTC' })
  const feedName = (e: FodderEntry) => resolveLabel(e.ingredient as never, t) || e.ingredient.label

  return (
    <div>
      <p className="fd-hint">{t('fodder.intro', { state: stateName })}</p>
      <div className="fd-months">
        {months.map(m => {
          const rows = data.items.filter(x => x.month === m)
          if (!rows.length) return null
          return (
            <section key={m} className={`fd-month ${m === thisMonth ? 'fd-month--now' : ''}`} aria-label={monthLabel(m)}>
              <h4>{monthLabel(m)}{m === thisMonth && <span className="fd-tag">{t('fodder.thisMonth')}</span>}</h4>
              <ul>
                {rows.map(r => (
                  <li key={r.id}>
                    <strong>{t(r.action === 'sow' ? 'fodder.sow' : 'fodder.buy')}</strong>: {feedName(r)}
                    {r.season && <span className="fd-tag">{t('fodder.seasons.' + r.season)}</span>}
                    {localText(r.notes, lang) && <div>{localText(r.notes, lang)}</div>}
                    <small>{t('fodder.source', { source: r.source })}</small>
                  </li>
                ))}
              </ul>
            </section>
          )
        })}
      </div>
    </div>
  )
}

export default FodderCalendar
