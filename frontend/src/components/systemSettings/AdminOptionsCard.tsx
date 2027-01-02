import React, { useEffect, useState } from 'react'
import { userMessage } from '../../utils/userMessage'
import './practiceRules.css'

export interface AdminOptionRow {
  key: string; kind: 'bool' | 'percent' | 'number' | 'money' | 'prefix' | 'code' | 'choice' | 'text'; group: string; label: string; help: string
  default: string; value: string; min?: number; max?: number; options?: Array<{ value: string; label: string }>
  managedAt?: { path: string; name: string }; parent?: string; notBuilt?: boolean; unreadable?: boolean
  /** kind 'text': what to type, e.g. "an e-mail address". */
  format?: string
}

interface Props {
  show: boolean
  sectionId: string
  title: string
  intro: string
  savedNote: string
  load: () => Promise<{ data: AdminOptionRow[] }>
  save: (changes: Record<string, string>) => Promise<{ data: AdminOptionRow[] }>
  onNavigate?: (path: string) => void
  /** Shown under an option's help, e.g. the live count beside its minimum. */
  extra?: (key: string) => React.ReactNode
}

/**
 * One card for a list of admin options the server describes (Features, Grooming rules; services/AdminOptions.ts).
 * English-only (admin screen). The server checks every value; this card shows them, sends the changed ones, and
 * says in words what was saved or why not. Styles reuse the clinic-rules card (prc-, global CSS).
 */
const AdminOptionsCard: React.FC<Props> = ({ show, sectionId, title, intro, savedNote, load, save, onNavigate, extra }) => {
  const [rows, setRows] = useState<AdminOptionRow[] | null>(null)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    load().then(r => setRows(r.data)).catch((err: unknown) => setError(userMessage(err)))
  }, [load])
  if (!show) return null

  const value = (r: AdminOptionRow) => draft[r.key] ?? r.value
  const set = (key: string, v: string) => { setNote(''); setDraft(d => ({ ...d, [key]: v })) }
  const changed = rows ? rows.filter(r => draft[r.key] !== undefined && draft[r.key] !== r.value) : []
  const labelOf = (key: string) => rows?.find(r => r.key === key)?.label ?? key
  const onSave = async () => {
    setBusy(true); setError(''); setNote('')
    try {
      const out = await save(Object.fromEntries(changed.map(r => [r.key, draft[r.key]])))
      setRows(out.data); setDraft({}); setNote(`Saved ${changed.length} change${changed.length === 1 ? '' : 's'}. ${savedNote}`)
    } catch (err) { setError(userMessage(err)) } finally { setBusy(false) }
  }

  const idOf = (r: AdminOptionRow) => `aoc-${r.key.replace(/\W/g, '-')}`
  const control = (r: AdminOptionRow) => {
    const id = idOf(r)
    if (r.notBuilt) return <span className="prc-help">Not built yet</span>
    if (r.managedAt) {
      return (
        <div className="prc-choice">
          <span className="prc-help">{r.value === 'true' ? 'On' : 'Off'}</span>
          <button type="button" className="btn btn-sm btn-outline" onClick={() => onNavigate?.(r.managedAt!.path)}>Change on {r.managedAt.name}</button>
        </div>
      )
    }
    if (r.kind === 'bool') {
      return (
        <div className="prc-choice" role="group" aria-labelledby={`${id}-label`}>
          {[['true', 'On'], ['false', 'Off']].map(([v, l]) => (
            <button key={v} type="button" aria-pressed={value(r) === v} className={`btn btn-sm ${value(r) === v ? 'btn-primary' : 'btn-outline'}`} onClick={() => set(r.key, v)}>{l}</button>
          ))}
        </div>
      )
    }
    if (r.kind === 'choice') {
      return (
        <select id={id} aria-labelledby={`${id}-label`} className="form-input prc-input" value={value(r)} onChange={e => set(r.key, e.target.value)}>
          {r.options!.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      )
    }
    if (r.kind === 'text') {
      const type = /e-mail/.test(r.format || '') ? 'email' : /https/.test(r.format || '') ? 'url' : /phone/.test(r.format || '') ? 'tel' : 'text'
      return <input id={id} aria-labelledby={`${id}-label`} className="form-input prc-input prc-input-wide" type={type}
        maxLength={r.max} value={value(r)} placeholder={r.format ? `Type ${r.format}` : undefined} onChange={e => set(r.key, e.target.value)} />
    }
    const text = r.kind === 'prefix' || r.kind === 'code'
    const decimals = r.kind === 'percent' || r.kind === 'money'
    return <input id={id} aria-labelledby={`${id}-label`} className="form-input prc-input" type={text ? 'text' : 'number'}
      inputMode={r.kind === 'code' || r.kind === 'number' ? 'numeric' : decimals ? 'decimal' : undefined}
      min={text ? undefined : (r.min ?? 0)} max={text ? undefined : r.kind === 'percent' ? 100 : r.max} step={decimals ? 0.01 : undefined}
      maxLength={r.kind === 'prefix' ? 10 : r.kind === 'code' ? 6 : undefined}
      value={value(r)} onChange={e => set(r.key, r.kind === 'prefix' ? e.target.value.toUpperCase() : e.target.value)} />
  }
  const shownDefault = (r: AdminOptionRow) =>
    r.kind === 'text' ? (r.default || 'empty') : r.kind === 'bool' ? (r.default === 'true' ? 'on' : 'off') : r.kind === 'choice' ? (r.options?.find(o => o.value === r.default)?.label ?? r.default) : r.default

  const groups = rows ? Array.from(new Set(rows.map(r => r.group))) : []
  return (
    <div id={`settings-section-${sectionId}`} className="card prc-card">
      <div className="card-header"><h2>{title}</h2></div>
      <div className="card-body">
        <p className="prc-help">{intro}</p>
        {error && <p className="cd-note is-error" role="alert">{error}</p>}
        {!rows && !error && <div className="loading-spinner" />}
        {groups.map(g => (
          <section key={g} className="prc-group" aria-label={g}>
            <h3>{g}</h3>
            {rows!.filter(r => r.group === g).map(r => {
              const parentOff = r.parent && !r.notBuilt && (draft[r.parent] ?? rows!.find(x => x.key === r.parent)?.value) === 'false'
              return (
                <div key={r.key} className="prc-row">
                  <div className="prc-text">
                    <span id={`${idOf(r)}-label`} className="prc-label">{r.label}</span>
                    <span className="prc-help">{r.help}{r.notBuilt || r.managedAt ? '' : ` Default: ${shownDefault(r)}.`}</span>
                    {extra?.(r.key)}
                    {parentOff && <span className="prc-help" role="note">Does nothing while {labelOf(r.parent!)} is off.</span>}
                    {r.unreadable && <span className="cd-note is-error" role="note">The saved value could not be read, so the default is in use. Choose a value and save.</span>}
                  </div>
                  {control(r)}
                </div>
              )
            })}
          </section>
        ))}
        {note && <p className="cd-note" role="status">{note}</p>}
        {rows && (
          <div className="prc-foot">
            {changed.length > 0 && <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => { setDraft({}); setNote('') }}>Undo changes</button>}
            <button type="button" className="btn btn-primary" disabled={busy}
              onClick={() => (changed.length ? onSave() : setNote('Nothing has changed yet. Change an option above, then save.'))}>
              {busy ? 'Saving...' : changed.length ? `Save ${changed.length} change${changed.length === 1 ? '' : 's'}` : 'Save'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

export default AdminOptionsCard
