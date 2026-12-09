import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { useSettings } from '../../context/SettingsContext'
import { useMasterData } from '../../context/MasterDataContext'
import type { DistrictAdvice, PlaceNames } from '../../services/api/modules/farmData'
import { localText } from './FodderCalendar'
import { placeName } from './PlacePicker'
import './farmData.css'

/**
 * Animal disease advice for the farm's district (NUT-236/237), written by the admin from an official source. Shown on
 * Daily records while it runs. It never diagnoses and never names a medicine: it says what is reported, one thing to do,
 * and to call the vet. When the disease can pass to people, a fixed safety line is added. Says nothing when there is
 * no advice; asks for the district only once, quietly, when the farm has not set one.
 */
export const DistrictAdviceCard: React.FC<{ enterpriseId: string }> = ({ enterpriseId }) => {
  const { t, i18n } = useTranslation()
  const { formatDate } = useSettings()
  const { speciesLabel } = useMasterData()
  const [data, setData] = useState<{ district: string | null; districtPlace?: PlaceNames | null; missing: 'district' | null; items: DistrictAdvice[] } | null>(null)

  useEffect(() => {
    if (!enterpriseId) return
    let alive = true
    apiService.farmDistrictAdvice(enterpriseId)
      .then(d => { if (alive) setData(d) })
      .catch(() => { if (alive) setData(null) }) // advice is extra: Daily records work without it
    return () => { alive = false }
  }, [enterpriseId])

  if (!data) return null
  if (data.missing === 'district') {
    return <p className="fd-hint">{t('districtAdvice.needDistrict')} <Link to={`/enterprises?edit=${enterpriseId}`}>{t('feedPrices.openFarm')}</Link></p>
  }
  if (!data.items.length) return null
  const lang = i18n.language || 'en'
  const where = placeName(data.districtPlace ?? { name: data.district || '', labelHi: null, labelKn: null, labelMl: null, labelTa: null, labelTe: null }, lang)
  return (
    <section aria-label={t('districtAdvice.title', { district: where })}>
      {data.items.map(a => (
        <div key={a.id} className={`fd-note ${a.affectsYou ? 'fd-note--warn' : 'fd-note--quiet'}`} role="note">
          <h4>⚠️ {localText(a.titles, lang)}</h4>
          <p>{localText(a.actions, lang)}</p>
          {a.speciesCodes.length > 0 && (
            <p><small>{t('districtAdvice.animals', { list: a.speciesCodes.map(c => speciesLabel(c, t)).join(', ') })}</small></p>
          )}
          {!a.affectsYou && <p><small>{t('districtAdvice.notYourAnimals')}</small></p>}
          {a.peopleRisk && <p><strong>{t('districtAdvice.peopleRisk')}</strong></p>}
          <p>{t('districtAdvice.callVet')}</p>
          <small>{t('districtAdvice.source', { source: a.source, date: formatDate(a.sourceDate), until: formatDate(a.validUntil), district: where })}</small>
        </div>
      ))}
    </section>
  )
}

export default DistrictAdviceCard
