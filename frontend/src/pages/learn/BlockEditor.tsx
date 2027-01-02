import React, { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { compressImage } from '../../utils/imageCompress'
import { Block, Span } from './learnShared'

/**
 * The Learn block editor (BLG-028..033): a post is a list of parts, each with its own small form, never raw HTML. Text uses
 * three marks a person can type on any phone keyboard: **bold**, *slanted* and [words](link). Pictures and videos are
 * uploaded to waytovet here; a link to another site's video is not possible (owner 2027-01-02).
 */
export const ADDABLE = ['paragraph', 'heading', 'list', 'image', 'gallery', 'video', 'step', 'callout', 'quote', 'table', 'link_card'] as const
const newId = () => Math.random().toString(36).slice(2, 10)

export function blankBlock(type: string): Block {
  const id = newId()
  switch (type) {
    case 'heading': return { id, type, level: 2, text: '' }
    case 'list': return { id, type, ordered: false, items: [''] }
    case 'image': return { id, type, url: '', alt: '', caption: '' }
    case 'gallery': return { id, type, images: [] }
    case 'video': return { id, type, url: '', poster: '', caption: '', chapters: [] }
    case 'step': return { id, type, title: '', text: '', image: null }
    case 'callout': return { id, type, kind: 'tip', text: '' }
    case 'quote': return { id, type, text: '', cite: '' }
    case 'table': return { id, type, header: true, rows: [['', ''], ['', '']] }
    case 'link_card': return { id, type, kind: 'vet_directory', ref: '', label: '' }
    default: return { id, type: 'paragraph', spans: [{ text: '' }] }
  }
}

/** "**bold** and *slanted* [link](https://...)" → spans; the reverse for editing. */
export function toSpans(text: string): Span[] {
  const out: Span[] = []
  const re = /\*\*([^*]+)\*\*|\*([^*]+)\*|\[([^\]]+)\]\(((?:https?:\/\/|\/)[^\s)]+)\)/g
  let last = 0; let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ text: text.slice(last, m.index) })
    if (m[1] !== undefined) out.push({ text: m[1], bold: true })
    else if (m[2] !== undefined) out.push({ text: m[2], italic: true })
    else out.push({ text: m[3], href: m[4] })
    last = re.lastIndex
  }
  if (last < text.length) out.push({ text: text.slice(last) })
  return out.length ? out : [{ text: '' }]
}
export function fromSpans(spans: Span[] | undefined): string {
  return (spans || []).map(s => (s.href ? `[${s.text}](${s.href})` : s.bold ? `**${s.text}**` : s.italic ? `*${s.text}*` : s.text)).join('')
}

/** What is still wrong with one part, said as the screen's own words (checked again by the server). */
export function blockProblem(b: Block): string | null {
  switch (b.type) {
    case 'paragraph': return fromSpans(b.spans).trim() ? null : 'empty'
    case 'heading': return String(b.text || '').trim() ? null : 'empty'
    case 'list': return (b.items || []).some((x: string) => x.trim()) ? null : 'empty'
    case 'image': return !b.url ? 'noFile' : !b.decorative && !String(b.alt || '').trim() ? 'noAlt' : null
    case 'gallery': return (b.images || []).length < 2 ? 'twoPictures' : (b.images || []).some((x: any) => !x.decorative && !String(x.alt || '').trim()) ? 'noAlt' : null
    case 'video': return b.url ? null : 'noFile'
    case 'step': return String(b.title || '').trim() ? null : 'noStepTitle'
    case 'callout': case 'quote': return String(b.text || '').trim() ? null : 'empty'
    default: return null
  }
}

/** Empty list items and table cells are dropped and empty optional fields removed before a save, so a draft always passes. */
export function cleanForSave(blocks: Block[]): Block[] {
  return blocks.filter(b => blockProblem(b) !== 'empty' && blockProblem(b) !== 'noFile').map(b => {
    const { _raw, ...rest } = b as Block & { _raw?: string }
    void _raw
    const c: Block = { ...rest }
    if (Array.isArray(c.chapters)) c.chapters = c.chapters.map(({ _at, ...x }: any) => { void _at; return x })
    if (c.type === 'list') c.items = (c.items || []).map((x: string) => x.trim()).filter(Boolean)
    if (c.type === 'paragraph') c.spans = (c.spans || []).filter((s: Span) => s.text !== '')
    if (c.type === 'video') { if (!c.poster) delete c.poster; c.chapters = (c.chapters || []).filter((x: any) => String(x.title || '').trim()) }
    if (c.type === 'step' && !c.image?.url) c.image = null
    if (c.type === 'link_card' && c.kind === 'post' && !c.ref) c.kind = 'vet_directory'
    return c
  }).filter(b => b.type !== 'step' || String(b.title || '').trim())
}

const Upload: React.FC<{ kind: 'image' | 'video'; label: string; onDone: (url: string, extra?: { duration?: number }) => void }> = ({ kind, label, onDone }) => {
  const { t } = useTranslation()
  const ref = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [pct, setPct] = useState(0)
  const [error, setError] = useState('')
  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy(true); setError(''); setPct(0)
    try {
      const r: any = kind === 'image'
        ? await apiService.uploadImageFile(await compressImage(file), 'learn')
        : await apiService.uploadLearnVideo(file, setPct)
      const url = r?.url || r?.fileUrl
      if (url) onDone(url, { duration: typeof r?.duration === 'number' ? Math.round(r.duration) : undefined })
      else setError(t('learn.editor.uploadFailed'))
    } catch (err) { setError(userMessage(err, 'learn.editor.uploadFailed')) }
    finally { setBusy(false) }
  }
  return (
    <span className="learn-upload">
      <input ref={ref} type="file" accept={kind === 'image' ? 'image/*' : 'video/mp4,video/webm,video/quicktime,video/*'} className="sr-only" tabIndex={-1} aria-hidden="true" onChange={pick} />
      <button type="button" className="module-btn" disabled={busy} onClick={() => ref.current?.click()}>
        {busy ? (kind === 'video' && pct ? t('learn.editor.uploadingPct', { pct }) : t('learn.editor.uploading')) : label}
      </button>
      {kind === 'video' && !busy && <span className="learn-muted learn-small">{t('learn.editor.videoHint')}</span>}
      {error && <span className="learn-field-error" role="alert">{error}</span>}
    </span>
  )
}

const Field: React.FC<{ label: string; children: React.ReactNode; hint?: string; error?: string | null }> = ({ label, children, hint, error }) => (
  <label className="learn-field"><span>{label}</span>{children}{hint && <span className="learn-muted learn-small">{hint}</span>}{error && <span className="learn-field-error">{error}</span>}</label>
)

const ImageFields: React.FC<{ value: any; onChange: (v: any) => void; showProblems: boolean }> = ({ value, onChange, showProblems }) => {
  const { t } = useTranslation()
  return (
    <div className="learn-image-edit">
      {value.url ? <img src={value.url} alt="" className="learn-thumb" /> : null}
      <Upload kind="image" label={value.url ? t('learn.editor.replacePicture') : t('learn.editor.addPicture')} onDone={url => onChange({ ...value, url })} />
      <Field label={t('learn.editor.alt')} hint={t('learn.editor.altHint')} error={showProblems && value.url && !value.decorative && !String(value.alt || '').trim() ? t('learn.problem.noAlt') : null}>
        <input className="module-input" maxLength={200} value={value.alt || ''} disabled={!!value.decorative} onChange={e => onChange({ ...value, alt: e.target.value })} />
      </Field>
      <label className="learn-check"><input type="checkbox" checked={!!value.decorative} onChange={e => onChange({ ...value, decorative: e.target.checked })} /> {t('learn.editor.decorative')}</label>
      <Field label={t('learn.editor.caption')}><input className="module-input" maxLength={300} value={value.caption || ''} onChange={e => onChange({ ...value, caption: e.target.value })} /></Field>
    </div>
  )
}

const BlockFields: React.FC<{ b: Block; set: (b: Block) => void; showProblems: boolean }> = ({ b, set, showProblems }) => {
  const { t } = useTranslation()
  switch (b.type) {
    case 'paragraph': return (
      <Field label={t('learn.block.paragraph')} hint={t('learn.editor.marksHint')}>
        <textarea className="module-input learn-textarea" rows={4} value={b._raw ?? fromSpans(b.spans)} maxLength={4000}
          onChange={e => set({ ...b, _raw: e.target.value, spans: toSpans(e.target.value) })} />
      </Field>
    )
    case 'heading': return (
      <div className="learn-row">
        <Field label={t('learn.block.heading')}><input className="module-input" maxLength={200} value={b.text} onChange={e => set({ ...b, text: e.target.value })} /></Field>
        <Field label={t('learn.editor.size')}>
          <select className="module-input" value={b.level} onChange={e => set({ ...b, level: Number(e.target.value) })}>
            <option value={2}>{t('learn.editor.big')}</option><option value={3}>{t('learn.editor.small')}</option>
          </select>
        </Field>
      </div>
    )
    case 'list': return (
      <div>
        <label className="learn-check"><input type="checkbox" checked={!!b.ordered} onChange={e => set({ ...b, ordered: e.target.checked })} /> {t('learn.editor.numbered')}</label>
        <Field label={t('learn.block.list')} hint={t('learn.editor.listHint')}>
          <textarea className="module-input learn-textarea" rows={4} value={(b.items || []).join('\n')} onChange={e => set({ ...b, items: e.target.value.split('\n').slice(0, 60) })} />
        </Field>
      </div>
    )
    case 'image': return <ImageFields value={b} showProblems={showProblems} onChange={v => set({ ...b, ...v })} />
    case 'gallery': return (
      <div>
        {(b.images || []).map((im: any, i: number) => (
          <div key={i} className="learn-gallery-item">
            <ImageFields value={im} showProblems={showProblems} onChange={v => set({ ...b, images: b.images.map((x: any, j: number) => (j === i ? v : x)) })} />
            <button type="button" className="module-btn small" onClick={() => set({ ...b, images: b.images.filter((_: any, j: number) => j !== i) })}>{t('learn.editor.removePicture')}</button>
          </div>
        ))}
        {(b.images || []).length < 20 && <Upload kind="image" label={t('learn.editor.addPicture')} onDone={url => set({ ...b, images: [...(b.images || []), { url, alt: '', caption: '' }] })} />}
        {showProblems && (b.images || []).length < 2 && <p className="learn-field-error">{t('learn.problem.twoPictures')}</p>}
      </div>
    )
    case 'video': return (
      <div>
        {b.url && <video className="learn-video-preview" src={b.url} controls preload="metadata" playsInline />}
        <Upload kind="video" label={b.url ? t('learn.editor.replaceVideo') : t('learn.editor.addVideo')} onDone={(url, x) => set({ ...b, url, durationSeconds: x?.duration ?? b.durationSeconds })} />
        <Field label={t('learn.editor.caption')} hint={t('learn.editor.videoCaptionHint')}><input className="module-input" maxLength={300} value={b.caption || ''} onChange={e => set({ ...b, caption: e.target.value })} /></Field>
        <div className="learn-image-edit">
          <span className="learn-muted learn-small">{t('learn.editor.poster')}</span>
          {b.poster && <img src={b.poster} alt="" className="learn-thumb" />}
          <Upload kind="image" label={t('learn.editor.addPoster')} onDone={url => set({ ...b, poster: url })} />
        </div>
        <fieldset className="learn-chapters-edit">
          <legend>{t('learn.video.chapters')}</legend>
          {(b.chapters || []).map((c: any, i: number) => (
            <div key={i} className="learn-row">
              <Field label={t('learn.editor.chapterAt')}>
                <input className="module-input" inputMode="numeric" placeholder="0:00" value={c._at ?? `${Math.floor(c.at / 60)}:${String(c.at % 60).padStart(2, '0')}`}
                  onChange={e => { const v = e.target.value; const [m, s] = v.split(':'); const at = s === undefined ? Number(m) || 0 : (Number(m) || 0) * 60 + (Number(s) || 0); set({ ...b, chapters: b.chapters.map((x: any, j: number) => (j === i ? { ...x, _at: v, at } : x)) }) }} />
              </Field>
              <Field label={t('learn.editor.chapterTitle')}><input className="module-input" maxLength={120} value={c.title} onChange={e => set({ ...b, chapters: b.chapters.map((x: any, j: number) => (j === i ? { ...x, title: e.target.value } : x)) })} /></Field>
              <button type="button" className="module-btn small" aria-label={t('learn.editor.removeChapter')} onClick={() => set({ ...b, chapters: b.chapters.filter((_: any, j: number) => j !== i) })}>✕</button>
            </div>
          ))}
          <button type="button" className="module-btn small" onClick={() => set({ ...b, chapters: [...(b.chapters || []), { at: 0, title: '' }] })}>＋ {t('learn.editor.addChapter')}</button>
        </fieldset>
        {showProblems && !b.url && <p className="learn-field-error">{t('learn.problem.noFile')}</p>}
      </div>
    )
    case 'step': return (
      <div>
        <Field label={t('learn.editor.stepTitle')} error={showProblems && !String(b.title || '').trim() ? t('learn.problem.noStepTitle') : null}><input className="module-input" maxLength={160} value={b.title} onChange={e => set({ ...b, title: e.target.value })} /></Field>
        <Field label={t('learn.editor.stepText')}><textarea className="module-input learn-textarea" rows={3} maxLength={2000} value={b.text || ''} onChange={e => set({ ...b, text: e.target.value })} /></Field>
        <ImageFields value={b.image || { url: '', alt: '' }} showProblems={showProblems} onChange={v => set({ ...b, image: v })} />
      </div>
    )
    case 'callout': return (
      <div>
        <Field label={t('learn.editor.calloutKind')}>
          <select className="module-input" value={b.kind} onChange={e => set({ ...b, kind: e.target.value })}>
            <option value="see_vet">{t('learn.callout.seeVet')}</option><option value="tip">{t('learn.callout.tip')}</option><option value="warning">{t('learn.callout.warning')}</option>
          </select>
        </Field>
        <Field label={t('learn.block.callout')} hint={b.kind === 'see_vet' ? t('learn.editor.seeVetHint') : undefined}><textarea className="module-input learn-textarea" rows={3} maxLength={1000} value={b.text} onChange={e => set({ ...b, text: e.target.value })} /></Field>
      </div>
    )
    case 'quote': return (
      <div>
        <Field label={t('learn.block.quote')}><textarea className="module-input learn-textarea" rows={3} maxLength={1000} value={b.text} onChange={e => set({ ...b, text: e.target.value })} /></Field>
        <Field label={t('learn.editor.cite')}><input className="module-input" maxLength={160} value={b.cite || ''} onChange={e => set({ ...b, cite: e.target.value })} /></Field>
      </div>
    )
    case 'table': {
      const rows: string[][] = b.rows || [['']]
      const cols = Math.max(1, ...rows.map(r => r.length))
      const setCell = (i: number, j: number, v: string) => set({ ...b, rows: rows.map((r, a) => (a === i ? Array.from({ length: cols }, (_, c) => (c === j ? v : r[c] || '')) : r)) })
      return (
        <div>
          <label className="learn-check"><input type="checkbox" checked={b.header !== false} onChange={e => set({ ...b, header: e.target.checked })} /> {t('learn.editor.firstRowHeader')}</label>
          <div className="learn-table-wrap">
            <table className="learn-table learn-table-edit"><tbody>
              {rows.map((r, i) => <tr key={i}>{Array.from({ length: cols }, (_, j) => (
                <td key={j}><input className="module-input" maxLength={300} aria-label={t('learn.editor.cell', { row: i + 1, col: j + 1 })} value={r[j] || ''} onChange={e => setCell(i, j, e.target.value)} /></td>
              ))}</tr>)}
            </tbody></table>
          </div>
          <div className="learn-hero-actions">
            {rows.length < 40 && <button type="button" className="module-btn small" onClick={() => set({ ...b, rows: [...rows, Array(cols).fill('')] })}>＋ {t('learn.editor.addRow')}</button>}
            {cols < 8 && <button type="button" className="module-btn small" onClick={() => set({ ...b, rows: rows.map(r => [...r, '']) })}>＋ {t('learn.editor.addColumn')}</button>}
            {rows.length > 1 && <button type="button" className="module-btn small" onClick={() => set({ ...b, rows: rows.slice(0, -1) })}>− {t('learn.editor.removeRow')}</button>}
            {cols > 1 && <button type="button" className="module-btn small" onClick={() => set({ ...b, rows: rows.map(r => r.slice(0, cols - 1)) })}>− {t('learn.editor.removeColumn')}</button>}
          </div>
        </div>
      )
    }
    case 'link_card': return (
      <div className="learn-row">
        <Field label={t('learn.editor.linkTo')}>
          <select className="module-input" value={b.kind} onChange={e => set({ ...b, kind: e.target.value })}>
            <option value="vet_directory">{t('learn.linkCard.vet_directory')}</option><option value="listing_search">{t('learn.linkCard.listing_search')}</option><option value="post">{t('learn.linkCard.post')}</option>
          </select>
        </Field>
        {b.kind === 'post' && <Field label={t('learn.editor.postAddress')} hint={t('learn.editor.postAddressHint')}><input className="module-input" maxLength={200} value={b.ref || ''} onChange={e => set({ ...b, ref: e.target.value.trim() })} /></Field>}
        <Field label={t('learn.editor.linkLabel')}><input className="module-input" maxLength={160} value={b.label || ''} onChange={e => set({ ...b, label: e.target.value })} /></Field>
      </div>
    )
    default: return <p className="learn-muted">{t('learn.editor.cannotEdit')}</p>
  }
}

export const BlockEditor: React.FC<{ blocks: Block[]; onChange: (b: Block[]) => void; showProblems: boolean; commentsByBlock: Record<string, number> }> = ({ blocks, onChange, showProblems, commentsByBlock }) => {
  const { t } = useTranslation()
  const [adding, setAdding] = useState<number | null>(null)
  const put = (i: number, b: Block) => onChange(blocks.map((x, j) => (j === i ? b : x)))
  const move = (i: number, d: number) => { const j = i + d; if (j < 0 || j >= blocks.length) return; const n = [...blocks]; [n[i], n[j]] = [n[j], n[i]]; onChange(n) }
  const add = (at: number, type: string) => { const n = [...blocks]; n.splice(at, 0, blankBlock(type)); onChange(n); setAdding(null) }
  const AddMenu: React.FC<{ at: number }> = ({ at }) => (adding === at ? (
    <div className="learn-add-menu" role="group" aria-label={t('learn.editor.addPart')}>
      {ADDABLE.map(type => <button key={type} type="button" className="learn-chip" onClick={() => add(at, type)}>{t(`learn.block.${type}`)}</button>)}
      <button type="button" className="module-btn small" onClick={() => setAdding(null)}>{t('learn.cancel')}</button>
    </div>
  ) : <button type="button" className="learn-add" onClick={() => setAdding(at)}>＋ {t('learn.editor.addPart')}</button>)
  return (
    <div className="learn-blocks">
      {blocks.length === 0 && <p className="learn-muted">{t('learn.editor.noParts')}</p>}
      {blocks.map((b, i) => {
        const problem = showProblems ? blockProblem(b) : null
        return (
          <React.Fragment key={b.id}>
            <AddMenu at={i} />
            <section className={`learn-block${problem ? ' has-problem' : ''}`} aria-label={t('learn.editor.part', { n: i + 1, kind: t(`learn.block.${b.type}`) })}>
              <header className="learn-block-head">
                <span className="learn-block-kind">{i + 1}. {t(`learn.block.${b.type}`)}{commentsByBlock[b.id] ? ` · 💬 ${commentsByBlock[b.id]}` : ''}</span>
                <span className="learn-block-tools">
                  <button type="button" className="module-btn small" disabled={i === 0} aria-label={t('learn.editor.moveUp')} onClick={() => move(i, -1)}>↑</button>
                  <button type="button" className="module-btn small" disabled={i === blocks.length - 1} aria-label={t('learn.editor.moveDown')} onClick={() => move(i, 1)}>↓</button>
                  <button type="button" className="module-btn small" aria-label={t('learn.editor.removePart')} onClick={() => onChange(blocks.filter((_, j) => j !== i))}>🗑</button>
                </span>
              </header>
              <BlockFields b={b} set={nb => put(i, nb)} showProblems={showProblems} />
              {problem && problem !== 'empty' && <p className="learn-field-error">{t(`learn.problem.${problem}`)}</p>}
            </section>
          </React.Fragment>
        )
      })}
      <AddMenu at={blocks.length} />
    </div>
  )
}
