import React, { useEffect, useState } from 'react'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import './practiceRules.css'

interface Rule { key: string; kind: 'bool' | 'percent' | 'days' | 'date' | 'prefix'; group: string; label: string; help: string; default: string; value: string }

/**
 * Admin > Settings > Clinics and privacy (owner 2026-12-23): the practice defaults the owner asked to be able to change later.
 * English-only (admin screen). The server checks every value; this card only shows and sends them.
 */
const PracticeRulesCard: React.FC<{ show: boolean }> = ({ show }) => {
  const [rules, setRules] = useState<Rule[] | null>(null)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    apiService.getPracticeRules().then((r: any) => setRules(r.data)).catch((err: unknown) => setError(userMessage(err)))
  }, [])
  if (!show) return null

  const value = (r: Rule) => draft[r.key] ?? r.value
  const set = (key: string, v: string) => { setNote(''); setDraft(d => ({ ...d, [key]: v })) }
  const changed = rules ? rules.filter(r => draft[r.key] !== undefined && draft[r.key] !== r.value) : []
  const save = async () => {
    setBusy(true); setError(''); setNote('')
    try {
      const out = await apiService.savePracticeRules(Object.fromEntries(changed.map(r => [r.key, draft[r.key]])))
      setRules(out.data); setDraft({}); setNote(`Saved ${changed.length} option${changed.length === 1 ? '' : 's'}. Clinics see the change within a minute.`)
    } catch (err) { setError(userMessage(err)) } finally { setBusy(false) }
  }
  const control = (r: Rule) => {
    const id = `prc-${r.key.replace(/\W/g, '-')}`
    if (r.kind === 'bool') {
      return (
        <div className="prc-choice" role="group" aria-labelledby={`${id}-label`}>
          {[['true', 'On'], ['false', 'Off']].map(([v, l]) => (
            <button key={v} type="button" aria-pressed={value(r) === v} className={`btn btn-sm ${value(r) === v ? 'btn-primary' : 'btn-outline'}`} onClick={() => set(r.key, v)}>{l}</button>
          ))}
        </div>
      )
    }
    const kind = r.kind === 'date' ? 'date' : r.kind === 'prefix' ? 'text' : 'number'
    return <input id={id} aria-labelledby={`${id}-label`} className="form-input prc-input" type={kind} inputMode={kind === 'number' ? 'numeric' : undefined}
      min={kind === 'number' ? 0 : undefined} max={r.kind === 'percent' ? 100 : r.kind === 'days' ? 365 : undefined} maxLength={r.kind === 'prefix' ? 10 : undefined}
      value={value(r)} onChange={e => set(r.key, r.kind === 'prefix' ? e.target.value.toUpperCase() : e.target.value)} />
  }

  const groups = rules ? Array.from(new Set(rules.map(r => r.group))) : []
  return (
    <div id="settings-section-practice" className="card prc-card">
      <div className="card-header"><h2>Clinics and privacy</h2></div>
      <div className="card-body">
        <p className="prc-help">Defaults chosen by the owner on 23-12-2026. Change any of them here; each change is kept in the audit log.</p>
        {error && <p className="cd-note is-error" role="alert">{error}</p>}
        {!rules && !error && <div className="loading-spinner" />}
        {groups.map(g => (
          <section key={g} className="prc-group" aria-label={g}>
            <h3>{g}</h3>
            {rules!.filter(r => r.group === g).map(r => (
              <div key={r.key} className="prc-row">
                <div className="prc-text">
                  <span id={`prc-${r.key.replace(/\W/g, '-')}-label`} className="prc-label">{r.label}</span>
                  <span className="prc-help">{r.help} Default: {r.kind === 'bool' ? (r.default === 'true' ? 'on' : 'off') : r.default}.</span>
                </div>
                {control(r)}
              </div>
            ))}
          </section>
        ))}
        {note && <p className="cd-note" role="status">{note}</p>}
        {rules && (
          <div className="prc-foot">
            {changed.length > 0 && <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => { setDraft({}); setNote('') }}>Undo changes</button>}
            <button type="button" className="btn btn-primary" disabled={busy}
              onClick={() => (changed.length ? save() : setNote('Nothing has changed yet. Change an option above, then save.'))}>
              {busy ? 'Saving...' : changed.length ? `Save ${changed.length} change${changed.length === 1 ? '' : 's'}` : 'Save'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

export default PracticeRulesCard
