import React, { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { useSettings } from '../../context/SettingsContext'
import { BottomSheet } from '../../components/mobile/BottomSheet'
import { LANG_NAMES, LEARN_LANGS, postHref } from '../learn/learnShared'

/**
 * Admin > Learn (BLG-140..147). English only: only the platform admin opens this screen (owner decision 2026-12-10). Categories
 * and topics in six languages, who reviews, edits and publishes, writers whose writing was stopped, reports with the grievance
 * clocks (acknowledge in 24 hours, resolve in 15 days), and the numbers editors plan with. The switch that turns Learn on or off
 * is in Admin > Settings (feature switches).
 */
type Tab = 'categories' | 'topics' | 'people' | 'reports' | 'numbers'
const TABS: { value: Tab; label: string }[] = [
  { value: 'categories', label: 'Categories' }, { value: 'topics', label: 'Topics' }, { value: 'people', label: 'People' },
  { value: 'reports', label: 'Reports' }, { value: 'numbers', label: 'Numbers' },
]
const CAPS = [
  { value: 'vet_reviewer', label: 'Vet reviewer', help: 'Checks the health content of posts. Only a vet whose registration is checked.' },
  { value: 'editor', label: 'Editor', help: 'Checks, schedules and publishes posts; answers reports.' },
  { value: 'publisher', label: 'Publisher', help: 'Everything an editor does.' },
]
const REPORT_REASON: Record<string, string> = {
  wrong_advice: 'Wrong or unsafe advice', copyright: 'Copyright', consent: 'Shows someone without consent', privacy: 'Private details',
  child: 'A child is at risk', offensive: 'Offensive', other: 'Other',
}

const LearnAdmin: React.FC = () => {
  const [tab, setTab] = useState<Tab>('categories')
  return (
    <div className="module-page learn-page learn-admin">
      <div className="module-header">
        <h1>Learn</h1>
        <p className="learn-muted">Articles, guides, how-tos, photo stories, videos and stories. <Link to="/learn/desk">Open the Learn desk</Link> to write, review and publish posts.</p>
      </div>
      <div className="module-tabs" role="tablist" aria-label="Learn admin">
        {TABS.map(x => <button key={x.value} type="button" role="tab" aria-selected={tab === x.value} className={`module-tab${tab === x.value ? ' active' : ''}`} onClick={() => setTab(x.value)}>{x.label}</button>)}
      </div>
      {tab === 'categories' && <Labelled kind="category" />}
      {tab === 'topics' && <Labelled kind="topic" />}
      {tab === 'people' && <People />}
      {tab === 'reports' && <Reports />}
      {tab === 'numbers' && <Numbers />}
    </div>
  )
}

interface Row { id: string; slug: string; parentId?: string | null; labels: Record<string, string>; isHealth?: boolean; sortOrder?: number; isActive: boolean; mergedInto: string | null; posts: number }

/** Categories and topics share one editor: a web name and a name per language (English needed, the rest fall back to it). */
const Labelled: React.FC<{ kind: 'category' | 'topic' }> = ({ kind }) => {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState('')
  const [edit, setEdit] = useState<Partial<Row> | null>(null)
  const [merge, setMerge] = useState<Row | null>(null)
  const [notice, setNotice] = useState('')
  const load = useCallback(async () => {
    setError('')
    try {
      const r: any = kind === 'category' ? await apiService.learnAdminCategories() : await apiService.learnAdminTopics()
      setRows(kind === 'category' ? r?.data?.categories || [] : r?.data?.topics || [])
    } catch (err) { setRows([]); setError(userMessage(err, undefined, 'The list could not be loaded. Reload the page.')) }
  }, [kind])
  useEffect(() => { void load() }, [load])
  const word = kind === 'category' ? 'category' : 'topic'
  const live = (rows || []).filter(r => !r.mergedInto)
  const mains = live.filter(r => !r.parentId)
  const ordered = kind === 'category' ? mains.flatMap(m => [m, ...live.filter(r => r.parentId === m.id)]) : live
  return (
    <section className="module-card">
      <div className="learn-admin-bar">
        <p className="learn-muted">{kind === 'category'
          ? 'Two levels: a main category and the sub-categories inside it. A post belongs to one. Categories marked "health" make every post in them need a vet check.'
          : 'Topics are extra tags (for example "monsoon", "first-time owners") that writers can add to any post.'}</p>
        <button type="button" className="module-btn primary" onClick={() => setEdit({ labels: {}, isActive: true, isHealth: false, sortOrder: 100 })}>Add {word}</button>
      </div>
      {notice && <p className="module-alert success" role="status">{notice}</p>}
      {error && <p className="module-alert error" role="alert">{error}</p>}
      {rows === null ? <p role="status">Loading…</p> : ordered.length === 0 ? <p className="learn-muted">No {word} yet.</p> : (
        <div className="learn-table-wrap">
          <table className="module-table">
            <thead><tr><th scope="col">Name</th><th scope="col">Web name</th>{kind === 'category' && <th scope="col">Health</th>}<th scope="col">Posts</th><th scope="col">Shown</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {ordered.map(r => (
                <tr key={r.id}>
                  <td>{r.parentId ? '↳ ' : ''}{r.labels.en}<span className="learn-muted learn-small"> {LEARN_LANGS.filter(l => l !== 'en' && !r.labels[l]).length ? `(${LEARN_LANGS.filter(l => l !== 'en' && !r.labels[l]).length} languages use English)` : ''}</span></td>
                  <td><code>{r.slug}</code></td>
                  {kind === 'category' && <td>{r.isHealth ? 'Yes' : 'No'}</td>}
                  <td>{r.posts}</td>
                  <td>{r.isActive ? 'Yes' : 'Hidden'}</td>
                  <td className="learn-admin-actions">
                    <button type="button" className="module-btn small" onClick={() => setEdit(r)}>Edit</button>
                    <button type="button" className="module-btn small" onClick={() => setMerge(r)}>Merge</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <EditSheet kind={kind} row={edit} mains={mains} onClose={() => setEdit(null)} onSaved={(list, msg) => { setRows(list); setEdit(null); setNotice(msg) }} />
      <MergeSheet kind={kind} row={merge} options={live.filter(r => r.id !== merge?.id && r.isActive)} onClose={() => setMerge(null)} onDone={(list, msg) => { setRows(list); setMerge(null); setNotice(msg) }} />
    </section>
  )
}

const EditSheet: React.FC<{ kind: 'category' | 'topic'; row: Partial<Row> | null; mains: Row[]; onClose: () => void; onSaved: (list: Row[], msg: string) => void }> = ({ kind, row, mains, onClose, onSaved }) => {
  const [form, setForm] = useState<Partial<Row>>({})
  const [error, setError] = useState('')
  const [fieldError, setFieldError] = useState<{ slug?: string; en?: string }>({})
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (row) { setForm({ ...row, labels: { ...(row.labels || {}) } }); setError(''); setFieldError({}) } }, [row])
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    const fe: typeof fieldError = {}
    if (!String(form.labels?.en || '').trim()) fe.en = 'Write the English name.'
    if (!/^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$/.test(String(form.slug || ''))) fe.slug = 'Use small letters, numbers and hyphens, for example "dairy-cattle".'
    setFieldError(fe)
    if (Object.keys(fe).length) return
    setBusy(true); setError('')
    try {
      const body = { id: form.id, slug: form.slug, labels: form.labels, isActive: form.isActive !== false, ...(kind === 'category' ? { parentId: form.parentId || null, isHealth: !!form.isHealth, sortOrder: Number(form.sortOrder) || 0 } : {}) }
      const r: any = kind === 'category' ? await apiService.learnAdminSaveCategory(body) : await apiService.learnAdminSaveTopic(body)
      onSaved(kind === 'category' ? r?.data?.categories || [] : r?.data?.topics || [], r?.message || 'Saved.')
    } catch (err) { setError(userMessage(err, undefined, 'It could not be saved. Check the fields and try again.')) }
    finally { setBusy(false) }
  }
  return (
    <BottomSheet open={!!row} title={form.id ? `Edit ${kind}` : `Add ${kind}`} onClose={onClose}>
      <form className="learn-sheet" onSubmit={save} noValidate>
        {LEARN_LANGS.map(l => (
          <label key={l} className="learn-field"><span>Name in {LANG_NAMES[l]}{l === 'en' ? ' *' : ''}</span>
            <input className="module-input" lang={l} maxLength={80} value={form.labels?.[l] || ''} aria-invalid={l === 'en' && !!fieldError.en}
              onChange={e => setForm(f => ({ ...f, labels: { ...(f.labels || {}), [l]: e.target.value }, ...(l === 'en' && !f.id && !f.slug ? {} : {}) }))} />
            {l === 'en' && fieldError.en && <span className="learn-field-error" role="alert">{fieldError.en}</span>}
          </label>
        ))}
        <label className="learn-field"><span>Web name *</span>
          <input className="module-input" maxLength={80} value={form.slug || ''} aria-invalid={!!fieldError.slug} placeholder={String(form.labels?.en || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}
            onChange={e => setForm(f => ({ ...f, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') }))} />
          <span className="learn-muted learn-small">The address: /learn/{kind === 'category' ? 'category/' : 'search?q='}{form.slug || '…'}. Changing it later breaks shared links, so choose it once.</span>
          {fieldError.slug && <span className="learn-field-error" role="alert">{fieldError.slug}</span>}
        </label>
        {kind === 'category' && (
          <>
            <label className="learn-field"><span>Inside</span>
              <select className="module-input" value={form.parentId || ''} onChange={e => setForm(f => ({ ...f, parentId: e.target.value || null }))}>
                <option value="">Nothing (a main category)</option>
                {mains.filter(m => m.id !== form.id).map(m => <option key={m.id} value={m.id}>{m.labels.en}</option>)}
              </select>
            </label>
            <label className="learn-field"><span>Order</span>
              <input className="module-input" type="number" inputMode="numeric" min={0} max={9999} value={form.sortOrder ?? 0} onChange={e => setForm(f => ({ ...f, sortOrder: Number(e.target.value) }))} />
              <span className="learn-muted learn-small">Smaller numbers come first.</span>
            </label>
            <label className="learn-check"><input type="checkbox" checked={!!form.isHealth} onChange={e => setForm(f => ({ ...f, isHealth: e.target.checked }))} /> Health category: every post in it needs a vet check before it goes live (or your &ldquo;Publish without vet review&rdquo;).</label>
          </>
        )}
        <label className="learn-check"><input type="checkbox" checked={form.isActive !== false} onChange={e => setForm(f => ({ ...f, isActive: e.target.checked }))} /> Shown to readers and writers</label>
        {error && <p className="module-alert error" role="alert">{error}</p>}
        <button type="submit" className="module-btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </form>
    </BottomSheet>
  )
}

const MergeSheet: React.FC<{ kind: 'category' | 'topic'; row: Row | null; options: Row[]; onClose: () => void; onDone: (list: Row[], msg: string) => void }> = ({ kind, row, options, onClose, onDone }) => {
  const [into, setInto] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { setInto(''); setError('') }, [row])
  return (
    <BottomSheet open={!!row} title={`Merge "${row?.labels.en || ''}"`} onClose={onClose}>
      <form className="learn-sheet" noValidate onSubmit={async e => {
        e.preventDefault()
        if (!into) { setError(`Choose the ${kind} to merge into.`); return }
        setBusy(true); setError('')
        try {
          const r: any = kind === 'category' ? await apiService.learnAdminMergeCategory(row!.id, into) : await apiService.learnAdminMergeTopic(row!.id, into)
          onDone(kind === 'category' ? r?.data?.categories || [] : r?.data?.topics || [], r?.message || 'Merged.')
        } catch (err) { setError(userMessage(err, undefined, 'The merge did not happen. Try again.')) } finally { setBusy(false) }
      }}>
        <p>Its {row?.posts || 0} posts move to the one you choose, and its old address leads there. This cannot be undone.</p>
        <label className="learn-field"><span>Merge into *</span>
          <select className="module-input" value={into} onChange={e => setInto(e.target.value)}>
            <option value="">Choose…</option>
            {options.map(o => <option key={o.id} value={o.id}>{o.labels.en}</option>)}
          </select>
        </label>
        {error && <p className="module-alert error" role="alert">{error}</p>}
        <button type="submit" className="module-btn danger" disabled={busy}>{busy ? 'Merging…' : 'Merge'}</button>
      </form>
    </BottomSheet>
  )
}

interface Person { id: string; name: string; role: string; email: string | null; checkedVet: boolean; capabilities: string[]; writingStoppedAt: string | null; writingStoppedReason: string | null; posts: number; published: number; lastActive: string | null }

const People: React.FC = () => {
  const { formatDate } = useSettings()
  const [search, setSearch] = useState('')
  const [people, setPeople] = useState<Person[] | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [ask, setAsk] = useState<{ person: Person; what: 'end' | 'stop'; capability?: string } | null>(null)
  const load = useCallback(async () => {
    setError('')
    try { const r: any = await apiService.learnPeople(search.trim()); setPeople(r?.data?.people || []) }
    catch (err) { setPeople([]); setError(userMessage(err, undefined, 'The list could not be loaded. Reload the page.')) }
  }, [search])
  useEffect(() => { const h = setTimeout(() => { void load() }, search ? 300 : 0); return () => clearTimeout(h) }, [load, search])
  const run = async (fn: () => Promise<any>, msg: string) => {
    setError(''); setNotice('')
    try { const r: any = await fn(); setPeople(r?.data?.people || people); setNotice(msg); return true }
    catch (err) { setError(userMessage(err, undefined, 'That did not work. Try again.')); return false }
  }
  return (
    <section className="module-card">
      <p className="learn-muted">Anyone signed in can write. Here you give the extra roles and, if someone breaks the writer terms, stop their writing (their published posts stay). Without a search the list shows everyone who has written or holds a role.</p>
      <label className="learn-field"><span>Find a person</span>
        <input className="module-input" type="search" value={search} maxLength={80} placeholder="Name or email" onChange={e => setSearch(e.target.value)} />
      </label>
      {notice && <p className="module-alert success" role="status">{notice}</p>}
      {error && <p className="module-alert error" role="alert">{error}</p>}
      {people === null ? <p role="status">Loading…</p> : people.length === 0 ? <p className="learn-muted">{search ? 'Nobody matches.' : 'Nobody has written yet.'}</p> : (
        <ul className="learn-people">
          {people.map(p => (
            <li key={p.id} className="learn-person">
              <div>
                <strong>{p.name}</strong> <span className="learn-muted learn-small">{p.role}{p.checkedVet ? ' · checked vet' : ''}{p.email ? ` · ${p.email}` : ''}</span>
                <p className="learn-small learn-muted">{p.posts} posts, {p.published} published{p.lastActive ? ` · last active ${formatDate(p.lastActive)}` : ''}</p>
                {p.writingStoppedAt && <p className="module-alert error learn-small">Writing stopped {formatDate(p.writingStoppedAt)}: {p.writingStoppedReason}</p>}
              </div>
              <div className="learn-admin-actions">
                {CAPS.map(c => p.capabilities.includes(c.value)
                  ? <button key={c.value} type="button" className="module-btn small" onClick={() => setAsk({ person: p, what: 'end', capability: c.value })}>End {c.label.toLowerCase()}</button>
                  : <button key={c.value} type="button" className="module-btn small" title={c.help}
                      onClick={() => run(() => apiService.learnGrant(p.id, c.value), `${p.name} is now a ${c.label.toLowerCase()}. They were told.`)}>Make {c.label.toLowerCase()}</button>)}
                {p.writingStoppedAt
                  ? <button type="button" className="module-btn small" onClick={() => run(() => apiService.learnSetWriting(p.id, false, ''), `${p.name} can write again. They were told.`)}>Let write again</button>
                  : <button type="button" className="module-btn small danger" onClick={() => setAsk({ person: p, what: 'stop' })}>Stop writing</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="learn-muted learn-small">&ldquo;Make vet reviewer&rdquo; is open only for a vet whose registration is checked (Admin › Vet registrations).</p>
      <AskReason open={!!ask} title={ask?.what === 'stop' ? `Stop ${ask?.person.name}'s writing` : `End ${ask?.person.name}'s role`} onClose={() => setAsk(null)}
        onSend={reason => run(() => (ask!.what === 'stop' ? apiService.learnSetWriting(ask!.person.id, true, reason) : apiService.learnEndCapability(ask!.person.id, ask!.capability!, reason)), 'Done. They were told, with your reason.').then(ok => { if (ok) setAsk(null) })} />
    </section>
  )
}

const AskReason: React.FC<{ open: boolean; title: string; onClose: () => void; onSend: (reason: string) => void }> = ({ open, title, onClose, onSend }) => {
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  useEffect(() => { if (open) { setReason(''); setError('') } }, [open])
  return (
    <BottomSheet open={open} title={title} onClose={onClose}>
      <form className="learn-sheet" noValidate onSubmit={e => { e.preventDefault(); if (reason.trim().length < 5) { setError('Say why, in at least 5 letters. The person reads it.'); return } onSend(reason.trim()) }}>
        <label className="learn-field"><span>Reason *</span>
          <textarea className="module-input" rows={3} maxLength={300} value={reason} onChange={e => { setReason(e.target.value); setError('') }} aria-invalid={!!error} />
          {error && <span className="learn-field-error" role="alert">{error}</span>}
        </label>
        <button type="submit" className="module-btn primary">Confirm</button>
      </form>
    </BottomSheet>
  )
}

interface Report { id: string; reason: string; details: string | null; contact: string | null; status: string; createdAt: string; acknowledgeBy: string; resolveBy: string; acknowledgedAt: string | null; resolvedAt: string | null; outcome: string | null; postId: string; title: string; slug: string | null; language: string; postStatus: string; signedIn: boolean }

const Reports: React.FC = () => {
  const { formatDateTime } = useSettings()
  const [status, setStatus] = useState('open')
  const [rows, setRows] = useState<Report[] | null>(null)
  const [error, setError] = useState('')
  const [resolve, setResolve] = useState<Report | null>(null)
  const [outcome, setOutcome] = useState('')
  const load = useCallback(async () => {
    setError('')
    try { const r: any = await apiService.learnAdminReports(status); setRows(r?.data?.reports || []) }
    catch (err) { setRows([]); setError(userMessage(err, undefined, 'The reports could not be loaded. Reload the page.')) }
  }, [status])
  useEffect(() => { void load() }, [load])
  const update = async (r: Report, next: string, out?: string) => {
    setError('')
    try { await apiService.learnAdminUpdateReport(r.id, { status: next, outcome: out }); setResolve(null); await load() }
    catch (err) { setError(userMessage(err, undefined, 'That did not save. Try again.')) }
  }
  const late = (d: string | null, by: string) => !d && new Date(by).getTime() < Date.now()
  return (
    <section className="module-card">
      <p className="learn-muted">Each report must be acknowledged within 24 hours and resolved within 15 days (IT Rules grievance clocks). To take a post down while you check, open it on the desk and choose &ldquo;Hold&rdquo;.</p>
      <label className="learn-field learn-inline"><span>Show</span>
        <select className="module-input" value={status} onChange={e => setStatus(e.target.value)}>
          <option value="open">New</option><option value="acknowledged">Acknowledged</option><option value="in_progress">In progress</option><option value="resolved">Resolved</option><option value="all">All</option>
        </select>
      </label>
      {error && <p className="module-alert error" role="alert">{error}</p>}
      {rows === null ? <p role="status">Loading…</p> : rows.length === 0 ? <p className="learn-muted">No reports here.</p> : (
        <ul className="learn-people">
          {rows.map(r => (
            <li key={r.id} className="learn-person">
              <div>
                <strong>{REPORT_REASON[r.reason] || r.reason}</strong> · {r.slug ? <Link to={postHref({ slug: r.slug, language: r.language })}>{r.title}</Link> : r.title} · <Link to={`/learn/desk/${r.postId}`}>desk</Link>
                {r.details && <p className="learn-comment-text">{r.details}</p>}
                <p className="learn-small learn-muted">
                  Sent {formatDateTime(r.createdAt)} by {r.signedIn ? 'a signed-in person' : 'a visitor'}{r.contact ? ` (${r.contact})` : ''} · post is {r.postStatus}
                </p>
                <p className="learn-small">
                  <span className={late(r.acknowledgedAt, r.acknowledgeBy) ? 'learn-late' : ''}>Acknowledge by {formatDateTime(r.acknowledgeBy)}{r.acknowledgedAt ? ' ✓' : ''}</span>
                  {' · '}<span className={late(r.resolvedAt, r.resolveBy) ? 'learn-late' : ''}>Resolve by {formatDateTime(r.resolveBy)}{r.resolvedAt ? ' ✓' : ''}</span>
                </p>
                {r.outcome && <p className="learn-small">Outcome: {r.outcome}</p>}
              </div>
              {r.status !== 'resolved' && (
                <div className="learn-admin-actions">
                  {r.status === 'open' && <button type="button" className="module-btn small" onClick={() => update(r, 'acknowledged')}>Acknowledge</button>}
                  {r.status !== 'in_progress' && <button type="button" className="module-btn small" onClick={() => update(r, 'in_progress')}>In progress</button>}
                  <button type="button" className="module-btn small primary" onClick={() => { setOutcome(''); setResolve(r) }}>Resolve</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <BottomSheet open={!!resolve} title="Resolve the report" onClose={() => setResolve(null)}>
        <form className="learn-sheet" noValidate onSubmit={e => { e.preventDefault(); if (outcome.trim().length < 5) { setError('Write what was done, in at least 5 letters.'); return } void update(resolve!, 'resolved', outcome.trim()) }}>
          <label className="learn-field"><span>What was done *</span>
            <textarea className="module-input" rows={3} maxLength={500} value={outcome} onChange={e => setOutcome(e.target.value)} placeholder="For example: corrected the dose and asked a vet to check it again" />
          </label>
          {error && <p className="module-alert error" role="alert">{error}</p>}
          <button type="submit" className="module-btn primary">Resolve</button>
        </form>
      </BottomSheet>
    </section>
  )
}

const Numbers: React.FC = () => {
  const [d, setD] = useState<any>(null)
  const [error, setError] = useState('')
  useEffect(() => { apiService.learnAdminStats().then((r: any) => setD(r?.data)).catch(err => setError(userMessage(err, undefined, 'The numbers could not be loaded. Reload the page.'))) }, [])
  if (error) return <section className="module-card"><p className="module-alert error" role="alert">{error}</p></section>
  if (!d) return <section className="module-card"><p role="status">Loading…</p></section>
  const count = (s: string) => (d.byStatus || []).find((x: any) => x.status === s)?.n || 0
  return (
    <section className="module-card">
      <div className="module-stats">
        {[['Published', count('published')], ['Waiting for review', count('in_review')], ['Drafts', count('draft')], ['Scheduled', count('scheduled')],
          ['Open reports', d.openReports || 0], ['Translations held for a check', d.heldTranslations || 0], ['Health posts past their yearly vet re-check', d.reviewOverdue || 0]].map(([label, n]) => (
          <div key={String(label)} className="learn-stat"><span className="learn-stat-n">{n}</span><span className="learn-small">{label}</span></div>
        ))}
      </div>
      <h2 className="learn-h3">Most read in the last 30 days</h2>
      {(d.top || []).length === 0 ? <p className="learn-muted">Nothing published yet.</p> : (
        <div className="learn-table-wrap">
          <table className="module-table">
            <thead><tr><th scope="col">Post</th><th scope="col">Language</th><th scope="col">7 days</th><th scope="col">30 days</th><th scope="col">All time</th><th scope="col">Helpful</th></tr></thead>
            <tbody>{d.top.map((p: any) => (
              <tr key={p.id}><td><Link to={postHref(p)}>{p.title}</Link></td><td>{LANG_NAMES[p.language]}</td><td>{p.views7}</td><td>{p.views30}</td><td>{p.viewsTotal}</td><td>{p.helpfulYes} yes / {p.helpfulNo} no</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <h2 className="learn-h3">Searches that found nothing (30 days)</h2>
      <p className="learn-muted learn-small">What readers looked for and Learn did not have: ideas for the next posts. Only the words are kept, never who searched.</p>
      {(d.searchMisses || []).length === 0 ? <p className="learn-muted">None.</p> : (
        <ul className="learn-misses">{d.searchMisses.map((m: any, i: number) => <li key={i}><strong>{m.query}</strong> <span className="learn-muted">({LANG_NAMES[m.language]}, {m.searches})</span></li>)}</ul>
      )}
      <p className="learn-muted learn-small">The longest video, how many posts a category needs before it gets its own page, and how often health posts are re-checked are on <Link to="/admin/settings">Admin › Settings</Link> under Learn rules. Switching Learn on or off is on the same page, under Features.</p>
    </section>
  )
}

export default LearnAdmin
