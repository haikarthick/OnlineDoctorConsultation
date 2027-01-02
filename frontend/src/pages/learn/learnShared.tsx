import React, { useRef } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../../context/AuthContext'
import { WayToVetLogo } from '../../components/WayToVetLogo'
import './Learn.css'

/**
 * Shared pieces of Learn (docs/LEARN_PLAN.md, ledger docs/modules/blog-ledger.md): the language rules, the post card, the
 * labels every post carries (vet-checked, not reviewed by a vet, automatic translation), and the ONE renderer of a post body.
 * A body is a list of typed blocks, never HTML: every string is rendered by React, so nothing a writer types can run.
 */

export const LEARN_LANGS = ['en', 'hi', 'kn', 'ml', 'ta', 'te'] as const
export type LearnLang = typeof LEARN_LANGS[number]
export const POST_TYPES = ['article', 'guide', 'how_to', 'photo_story', 'video', 'story'] as const
export const AUDIENCES = ['farmer', 'pet_parent', 'professional', 'everyone'] as const
/** Each language's own name, so a reader finds theirs without knowing English. */
export const LANG_NAMES: Record<string, string> = { en: 'English', hi: 'हिन्दी', kn: 'ಕನ್ನಡ', ml: 'മലയാളം', ta: 'தமிழ்', te: 'తెలుగు' }

export function learnLang(l: string | undefined | null): LearnLang {
  const base = String(l || 'en').slice(0, 2)
  return (LEARN_LANGS as readonly string[]).includes(base) ? base as LearnLang : 'en'
}

/** A label stored per language ({ en, ta, ... }), in the reader's language, else English. */
export function labelIn(labels: Record<string, string> | null | undefined, lang: string): string {
  if (!labels) return ''
  return labels[learnLang(lang)] || labels.en || Object.values(labels)[0] || ''
}

export const postHref = (p: { slug: string; language: string }) => `/learn/${encodeURIComponent(p.slug)}?lang=${p.language}`

export interface LearnCardPost {
  id: string; language: string; slug: string; postType: string; audience: string; isHealth: boolean; readingMinutes: number
  publishedAt: string; updatedAt: string | null; translationState: string; title: string; summary: string; coverUrl: string | null
  coverAlt: string | null; categorySlug: string | null; categoryLabels: Record<string, string> | null; vetReviewed: boolean
  notReviewed: boolean; isTranslation?: boolean; byline: string
}

export interface LearnCategory {
  id: string; slug: string; parentId: string | null; labels: Record<string, string>; descriptions?: Record<string, string> | null
  isHealth: boolean; sortOrder: number; posts: number; hub: boolean
}

export type Span = { text: string; bold?: boolean; italic?: boolean; href?: string }
export type Block = { id: string; type: string; [k: string]: any }

const TYPE_ICON: Record<string, string> = { article: '📰', guide: '🩺', how_to: '🛠️', photo_story: '📷', video: '🎬', story: '💬' }
export const typeIcon = (t: string) => TYPE_ICON[t] || '📰'

/** The date in the reader's language, e.g. "2 Jan 2027" / "2 ஜன. 2027". */
export function learnDate(d: string | null | undefined, lang: string): string {
  if (!d) return ''
  try { return new Date(d).toLocaleDateString(lang === 'en' ? 'en-IN' : `${lang}-IN`, { day: 'numeric', month: 'short', year: 'numeric' }) }
  catch { return String(d).slice(0, 10) }
}

/** The one public top bar of Learn for a reader who is not signed in (signed-in readers see the app's own menu). */
export const LearnTopBar: React.FC = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { isAuthenticated } = useAuth()
  if (isAuthenticated) return null
  return (
    <nav className="learn-topbar" aria-label={t('learn.title')}>
      <a className="learn-topbar-logo" href="/"><WayToVetLogo size={22} variant="full" title={t('common.brand')} /></a>
      <Link className="learn-topbar-link" to="/learn">{t('learn.title')}</Link>
      <span className="learn-topbar-actions">
        <button type="button" className="module-btn" onClick={() => navigate('/vets')}>{t('publicPages.findVets')}</button>
        <button type="button" className="module-btn primary" onClick={() => navigate('/login')}>{t('publicPages.signIn')}</button>
      </span>
    </nav>
  )
}

/** The labels a reader needs before trusting a post (BLG-035, BLG-226, BLG-026). */
export const TrustBadges: React.FC<{ p: { vetReviewed: boolean; notReviewed: boolean; isHealth: boolean; translationState: string; isTranslation?: boolean }; compact?: boolean }> = ({ p, compact }) => {
  const { t } = useTranslation()
  return (
    <span className="learn-badges">
      {/* A vet read the original, not a machine translation of it: a translation says so (domain review 2027-01-02). */}
      {p.vetReviewed && <span className="learn-badge is-vet">✓ {t(p.isTranslation ? 'learn.badge.originalReviewed' : 'learn.badge.vetReviewed')}</span>}
      {p.notReviewed && <span className="learn-badge is-warn">{t('learn.badge.notReviewed')}</span>}
      {p.translationState === 'auto' && <span className="learn-badge is-auto">{compact ? t('learn.badge.autoShort') : t('learn.badge.auto')}</span>}
    </span>
  )
}

export const PostCard: React.FC<{ p: LearnCardPost }> = ({ p }) => {
  const { t, i18n } = useTranslation()
  return (
    <li className="learn-card">
      <Link to={postHref(p)} className="learn-card-link" lang={p.language}>
        {p.coverUrl
          ? <img className="learn-card-cover" src={p.coverUrl} alt={p.coverAlt || ''} loading="lazy" decoding="async" width={400} height={225} />
          : <span className="learn-card-cover learn-card-cover-empty" aria-hidden="true">{typeIcon(p.postType)}</span>}
        <span className="learn-card-body">
          <span className="learn-card-meta">
            <span>{typeIcon(p.postType)} {t(`learn.type.${p.postType}`)}</span>
            {p.categoryLabels && <span>· {labelIn(p.categoryLabels, i18n.language)}</span>}
          </span>
          <span className="learn-card-title">{p.title}</span>
          {p.summary && <span className="learn-card-summary">{p.summary}</span>}
          <TrustBadges p={p} compact />
          <span className="learn-card-foot">
            <span className="learn-card-by">{p.byline}</span>
            <span>{t('learn.minutes', { count: Math.max(1, p.readingMinutes || 1) })}</span>
          </span>
        </span>
      </Link>
    </li>
  )
}

// The server only stores these two shapes; anything else (javascript:, //host, /\host) stays plain text here too.
const internal = (href: string) => /^\/(?![/\\])[^\s\\]*$/.test(href)
const external = (href: string) => /^https?:\/\/[^\s]+$/i.test(href)

const Spans: React.FC<{ spans: Span[] }> = ({ spans }) => (
  <>
    {spans.map((s, i) => {
      let node: React.ReactNode = s.text
      if (s.bold) node = <strong>{node}</strong>
      if (s.italic) node = <em>{node}</em>
      if (s.href && internal(s.href)) node = <Link to={s.href}>{node}</Link>
      else if (s.href && external(s.href)) node = <a href={s.href} target="_blank" rel="noopener noreferrer nofollow ugc">{node}</a>
      return <React.Fragment key={i}>{node}</React.Fragment>
    })}
  </>
)

const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

/** Our own player: the file is on waytovet, nobody is sent to another site (owner 2027-01-02, BLG-032). */
const VideoBlock: React.FC<{ b: Block }> = ({ b }) => {
  const { t } = useTranslation()
  const ref = useRef<HTMLVideoElement>(null)
  const chapters: { at: number; title: string }[] = Array.isArray(b.chapters) ? b.chapters : []
  return (
    <figure className="learn-video">
      {/* captions are the caption text below; the player keeps the browser's own controls (keyboard, speed, full screen) */}
      <video ref={ref} controls preload="metadata" playsInline poster={b.poster || undefined} src={b.url}>
        {t('learn.video.noPlayer')}
      </video>
      {b.caption && <figcaption>{b.caption}</figcaption>}
      {chapters.length > 0 && (
        <ol className="learn-chapters" aria-label={t('learn.video.chapters')}>
          {chapters.map((c, i) => (
            <li key={i}>
              <button type="button" className="learn-chapter" onClick={() => { if (ref.current) { ref.current.currentTime = c.at; void ref.current.play().catch(() => undefined) } }}>
                <span className="learn-chapter-at">{fmtTime(c.at)}</span> {c.title}
              </button>
            </li>
          ))}
        </ol>
      )}
    </figure>
  )
}

const LINK_CARD_TO: Record<string, (ref: string) => string> = {
  post: ref => (ref.startsWith('/learn/') ? ref : `/learn/${encodeURIComponent(ref)}`),
  vet_directory: () => '/vets',
  listing_search: () => '/browse-marketplace',
}
const DATA_TO: Record<string, string> = {
  vaccine_schedule: '/vaccination-passport', withdrawal: '/medical-records', breed_facts: '/animals', nutrition: '/nutrition', district_price: '/browse-marketplace',
}

export const PostBody: React.FC<{ blocks: Block[] }> = ({ blocks }) => {
  const { t } = useTranslation()
  const { isAuthenticated: signedIn } = useAuth()
  let step = 0
  return (
    <div className="learn-body">
      {blocks.map(b => {
        switch (b.type) {
          case 'paragraph': return <p key={b.id}><Spans spans={b.spans || []} /></p>
          case 'heading': return b.level === 3 ? <h3 key={b.id} id={`h-${b.id}`}>{b.text}</h3> : <h2 key={b.id} id={`h-${b.id}`}>{b.text}</h2>
          case 'list': {
            const items = (b.items || []).map((x: string, i: number) => <li key={i}>{x}</li>)
            return b.ordered ? <ol key={b.id}>{items}</ol> : <ul key={b.id}>{items}</ul>
          }
          case 'image': return (
            <figure key={b.id} className="learn-figure">
              <img src={b.url} alt={b.decorative ? '' : (b.alt || '')} loading="lazy" decoding="async" width={b.width || undefined} height={b.height || undefined} />
              {b.caption && <figcaption>{b.caption}</figcaption>}
            </figure>
          )
          case 'gallery': return (
            <div key={b.id} className="learn-gallery">
              {(b.images || []).map((im: any, i: number) => (
                <figure key={i} className="learn-figure">
                  <img src={im.url} alt={im.decorative ? '' : (im.alt || '')} loading="lazy" decoding="async" />
                  {im.caption && <figcaption>{im.caption}</figcaption>}
                </figure>
              ))}
            </div>
          )
          case 'video': return <VideoBlock key={b.id} b={b} />
          case 'step': {
            step += 1
            return (
              <section key={b.id} className="learn-step" aria-label={t('learn.step', { n: step })}>
                <span className="learn-step-no" aria-hidden="true">{step}</span>
                <div className="learn-step-text">
                  <h3>{b.title}</h3>
                  {b.text && <p>{b.text}</p>}
                  {b.image?.url && <img src={b.image.url} alt={b.image.alt || ''} loading="lazy" decoding="async" />}
                </div>
              </section>
            )
          }
          case 'callout': return (
            <aside key={b.id} className={`learn-callout is-${b.kind}`} role="note">
              <strong>{b.kind === 'see_vet' ? `🩺 ${t('learn.callout.seeVet')}` : b.kind === 'warning' ? `⚠️ ${t('learn.callout.warning')}` : `💡 ${t('learn.callout.tip')}`}</strong>
              <p>{b.text}</p>
              {b.kind === 'see_vet' && <Link className="module-btn small" to="/vets">{t('learn.callout.findVet')}</Link>}
            </aside>
          )
          case 'table': {
            const rows: string[][] = b.rows || []
            const head = b.header !== false && rows.length > 1 ? rows[0] : null
            const rest = head ? rows.slice(1) : rows
            return (
              <div key={b.id} className="learn-table-wrap" tabIndex={0}>
                <table className="learn-table">
                  {head && <thead><tr>{head.map((c, i) => <th key={i} scope="col">{c}</th>)}</tr></thead>}
                  <tbody>{rest.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
                </table>
              </div>
            )
          }
          case 'quote': return <blockquote key={b.id} className="learn-quote"><p>{b.text}</p>{b.cite && <cite>{b.cite}</cite>}</blockquote>
          case 'link_card': {
            const to = (LINK_CARD_TO[b.kind] || LINK_CARD_TO.post)(String(b.ref || ''))
            return <Link key={b.id} className="learn-linkcard" to={to}>{b.label || t(`learn.linkCard.${b.kind}`)} →</Link>
          }
          case 'data':
          case 'tool': {
            // Live data and tools are not built yet (BLG-030/031): the block is hidden from readers who are not signed in, so a
            // reader is never sent to a sign-in wall; a signed-in reader gets the link into their own screen.
            if (!signedIn) return null
            const to = b.type === 'data' ? (DATA_TO[b.source] || '/dashboard') : '/dashboard'
            return <Link key={b.id} className="learn-linkcard" to={to}>{t(`learn.data.${b.type === 'data' ? b.source : 'tool'}`, { defaultValue: t('learn.data.tool') })} →</Link>
          }
          default: return null
        }
      })}
    </div>
  )
}

/** Headings of a post, for the "On this page" list of a long guide. */
export const headingsOf = (blocks: Block[]) => blocks.filter(b => b.type === 'heading' && b.level === 2).map(b => ({ id: `h-${b.id}`, text: String(b.text) }))
