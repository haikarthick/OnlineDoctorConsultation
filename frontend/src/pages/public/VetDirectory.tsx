import React, { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { PublicTopBar, PageProblem, usePageMeta, vetName } from './publicShared'

/**
 * /vets - verified vets town by town (VPR-127). A town is listed only once it has at least `min` verified vets; a town with
 * fewer gets no list (no thin pages), only the plain sentence that there is none yet and what to do instead.
 */
interface Place { state?: string | null; city: string; vets: number }
interface DirVet { firstName: string; lastName: string; qualifications: string[]; specializations: string[]; languages: string[]; slug: string; photo?: string | null }

const VetDirectory: React.FC = () => {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const city = params.get('city') || ''
  const [places, setPlaces] = useState<Place[] | null>(null)
  const [here, setHere] = useState<{ enough: boolean; vets: DirVet[] } | null>(null)
  const [min, setMin] = useState(3)
  const [filter, setFilter] = useState('')
  const [failed, setFailed] = useState(false)

  const load = useCallback(async () => {
    setFailed(false)
    try {
      const res = await apiService.getVetDirectory(city ? { city } : {})
      const d = res.data || {}
      setMin(d.min || 3)
      if (city) setHere({ enough: !!d.enough, vets: Array.isArray(d.vets) ? d.vets : [] })
      else setPlaces(Array.isArray(d.places) ? d.places : [])
    } catch {
      setFailed(true)
    }
  }, [city])
  useEffect(() => { setHere(null); load() }, [load])

  usePageMeta(city ? t('publicPages.directory.vetsIn', { city }) : t('publicPages.directory.title'), t('publicPages.directory.subtitle'), null)

  const shown = (places || []).filter(p => !filter.trim() || p.city.toLowerCase().includes(filter.trim().toLowerCase()))

  return (
    <div className="pp-root">
      <PublicTopBar />
      <main className="pp-main">
        <header className="pp-card">
          <h1 className="pp-title">{city ? t('publicPages.directory.vetsIn', { city }) : t('publicPages.directory.title')}</h1>
          <p className="pp-sub">{t('publicPages.directory.subtitle')}</p>
          {city && <button type="button" className="module-btn" onClick={() => setParams({})}>← {t('publicPages.directory.allTowns')}</button>}
        </header>

        {failed ? <PageProblem kind="failed" onRetry={load} /> : city ? (
          !here ? <p className="pp-muted" role="status">{t('publicPages.loading')}</p>
            : !here.enough ? <p className="pp-card">{t('publicPages.directory.notEnough', { min, city })}</p>
            : (
              <ul className="pp-vet-list pp-card">
                {here.vets.map(v => (
                  <li key={v.slug} className="pp-vet-row">
                    <div>
                      <Link to={`/vet/${v.slug}`}><strong>{vetName(v)}</strong></Link>
                      {v.qualifications.length > 0 && <span className="pp-muted"> · {v.qualifications.join(', ')}</span>}
                      {v.specializations.length > 0 && <div className="pp-muted pp-small">{v.specializations.join(', ')}</div>}
                    </div>
                    <Link className="module-btn" to={`/vet/${v.slug}`}>{t('publicPages.clinic.seeVet')}</Link>
                  </li>
                ))}
              </ul>
            )
        ) : !places ? <p className="pp-muted" role="status">{t('publicPages.loading')}</p>
          : places.length === 0 ? <p className="pp-card">{t('publicPages.directory.noPlaces', { min })}</p>
          : (
            <section className="pp-card" aria-labelledby="pp-places-title">
              <h2 id="pp-places-title" className="pp-section-title">{t('publicPages.directory.places', { min })}</h2>
              <input className="module-input" type="search" value={filter} onChange={e => setFilter(e.target.value)}
                placeholder={t('publicPages.directory.search')} aria-label={t('publicPages.directory.search')} />
              {shown.length === 0 ? <p className="pp-muted">{t('publicPages.directory.noMatch')}</p> : (
                <ul className="pp-place-list">
                  {shown.map(p => (
                    <li key={`${p.city}-${p.state || ''}`}>
                      <button type="button" className="pp-place" onClick={() => setParams({ city: p.city })}>
                        <span>{[p.city, p.state].filter(Boolean).join(', ')}</span>
                        <span className="pp-muted">{t('publicPages.directory.vetsCount', { count: p.vets })}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        <p className="pp-muted pp-small pp-footnote">{t('publicPages.factual')}</p>
      </main>
    </div>
  )
}

export default VetDirectory
