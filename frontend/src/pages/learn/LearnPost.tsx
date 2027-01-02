import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { useAuth } from '../../context/AuthContext'
import { userMessage, serverErrorCode } from '../../utils/userMessage'
import { BottomSheet } from '../../components/mobile/BottomSheet'
import { usePageMeta } from '../public/publicShared'
import {
  Block, LANG_NAMES, LearnCardPost, LearnTopBar, PostBody, PostCard, TrustBadges, headingsOf, labelIn, learnDate, learnLang, postHref, typeIcon,
} from './learnShared'

/**
 * One Learn post (BLG-081..088): the live version only. Who wrote it and which vet checked it, when it was last changed,
 * the labels a reader must see (not reviewed by a vet, automatic translation), the same post in the other languages, and
 * the reader's own actions: save, share, "was this helpful", report a problem. Free to read without an account.
 */
interface FullPost extends LearnCardPost {
  body: Block[]; sources: { title: string; url?: string; publisher?: string; year?: number }[]; updateNote: string | null
  reviewedAt: string | null; reviewDueAt: string | null; aiAssisted: boolean; authorVetSlug: string | null; authorIsVet: boolean
  reviewerName: string | null; reviewerRegNo: string | null; reviewerCouncil: string | null; reviewerVetSlug: string | null
  indexable: boolean; translations: { language: string; slug: string; translationState: string }[]
  original: { language: string; slug: string } | null
  tags: { kind: string; refId: string; name: string | null; legalHold?: boolean | null }[]
  related: LearnCardPost[]; saved?: boolean
}

type Answer = { kind: 'post'; post: FullPost } | { kind: 'moved'; slug: string; language: string } | { kind: 'gone'; category: { slug: string; labels: Record<string, string> } | null } | { kind: 'held'; original?: { slug: string; language: string } | null }

const REPORT_REASONS = ['wrong_advice', 'copyright', 'consent', 'privacy', 'child', 'offensive', 'other'] as const
const NO_REASONS = ['unclear', 'wrong', 'outdated', 'not_my_animal'] as const

const LearnPost: React.FC = () => {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const { slug = '' } = useParams()
  const [sp] = useSearchParams()
  const lang = learnLang(sp.get('lang') || i18n.language)
  const { isAuthenticated } = useAuth()
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [problem, setProblem] = useState<'' | 'notFound' | 'failed' | 'off'>('')
  const [problemText, setProblemText] = useState('')
  const [saved, setSaved] = useState(false)
  const [note, setNote] = useState('')
  const [vote, setVote] = useState<'' | 'yes' | 'no' | 'done'>('')
  const [reportOpen, setReportOpen] = useState(false)

  const load = useCallback(async () => {
    setProblem(''); setAnswer(null)
    try {
      const r: any = await apiService.learnPost(lang, slug)
      const a: Answer = r?.data
      if (a?.kind === 'moved') { navigate(`/learn/${encodeURIComponent(a.slug)}?lang=${a.language}`, { replace: true }); return }
      setAnswer(a)
      if (a?.kind === 'post') { setSaved(!!a.post.saved); void apiService.learnView(a.post.id) }
    } catch (err: any) {
      if (serverErrorCode(err) === 'LRN_PAGE_NOT_FOUND') {
        // Not in this language: the address may belong to the English post (a link shared without ?lang).
        if (!sp.get('lang') && lang !== 'en') { navigate(`/learn/${encodeURIComponent(slug)}?lang=en`, { replace: true }); return }
        setProblem('notFound')
      } else if (err?.response?.status === 404) setProblem('off')
      else { setProblem('failed'); setProblemText(userMessage(err, 'learn.loadFailed')) }
    }
  }, [lang, slug, sp, navigate])
  useEffect(() => { void load() }, [load])

  const post = answer?.kind === 'post' ? answer.post : null
  const meta = useMemo(() => (post ? {
    '@context': 'https://schema.org', '@type': post.postType === 'how_to' ? 'HowTo' : 'Article', headline: post.title, description: post.summary,
    inLanguage: post.language, datePublished: post.publishedAt, dateModified: post.updatedAt || post.publishedAt,
    author: { '@type': 'Person', name: post.byline }, ...(post.coverUrl ? { image: post.coverUrl } : {}),
    ...(post.reviewerName ? { reviewedBy: { '@type': 'Person', name: post.reviewerName } } : {}),
  } : null), [post])
  usePageMeta(post ? post.title : null, post?.summary || '', meta)
  // An automatic translation is for people, not for search engines, until a person checks it (BLG-026).
  useEffect(() => {
    if (!post || post.indexable) return
    const m = document.createElement('meta'); m.name = 'robots'; m.content = 'noindex, follow'
    document.head.appendChild(m)
    return () => { m.remove() }
  }, [post])

  const toggleSave = async () => {
    if (!post) return
    if (!isAuthenticated) { navigate('/login', { state: { from: postHref(post) } }); return }
    const next = !saved
    setSaved(next); setNote('')
    try { await apiService.learnSetSaved(post.id, next); setNote(next ? t('learn.post.savedNote') : t('learn.post.unsavedNote')) }
    catch (err) { setSaved(!next); setNote(userMessage(err, 'learn.post.saveFailed')) }
  }
  const share = async () => {
    if (!post) return
    const url = `${window.location.origin}${postHref(post)}`
    try {
      if (navigator.share) { await navigator.share({ title: post.title, text: post.summary, url }); return }
      await navigator.clipboard.writeText(url); setNote(t('learn.post.linkCopied'))
    } catch { /* the person closed the share sheet */ }
  }
  const sendVote = async (helpful: boolean, reason?: string) => {
    if (!post) return
    try { await apiService.learnVote(post.id, helpful, reason); setVote('done') }
    catch (err) { setNote(userMessage(err, 'learn.post.voteFailed')) }
  }

  if (problem || !answer) {
    return (
      <div className="learn-page">
        <LearnTopBar />
        <main className="learn-main learn-read">
          {!problem ? <div className="learn-panel learn-skeleton learn-skeleton-post" aria-busy="true" aria-label={t('learn.loading')} /> : (
            <div className="learn-panel learn-problem" role="status">
              <h1 className="learn-h1">{problem === 'notFound' ? t('learn.post.notFoundTitle') : problem === 'off' ? t('learn.title') : t('learn.post.failedTitle')}</h1>
              <p>{problem === 'notFound' ? t('learn.post.notFoundBody') : problem === 'off' ? t('learn.switchedOff') : problemText}</p>
              <div className="learn-hero-actions">
                {problem === 'failed' && <button type="button" className="module-btn primary" onClick={load}>{t('learn.retry')}</button>}
                <Link className="module-btn" to="/learn/search">{t('learn.searchTitle')}</Link>
                <Link className="module-btn" to="/learn">{t('learn.backToLearn')}</Link>
              </div>
            </div>
          )}
        </main>
      </div>
    )
  }

  if (answer.kind === 'gone' || answer.kind === 'held') {
    return (
      <div className="learn-page">
        <LearnTopBar />
        <main className="learn-main learn-read">
          <div className="learn-panel learn-problem" role="status">
            <h1 className="learn-h1">{answer.kind === 'gone' ? t('learn.post.goneTitle') : answer.original ? t('learn.post.heldTranslationTitle') : t('learn.post.heldTitle')}</h1>
            <p>{answer.kind === 'gone' ? t('learn.post.goneBody') : answer.original ? t('learn.post.heldTranslationBody') : t('learn.post.heldBody')}</p>
            <div className="learn-hero-actions">
              {answer.kind === 'held' && answer.original && <Link className="module-btn primary" to={postHref(answer.original)} lang={answer.original.language}>{t('learn.post.readOriginalNow')}</Link>}
              {answer.kind === 'gone' && answer.category && <Link className="module-btn primary" to={`/learn/category/${answer.category.slug}`}>{t('learn.post.moreIn', { category: labelIn(answer.category.labels, lang) })}</Link>}
              <Link className="module-btn" to="/learn">{t('learn.backToLearn')}</Link>
            </div>
          </div>
        </main>
      </div>
    )
  }

  if (answer.kind !== 'post') return null
  const p: FullPost = answer.post
  const toc = headingsOf(p.body)
  const others = [...(p.original ? [{ ...p.original, translationState: 'original' }] : []), ...p.translations]
    .filter((x, i, a) => x.language !== p.language && a.findIndex(y => y.language === x.language) === i)
  const species = p.tags.filter(x => x.kind === 'species')
  const uiLang = learnLang(i18n.language)
  const inMyLanguage = uiLang !== p.language ? others.find(o => o.language === uiLang) : undefined

  return (
    <div className="learn-page">
      <LearnTopBar />
      <main className="learn-main learn-read">
        <nav className="learn-crumbs" aria-label={t('learn.crumbs')}>
          <Link to="/learn">{t('learn.title')}</Link>
          {p.categorySlug && <> › <Link to={`/learn/category/${p.categorySlug}`}>{labelIn(p.categoryLabels, lang)}</Link></>}
        </nav>
        {inMyLanguage && (
          <p className="module-alert info learn-lang-offer">
            <Link to={postHref(inMyLanguage)} lang={uiLang}>{t('learn.post.readIn', { language: LANG_NAMES[uiLang] })}</Link>
          </p>
        )}
        <article className="learn-article" lang={p.language}>
          <header className="learn-article-head">
            <p className="learn-card-meta">{typeIcon(p.postType)} {t(`learn.type.${p.postType}`)} · {t('learn.minutes', { count: Math.max(1, p.readingMinutes || 1) })}</p>
            <h1 className="learn-h1">{p.title}</h1>
            {p.summary && <p className="learn-lede">{p.summary}</p>}
            <TrustBadges p={p} />
            <p className="learn-byline">
              {t('learn.post.by')} {p.authorVetSlug ? <Link to={`/vet/${p.authorVetSlug}`}>{p.byline}</Link> : <strong>{p.byline}</strong>}
              {p.authorIsVet && <> · <span className="learn-vet-checked">✓ {t('learn.post.registrationChecked')}</span></>}
              {' · '}<time dateTime={p.publishedAt}>{learnDate(p.publishedAt, lang)}</time>
              {p.updatedAt && p.updatedAt !== p.publishedAt && <> · {t('learn.post.updated', { date: learnDate(p.updatedAt, lang) })}</>}
            </p>
            {p.reviewerName && (
              <p className="learn-reviewer">
                ✓ {t(p.isTranslation ? 'learn.post.originalReviewedBy' : 'learn.post.reviewedBy')} {p.reviewerVetSlug ? <Link to={`/vet/${p.reviewerVetSlug}`}>{p.reviewerName}</Link> : <strong>{p.reviewerName}</strong>}
                {p.reviewerRegNo && <> ({t('learn.post.regNo', { number: p.reviewerRegNo })}{p.reviewerCouncil ? `, ${p.reviewerCouncil}` : ''})</>}
                {p.reviewedAt && <> · {learnDate(p.reviewedAt, lang)}</>}
              </p>
            )}
            {p.notReviewed && <p className="module-alert warning" role="note">{t('learn.post.notReviewedNote')}</p>}
            {p.isHealth && p.vetReviewed && p.reviewDueAt && new Date(p.reviewDueAt).getTime() < Date.now() && <p className="module-alert warning" role="note">{t('learn.post.reviewDue')}</p>}
            {p.aiAssisted && <p className="learn-muted learn-small">{t('learn.post.aiNote')}</p>}
            {p.translationState === 'auto' && (
              <p className={p.isHealth ? 'module-alert warning' : 'learn-muted learn-small'} role="note">
                {t(p.isHealth ? 'learn.post.autoHealthNote' : 'learn.post.autoNote')} {p.original && <Link to={postHref(p.original)} lang={p.original.language}>{t('learn.post.readOriginal', { language: LANG_NAMES[p.original.language] })}</Link>}
              </p>
            )}
            {p.updateNote && <p className="learn-muted learn-small">{t('learn.post.whatChanged')}: {p.updateNote}</p>}
          </header>

          {p.coverUrl && <img className="learn-cover" src={p.coverUrl} alt={p.coverAlt || ''} decoding="async" fetchPriority="high" />}

          {toc.length >= 3 && (
            <nav className="learn-toc" aria-labelledby="learn-toc-title">
              <h2 id="learn-toc-title" className="learn-h3">{t('learn.post.onThisPage')}</h2>
              <ol>{toc.map(h => <li key={h.id}><a href={`#${h.id}`}>{h.text}</a></li>)}</ol>
            </nav>
          )}

          <PostBody blocks={p.body} />

          {species.some(s => s.legalHold) && <p className="module-alert info" role="note">{t('learn.post.wildlifeNote')}</p>}

          {p.sources?.length > 0 && (
            <section className="learn-sources" aria-labelledby="learn-sources-title">
              <h2 id="learn-sources-title" className="learn-h3">{t('learn.post.sources')}</h2>
              <ol>
                {p.sources.map((s, i) => (
                  <li key={i}>
                    {s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer nofollow">{s.title}</a> : s.title}
                    {(s.publisher || s.year) && <span className="learn-muted"> · {[s.publisher, s.year].filter(Boolean).join(', ')}</span>}
                  </li>
                ))}
              </ol>
            </section>
          )}

          {p.tags.length > 0 && (
            <nav className="learn-chips" aria-label={t('learn.post.tags')}>
              {species.map(s => <Link key={s.refId} className="learn-chip" to={`/learn/animals/${s.refId}`}>{s.name || s.refId}</Link>)}
              {p.tags.filter(x => x.kind === 'topic' || x.kind === 'disease').map(x => (
                <Link key={`${x.kind}-${x.refId}`} className="learn-chip" to={`/learn/search?q=${encodeURIComponent(x.name || '')}`}>{x.name}</Link>
              ))}
            </nav>
          )}
        </article>

        <section className="learn-panel learn-actions" aria-label={t('learn.post.actions')}>
          <div className="learn-hero-actions">
            <button type="button" className="module-btn" aria-pressed={saved} onClick={toggleSave}>{saved ? `🔖 ${t('learn.post.savedButton')}` : `🔖 ${t('learn.post.save')}`}</button>
            <button type="button" className="module-btn" onClick={share}>↗ {t('learn.post.share')}</button>
            <a className="module-btn" href={`https://wa.me/?text=${encodeURIComponent(`${p.title} ${window.location.origin}${postHref(p)}`)}`} target="_blank" rel="noopener noreferrer">{t('learn.post.whatsapp')}</a>
            <button type="button" className="module-btn" onClick={() => setReportOpen(true)}>⚑ {t('learn.post.report')}</button>
          </div>
          {note && <p className="learn-muted" role="status">{note}</p>}

          <div className="learn-vote" role="group" aria-labelledby="learn-vote-q">
            <p id="learn-vote-q"><strong>{t('learn.post.helpfulQ')}</strong></p>
            {vote === 'done' ? <p role="status">{t('learn.post.thanks')}</p> : vote === 'no' ? (
              <div className="learn-hero-actions">
                {NO_REASONS.map(r => <button key={r} type="button" className="module-btn" onClick={() => sendVote(false, r)}>{t(`learn.post.no.${r}`)}</button>)}
                <button type="button" className="module-btn" onClick={() => sendVote(false)}>{t('learn.post.no.skip')}</button>
              </div>
            ) : (
              <div className="learn-hero-actions">
                <button type="button" className="module-btn" onClick={() => sendVote(true)}>👍 {t('learn.post.yes')}</button>
                <button type="button" className="module-btn" onClick={() => setVote('no')}>👎 {t('learn.post.noButton')}</button>
              </div>
            )}
          </div>

          {others.length > 0 && (
            <nav className="learn-langs" aria-label={t('learn.post.otherLanguages')}>
              <span className="learn-muted">{t('learn.post.otherLanguages')}:</span>
              {others.map(o => <Link key={o.language} to={postHref(o)} lang={o.language} hrefLang={o.language}>{LANG_NAMES[o.language]}</Link>)}
            </nav>
          )}
          <p className="learn-muted learn-small">{t('learn.disclaimer')} <Link to="/vets">{t('learn.callout.findVet')}</Link></p>
        </section>

        {p.related.length > 0 && (
          <section aria-labelledby="learn-related">
            <h2 id="learn-related" className="learn-h2">{t('learn.post.related')}</h2>
            <ul className="learn-grid">{p.related.map(r => <PostCard key={r.id} p={r} />)}</ul>
          </section>
        )}
      </main>
      <ReportSheet open={reportOpen} postId={p.id} onClose={() => setReportOpen(false)} signedIn={isAuthenticated} />
    </div>
  )
}

const ReportSheet: React.FC<{ open: boolean; postId: string; onClose: () => void; signedIn: boolean }> = ({ open, postId, onClose, signedIn }) => {
  const { t } = useTranslation()
  const [reason, setReason] = useState('')
  const [details, setDetails] = useState('')
  const [contact, setContact] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  useEffect(() => { if (open) { setReason(''); setDetails(''); setContact(''); setError(''); setDone(false) } }, [open])
  const send = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!reason) { setError(t('learn.report.chooseReason')); return }
    if (reason === 'other' && details.trim().length < 5) { setError(t('learn.report.saySomething')); return }
    setBusy(true); setError('')
    try { await apiService.learnReport(postId, { reason, details: details.trim(), contact: contact.trim() }); setDone(true) }
    catch (err) { setError(userMessage(err, 'learn.report.failed')) }
    finally { setBusy(false) }
  }
  return (
    <BottomSheet open={open} title={t('learn.report.title')} onClose={onClose}>
      {done ? (
        <div className="learn-sheet">
          <p role="status">{t('learn.report.sent')}</p>
          <button type="button" className="module-btn primary" onClick={onClose}>{t('learn.close')}</button>
        </div>
      ) : (
        <form className="learn-sheet" onSubmit={send} noValidate>
          <fieldset className="learn-radios">
            <legend>{t('learn.report.what')}</legend>
            {REPORT_REASONS.map(r => (
              <label key={r} className="learn-check"><input type="radio" name="learn-report" value={r} checked={reason === r} onChange={() => setReason(r)} /> {t(`learn.report.reason.${r}`)}</label>
            ))}
          </fieldset>
          <label className="learn-field"><span>{t('learn.report.details')}{reason === 'other' ? ' *' : ''}</span>
            <textarea className="module-input" rows={3} maxLength={1000} value={details} onChange={e => setDetails(e.target.value)} />
          </label>
          {!signedIn && (
            <label className="learn-field"><span>{t('learn.report.contact')}</span>
              <input className="module-input" maxLength={120} value={contact} onChange={e => setContact(e.target.value)} autoComplete="email" />
            </label>
          )}
          <p className="learn-muted learn-small">{t('learn.report.clock')}</p>
          {error && <p className="module-alert error" role="alert">{error}</p>}
          <button type="submit" className="module-btn primary" disabled={busy}>{busy ? t('learn.sending') : t('learn.report.send')}</button>
        </form>
      )}
    </BottomSheet>
  )
}

export default LearnPost
