import React, { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { usePageMeta } from '../public/publicShared'
import { LearnCardPost, PostCard } from './learnShared'

/** The posts a signed-in person kept for later (BLG-196): one place, every role. */
const LearnSaved: React.FC = () => {
  const { t } = useTranslation()
  const [posts, setPosts] = useState<LearnCardPost[] | null>(null)
  const [error, setError] = useState('')
  usePageMeta(t('learn.saved'), t('learn.tagline'), null)
  const load = useCallback(async () => {
    setError('')
    try { const r: any = await apiService.learnSaved(); setPosts(r?.data?.posts || []) }
    catch (err) { setError(userMessage(err, 'learn.loadFailed')); setPosts([]) }
  }, [])
  useEffect(() => { void load() }, [load])
  return (
    <div className="learn-page">
      <main className="learn-main">
        <nav className="learn-crumbs" aria-label={t('learn.crumbs')}><Link to="/learn">{t('learn.title')}</Link></nav>
        <h1 className="learn-h1">🔖 {t('learn.saved')}</h1>
        {error && <div className="module-alert error" role="alert">{error} <button type="button" className="module-btn small" onClick={load}>{t('learn.retry')}</button></div>}
        {posts === null ? <p className="learn-muted" role="status">{t('learn.loading')}</p>
          : posts.length === 0 && !error ? (
            <div className="learn-panel learn-empty">
              <p>{t('learn.savedEmpty')}</p>
              <Link className="module-btn primary" to="/learn">{t('learn.browse')}</Link>
            </div>
          ) : <ul className="learn-grid">{posts.map(p => <PostCard key={p.id} p={p} />)}</ul>}
      </main>
    </div>
  )
}

export default LearnSaved
