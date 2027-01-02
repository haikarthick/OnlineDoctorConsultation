import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../../services/api'
import { userMessage, UserFacingError } from '../../../utils/userMessage'
import { EditFieldsSheet, type SheetField } from '../../../components/mobile/RowActions'
import { forgetWildlifeNames } from '../../../components/shared/ProtectedWildlifeNote'
import type { Lang, WildlifeAdminView, WildlifeOtherName } from '../../../services/api/modules/farmData'
import '../../../components/places/farmData.css'

const LANGS: Array<{ code: Lang; name: string }> = [
  { code: 'en', name: 'English' }, { code: 'hi', name: 'Hindi' }, { code: 'kn', name: 'Kannada' },
  { code: 'ml', name: 'Malayalam' }, { code: 'ta', name: 'Tamil' }, { code: 'te', name: 'Telugu' },
]

/** A law or a reason shorter than the server accepts (wildlifeHoldSchema, min 10) is told before sending. */
const TOO_SHORT = 'Write at least 10 characters, so the reason is clear to the people who read it. Nothing was saved.'

type Sheet =
  | { kind: 'note'; locale: Lang }
  | { kind: 'protectSpecies' } | { kind: 'protectBreed' }
  | { kind: 'lift'; target: 'species' | 'breed'; id: string; name: string }
  | { kind: 'addName' }

/**
 * Master Data > Protected wildlife (owner 2026-12-31: change it from admin later). The rule stays on the server
 * (WildlifeRule); this tab changes its inputs: the note a vet or hospital sees on a rescued wild animal's record in each
 * language, which species and breeds the law protects, and the other names people type for one. An admin screen, so
 * English only; the note itself is what people read, so it is written per language here.
 */
const WildlifeTab: React.FC<{ onError: (m: string) => void; onSuccess: (m: string) => void; clearMessages: () => void }> = ({ onError, onSuccess, clearMessages }) => {
  const { i18n } = useTranslation()
  const [view, setView] = useState<WildlifeAdminView | null>(null)
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [search, setSearch] = useState('')
  const [langsReady, setLangsReady] = useState(false)

  const load = useCallback(() => { apiService.adminGetWildlife().then(setView).catch(err => onError(userMessage(err, 'common.errorLoading'))) }, [onError])
  useEffect(() => { load() }, [load])
  // the built-in sentence of each language, shown when the admin has not written one
  useEffect(() => {
    let live = true
    i18n.loadLanguages(LANGS.map(l => l.code)).then(() => { if (live) setLangsReady(true) }).catch(() => {})
    return () => { live = false }
  }, [i18n])
  const builtIn = (l: Lang, key: 'title' | 'body') => (langsReady || l === 'en') ? i18n.getFixedT(l)(`animals.protectedWildlife.${key}`) : ''

  const done = (msg: string) => { forgetWildlifeNames(); onSuccess(msg); load() }

  const heldSpecies = view?.species.filter(s => s.legalHold) || []
  const heldBreeds = view?.breeds.filter(b => b.legalHold && !b.speciesHeld) || []
  const names = useMemo(() => {
    const q = search.trim().toLowerCase()
    const all = view?.otherNames || []
    return q ? all.filter(n => n.name.includes(q) || (n.reason || '').toLowerCase().includes(q)) : all
  }, [view, search])

  const noteOf = (l: Lang) => view?.note.find(n => n.locale === l)

  let fields: SheetField[] = []
  let title = ''
  let initial: Record<string, string> = {}
  let save: (v: Record<string, string>) => Promise<unknown> = async () => undefined
  if (sheet?.kind === 'note') {
    const n = noteOf(sheet.locale)
    const lang = LANGS.find(l => l.code === sheet.locale)!.name
    title = `The note in ${lang}`
    fields = [
      { key: 'title', label: 'Title', type: 'text', hint: `Built in: ${builtIn(sheet.locale, 'title')}` },
      { key: 'body', label: 'What to do', type: 'textarea', hint: 'Leave both empty to use the built-in sentence again.' },
    ]
    initial = { title: n?.title || '', body: n?.body || '' }
    save = async v => { clearMessages(); await apiService.adminSaveWildlifeNote({ locale: sheet.locale, title: v.title.trim(), body: v.body.trim() }); done('Saved. Record screens show the new words from their next load.') }
  } else if (sheet?.kind === 'protectSpecies' || sheet?.kind === 'protectBreed') {
    const isSpecies = sheet.kind === 'protectSpecies'
    title = isSpecies ? 'Protect a species' : 'Protect a breed'
    const options = isSpecies
      ? (view?.species || []).filter(s => !s.legalHold).map(s => ({ value: s.id, label: s.label }))
      : (view?.breeds || []).filter(b => !b.legalHold).map(b => ({ value: b.id, label: `${b.speciesLabel} - ${b.name}` }))
    fields = [
      { key: 'id', label: isSpecies ? 'Species' : 'Breed', type: 'select', required: true, options },
      { key: 'reason', label: 'The law that protects it', type: 'textarea', required: true, hint: 'At least 10 characters. Kept with it in the lists and the audit log; people who are refused are told it is protected by the Wild Life (Protection) Act. For example: Schedule I of the Wild Life (Protection) Act 1972 as amended in 2022.' },
    ]
    initial = { id: '', reason: '' }
    save = async v => {
      clearMessages()
      if (v.reason.trim().length < 10) throw new UserFacingError(TOO_SHORT)
      await apiService.adminSetWildlifeHold({ kind: isSpecies ? 'species' : 'breed', id: v.id, reason: v.reason.trim() })
      done(isSpecies
        ? 'Protected. The species and all its breeds are switched off, cannot be added or sold, and open listings of it were closed.'
        : 'Protected. The breed is switched off, cannot be added or sold, and open listings of it were closed.')
    }
  } else if (sheet?.kind === 'lift') {
    title = `Lift the protection on ${sheet.name}`
    fields = [{ key: 'note', label: 'Why the law no longer protects it', type: 'textarea', required: true, hint: 'At least 10 characters, kept in the audit log. It stays switched off: switch it on in its own tab once you are sure.' }]
    initial = { note: '' }
    save = async v => {
      clearMessages()
      if (v.note.trim().length < 10) throw new UserFacingError(TOO_SHORT)
      const r = await apiService.adminSetWildlifeHold({ kind: sheet.target, id: sheet.id, reason: null, note: v.note.trim() })
      done(['Protection lifted. It is still switched off; switch it on in its own tab when ready.',
        r.namesOff.length ? `Its own names are no longer refused: ${r.namesOff.join(', ')}.` : '',
        r.stillRefused.length ? `Other names that mean the same animal are still refused: ${r.stillRefused.join(', ')}. Switch them off below if the law no longer protects them.` : '',
      ].filter(Boolean).join(' '))
    }
  } else if (sheet?.kind === 'addName') {
    title = 'Add another name'
    fields = [
      { key: 'name', label: 'Name people type', type: 'text', required: true, hint: 'The whole name, in any language (for example "mor"). Matched as a whole name, never part of one.' },
      { key: 'reason', label: 'The law that protects it', type: 'textarea', required: true, hint: 'Kept with the name in this list and the audit log; people who are refused are told it is protected by the Wild Life (Protection) Act.' },
    ]
    initial = { name: '', reason: '' }
    save = async v => { clearMessages(); await apiService.adminSetWildlifeName({ name: v.name.trim(), reason: v.reason.trim(), active: true }); done('Added. The name is refused from now on.') }
  }

  const toggleName = async (n: WildlifeOtherName) => {
    clearMessages()
    try {
      await apiService.adminSetWildlifeName({ name: n.name, active: !n.active })
      done(n.active ? `"${n.name}" is no longer refused.` : `"${n.name}" is refused again.`)
    } catch (err) { onError(userMessage(err, 'common.saveFailed')) }
  }

  return (
    <div data-testid="wildlife-tab">
      <p className="fd-hint">
        India's Wild Life (Protection) Act forbids keeping, breeding or selling the animals it protects. Nobody can add one as their own
        animal or list one for sale; a vet or hospital may still record one they treat, and its record shows the note below.
      </p>

      <h3>The note on a rescued animal's record</h3>
      <p className="fd-hint">Shown to vets and hospital staff on the consultation, prescription, inpatient, queue and case screens, and to the owner on their animal's details. Each language has its own words; an empty language uses the built-in sentence.</p>
      <div className="data-table-container">
        <table className="data-table">
          <thead><tr><th>Language</th><th>Title</th><th>What to do</th><th /></tr></thead>
          <tbody>
            {LANGS.map(l => {
              const n = noteOf(l.code)
              return (
                <tr key={l.code} data-testid={`wildlife-note-${l.code}`}>
                  <td>{l.name}{!n?.title && !n?.body && <span className="fd-tag">Built in</span>}</td>
                  <td lang={l.code}>{n?.title || builtIn(l.code, 'title')}</td>
                  <td lang={l.code}>{n?.body || builtIn(l.code, 'body')}</td>
                  <td><button type="button" className="module-btn" onClick={() => { clearMessages(); setSheet({ kind: 'note', locale: l.code }) }}>Edit</button></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <h3>Protected species and breeds</h3>
      <p className="fd-hint">A protected species or breed is switched off, cannot be added or sold, and open listings of it are closed. Every breed of a protected species is protected with it.</p>
      <div className="md-toolbar">
        <button type="button" className="module-btn primary" onClick={() => { clearMessages(); setSheet({ kind: 'protectSpecies' }) }}>+ Protect a species</button>
        <button type="button" className="module-btn" onClick={() => { clearMessages(); setSheet({ kind: 'protectBreed' }) }}>+ Protect a breed</button>
      </div>
      <div className="data-table-container">
        <table className="data-table">
          <thead><tr><th>Animal</th><th>The law</th><th /></tr></thead>
          <tbody>
            {heldSpecies.length + heldBreeds.length === 0 && <tr><td colSpan={3}>Nothing is protected yet.</td></tr>}
            {heldSpecies.map(s => (
              <tr key={s.id} data-testid="wildlife-held-species">
                <td>{s.label} <span className="fd-tag">Species, with all its breeds</span></td>
                <td>{s.legalHold}</td>
                <td><button type="button" className="module-btn" onClick={() => { clearMessages(); setSheet({ kind: 'lift', target: 'species', id: s.id, name: s.label }) }}>Lift protection</button></td>
              </tr>
            ))}
            {heldBreeds.map(b => (
              <tr key={b.id} data-testid="wildlife-held-breed">
                <td>{b.speciesLabel} - {b.name} <span className="fd-tag">Breed</span></td>
                <td>{b.legalHold}</td>
                <td><button type="button" className="module-btn" onClick={() => { clearMessages(); setSheet({ kind: 'lift', target: 'breed', id: b.id, name: `${b.speciesLabel} - ${b.name}` }) }}>Lift protection</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3>Other names people type</h3>
      <p className="fd-hint">The pet-trade names, colour forms and words in each app language that mean a protected animal. A typed species or breed is refused only when it is one of these as a whole, so "Peacock cichlid" (a fish) stays allowed.</p>
      <div className="md-toolbar">
        <button type="button" className="module-btn primary" onClick={() => { clearMessages(); setSheet({ kind: 'addName' }) }}>+ Add a name</button>
        <input className="module-input" type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search names or laws" aria-label="Search names or laws" />
      </div>
      <div className="data-table-container">
        <table className="data-table">
          <thead><tr><th>Name</th><th>The law</th><th>Refused</th><th /></tr></thead>
          <tbody>
            {names.length === 0 && <tr><td colSpan={4}>{search ? 'No name matches your search.' : 'No names yet.'}</td></tr>}
            {names.map(n => (
              <tr key={n.name} data-testid="wildlife-name">
                <td>{n.name}{n.builtIn ? <span className="fd-tag">Built in</span> : <span className="fd-tag">Added</span>}</td>
                <td>{n.reason}</td>
                <td>{n.active ? 'Yes' : 'No'}</td>
                <td><button type="button" className="module-btn" onClick={() => toggleName(n)}>{n.active ? 'Stop refusing' : 'Refuse again'}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <EditFieldsSheet open={!!sheet} title={title} fields={fields} initial={initial} onSave={save} onClose={() => setSheet(null)} />
    </div>
  )
}

export default WildlifeTab
