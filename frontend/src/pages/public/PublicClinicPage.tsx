import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { useMasterData } from '../../context/MasterDataContext'
import { PublicTopBar, ReviewList, PageProblem, usePageMeta, vetName, type PublicReview, type RatingSummary } from './publicShared'

/** The public page of one verified clinic, /clinic/<slug> (VPR-122): address, map, hours, services, vets, its own phone. */
interface PublicClinic {
  clinicId: string; slug: string; name: string; type?: string; address?: string; city?: string; state?: string; postalCode?: string
  lat?: number | null; lng?: number | null; phone?: string | null; emergencyPhone?: string | null; logo?: string | null; since?: number | null
  allDay: boolean; emergency: boolean; ambulance: boolean; pharmacy: boolean; lab: boolean; imaging: boolean; surgery: boolean; icu: boolean
  specializations: string[]; facilities: string[]; species: string[]; hours: Record<string, string>
  vets: Array<{ firstName: string; lastName: string; qualifications: string[]; slug: string; photo?: string | null }>
  reviews: PublicReview[]; rating: RatingSummary
}

const SERVICES = ['emergency', 'ambulance', 'pharmacy', 'lab', 'imaging', 'surgery', 'icu'] as const
const WEEK = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']

const PublicClinicPage: React.FC = () => {
  const { slug = '' } = useParams()
  const { t } = useTranslation()
  const { speciesLabel } = useMasterData()
  const [clinic, setClinic] = useState<PublicClinic | null>(null)
  const [problem, setProblem] = useState<'notFound' | 'failed' | null>(null)

  const load = useCallback(async () => {
    setProblem(null)
    try {
      const res = await apiService.getPublicClinic(slug)
      setClinic(res.data as PublicClinic)
    } catch (err: any) {
      setProblem(err?.response?.status === 404 ? 'notFound' : 'failed')
    }
  }, [slug])
  useEffect(() => { load() }, [load])

  const place = clinic ? [clinic.address, clinic.city, clinic.state, clinic.postalCode].filter(Boolean).join(', ') : ''
  const ld = useMemo(() => clinic ? {
    '@context': 'https://schema.org', '@type': 'VeterinaryCare', name: clinic.name,
    ...(clinic.phone ? { telephone: clinic.phone } : {}),
    address: { '@type': 'PostalAddress', streetAddress: clinic.address || undefined, addressLocality: clinic.city || undefined, addressRegion: clinic.state || undefined, postalCode: clinic.postalCode || undefined, addressCountry: 'IN' },
    ...(clinic.lat && clinic.lng ? { geo: { '@type': 'GeoCoordinates', latitude: clinic.lat, longitude: clinic.lng } } : {}),
    ...(clinic.rating.count > 0 ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: clinic.rating.average, reviewCount: clinic.rating.count } } : {}),
  } : null, [clinic])
  usePageMeta(clinic?.name || null, clinic ? [clinic.name, place].filter(Boolean).join(' · ') : '', ld)

  const mapUrl = clinic?.lat && clinic?.lng
    ? `https://www.openstreetmap.org/?mlat=${clinic.lat}&mlon=${clinic.lng}#map=17/${clinic.lat}/${clinic.lng}`
    : place ? `https://www.openstreetmap.org/search?query=${encodeURIComponent(place)}` : ''
  const hourRows = clinic ? WEEK.filter(d => clinic.hours[d]).map(d => ({ d, v: clinic.hours[d] })) : []
  const serviceText = clinic ? [...SERVICES.filter(s => clinic[s]).map(s => t(`publicPages.clinic.service.${s}`)), ...clinic.specializations, ...clinic.facilities] : []

  return (
    <div className="pp-root">
      <PublicTopBar />
      <main className="pp-main">
        {problem ? <PageProblem kind={problem} onRetry={load} /> : !clinic ? (
          <p className="pp-muted" role="status">{t('publicPages.loading')}</p>
        ) : (<>
          <section className="pp-card pp-hero">
            {clinic.logo ? <img className="pp-photo" src={clinic.logo} alt="" width={96} height={96} /> : <div className="pp-photo pp-photo-empty" aria-hidden="true">🏥</div>}
            <div className="pp-hero-text">
              <h1 className="pp-title">{clinic.name}</h1>
              {place && <p className="pp-sub">{place}</p>}
              {clinic.since ? <p className="pp-fact">{t('publicPages.clinic.since', { year: clinic.since })}</p> : null}
            </div>
          </section>

          <section className="pp-card pp-actions">
            {clinic.phone && <a className="module-btn primary pp-book" href={`tel:${clinic.phone}`}>📞 {t('publicPages.clinic.call')}</a>}
            {clinic.emergencyPhone && <a className="module-btn" href={`tel:${clinic.emergencyPhone}`}>🚑 {t('publicPages.clinic.emergencyCall')}</a>}
            {mapUrl && <a className="module-btn" href={mapUrl} target="_blank" rel="noopener noreferrer">📍 {t('publicPages.clinic.openMap')}</a>}
          </section>

          <section className="pp-card">
            <dl className="pp-facts">
              <dt>{t('publicPages.clinic.hours')}</dt>
              <dd>{clinic.allDay ? t('publicPages.clinic.allDay') : hourRows.length ? (
                <ul className="pp-hours">{hourRows.map(h => (
                  <li key={h.d}><span>{t(`publicPages.days.${h.d}`)}</span> <span>{h.v === 'closed' ? t('publicPages.clinic.closed') : h.v}</span></li>
                ))}</ul>) : '—'}</dd>
              {serviceText.length > 0 && (<><dt>{t('publicPages.clinic.services')}</dt><dd>{serviceText.join(', ')}</dd></>)}
              {clinic.species.length > 0 && (<><dt>{t('publicPages.clinic.species')}</dt><dd>{clinic.species.map(s => speciesLabel(s, t)).join(', ')}</dd></>)}
            </dl>
          </section>

          <section className="pp-card" aria-labelledby="pp-vets-title">
            <h2 id="pp-vets-title" className="pp-section-title">{t('publicPages.clinic.vets')}</h2>
            {clinic.vets.length === 0 ? <p className="pp-muted">{t('publicPages.clinic.noVets')}</p> : (
              <ul className="pp-vet-list">
                {clinic.vets.map(v => (
                  <li key={v.slug} className="pp-vet-row">
                    <div>
                      <strong>{vetName(v)}</strong>
                      {v.qualifications.length > 0 && <span className="pp-muted"> · {v.qualifications.join(', ')}</span>}
                    </div>
                    <Link className="module-btn" to={`/vet/${v.slug}`}>{t('publicPages.clinic.seeVet')}</Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <ReviewList reviews={clinic.reviews} rating={clinic.rating} />
          <p className="pp-muted pp-small pp-footnote">{t('publicPages.factual')}</p>
        </>)}
      </main>
    </div>
  )
}

export default PublicClinicPage
