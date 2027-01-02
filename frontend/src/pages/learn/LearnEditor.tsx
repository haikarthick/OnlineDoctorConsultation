import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage, serverErrorCode, serverErrorDetails } from '../../utils/userMessage'
import { useSettings } from '../../context/SettingsContext'
import { useMasterData } from '../../context/MasterDataContext'
import { BottomSheet } from '../../components/mobile/BottomSheet'
import { ChipSelect } from '../../components/mobile/ChipSelect'
import { usePageMeta } from '../public/publicShared'
import { AUDIENCES, Block, LANG_NAMES, LEARN_LANGS, LearnCategory, POST_TYPES, PostBody, labelIn, learnLang, postHref } from './learnShared'
import { BlockEditor, cleanForSave } from './BlockEditor'

/**
 * Writing, reviewing and publishing one Learn post (WP-25). The working copy saves by itself two seconds after a change, and a
 * copy is kept on this device until the server has it, so nothing typed is lost on a weak connection (mobile-farmer-ux). Two
 * people never overwrite each other: a save names the version it started from (LRN_STALE). What the person may do comes from
 * the server (`can`), never from their role in this screen.
 */
type Tag = { kind: string; refId: string }
interface Draft {
  title: string; summary: string; slug: string; coverUrl: string | null; coverAlt: string; body: Block[]
  sources: { title: string; url?: string; publisher?: string; year?: number }[]; postType: string; categoryId: string | null
  audience: string; language: string; aiAssisted: boolean; tags: Tag[]
}
interface Loaded {
  post: any; comments: any[]; revisionCount: number; translations: any[]; readiness: string[]
  can: { edit: boolean; submit: boolean; review: boolean; publish: boolean; publishWithoutReview: boolean; archive: boolean; checkTranslation: boolean }
  healthRule: { ok: boolean; how: string | null }
  healthWord?: string | null; bannedNamed?: { name: string; appliesTo: string; basis: string | null }[]
}
type SaveStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'offline' | 'conflict' | 'error'

const draftOf = (p: any): Draft => ({
  title: p.title || '', summary: p.summary || '', slug: p.slugDraft || p.slug || '', coverUrl: p.coverUrl || null, coverAlt: p.coverAlt || '',
  body: Array.isArray(p.body) ? p.body : [], sources: Array.isArray(p.sources) ? p.sources : [], postType: p.postType, categoryId: p.categoryId || null,
  audience: p.audience || 'everyone', language: p.language, aiAssisted: !!p.aiAssisted, tags: (p.tags || []).map((x: any) => ({ kind: x.kind, refId: x.refId })),
})
const localKey = (id: string) => `waytovet:learn-draft:${id}`

const LearnEditor: React.FC = () => {
  const { t, i18n } = useTranslation()
  const lang = learnLang(i18n.language)
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const { formatDate, formatDateTime } = useSettings()
  const { speciesCategories, speciesLabel, speciesIcon } = useMasterData()
  const [data, setData] = useState<Loaded | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [loadError, setLoadError] = useState('')
  const [status, setStatus] = useState<SaveStatus>('idle')
  const [saveError, setSaveError] = useState('')
  const [tab, setTab] = useState<'write' | 'details' | 'preview' | 'review'>('write')
  const [categories, setCategories] = useState<LearnCategory[]>([])
  const [topics, setTopics] = useState<{ id: string; slug: string; labels: Record<string, string> }[]>([])
  const [diseases, setDiseases] = useState<{ id: string; name: string }[]>([])
  const [recovered, setRecovered] = useState<Draft | null>(null)
  const [showProblems, setShowProblems] = useState(false)
  const [sheet, setSheet] = useState<'' | 'submit' | 'publish' | 'changes' | 'archive' | 'hold' | 'versions' | 'delete'>('')
  const [actionError, setActionError] = useState('')
  const [notice, setNotice] = useState('')
  const changeNo = useRef(0)
  const revision = useRef(0)
  const saving = useRef(false)

  const accept = useCallback((d: Loaded, replaceDraft: boolean) => {
    setData(d); revision.current = d.post.revision
    if (replaceDraft) setDraft(draftOf(d.post))
  }, [])

  const load = useCallback(async () => {
    setLoadError('')
    try {
      const r: any = await apiService.learnGetPost(id)
      const d: Loaded = r?.data
      accept(d, true)
      // A copy left on this device from a save that never reached the server (closed tab, no signal).
      try {
        const raw = localStorage.getItem(localKey(id))
        if (raw) {
          const kept = JSON.parse(raw)
          if (kept?.baseRevision === d.post.revision && JSON.stringify(kept.draft) !== JSON.stringify(draftOf(d.post))) setRecovered(kept.draft)
          else localStorage.removeItem(localKey(id))
        }
      } catch { /* a broken copy is ignored */ }
    } catch (err) { setLoadError(userMessage(err, 'learn.editor.loadFailed')) }
  }, [id, accept])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    apiService.learnCategories(lang).then((r: any) => setCategories(r?.data?.categories || [])).catch(() => undefined)
    apiService.learnTopics().then((r: any) => setTopics(r?.data?.topics || [])).catch(() => undefined)
    apiService.listReportableDiseases().then((r: any) => setDiseases(Array.isArray(r) ? r.filter((x: any) => x.isActive !== false) : [])).catch(() => undefined)
  }, [lang])

  const canEdit = !!data?.can.edit && !['archived', 'unpublished', 'scheduled'].includes(data?.post.status)
  usePageMeta(draft?.title || t('learn.desk.untitled'), t('learn.desk.title'), null)

  const change = (patch: Partial<Draft>) => {
    if (!canEdit) return
    setDraft(prev => {
      if (!prev) return prev
      const next = { ...prev, ...patch }
      try { localStorage.setItem(localKey(id), JSON.stringify({ draft: next, baseRevision: revision.current, at: Date.now() })) } catch { /* storage full */ }
      return next
    })
    changeNo.current += 1
    setStatus('dirty')
  }

  const save = useCallback(async (): Promise<boolean> => {
    if (!draft || saving.current || !canEdit) return false
    saving.current = true
    const at = changeNo.current
    setStatus('saving'); setSaveError('')
    try {
      const r: any = await apiService.learnSavePost(id, {
        title: draft.title, summary: draft.summary, slug: draft.slug || null, coverUrl: draft.coverUrl || null, coverAlt: draft.coverAlt || null,
        body: cleanForSave(draft.body), sources: draft.sources.filter(s => s.title?.trim()), postType: draft.postType, categoryId: draft.categoryId,
        audience: draft.audience, language: draft.language, aiAssisted: draft.aiAssisted, tags: draft.tags, revision: revision.current,
      })
      accept(r?.data, false)
      if (changeNo.current === at) { setStatus('saved'); try { localStorage.removeItem(localKey(id)) } catch { /* */ } }
      else setStatus('dirty')
      return true
    } catch (err: any) {
      const code = serverErrorCode(err)
      if (code === 'LRN_STALE') setStatus('conflict')
      else if (!err?.response) setStatus('offline')
      else setStatus('error')
      setSaveError(userMessage(err, 'learn.editor.saveFailed'))
      return false
    } finally { saving.current = false }
  }, [draft, id, canEdit, accept])

  // Saves by itself two seconds after the last change; again when the connection comes back.
  useEffect(() => {
    if (status !== 'dirty') return
    const h = setTimeout(() => { void save() }, 2000)
    return () => clearTimeout(h)
  }, [status, draft, save])
  useEffect(() => {
    const on = () => { if (status === 'offline') void save() }
    window.addEventListener('online', on)
    return () => window.removeEventListener('online', on)
  }, [status, save])
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (status === 'dirty' || status === 'saving' || status === 'offline') { e.preventDefault(); e.returnValue = '' } }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [status])

  /** Runs a desk action after any unsaved change is saved, so the action always works on what the person sees. */
  const act = async (fn: () => Promise<any>, done?: string) => {
    setActionError(''); setNotice('')
    if (status === 'dirty' || status === 'offline') { const ok = await save(); if (!ok) { setActionError(t('learn.editor.saveFirst')); return false } }
    try {
      const r: any = await fn()
      if (r?.data?.post) accept(r.data, true)
      if (done) setNotice(done)
      setSheet('')
      return true
    } catch (err: any) {
      const missing = serverErrorDetails(err)?.missing
      if (Array.isArray(missing)) setShowProblems(true)
      setActionError(userMessage(err, 'learn.editor.actionFailed'))
      return false
    }
  }

  const commentsByBlock = useMemo(() => {
    const m: Record<string, number> = {}
    for (const c of data?.comments || []) if (c.blockId && !c.resolvedAt) m[c.blockId] = (m[c.blockId] || 0) + 1
    return m
  }, [data])

  if (loadError) {
    return <div className="learn-page"><main className="learn-main"><div className="learn-panel learn-problem" role="alert"><p>{loadError}</p><div className="learn-hero-actions"><button type="button" className="module-btn primary" onClick={load}>{t('learn.retry')}</button><Link className="module-btn" to="/learn/desk">{t('learn.editor.backToDesk')}</Link></div></div></main></div>
  }
  if (!data || !draft) return <div className="learn-page"><main className="learn-main"><p className="learn-muted" role="status">{t('learn.loading')}</p></main></div>

  const p = data.post
  const openComments = (data.comments || []).filter(c => !c.resolvedAt)
  const mains = categories.filter(c => !c.parentId)
  const hasTag = (kind: string, refId: string) => draft.tags.some(x => x.kind === kind && x.refId === refId)
  const toggleTag = (kind: string, refId: string) => change({ tags: hasTag(kind, refId) ? draft.tags.filter(x => !(x.kind === kind && x.refId === refId)) : [...draft.tags, { kind, refId }].slice(0, 40) })
  const statusText = status === 'saving' ? t('learn.editor.saving') : status === 'saved' ? t('learn.editor.saved') : status === 'dirty' ? t('learn.editor.unsaved')
    : status === 'offline' ? t('learn.editor.offline') : status === 'conflict' || status === 'error' ? saveError : ''

  return (
    <div className="learn-page">
      <main className="learn-main learn-editor">
        <nav className="learn-crumbs" aria-label={t('learn.crumbs')}><Link to="/learn">{t('learn.title')}</Link> › <Link to="/learn/desk">{t('learn.desk.title')}</Link></nav>
        <header className="learn-editor-head">
          <div className="learn-editor-state">
            <span className={`learn-status is-${p.status === 'published' ? 'green' : p.status === 'held' ? 'red' : p.status === 'changes_requested' ? 'amber' : 'blue'}`}>{t(`learn.status.${p.status}`)}</span>
            {p.isHealth && <span className="learn-status is-amber">🩺 {t('learn.editor.healthPost')}</span>}
            {p.translationState === 'auto' && <span className="learn-status is-grey">{t('learn.badge.autoShort')}</span>}
            <span lang={p.language}>{LANG_NAMES[p.language]}</span>
            {canEdit && <span className={`learn-save is-${status}`} role="status" aria-live="polite">{statusText}</span>}
          </div>
          {status === 'conflict' && <div className="module-alert error" role="alert">{saveError} <button type="button" className="module-btn small" onClick={() => { void load() }}>{t('learn.editor.openNewest')}</button></div>}
          {status === 'error' && <div className="module-alert error" role="alert">{saveError} <button type="button" className="module-btn small" onClick={() => { void save() }}>{t('learn.retry')}</button></div>}
          {!canEdit && <p className="module-alert info">{p.status === 'archived' ? t('learn.editor.archivedNote') : t('learn.editor.readOnly')}</p>}
          {p.status === 'published' && p.hasPendingChanges && <p className="module-alert info">{t('learn.editor.pendingNote')}</p>}
          {p.status === 'changes_requested' && <p className="module-alert warning">{t('learn.editor.changesAsked', { count: openComments.length })}</p>}
          {recovered && (
            <div className="module-alert info" role="status">
              {t('learn.editor.recovered')}{' '}
              <button type="button" className="module-btn small" onClick={() => { setDraft(recovered); setRecovered(null); changeNo.current += 1; setStatus('dirty') }}>{t('learn.editor.putBack')}</button>{' '}
              <button type="button" className="module-btn small" onClick={() => { setRecovered(null); try { localStorage.removeItem(localKey(id)) } catch { /* */ } }}>{t('learn.editor.discard')}</button>
            </div>
          )}
          {notice && <p className="module-alert success" role="status">{notice}</p>}
          {actionError && !sheet && <p className="module-alert error" role="alert">{actionError}</p>}
        </header>

        <div className="module-tabs" role="tablist" aria-label={t('learn.editor.parts')}>
          {(['write', 'details', 'preview', 'review'] as const).map(x => (
            <button key={x} type="button" role="tab" aria-selected={tab === x} className={`module-tab${tab === x ? ' active' : ''}`} onClick={() => setTab(x)}>
              {t(`learn.editor.tab.${x}`)}{x === 'review' && openComments.length > 0 ? ` (${openComments.length})` : ''}{x === 'details' && data.readiness.some(r => ['category', 'summary', 'alt', 'sources'].includes(r)) ? ' •' : ''}
            </button>
          ))}
        </div>

        {tab === 'write' && (
          <section className="learn-panel" aria-label={t('learn.editor.tab.write')}>
            <label className="learn-field"><span>{t('learn.editor.title')}</span>
              <input className="module-input learn-title-input" maxLength={120} value={draft.title} readOnly={!canEdit} placeholder={t('learn.editor.titleHint')} onChange={e => change({ title: e.target.value })} />
              {showProblems && draft.title.trim().length < 10 && <span className="learn-field-error">{t('learn.ready.title')}</span>}
            </label>
            <label className="learn-field"><span>{t('learn.editor.summary')}</span>
              <textarea className="module-input learn-textarea" rows={2} maxLength={200} value={draft.summary} readOnly={!canEdit} placeholder={t('learn.editor.summaryHint')} onChange={e => change({ summary: e.target.value })} />
              <span className="learn-muted learn-small">{draft.summary.length}/200</span>
              {showProblems && draft.summary.trim().length < 30 && <span className="learn-field-error">{t('learn.ready.summary')}</span>}
            </label>
            {canEdit ? <BlockEditor blocks={draft.body} onChange={body => change({ body })} showProblems={showProblems} commentsByBlock={commentsByBlock} />
              : <PostBody blocks={draft.body} />}
          </section>
        )}

        {tab === 'details' && (
          <section className="learn-panel learn-details" aria-label={t('learn.editor.tab.details')}>
            <fieldset disabled={!canEdit} className="learn-fieldset">
              <label className="learn-field"><span>{t('learn.editor.kind')}</span>
                <select className="module-input" value={draft.postType} onChange={e => change({ postType: e.target.value })}>
                  {POST_TYPES.map(x => <option key={x} value={x}>{t(`learn.type.${x}`)}</option>)}
                </select>
                <span className="learn-muted learn-small">{t(`learn.typeHelp.${draft.postType}`)}</span>
              </label>
              <label className="learn-field"><span>{t('learn.editor.category')} *</span>
                <select className="module-input" value={draft.categoryId || ''} onChange={e => change({ categoryId: e.target.value || null })} aria-invalid={showProblems && !draft.categoryId}>
                  <option value="">{t('learn.editor.chooseCategory')}</option>
                  {mains.map(m => (
                    <optgroup key={m.id} label={labelIn(m.labels, lang)}>
                      <option value={m.id}>{labelIn(m.labels, lang)}</option>
                      {categories.filter(c => c.parentId === m.id).map(c => <option key={c.id} value={c.id}>{labelIn(c.labels, lang)}</option>)}
                    </optgroup>
                  ))}
                </select>
                {showProblems && !draft.categoryId && <span className="learn-field-error">{t('learn.ready.category')}</span>}
              </label>
              <ChipSelect label={t('learn.editor.audience')} value={draft.audience} onChange={v => change({ audience: v })} options={AUDIENCES.map(a => ({ value: a, label: t(`learn.audience.${a}`) }))} disabled={!canEdit} />
              {!p.publishedAt && p.translationState === 'original' && (
                <ChipSelect label={t('learn.desk.language')} value={draft.language} onChange={v => change({ language: v })} options={LEARN_LANGS.map(l => ({ value: l, label: LANG_NAMES[l] }))} disabled={!canEdit} />
              )}
              <div className="learn-image-edit">
                <span className="learn-field-label">{t('learn.editor.cover')}</span>
                {draft.coverUrl && <img src={draft.coverUrl} alt="" className="learn-thumb learn-thumb-wide" />}
                <CoverUpload onDone={url => change({ coverUrl: url })} hasCover={!!draft.coverUrl} onRemove={() => change({ coverUrl: null, coverAlt: '' })} />
                {draft.coverUrl && (
                  <label className="learn-field"><span>{t('learn.editor.alt')} *</span>
                    <input className="module-input" maxLength={200} value={draft.coverAlt} onChange={e => change({ coverAlt: e.target.value })} />
                    <span className="learn-muted learn-small">{t('learn.editor.altHint')}</span>
                    {showProblems && !draft.coverAlt.trim() && <span className="learn-field-error">{t('learn.problem.noAlt')}</span>}
                  </label>
                )}
              </div>

              <fieldset className="learn-tags">
                <legend>{t('learn.editor.animals')}</legend>
                <div className="learn-chips">
                  {(speciesCategories || []).flatMap(g => g.species).map(s => (
                    <button key={s} type="button" className={`learn-chip${hasTag('species', s) ? ' is-on' : ''}`} aria-pressed={hasTag('species', s)} onClick={() => toggleTag('species', s)}>
                      <span aria-hidden="true">{speciesIcon(s)}</span> {speciesLabel(s, t)}
                    </button>
                  ))}
                </div>
              </fieldset>
              {topics.length > 0 && (
                <fieldset className="learn-tags">
                  <legend>{t('learn.editor.topics')}</legend>
                  <div className="learn-chips">
                    {topics.map(x => <button key={x.id} type="button" className={`learn-chip${hasTag('topic', x.id) ? ' is-on' : ''}`} aria-pressed={hasTag('topic', x.id)} onClick={() => toggleTag('topic', x.id)}>{labelIn(x.labels, lang)}</button>)}
                  </div>
                </fieldset>
              )}
              <DiseasePicker diseases={diseases} chosen={draft.tags.filter(x => x.kind === 'disease').map(x => x.refId)} onToggle={idd => toggleTag('disease', idd)} />

              <fieldset className="learn-sources-edit">
                <legend>{t('learn.editor.sources')}{draft.postType === 'guide' ? ' *' : ''}</legend>
                <p className="learn-muted learn-small">{t('learn.editor.sourcesHint')}</p>
                {draft.sources.map((s, i) => (
                  <div key={i} className="learn-row">
                    <label className="learn-field"><span>{t('learn.editor.sourceTitle')}</span><input className="module-input" maxLength={200} value={s.title || ''} onChange={e => change({ sources: draft.sources.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })} /></label>
                    <label className="learn-field"><span>{t('learn.editor.sourceLink')}</span><input className="module-input" type="url" inputMode="url" maxLength={500} value={s.url || ''} onChange={e => change({ sources: draft.sources.map((x, j) => (j === i ? { ...x, url: e.target.value.trim() || undefined } : x)) })} /></label>
                    <label className="learn-field"><span>{t('learn.editor.sourcePublisher')}</span><input className="module-input" maxLength={120} value={s.publisher || ''} onChange={e => change({ sources: draft.sources.map((x, j) => (j === i ? { ...x, publisher: e.target.value || undefined } : x)) })} /></label>
                    <label className="learn-field learn-field-year"><span>{t('learn.editor.sourceYear')}</span><input className="module-input" inputMode="numeric" maxLength={4} value={s.year ? String(s.year) : ''} onChange={e => { const v = e.target.value.replace(/\D/g, '').slice(0, 4); change({ sources: draft.sources.map((x, j) => (j === i ? { ...x, year: v.length === 4 ? Number(v) : undefined } : x)) }) }} /></label>
                    <button type="button" className="module-btn small" aria-label={t('learn.editor.removeSource')} onClick={() => change({ sources: draft.sources.filter((_, j) => j !== i) })}>✕</button>
                  </div>
                ))}
                {draft.sources.length < 30 && <button type="button" className="module-btn small" onClick={() => change({ sources: [...draft.sources, { title: '' }] })}>＋ {t('learn.editor.addSource')}</button>}
                {showProblems && draft.postType === 'guide' && draft.sources.length === 0 && <p className="learn-field-error">{t('learn.ready.sources')}</p>}
              </fieldset>

              <label className="learn-field"><span>{t('learn.editor.address')}</span>
                <input className="module-input" maxLength={100} value={draft.slug} placeholder={t('learn.editor.addressAuto')} onChange={e => change({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-{2,}/g, '-') })} />
                <span className="learn-muted learn-small">{p.slug ? t('learn.editor.addressLive', { address: `/learn/${p.slug}` }) : t('learn.editor.addressHint')}</span>
              </label>
              <label className="learn-check"><input type="checkbox" checked={draft.aiAssisted} onChange={e => change({ aiAssisted: e.target.checked })} /> {t('learn.editor.aiAssisted')}</label>
            </fieldset>
          </section>
        )}

        {tab === 'preview' && (
          <section className="learn-panel learn-article" lang={draft.language} aria-label={t('learn.editor.tab.preview')}>
            <p className="learn-muted learn-small">{t('learn.editor.previewNote')}</p>
            <h1 className="learn-h1">{draft.title || t('learn.desk.untitled')}</h1>
            {draft.summary && <p className="learn-lede">{draft.summary}</p>}
            {draft.coverUrl && <img className="learn-cover" src={draft.coverUrl} alt={draft.coverAlt} />}
            <PostBody blocks={cleanForSave(draft.body)} />
          </section>
        )}

        {tab === 'review' && (
          <ReviewPanel data={data} onAct={act} formatDate={formatDate} postId={id} />
        )}

        <aside className="learn-panel learn-next" aria-labelledby="learn-next-title">
          <h2 id="learn-next-title" className="learn-h3">{t('learn.editor.next')}</h2>
          {data.readiness.length > 0 && (p.status === 'draft' || p.status === 'changes_requested') && (
            <div>
              <p>{t('learn.editor.beforeSending')}</p>
              <ul className="learn-ready">{data.readiness.map(r => <li key={r}>{t(`learn.ready.${r}`)}</li>)}</ul>
            </div>
          )}
          {p.isHealth && <p className="learn-muted learn-small">{data.healthRule.ok ? t(`learn.health.${data.healthRule.how}`) : t('learn.health.needsVet')}</p>}
          {p.isHealth && data.healthWord && <p className="learn-muted learn-small">{t('learn.editor.healthWord', { word: data.healthWord })}</p>}
          {(data.bannedNamed || []).map(b => <p key={b.name} className="module-alert warning" role="note">{t('learn.editor.bannedNamed', { name: b.name })}</p>)}
          {p.status === 'scheduled' && p.scheduledFor && <p>{t('learn.editor.scheduledFor', { when: formatDateTime(p.scheduledFor) })}</p>}
          {p.status === 'published' && p.slug && <p><Link to={postHref({ slug: p.slug, language: p.language })}>{t('learn.editor.openLive')} →</Link></p>}
          <div className="learn-hero-actions">
            {data.can.submit && (['draft', 'changes_requested'].includes(p.status) || (p.status === 'published' && p.hasPendingChanges && !p.submittedAt)) && (
              <button type="button" className="module-btn primary" onClick={() => { setShowProblems(true); setActionError(''); setSheet('submit') }}>{t('learn.editor.send')}</button>
            )}
            {data.can.publish && !['archived', 'unpublished', 'held'].includes(p.status) && (p.status !== 'published' || p.hasPendingChanges) && (
              <button type="button" className="module-btn primary" onClick={() => { setShowProblems(true); setActionError(''); setSheet('publish') }}>{p.status === 'published' ? t('learn.editor.publishChanges') : t('learn.editor.publish')}</button>
            )}
            {(data.can.publish || data.can.review) && (p.status === 'in_review' || (p.status === 'published' && !!p.submittedAt)) && <button type="button" className="module-btn" onClick={() => { setActionError(''); setSheet('changes') }}>{t('learn.editor.askChanges')}</button>}
            {data.can.review && ['in_review', 'published'].includes(p.status) && (
              <button type="button" className="module-btn" onClick={() => act(() => apiService.learnVetReview(id), t('learn.editor.reviewedDone'))}>🩺 {t('learn.editor.markReviewed')}</button>
            )}
            {p.status === 'scheduled' && <p className="learn-muted learn-small" role="note">{t(data.can.publish ? 'learn.editor.scheduledLocked' : 'learn.editor.scheduledLockedWriter')}</p>}
            {data.can.publish && p.status === 'scheduled' && <button type="button" className="module-btn" onClick={() => act(() => apiService.learnCancelSchedule(id), t('learn.editor.scheduleCancelled'))}>{t('learn.editor.cancelSchedule')}</button>}
            {data.can.checkTranslation && <button type="button" className="module-btn" onClick={() => act(() => apiService.learnCheckTranslation(id), t('learn.editor.translationChecked'))}>✓ {t('learn.editor.checkTranslation')}</button>}
            {canEdit && <button type="button" className="module-btn" onClick={() => setSheet('versions')}>{t('learn.editor.versions', { count: data.revisionCount })}</button>}
            {data.can.archive && p.status === 'published' && <button type="button" className="module-btn" onClick={() => { setActionError(''); setSheet('archive') }}>{t('learn.editor.archive')}</button>}
            {data.can.archive && p.status === 'published' && <button type="button" className="module-btn" onClick={() => { setActionError(''); setSheet('hold') }}>{t('learn.editor.hold')}</button>}
            {data.can.archive && ['archived', 'unpublished', 'held'].includes(p.status) && <button type="button" className="module-btn" onClick={() => act(() => apiService.learnRestorePost(id), t('learn.editor.restored'))}>{t('learn.editor.restore')}</button>}
            {!p.liveRevisionId && ['draft', 'changes_requested'].includes(p.status) && (data.can.submit) && <button type="button" className="module-btn danger" onClick={() => { setActionError(''); setSheet('delete') }}>{t('learn.editor.deleteDraft')}</button>}
          </div>
          {data.translations.length > 0 && (
            <div className="learn-translations">
              <h3 className="learn-h3">{t('learn.editor.translations')}</h3>
              <ul>
                {data.translations.map(x => (
                  <li key={x.id}>
                    <Link to={`/learn/desk/${x.id}`} lang={x.language}>{LANG_NAMES[x.language]}</Link>{' '}
                    <span className={`learn-status is-${x.translationState === 'held' ? 'red' : x.translationState === 'auto' ? 'grey' : 'green'}`}>{t(`learn.translation.${x.translationState}`)}</span>
                    {x.status === 'published' && x.slug && <> · <Link to={postHref({ slug: x.slug, language: x.language })}>{t('learn.editor.openLive')}</Link></>}
                  </li>
                ))}
              </ul>
              {data.translations.some(x => x.translationState === 'held') && <p className="learn-muted learn-small">{t('learn.translation.heldNote')}</p>}
            </div>
          )}
        </aside>
      </main>

      <SubmitSheet open={sheet === 'submit'} onClose={() => setSheet('')} data={data} error={actionError}
        onSend={(reviewerId, note) => act(() => apiService.learnSubmit(id, { reviewerId, note }), t('learn.editor.sentDone'))} />
      <PublishSheet open={sheet === 'publish'} onClose={() => setSheet('')} data={data} error={actionError}
        onPublish={(at, without, note) => act(() => apiService.learnPublish(id, { at, withoutVetReview: without, updateNote: note }), at ? t('learn.editor.scheduledDone') : t('learn.editor.publishedDone'))} />
      <ReasonSheet open={sheet === 'changes'} title={t('learn.editor.askChanges')} label={t('learn.editor.changesWhat')} button={t('learn.editor.askChanges')} error={actionError} onClose={() => setSheet('')}
        onSend={text => act(() => apiService.learnRequestChanges(id, [{ body: text }]), t('learn.editor.changesSent'))} />
      <ReasonSheet open={sheet === 'archive'} title={t('learn.editor.archive')} label={t('learn.editor.archiveWhy')} button={t('learn.editor.archive')} error={actionError} onClose={() => setSheet('')}
        note={t('learn.editor.archiveNote')} onSend={text => act(() => apiService.learnArchivePost(id, text), t('learn.editor.archived'))} />
      <ReasonSheet open={sheet === 'hold'} title={t('learn.editor.hold')} label={t('learn.editor.holdWhy')} button={t('learn.editor.hold')} error={actionError} onClose={() => setSheet('')}
        note={t('learn.editor.holdNote')} onSend={text => act(() => apiService.learnHoldPost(id, text), t('learn.editor.heldDone'))} />
      <BottomSheet open={sheet === 'delete'} title={t('learn.editor.deleteDraft')} onClose={() => setSheet('')}>
        <div className="learn-sheet">
          <p>{t('learn.editor.deleteSure')}</p>
          {actionError && <p className="module-alert error" role="alert">{actionError}</p>}
          <div className="learn-hero-actions">
            <button type="button" className="module-btn danger" onClick={async () => {
              setActionError('')
              try { await apiService.learnDeletePost(id); try { localStorage.removeItem(localKey(id)) } catch { /* */ } navigate('/learn/desk', { replace: true }) }
              catch (err) { setActionError(userMessage(err, 'learn.editor.actionFailed')) }
            }}>{t('learn.editor.deleteYes')}</button>
            <button type="button" className="module-btn" onClick={() => setSheet('')}>{t('learn.cancel')}</button>
          </div>
        </div>
      </BottomSheet>
      <VersionsSheet open={sheet === 'versions'} postId={id} onClose={() => setSheet('')} formatDate={formatDate}
        onRestore={rid => act(() => apiService.learnRestoreRevision(id, rid, revision.current), t('learn.editor.versionRestored'))}
        onKeep={note => act(() => apiService.learnKeepVersion(id, note), t('learn.editor.versionKept'))} />
    </div>
  )
}

const CoverUpload: React.FC<{ onDone: (url: string) => void; hasCover: boolean; onRemove: () => void }> = ({ onDone, hasCover, onRemove }) => {
  const { t } = useTranslation()
  const ref = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return (
    <span className="learn-upload">
      <input ref={ref} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={async e => {
        const file = e.target.files?.[0]; e.target.value = ''
        if (!file) return
        setBusy(true); setError('')
        try {
          const { compressImage } = await import('../../utils/imageCompress')
          const r: any = await apiService.uploadImageFile(await compressImage(file), 'learn')
          const url = r?.url || r?.fileUrl
          if (url) onDone(url); else setError(t('learn.editor.uploadFailed'))
        } catch (err) { setError(userMessage(err, 'learn.editor.uploadFailed')) } finally { setBusy(false) }
      }} />
      <button type="button" className="module-btn" disabled={busy} onClick={() => ref.current?.click()}>{busy ? t('learn.editor.uploading') : hasCover ? t('learn.editor.replacePicture') : t('learn.editor.addCover')}</button>
      {hasCover && <button type="button" className="module-btn small" onClick={onRemove}>{t('learn.editor.removePicture')}</button>}
      {error && <span className="learn-field-error" role="alert">{error}</span>}
    </span>
  )
}

const DiseasePicker: React.FC<{ diseases: { id: string; name: string }[]; chosen: string[]; onToggle: (id: string) => void }> = ({ diseases, chosen, onToggle }) => {
  const { t } = useTranslation()
  const [q, setQ] = useState('')
  if (diseases.length === 0) return null
  const shown = diseases.filter(d => chosen.includes(d.id) || (q.trim() && d.name.toLowerCase().includes(q.trim().toLowerCase()))).slice(0, 30)
  return (
    <fieldset className="learn-tags">
      <legend>{t('learn.editor.diseases')}</legend>
      <input className="module-input" type="search" value={q} maxLength={60} placeholder={t('learn.editor.findDisease')} aria-label={t('learn.editor.findDisease')} onChange={e => setQ(e.target.value)} />
      <div className="learn-chips">
        {shown.map(d => <button key={d.id} type="button" className={`learn-chip${chosen.includes(d.id) ? ' is-on' : ''}`} aria-pressed={chosen.includes(d.id)} onClick={() => onToggle(d.id)}>{d.name}</button>)}
        {q.trim() && shown.length === 0 && <span className="learn-muted learn-small">{t('learn.editor.noDisease')}</span>}
      </div>
    </fieldset>
  )
}

const ReviewPanel: React.FC<{ data: Loaded; onAct: (fn: () => Promise<any>, done?: string) => Promise<boolean>; formatDate: (d: string) => string; postId: string }> = ({ data, onAct, formatDate, postId }) => {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [fieldError, setFieldError] = useState('')
  const comments = data.comments || []
  return (
    <section className="learn-panel" aria-label={t('learn.editor.tab.review')}>
      {comments.length === 0 ? <p className="learn-muted">{t('learn.editor.noComments')}</p> : (
        <ul className="learn-comments">
          {comments.map(c => (
            <li key={c.id} className={c.resolvedAt ? 'is-resolved' : ''}>
              <p className="learn-small"><strong>{c.authorName}</strong> · {formatDate(c.createdAt)}{c.resolvedAt ? ` · ${t('learn.editor.resolved')}` : ''}</p>
              <p className="learn-comment-text">{c.body}</p>
              {!c.resolvedAt && <button type="button" className="module-btn small" onClick={() => onAct(() => apiService.learnResolveComment(postId, c.id))}>✓ {t('learn.editor.resolve')}</button>}
            </li>
          ))}
        </ul>
      )}
      <form className="learn-sheet" noValidate onSubmit={async e => { e.preventDefault(); if (text.trim().length < 2) { setFieldError(t('learn.editor.commentEmpty')); return } if (await onAct(() => apiService.learnComment(postId, { body: text.trim() }))) setText('') }}>
        <label className="learn-field"><span>{t('learn.editor.addComment')}</span>
          <textarea className="module-input learn-textarea" rows={2} maxLength={1000} value={text} aria-invalid={!!fieldError} onChange={e => { setText(e.target.value); setFieldError('') }} />
          {fieldError && <span className="learn-field-error" role="alert">{fieldError}</span>}
        </label>
        <button type="submit" className="module-btn">{t('learn.editor.postComment')}</button>
      </form>
    </section>
  )
}

const SubmitSheet: React.FC<{ open: boolean; onClose: () => void; data: Loaded; error: string; onSend: (reviewerId: string | null, note: string) => void }> = ({ open, onClose, data, error, onSend }) => {
  const { t } = useTranslation()
  const [reviewers, setReviewers] = useState<{ id: string; name: string }[]>([])
  const [reviewerId, setReviewerId] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setNote(''); setReviewerId('')
    if (data.post.isHealth) apiService.learnReviewers().then((r: any) => setReviewers(r?.data?.reviewers || [])).catch(() => setReviewers([]))
  }, [open, data.post.isHealth])
  return (
    <BottomSheet open={open} title={t('learn.editor.send')} onClose={onClose}>
      <form className="learn-sheet" noValidate onSubmit={async e => { e.preventDefault(); setBusy(true); await onSend(reviewerId || null, note.trim()); setBusy(false) }}>
        {data.readiness.length > 0 ? (
          <div className="module-alert error" role="alert">
            <p>{t('learn.editor.beforeSending')}</p>
            <ul className="learn-ready">{data.readiness.map(r => <li key={r}>{t(`learn.ready.${r}`)}</li>)}</ul>
          </div>
        ) : <p>{t('learn.editor.sendIntro')}</p>}
        {data.post.isHealth && data.healthRule.how !== 'author_vet' && (
          <label className="learn-field"><span>{t('learn.editor.askVet')}</span>
            <select className="module-input" value={reviewerId} onChange={e => setReviewerId(e.target.value)}>
              <option value="">{t('learn.editor.anyVet')}</option>
              {reviewers.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
            <span className="learn-muted learn-small">{t('learn.editor.askVetHint')}</span>
          </label>
        )}
        {data.post.isHealth && data.healthRule.how === 'author_vet' && <p className="learn-muted learn-small">{t('learn.health.author_vet')}</p>}
        <label className="learn-field"><span>{t('learn.editor.noteForEditor')}</span>
          <textarea className="module-input" rows={2} maxLength={300} value={note} onChange={e => setNote(e.target.value)} />
        </label>
        {error && <p className="module-alert error" role="alert">{error}</p>}
        <button type="submit" className="module-btn primary" disabled={busy}>{busy ? t('learn.sending') : t('learn.editor.sendButton')}</button>
      </form>
    </BottomSheet>
  )
}

const PublishSheet: React.FC<{ open: boolean; onClose: () => void; data: Loaded; error: string; onPublish: (at: string | null, without: boolean, note: string | null) => void }> = ({ open, onClose, data, error, onPublish }) => {
  const { t } = useTranslation()
  const [when, setWhen] = useState<'now' | 'later'>('now')
  const [at, setAt] = useState('')
  const [without, setWithout] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [fieldError, setFieldError] = useState('')
  useEffect(() => { if (open) { setWhen('now'); setAt(''); setWithout(false); setNote(''); setFieldError('') } }, [open])
  const needsVet = data.post.isHealth && !data.healthRule.ok
  const republish = !!data.post.liveRevisionId
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (needsVet && !without) { setFieldError(data.can.publishWithoutReview ? t('learn.editor.tickWithoutVet') : t('learn.health.needsVet')); return }
    if (when === 'later' && !at) { setFieldError(t('learn.editor.chooseTime')); return }
    setBusy(true)
    await onPublish(when === 'later' ? new Date(at).toISOString() : null, without, republish ? note.trim() || null : null)
    setBusy(false)
  }
  return (
    <BottomSheet open={open} title={republish ? t('learn.editor.publishChanges') : t('learn.editor.publish')} onClose={onClose}>
      <form className="learn-sheet" onSubmit={submit} noValidate>
        {data.readiness.length > 0 && (
          <div className="module-alert error" role="alert"><p>{t('learn.editor.beforeSending')}</p><ul className="learn-ready">{data.readiness.map(r => <li key={r}>{t(`learn.ready.${r}`)}</li>)}</ul></div>
        )}
        {needsVet && !data.can.publishWithoutReview && <p className="module-alert warning" role="note">{t('learn.health.needsVet')}</p>}
        {needsVet && data.can.publishWithoutReview && (
          <div className="module-alert warning">
            <p>{t('learn.health.needsVet')}</p>
            <label className="learn-check"><input type="checkbox" checked={without} onChange={e => setWithout(e.target.checked)} /> <strong>{t('learn.editor.withoutVet')}</strong></label>
            <p className="learn-small">{t('learn.editor.withoutVetNote')}</p>
          </div>
        )}
        <ChipSelect label={t('learn.editor.when')} variant="segmented" value={when} onChange={v => setWhen(v as 'now' | 'later')} options={[{ value: 'now', label: t('learn.editor.now') }, { value: 'later', label: t('learn.editor.later') }]} />
        {when === 'later' && (
          <label className="learn-field"><span>{t('learn.editor.dateTime')}</span>
            <input className="module-input" type="datetime-local" value={at} onChange={e => { setAt(e.target.value); setFieldError('') }} aria-invalid={fieldError === t('learn.editor.chooseTime')} />
            {fieldError === t('learn.editor.chooseTime') && <span className="learn-field-error" role="alert">{fieldError}</span>}
          </label>
        )}
        {republish && (
          <label className="learn-field"><span>{t('learn.editor.whatChanged')}</span>
            <input className="module-input" maxLength={200} value={note} onChange={e => setNote(e.target.value)} placeholder={t('learn.editor.whatChangedHint')} />
          </label>
        )}
        <p className="learn-muted learn-small">{t('learn.editor.translateNote')}</p>
        {fieldError && fieldError !== t('learn.editor.chooseTime') && <p className="module-alert error" role="alert">{fieldError}</p>}
        {error && <p className="module-alert error" role="alert">{error}</p>}
        <button type="submit" className="module-btn primary" disabled={busy}>
          {busy ? t('learn.saving') : when === 'later' ? t('learn.editor.schedule') : t('learn.editor.publishNow')}
        </button>
      </form>
    </BottomSheet>
  )
}

const ReasonSheet: React.FC<{ open: boolean; title: string; label: string; button: string; note?: string; error: string; onClose: () => void; onSend: (text: string) => void }> = ({ open, title, label, button, note, error, onClose, onSend }) => {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [fieldError, setFieldError] = useState('')
  useEffect(() => { if (open) { setText(''); setFieldError('') } }, [open])
  return (
    <BottomSheet open={open} title={title} onClose={onClose}>
      <form className="learn-sheet" noValidate onSubmit={async e => {
        e.preventDefault()
        if (text.trim().length < 5) { setFieldError(t('learn.editor.reasonShort')); return }
        setBusy(true); await onSend(text.trim()); setBusy(false)
      }}>
        {note && <p className="learn-muted">{note}</p>}
        <label className="learn-field"><span>{label} *</span>
          <textarea className="module-input" rows={3} maxLength={300} value={text} onChange={e => { setText(e.target.value); setFieldError('') }} aria-invalid={!!fieldError} />
          {fieldError && <span className="learn-field-error" role="alert">{fieldError}</span>}
        </label>
        {error && <p className="module-alert error" role="alert">{error}</p>}
        <button type="submit" className="module-btn primary" disabled={busy}>{busy ? t('learn.saving') : button}</button>
      </form>
    </BottomSheet>
  )
}

const VersionsSheet: React.FC<{ open: boolean; postId: string; onClose: () => void; formatDate: (d: string) => string; onRestore: (id: string) => void; onKeep: (note: string) => Promise<boolean> }> = ({ open, postId, onClose, formatDate, onRestore, onKeep }) => {
  const { t } = useTranslation()
  const [rows, setRows] = useState<any[] | null>(null)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [keeping, setKeeping] = useState(false)
  const [look, setLook] = useState<{ id: string; rev: any | null } | null>(null)
  const openLook = (rid: string) => {
    if (look?.id === rid) { setLook(null); return }
    setLook({ id: rid, rev: null }); setError('')
    apiService.learnRevision(postId, rid)
      .then((r: any) => setLook(cur => (cur?.id === rid ? { id: rid, rev: r?.data || null } : cur)))
      .catch(err => { setLook(null); setError(userMessage(err, 'learn.editor.loadFailed')) })
  }
  useEffect(() => {
    if (!open) return
    setRows(null); setError(''); setNote(''); setLook(null)
    apiService.learnRevisions(postId).then((r: any) => setRows(r?.data?.revisions || [])).catch(err => { setRows([]); setError(userMessage(err, 'learn.loadFailed')) })
  }, [open, postId])
  return (
    <BottomSheet open={open} title={t('learn.editor.versionsTitle')} onClose={onClose}>
      <div className="learn-sheet">
        <p className="learn-muted learn-small">{t('learn.editor.versionsNote')}</p>
        <form noValidate className="learn-keep" onSubmit={async e => { e.preventDefault(); if (keeping) return; setKeeping(true); try { await onKeep(note.trim()) } finally { setKeeping(false) } }}>
          <label className="learn-field">
            <span>{t('learn.editor.keepNote')}</span>
            <input type="text" className="module-input" maxLength={300} value={note} onChange={e => setNote(e.target.value)} placeholder={t('learn.editor.keepNoteHint')} />
          </label>
          <button type="submit" className="module-btn" disabled={keeping}>{keeping ? t('learn.saving') : t('learn.editor.keepVersion')}</button>
        </form>
        {error && <p className="module-alert error" role="alert">{error}</p>}
        {rows === null ? <p role="status">{t('learn.loading')}</p> : rows.length === 0 ? <p className="learn-muted">{t('learn.editor.noVersions')}</p> : (
          <ul className="learn-versions">
            {rows.map(r => (
              <li key={r.id}>
                <span><strong>{t('learn.editor.versionNo', { n: r.revNo })}</strong> · {t(`learn.revKind.${r.kind}`)} · {formatDate(r.savedAt)}{r.savedBy ? ` · ${r.savedBy}` : ''}{r.isLive ? ` · ${t('learn.editor.live')}` : ''}</span>
                {r.note && <span className="learn-muted learn-small">{r.note}</span>}
                <span className="learn-version-actions">
                  <button type="button" className="module-btn small" aria-expanded={look?.id === r.id} onClick={() => openLook(r.id)}>{look?.id === r.id ? t('learn.editor.hideVersion') : t('learn.editor.lookVersion')}</button>
                  <button type="button" className="module-btn small" onClick={() => onRestore(r.id)}>{t('learn.editor.bringBack')}</button>
                </span>
                {look && look.id === r.id && (
                  <div className="learn-version-look">
                    {!look.rev ? <p role="status">{t('learn.loading')}</p> : (
                      <>
                        <h3>{look.rev.title || t('learn.desk.untitled')}</h3>
                        {look.rev.summary && <p className="learn-muted">{look.rev.summary}</p>}
                        <PostBody blocks={Array.isArray(look.rev.body) ? look.rev.body : []} />
                      </>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </BottomSheet>
  )
}

export default LearnEditor
