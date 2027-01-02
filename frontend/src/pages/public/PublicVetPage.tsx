import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { useAuth } from '../../context/AuthContext'
import { useSettings } from '../../context/SettingsContext'
import { rememberReturnTo } from '../../utils/returnPath'
import { PublicTopBar, ReviewList, PageProblem, usePageMeta, vetName, dayKey, type PublicReview, type RatingSummary } from './publicShared'

/** The public page of one verified vet, /vet/<slug> (VPR-121, 123, 126). Facts only; Book works without an account first. */
interface PublicVet {
  vetId: string; slug: string; firstName: string; lastName: string; photo?: string | null
  qualifications: string[]; specializations: string[]; years: number; languages: string[]
  registrationNumber?: string; council?: string | null; registrationChecked: boolean
  fee: number | null; currency?: string; emergency: boolean; days?: string; from?: string; to?: string; available: boolean
  districts: string[]; clinics: Array<{ name: string; city?: string; state?: string; slug: string }>
  reviews: PublicReview[]; rating: RatingSummary
}

const PublicVetPage: React.FC = () => {
  const { slug = '' } = useParams()
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { isAuthenticated } = useAuth()
  const { formatCurrency } = useSettings()
  const [vet, setVet] = useState<PublicVet | null>(null)
  const [problem, setProblem] = useState<'notFound' | 'failed' | null>(null)

  const load = useCallback(async () => {
    setProblem(null)
    try {
      const res = await apiService.getPublicVet(slug)
      setVet(res.data as PublicVet)
    } catch (err: any) {
      setProblem(err?.response?.status === 404 ? 'notFound' : 'failed')
    }
  }, [slug])
  useEffect(() => { load() }, [load])

  const name = vet ? vetName(vet) : null
  const ld = useMemo(() => vet ? {
    '@context': 'https://schema.org', '@type': 'Person', name: vetName(vet), jobTitle: 'Veterinarian',
    ...(vet.clinics[0] ? { worksFor: { '@type': 'VeterinaryCare', name: vet.clinics[0].name } } : {}),
    ...(vet.rating.count > 0 ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: vet.rating.average, reviewCount: vet.rating.count } } : {}),
  } : null, [vet])
  usePageMeta(name, vet ? [name, vet.qualifications.join(', '), vet.clinics[0]?.city].filter(Boolean).join(' · ') : '', ld)

  const book = () => {
    const target = `/book-consultation?vetId=${encodeURIComponent(vet!.vetId)}`
    if (isAuthenticated) { navigate(target); return }
    rememberReturnTo(target)
    navigate('/register')
  }

  const days = (vet?.days || '').split(',').map(d => d.trim()).filter(Boolean).map(d => t(`publicPages.days.${dayKey(d)}`, d)).join(', ')

  return (
    <div className="pp-root">
      <PublicTopBar />
      <main className="pp-main">
        {problem ? <PageProblem kind={problem} onRetry={load} /> : !vet ? (
          <p className="pp-muted" role="status">{t('publicPages.loading')}</p>
        ) : (<>
          <section className="pp-card pp-hero">
            {vet.photo ? <img className="pp-photo" src={vet.photo} alt="" width={96} height={96} /> : <div className="pp-photo pp-photo-empty" aria-hidden="true">🩺</div>}
            <div className="pp-hero-text">
              <h1 className="pp-title">{name}</h1>
              {vet.qualifications.length > 0 && <p className="pp-sub">{vet.qualifications.join(', ')}</p>}
              {vet.registrationNumber && (
                <p className="pp-fact">
                  {vet.council ? t('publicPages.vet.registered', { council: vet.council, number: vet.registrationNumber }) : t('publicPages.vet.registeredNumber', { number: vet.registrationNumber })}
                  {vet.registrationChecked && <span className="pp-badge">✓ {t('publicPages.vet.checked')}</span>}
                </p>
              )}
              {vet.years > 0 && <p className="pp-fact">{t('publicPages.vet.experience', { count: vet.years })}</p>}
            </div>
          </section>

          <section className="pp-card pp-actions">
            {vet.available ? (<>
              <button type="button" className="module-btn primary pp-book" onClick={book}>{t('publicPages.vet.book')}</button>
              {!isAuthenticated && <p className="pp-muted pp-small">{t('publicPages.vet.bookHint')}</p>}
            </>) : <p className="pp-muted">{t('publicPages.vet.notAvailable')}</p>}
          </section>

          <section className="pp-card">
            <dl className="pp-facts">
              {vet.specializations.length > 0 && (<><dt>{t('publicPages.vet.worksWith')}</dt><dd>{vet.specializations.join(', ')}</dd></>)}
              {vet.languages.length > 0 && (<><dt>{t('publicPages.vet.languages')}</dt><dd>{vet.languages.join(', ')}</dd></>)}
              {vet.fee !== null && vet.fee > 0 && (<><dt>{t('publicPages.vet.fee')}</dt><dd>{formatCurrency(vet.fee)}</dd></>)}
              {days && vet.from && vet.to && (<><dt>{t('publicPages.vet.hours')}</dt><dd>{t('publicPages.vet.hoursValue', { days, from: vet.from, to: vet.to })}</dd></>)}
              {vet.emergency && (<><dt>{t('publicPages.clinic.service.emergency')}</dt><dd>{t('publicPages.vet.emergency')}</dd></>)}
              {vet.clinics.length > 0 && (<><dt>{t('publicPages.vet.clinics')}</dt>
                <dd><ul className="pp-inline-list">{vet.clinics.map(c => (
                  <li key={c.slug}><Link to={`/clinic/${c.slug}`}>{[c.name, c.city].filter(Boolean).join(', ')}</Link></li>
                ))}</ul></dd></>)}
              {vet.districts.length > 0 && (<><dt>{t('publicPages.vet.districts')}</dt><dd>{vet.districts.join(', ')}</dd></>)}
            </dl>
          </section>

          <ReviewList reviews={vet.reviews} rating={vet.rating} />
          <p className="pp-muted pp-small pp-footnote">{t('publicPages.factual')}</p>
        </>)}
      </main>
    </div>
  )
}

export default PublicVetPage
