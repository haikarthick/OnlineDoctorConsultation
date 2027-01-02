import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { useAuth } from '../../context/AuthContext'
import { useMasterData } from '../../context/MasterDataContext'
import { userMessage, serverErrorCode } from '../../utils/userMessage'
import { usePageMeta } from '../public/publicShared'
import { AUDIENCES, POST_TYPES, LearnCardPost, LearnCategory, LearnTopBar, PostCard, labelIn, learnLang, learnDate } from './learnShared'

/**
 * Learn for readers (WP-26): the home, a category, an animal, search and the archive are ONE screen with different starting
 * filters, so they look and behave the same (BLG-075..079, BLG-089..091). Free to read with no account. 24 posts a page,
 * "Show more" adds the next page; every filter lives in the address so a page can be shared and the Back button works.
 */
type Mode = 'home' | 'category' | 'animal' | 'search' | 'archive'

const LearnHome: React.FC<{ mode?: Mode }> = ({ mode = 'home' }) => {
  const { t, i18n } = useTranslation()
  const lang = learnLang(i18n.language)
  const navigate = useNavigate()
  const location = useLocation()
  const { slug, species } = useParams()
  const [sp, setSp] = useSearchParams()
  const { isAuthenticated } = useAuth()
  const { speciesLabel, speciesIcon, speciesCategories } = useMasterData()

  const q = sp.get('q') || ''
  const audience = sp.get('audience') || ''
  const type = sp.get('type') || ''
  const sort = sp.get('sort') || ''
  const reviewed = sp.get('reviewed') === '1'
  const all = sp.get('all') === '1'
  const from = sp.get('from') || ''
  const to = sp.get('to') || ''

  const [categories, setCategories] = useState<LearnCategory[]>([])
  const [moved, setMoved] = useState<{ from: string; to: string }[]>([])
  const [months, setMonths] = useState<{ month: string; posts: number }[]>([])
  const [posts, setPosts] = useState<LearnCardPost[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [more, setMore] = useState(false)
  const [error, setError] = useState('')
  const [switchedOff, setSwitchedOff] = useState(false)
  const [typed, setTyped] = useState(q)
  useEffect(() => setTyped(q), [q])

  useEffect(() => {
    let live = true
    apiService.learnCategories(lang).then((r: any) => {
      if (!live) return
      setCategories(r?.data?.categories || [])
      setMoved(r?.data?.moved || [])
    }).catch((err: any) => { if (live && err?.response?.status === 404) setSwitchedOff(true) })
    if (mode === 'archive') apiService.learnArchive(lang).then((r: any) => { if (live) setMonths(r?.data?.months || []) }).catch(() => undefined)
    return () => { live = false }
  }, [lang, mode])

  // A merged category's old address leads to the category it joined (BLG-021).
  useEffect(() => {
    if (mode !== 'category' || !slug) return
    const m = moved.find(x => x.from === slug)
    if (m) navigate(`/learn/category/${m.to}${location.search}`, { replace: true })
  }, [mode, slug, moved, navigate, location.search])

  const category = mode === 'category' ? categories.find(c => c.slug === slug) || null : null
  const params = useMemo(() => ({
    lang, all, q: mode === 'search' || q ? q : undefined, audience: audience || undefined, type: type || undefined,
    sort: sort || undefined, reviewed, from: from || undefined, to: to || undefined,
    category: mode === 'category' ? slug : undefined, species: mode === 'animal' ? species : undefined,
  }), [lang, all, q, audience, type, sort, reviewed, from, to, mode, slug, species])

  const load = useCallback(async (p: number) => {
    if (p === 1) setLoading(true); else setMore(true)
    setError('')
    try {
      const r: any = await apiService.learnPosts({ ...params, page: p })
      const d = r?.data || {}
      setPosts(prev => (p === 1 ? d.posts || [] : [...prev, ...(d.posts || [])]))
      setTotal(d.total || 0)
      setPage(p)
    } catch (err: any) {
      if (serverErrorCode(err) === 'LRN_PAGE_NOT_FOUND') setSwitchedOff(true)
      else setError(userMessage(err, 'learn.loadFailed'))
    } finally { setLoading(false); setMore(false) }
  }, [params])
  useEffect(() => { void load(1) }, [load])

  const set = (key: string, value: string) => {
    const next = new URLSearchParams(sp)
    if (value) next.set(key, value); else next.delete(key)
    setSp(next, { replace: key === 'q' })
  }
  const submitSearch = (e: React.FormEvent) => {
    e.preventDefault()
    const text = typed.trim()
    if (mode !== 'search') { navigate(`/learn/search${text ? `?q=${encodeURIComponent(text)}` : ''}`); return }
    set('q', text)
  }

  const mains = categories.filter(c => !c.parentId)
  const subs = category ? categories.filter(c => c.parentId === (category.parentId || category.id)) : []
  const animalName = species ? speciesLabel(species, t) : ''
  const heading = mode === 'category' ? labelIn(category?.labels, lang)
    : mode === 'animal' ? t('learn.aboutAnimal', { animal: animalName })
      : mode === 'search' ? (q ? t('learn.searchFor', { q }) : t('learn.searchTitle'))
        : mode === 'archive' ? t('learn.archive') : t('learn.title')
  usePageMeta(heading || t('learn.title'), mode === 'category' ? labelIn(category?.descriptions || undefined, lang) || t('learn.tagline') : t('learn.tagline'), null)
  const filtered = !!(audience || type || reviewed || from || sort)

  if (switchedOff) {
    return (
      <div className="learn-page">
        <LearnTopBar />
        <main className="learn-main">
          <div className="learn-panel learn-problem" role="status">
            <h1 className="learn-h1">{t('learn.title')}</h1>
            <p>{t('learn.switchedOff')}</p>
            <button type="button" className="module-btn primary" onClick={() => navigate(isAuthenticated ? '/dashboard' : '/')}>{t('learn.goHome')}</button>
          </div>
        </main>
      </div>
    )
  }

  // Popular animals: the ones with a one-tap chip in the species picker, so this list comes from master data, not from code.
  const animals = (speciesCategories || []).flatMap(g => g.species).slice(0, 10)

  return (
    <div className="learn-page">
      <LearnTopBar />
      <main className="learn-main">
        <header className="learn-hero">
          {mode !== 'home' && <nav className="learn-crumbs" aria-label={t('learn.crumbs')}><Link to="/learn">{t('learn.title')}</Link>{category?.parentId && <> › <Link to={`/learn/category/${categories.find(c => c.id === category.parentId)?.slug || ''}`}>{labelIn(categories.find(c => c.id === category.parentId)?.labels, lang)}</Link></>}</nav>}
          <h1 className="learn-h1">{heading}</h1>
          {mode === 'home' && <p className="learn-muted">{t('learn.tagline')}</p>}
          {mode === 'category' && category?.descriptions && <p className="learn-muted">{labelIn(category.descriptions, lang)}</p>}
          <form className="learn-search" role="search" onSubmit={submitSearch} noValidate>
            <label htmlFor="learn-q" className="sr-only">{t('learn.searchLabel')}</label>
            <input id="learn-q" className="module-input" type="search" value={typed} maxLength={100} enterKeyHint="search"
              placeholder={t('learn.searchPlaceholder')} onChange={e => setTyped(e.target.value)} />
            <button type="submit" className="module-btn primary">{t('learn.searchButton')}</button>
          </form>
          <div className="learn-hero-actions">
            {isAuthenticated
              ? <><Link className="module-btn" to="/learn/desk">✍️ {t('learn.write')}</Link><Link className="module-btn" to="/learn/saved">🔖 {t('learn.saved')}</Link></>
              : <Link className="module-btn" to="/learn/desk">✍️ {t('learn.writeSignIn')}</Link>}
          </div>
        </header>

        {(mode === 'home' || mode === 'search') && mains.length > 0 && (
          <nav className="learn-chips" aria-label={t('learn.categories')}>
            {mains.map(c => (
              <Link key={c.id} className="learn-chip" to={`/learn/category/${c.slug}`}>{labelIn(c.labels, lang)}{c.posts > 0 && <span className="learn-chip-count">{c.posts}</span>}</Link>
            ))}
          </nav>
        )}
        {mode === 'category' && subs.length > 0 && (
          <nav className="learn-chips" aria-label={t('learn.subCategories')}>
            {category?.parentId && <Link className="learn-chip" to={`/learn/category/${categories.find(c => c.id === category.parentId)?.slug || ''}`}>{t('learn.allIn')}</Link>}
            {subs.map(c => <Link key={c.id} className={`learn-chip${c.id === category?.id ? ' is-on' : ''}`} aria-current={c.id === category?.id ? 'page' : undefined} to={`/learn/category/${c.slug}`}>{labelIn(c.labels, lang)}</Link>)}
          </nav>
        )}
        {mode === 'home' && animals.length > 0 && (
          <nav className="learn-chips" aria-label={t('learn.byAnimal')}>
            {animals.map(s => <Link key={s} className="learn-chip" to={`/learn/animals/${s}`}><span aria-hidden="true">{speciesIcon(s)}</span> {speciesLabel(s, t)}</Link>)}
          </nav>
        )}
        {mode === 'archive' && (
          <section className="learn-panel" aria-labelledby="learn-months">
            <h2 id="learn-months" className="learn-h2">{t('learn.byMonth')}</h2>
            {months.length === 0 ? <p className="learn-muted">{t('learn.noMonths')}</p> : (
              <ul className="learn-months">
                {months.map(m => (
                  <li key={m.month}>
                    <button type="button" className={`learn-chip${from === m.month ? ' is-on' : ''}`} aria-pressed={from === m.month}
                      onClick={() => { const n = new URLSearchParams(sp); n.set('from', m.month); n.set('to', m.month); setSp(n) }}>
                      {learnDate(`${m.month}-01`, lang).replace(/^\d+\s*/, '')} <span className="learn-chip-count">{m.posts}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <details className="learn-filters" open={filtered || undefined}>
          <summary>{t('learn.filters')}{filtered && ` · ${t('learn.filtersOn')}`}</summary>
          <div className="learn-filter-grid">
            <label className="learn-field"><span>{t('learn.filter.audience')}</span>
              <select className="module-input" value={audience} onChange={e => set('audience', e.target.value)}>
                <option value="">{t('learn.filter.anyone')}</option>
                {AUDIENCES.filter(a => a !== 'everyone').map(a => <option key={a} value={a}>{t(`learn.audience.${a}`)}</option>)}
              </select>
            </label>
            <label className="learn-field"><span>{t('learn.filter.type')}</span>
              <select className="module-input" value={type} onChange={e => set('type', e.target.value)}>
                <option value="">{t('learn.filter.anyType')}</option>
                {POST_TYPES.map(x => <option key={x} value={x}>{t(`learn.type.${x}`)}</option>)}
              </select>
            </label>
            <label className="learn-field"><span>{t('learn.filter.sort')}</span>
              <select className="module-input" value={sort} onChange={e => set('sort', e.target.value)}>
                <option value="">{q ? t('learn.sort.best') : t('learn.sort.newest')}</option>
                {q && <option value="newest">{t('learn.sort.newest')}</option>}
                <option value="updated">{t('learn.sort.updated')}</option>
                <option value="read">{t('learn.sort.read')}</option>
                <option value="helpful">{t('learn.sort.helpful')}</option>
              </select>
            </label>
            <label className="learn-check"><input type="checkbox" checked={reviewed} onChange={e => set('reviewed', e.target.checked ? '1' : '')} /> {t('learn.filter.reviewed')}</label>
            <label className="learn-check"><input type="checkbox" checked={all} onChange={e => set('all', e.target.checked ? '1' : '')} /> {t('learn.filter.allLanguages')}</label>
            {filtered && <button type="button" className="module-btn" onClick={() => { const n = new URLSearchParams(); if (q) n.set('q', q); setSp(n) }}>{t('learn.filter.clear')}</button>}
          </div>
        </details>

        <section aria-live="polite" aria-busy={loading}>
          {!loading && !error && <p className="learn-muted learn-count">{t('learn.count', { count: total })}</p>}
          {error && (
            <div className="module-alert error" role="alert">
              {error} <button type="button" className="module-btn small" onClick={() => load(1)}>{t('learn.retry')}</button>
            </div>
          )}
          {loading ? (
            <ul className="learn-grid" aria-hidden="true">{Array.from({ length: 6 }).map((_, i) => <li key={i} className="learn-card learn-skeleton" />)}</ul>
          ) : posts.length === 0 && !error ? (
            <div className="learn-panel learn-empty">
              <p>{q ? t('learn.emptySearch', { q }) : filtered || mode !== 'home' ? t('learn.emptyFiltered') : t('learn.emptyAll')}</p>
              <div className="learn-hero-actions">
                {!all && <button type="button" className="module-btn" onClick={() => set('all', '1')}>{t('learn.tryAllLanguages')}</button>}
                {mode !== 'home' && <Link className="module-btn" to="/learn">{t('learn.backToLearn')}</Link>}
                {q && <Link className="module-btn primary" to="/vets">{t('learn.askVet')}</Link>}
              </div>
            </div>
          ) : (
            <ul className="learn-grid">{posts.map(p => <PostCard key={p.id} p={p} />)}</ul>
          )}
          {!loading && posts.length < total && (
            <div className="learn-more">
              <button type="button" className="module-btn" disabled={more} onClick={() => load(page + 1)}>{more ? t('learn.loading') : t('learn.showMore', { shown: posts.length, total })}</button>
            </div>
          )}
        </section>

        <footer className="learn-foot learn-muted">
          <p>{t('learn.disclaimer')}</p>
          <p><Link to="/learn/archive">{t('learn.archive')}</Link> · <Link to="/policies/disclaimer">{t('learn.contentPolicy')}</Link></p>
        </footer>
      </main>
    </div>
  )
}

export default LearnHome
