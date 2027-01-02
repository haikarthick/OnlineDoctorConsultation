import React, { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { useSettings } from '../../context/SettingsContext'
import { BottomSheet } from '../../components/mobile/BottomSheet'
import { ChipSelect } from '../../components/mobile/ChipSelect'
import { usePageMeta } from '../public/publicShared'
import { LANG_NAMES, LEARN_LANGS, POST_TYPES, learnLang, typeIcon } from './learnShared'

/**
 * The Learn desk (WP-25, WP-28): every signed-in person writes here, no invitation (owner D02). The first visit asks the writer
 * to accept the terms and choose how they are named (BLG-056, BLG-057). Lists: My posts, Waiting for review (vet reviewers and
 * editors), All posts (editors). Automatic translations are reached from their original.
 */
export interface LearnMe {
  canWrite: boolean; writingStopped: boolean; termsAccepted: boolean; isEditor: boolean; isReviewer: boolean; isAdmin: boolean; isCheckedVet: boolean
  profile: { bylineMode: string; bylineDescriptor: string | null; district: string | null; bio: string | null; authorPage: boolean }
}
interface DeskRow {
  id: string; title: string; language: string; postType: string; status: string; isHealth: boolean; updatedAt: string; publishedAt: string | null
  scheduledFor: string | null; hasPendingChanges: boolean; translationState: string; authorName: string; openComments: number
}

const STATUS_TONE: Record<string, string> = { draft: 'grey', in_review: 'blue', changes_requested: 'amber', approved: 'blue', scheduled: 'blue', published: 'green', archived: 'grey', unpublished: 'grey', held: 'red' }

const LearnDesk: React.FC = () => {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const { formatDate } = useSettings()
  const [sp, setSp] = useSearchParams()
  const box = sp.get('box') || 'mine'
  const [me, setMe] = useState<LearnMe | null>(null)
  const [rows, setRows] = useState<DeskRow[] | null>(null)
  const [total, setTotal] = useState(0)
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [off, setOff] = useState(false)
  const [termsOpen, setTermsOpen] = useState(false)
  const [newOpen, setNewOpen] = useState(false)
  usePageMeta(t('learn.desk.title'), t('learn.tagline'), null)

  const loadMe = useCallback(async () => {
    try { const r: any = await apiService.learnMe(); setMe(r?.data) }
    catch (err: any) { if (err?.response?.status === 404) setOff(true); else setError(userMessage(err, 'learn.loadFailed')) }
  }, [])
  const load = useCallback(async () => {
    setError('')
    try { const r: any = await apiService.learnDesk({ box, search: search.trim() || undefined }); setRows(r?.data?.posts || []); setTotal(r?.data?.total || 0) }
    catch (err) { setRows([]); setError(userMessage(err, 'learn.loadFailed')) }
  }, [box, search])
  useEffect(() => { void loadMe() }, [loadMe])
  useEffect(() => { const h = setTimeout(() => { void load() }, search ? 300 : 0); return () => clearTimeout(h) }, [load, search])

  const startNew = () => { if (!me) return; if (!me.termsAccepted) setTermsOpen(true); else setNewOpen(true) }

  if (off) {
    return <div className="learn-page"><main className="learn-main"><div className="learn-panel learn-problem" role="status"><h1 className="learn-h1">{t('learn.desk.title')}</h1><p>{t('learn.switchedOff')}</p><Link className="module-btn primary" to="/dashboard">{t('learn.goHome')}</Link></div></main></div>
  }

  const boxes = [{ value: 'mine', label: t('learn.desk.mine') }]
  if (me?.isReviewer || me?.isEditor || me?.isCheckedVet) boxes.push({ value: 'review', label: t('learn.desk.review') })
  if (me?.isEditor) boxes.push({ value: 'all', label: t('learn.desk.all') })

  return (
    <div className="learn-page">
      <main className="learn-main">
        <nav className="learn-crumbs" aria-label={t('learn.crumbs')}><Link to="/learn">{t('learn.title')}</Link></nav>
        <header className="learn-desk-head">
          <div>
            <h1 className="learn-h1">✍️ {t('learn.desk.title')}</h1>
            <p className="learn-muted">{t('learn.desk.intro')}</p>
          </div>
          {me && !me.writingStopped && <button type="button" className="module-btn primary learn-new" onClick={startNew}>＋ {t('learn.desk.new')}</button>}
        </header>
        {me?.writingStopped && <p className="module-alert error" role="alert">{t('learn.desk.stopped')}</p>}
        {me && me.termsAccepted && <p className="learn-muted learn-small">{t('learn.desk.namedAs', { how: t(`learn.terms.byline.${me.profile.bylineMode}`) })} <button type="button" className="learn-linkbtn" onClick={() => setTermsOpen(true)}>{t('learn.desk.changeCredit')}</button></p>}

        {boxes.length > 1 && (
          <div className="module-tabs" role="tablist" aria-label={t('learn.desk.lists')}>
            {boxes.map(b => (
              <button key={b.value} type="button" role="tab" aria-selected={box === b.value} className={`module-tab${box === b.value ? ' active' : ''}`}
                onClick={() => { const n = new URLSearchParams(sp); n.set('box', b.value); setSp(n, { replace: true }) }}>{b.label}</button>
            ))}
          </div>
        )}
        <label className="learn-field learn-desk-search"><span className="sr-only">{t('learn.desk.search')}</span>
          <input className="module-input" type="search" value={search} maxLength={80} placeholder={t('learn.desk.search')} onChange={e => setSearch(e.target.value)} />
        </label>
        {error && <div className="module-alert error" role="alert">{error} <button type="button" className="module-btn small" onClick={load}>{t('learn.retry')}</button></div>}
        {rows === null ? <p className="learn-muted" role="status">{t('learn.loading')}</p> : rows.length === 0 && !error ? (
          <div className="learn-panel learn-empty">
            <p>{box === 'mine' ? (search ? t('learn.desk.noMatch') : t('learn.desk.emptyMine')) : t('learn.desk.emptyReview')}</p>
            {box === 'mine' && !search && me && !me.writingStopped && <button type="button" className="module-btn primary" onClick={startNew}>＋ {t('learn.desk.new')}</button>}
          </div>
        ) : (
          <>
            <p className="learn-muted learn-small">{t('learn.desk.count', { count: total })}</p>
            <ul className="learn-desk-list">
              {rows.map(r => (
                <li key={r.id}>
                  <Link className="learn-desk-row" to={`/learn/desk/${r.id}`}>
                    <span className="learn-desk-title">{typeIcon(r.postType)} {r.title || t('learn.desk.untitled')}</span>
                    <span className="learn-desk-meta">
                      <span className={`learn-status is-${STATUS_TONE[r.status] || 'grey'}`}>{t(`learn.status.${r.status}`)}</span>
                      {r.hasPendingChanges && r.status === 'published' && <span className="learn-status is-amber">{t('learn.desk.pending')}</span>}
                      {r.translationState === 'auto' && <span className="learn-status is-grey">{t('learn.badge.autoShort')}</span>}
                      {r.openComments > 0 && <span className="learn-status is-amber">💬 {r.openComments}</span>}
                      <span lang={r.language}>{LANG_NAMES[r.language]}</span>
                      {box !== 'mine' && <span>{r.authorName}</span>}
                      <span>{r.scheduledFor && r.status === 'scheduled' ? t('learn.desk.goesLive', { date: formatDate(r.scheduledFor) }) : t('learn.desk.changed', { date: formatDate(r.updatedAt) })}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </main>
      {me && <TermsSheet open={termsOpen} me={me} onClose={() => setTermsOpen(false)} onDone={m => { setMe(m); setTermsOpen(false); if (!me.termsAccepted) setNewOpen(true) }} />}
      <NewPostSheet open={newOpen} onClose={() => setNewOpen(false)} defaultLang={learnLang(i18n.language)} onCreated={id => navigate(`/learn/desk/${id}`)} />
    </div>
  )
}

/** Writer terms and credit (BLG-056, BLG-057): plain words, one screen, shown once and again only to change the credit. */
const TermsSheet: React.FC<{ open: boolean; me: LearnMe; onClose: () => void; onDone: (m: LearnMe) => void }> = ({ open, me, onClose, onDone }) => {
  const { t } = useTranslation()
  const [mode, setMode] = useState(me.profile.bylineMode || 'full_name')
  const [descriptor, setDescriptor] = useState(me.profile.bylineDescriptor || '')
  const [district, setDistrict] = useState(me.profile.district || '')
  const [bio, setBio] = useState(me.profile.bio || '')
  const [accept, setAccept] = useState(me.termsAccepted)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [fieldError, setFieldError] = useState<{ accept?: string; descriptor?: string; district?: string }>({})
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    const fe: typeof fieldError = {}
    if (!accept) fe.accept = t('learn.terms.acceptNeeded')
    if (mode === 'descriptor' && !descriptor.trim()) fe.descriptor = t('learn.terms.descriptorNeeded')
    if (mode === 'first_name_district' && !district.trim()) fe.district = t('learn.terms.districtNeeded')
    setFieldError(fe)
    if (Object.keys(fe).length) return
    setBusy(true); setError('')
    try {
      const r: any = await apiService.learnSaveMe({ acceptTerms: accept && !me.termsAccepted ? true : undefined, bylineMode: mode, bylineDescriptor: descriptor, district, bio })
      onDone(r?.data)
    } catch (err) { setError(userMessage(err, 'learn.terms.failed')) }
    finally { setBusy(false) }
  }
  const modes = me.isCheckedVet ? ['full_name'] : ['full_name', 'first_name_district', 'descriptor']
  return (
    <BottomSheet open={open} title={me.termsAccepted ? t('learn.terms.creditTitle') : t('learn.terms.title')} onClose={onClose}>
      <form className="learn-sheet" onSubmit={save} noValidate>
        {!me.termsAccepted && (
          <div className="learn-terms">
            <p>{t('learn.terms.intro')}</p>
            <ul>{['own', 'permission', 'privacy', 'health', 'noAds', 'edit', 'translate', 'remove'].map(k => <li key={k}>{t(`learn.terms.points.${k}`)}</li>)}</ul>
          </div>
        )}
        <fieldset className="learn-radios">
          <legend>{t('learn.terms.bylineQ')}</legend>
          {me.isCheckedVet && <p className="learn-muted learn-small">{t('learn.terms.vetByline')}</p>}
          {modes.map(m => <label key={m} className="learn-check"><input type="radio" name="byline" checked={mode === m} onChange={() => setMode(m)} /> {t(`learn.terms.byline.${m}`)}</label>)}
        </fieldset>
        {mode === 'first_name_district' && (
          <label className="learn-field"><span>{t('learn.terms.district')} *</span>
            <input className="module-input" maxLength={80} value={district} onChange={e => setDistrict(e.target.value)} aria-invalid={!!fieldError.district} />
            {fieldError.district && <span className="learn-field-error" role="alert">{fieldError.district}</span>}
          </label>
        )}
        {mode === 'descriptor' && (
          <label className="learn-field"><span>{t('learn.terms.descriptor')} *</span>
            <input className="module-input" maxLength={80} value={descriptor} placeholder={t('learn.terms.descriptorExample')} onChange={e => setDescriptor(e.target.value)} aria-invalid={!!fieldError.descriptor} />
            {fieldError.descriptor && <span className="learn-field-error" role="alert">{fieldError.descriptor}</span>}
          </label>
        )}
        <label className="learn-field"><span>{t('learn.terms.bio')}</span>
          <textarea className="module-input" rows={2} maxLength={400} value={bio} onChange={e => setBio(e.target.value)} />
        </label>
        {!me.termsAccepted && (
          <label className="learn-check">
            <input type="checkbox" checked={accept} onChange={e => setAccept(e.target.checked)} aria-invalid={!!fieldError.accept} /> {t('learn.terms.accept')}
          </label>
        )}
        {fieldError.accept && <span className="learn-field-error" role="alert">{fieldError.accept}</span>}
        {error && <p className="module-alert error" role="alert">{error}</p>}
        <button type="submit" className="module-btn primary" disabled={busy}>{busy ? t('learn.saving') : me.termsAccepted ? t('learn.save') : t('learn.terms.start')}</button>
      </form>
    </BottomSheet>
  )
}

const NewPostSheet: React.FC<{ open: boolean; onClose: () => void; defaultLang: string; onCreated: (id: string) => void }> = ({ open, onClose, defaultLang, onCreated }) => {
  const { t } = useTranslation()
  const [type, setType] = useState('article')
  const [language, setLanguage] = useState(defaultLang)
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { if (open) { setError(''); setTitle(''); setLanguage(defaultLang) } }, [open, defaultLang])
  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setError('')
    try { const r: any = await apiService.learnCreatePost({ postType: type, language, title: title.trim() }); onCreated(r?.data?.post?.id) }
    catch (err) { setError(userMessage(err, 'learn.desk.createFailed')) }
    finally { setBusy(false) }
  }
  return (
    <BottomSheet open={open} title={t('learn.desk.new')} onClose={onClose}>
      <form className="learn-sheet" onSubmit={create} noValidate>
        <fieldset className="learn-types">
          <legend>{t('learn.desk.whatKind')}</legend>
          {POST_TYPES.map(x => (
            <label key={x} className={`learn-type${type === x ? ' is-on' : ''}`}>
              <input type="radio" name="learn-type" value={x} checked={type === x} onChange={() => setType(x)} />
              <span className="learn-type-icon" aria-hidden="true">{typeIcon(x)}</span>
              <span><strong>{t(`learn.type.${x}`)}</strong><span className="learn-muted learn-small">{t(`learn.typeHelp.${x}`)}</span></span>
            </label>
          ))}
        </fieldset>
        <ChipSelect label={t('learn.desk.language')} value={language} onChange={setLanguage} options={LEARN_LANGS.map(l => ({ value: l, label: LANG_NAMES[l] }))} />
        <p className="learn-muted learn-small">{t('learn.desk.translatedNote')}</p>
        <label className="learn-field"><span>{t('learn.editor.title')}</span>
          <input className="module-input" maxLength={120} value={title} onChange={e => setTitle(e.target.value)} placeholder={t('learn.editor.titleHint')} />
        </label>
        {error && <p className="module-alert error" role="alert">{error}</p>}
        <button type="submit" className="module-btn primary" disabled={busy}>{busy ? t('learn.saving') : t('learn.desk.startWriting')}</button>
      </form>
    </BottomSheet>
  )
}

export default LearnDesk
