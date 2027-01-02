import React, { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../../context/AuthContext'
import { useSettings } from '../../context/SettingsContext'
import { WayToVetLogo } from '../../components/WayToVetLogo'
import './PublicPages.css'

/**
 * Shared pieces of the public vet and clinic pages (VPR-121..129): one top bar, the stars, the review list, the "no such page"
 * answer and the page's title and structured data for search engines. Every public page uses these, so they look alike.
 */

export interface PublicReview { id: string; rating: number; at: string; by: string | null; comment: string | null; reply: string | null }
export interface RatingSummary { count: number; average: number }

export const PublicTopBar: React.FC = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { isAuthenticated } = useAuth()
  return (
    <nav className="pp-topbar">
      <button type="button" className="pp-topbar-back" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/vets'))}>
        ← {t('publicPages.back')}
      </button>
      <a className="pp-topbar-logo" href="/"><WayToVetLogo size={22} variant="full" title={t('common.brand')} /></a>
      <span className="pp-topbar-actions">
        <button type="button" className="module-btn" onClick={() => navigate('/vets')}>{t('publicPages.findVets')}</button>
        {!isAuthenticated && <button type="button" className="module-btn primary" onClick={() => navigate('/login')}>{t('publicPages.signIn')}</button>}
      </span>
    </nav>
  )
}

export const Stars: React.FC<{ value: number }> = ({ value }) => {
  const { t } = useTranslation()
  const full = Math.round(Math.max(0, Math.min(5, value)))
  return <span className="pp-stars" role="img" aria-label={t('publicPages.reviews.stars', { count: full })}>{'★'.repeat(full)}{'☆'.repeat(5 - full)}</span>
}

export const ReviewList: React.FC<{ reviews: PublicReview[]; rating: RatingSummary }> = ({ reviews, rating }) => {
  const { t } = useTranslation()
  const { formatDate } = useSettings()
  return (
    <section className="pp-card" aria-labelledby="pp-reviews-title">
      <h2 id="pp-reviews-title" className="pp-section-title">{t('publicPages.reviews.title')}</h2>
      {rating.count > 0 && (
        <p className="pp-rating-summary"><Stars value={rating.average} /> {t('publicPages.reviews.summary', { average: rating.average, count: rating.count })}</p>
      )}
      {reviews.length === 0 ? <p className="pp-muted">{t('publicPages.reviews.none')}</p> : (
        <ul className="pp-review-list">
          {reviews.map(r => (
            <li key={r.id} className="pp-review">
              <div className="pp-review-head">
                <Stars value={r.rating} />
                <span className="pp-review-by">{r.by || t('publicPages.reviews.anonymous')}</span>
                <span className="pp-muted">{formatDate(r.at)}</span>
              </div>
              {r.comment && <p className="pp-review-text">{r.comment}</p>}
              {r.reply && <p className="pp-review-reply"><strong>{t('publicPages.reviews.reply')}:</strong> {r.reply}</p>}
            </li>
          ))}
        </ul>
      )}
      <p className="pp-muted pp-small">{t('publicPages.reviews.only')}</p>
    </section>
  )
}

export const PageProblem: React.FC<{ kind: 'notFound' | 'failed'; onRetry?: () => void }> = ({ kind, onRetry }) => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  return (
    <div className="pp-card pp-problem" role="status">
      {kind === 'notFound' ? (<>
        <h1 className="pp-title">{t('publicPages.notFound.title')}</h1>
        <p>{t('publicPages.notFound.body')}</p>
        <button type="button" className="module-btn primary" onClick={() => navigate('/vets')}>{t('publicPages.notFound.next')}</button>
      </>) : (<>
        <p>{t('publicPages.loadFailed')}</p>
        {onRetry && <button type="button" className="module-btn primary" onClick={onRetry}>{t('publicPages.retry')}</button>}
      </>)}
    </div>
  )
}

/** The page's title, description and schema.org data, removed again when the page closes. */
export function usePageMeta(title: string | null, description: string, data: Record<string, unknown> | null) {
  useEffect(() => {
    if (!title) return
    const before = document.title
    document.title = `${title} | waytovet`
    let meta = document.querySelector('meta[name="description"]') as HTMLMetaElement | null
    const hadMeta = !!meta
    const beforeDesc = meta?.content || ''
    if (!meta) { meta = document.createElement('meta'); meta.name = 'description'; document.head.appendChild(meta) }
    meta.content = description.slice(0, 160)
    let script: HTMLScriptElement | null = null
    if (data) {
      script = document.createElement('script')
      script.type = 'application/ld+json'
      // `<` written as \u003c so a name can never close the script element
      script.textContent = JSON.stringify(data).replace(/</g, '\\u003c')
      document.head.appendChild(script)
    }
    return () => {
      document.title = before
      if (hadMeta && meta) meta.content = beforeDesc
      else meta?.remove()
      script?.remove()
    }
  }, [title, description, data])
}

export const vetName = (v: { firstName?: string; lastName?: string }) => ['Dr.', v.firstName, v.lastName].filter(Boolean).join(' ')
export const dayKey = (d: string) => d.trim().slice(0, 3).toLowerCase()
