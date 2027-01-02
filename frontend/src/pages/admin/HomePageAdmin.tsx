import React, { useCallback, useEffect, useState } from 'react'
import apiService from '../../services/api'
import type { HomeTestimonial } from '../../services/api/modules/homePage'
import AdminOptionsCard from '../../components/systemSettings/AdminOptionsCard'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, minLength, type FormSchema } from '../../forms'
import { userMessage } from '../../utils/userMessage'
import '../../styles/modules.css'
import '../../components/systemSettings/practiceRules.css'
import './HomePageAdmin.css'

/**
 * Admin > Home page and brand (owner 2026-12-29, docs/modules/home-page-ledger.md). Admin-only, so English-only
 * (docs/modules/admin-language.md). Three parts: the company and brand record (footer, search engines, letterhead, invoices),
 * the live numbers (off by default, each shown only from its minimum) and the testimonials (shown only with the person's consent).
 */
const COUNT_OF: Record<string, string> = {
  'home.stats.minListings': 'listings', 'home.stats.minSellers': 'sellers', 'home.stats.minVets': 'vets',
  'home.stats.minCities': 'cities', 'home.stats.minFarms': 'farms',
}
const LANGS: Array<[string, string]> = [['en', 'English'], ['hi', 'Hindi'], ['kn', 'Kannada'], ['ml', 'Malayalam'], ['ta', 'Tamil'], ['te', 'Telugu']]
const EMPTY = { quote: '', personName: '', personRole: '', place: '', language: 'en', consentConfirmed: false, consentNote: '', published: false, sortOrder: '0' }
type Draft = typeof EMPTY

const HomePageAdmin: React.FC<{ onNavigate?: (path: string) => void }> = ({ onNavigate }) => {
  const [counts, setCounts] = useState<Record<string, number> | null>(null)
  const [list, setList] = useState<HomeTestimonial[] | null>(null)
  const [listError, setListError] = useState('')
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  const loadBrand = useCallback(() => apiService.getBrandSettings(), [])
  const saveBrand = useCallback((c: Record<string, string>) => apiService.saveBrandSettings(c), [])
  const loadHome = useCallback(() => apiService.getHomeOptions(), [])
  const saveHome = useCallback(async (c: Record<string, string>) => {
    const out = await apiService.saveHomeOptions(c)
    apiService.getHomeLiveCounts().then(r => setCounts(r.data)).catch(() => { /* the counts line just stays as it was */ })
    return out
  }, [])

  const reload = useCallback(() => {
    apiService.listHomeTestimonials().then(r => { setList(r.data); setListError('') }).catch(err => setListError(userMessage(err)))
  }, [])
  useEffect(() => {
    apiService.getHomeLiveCounts().then(r => setCounts(r.data)).catch(() => setCounts(null))
    reload()
  }, [reload])

  const schema: FormSchema = {
    quote: { label: 'Their words', rules: [required('Their words'), minLength('Their words', 10)] },
    personName: { label: 'Name shown', rules: [required('Name shown'), minLength('Name shown', 2)] },
  }
  const form = useFormErrors(schema, draft as unknown as Record<string, unknown>)
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => { setNote(''); setError(''); setDraft(d => ({ ...d, [k]: v })) }

  const startNew = () => { form.reset(); setDraft(EMPTY); setEditing('new'); setNote(''); setError('') }
  const startEdit = (t: HomeTestimonial) => {
    form.reset(); setNote(''); setError('')
    setDraft({ quote: t.quote, personName: t.personName, personRole: t.personRole || '', place: t.place || '', language: t.language,
      consentConfirmed: t.consentConfirmed, consentNote: t.consentNote || '', published: t.published, sortOrder: String(t.sortOrder) })
    setEditing(t.id)
  }
  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.validate()) return
    if (draft.published && !draft.consentConfirmed) {
      setError('Tick "The person agreed" before publishing, or untick Publish. A testimonial without the person\'s consent is never shown.')
      return
    }
    setBusy(true); setError('')
    const body = { ...draft, sortOrder: Math.max(0, Math.min(999, Number(draft.sortOrder) || 0)) }
    try {
      if (editing === 'new') await apiService.createHomeTestimonial(body)
      else if (editing) await apiService.updateHomeTestimonial(editing, body)
      setNote(editing === 'new' ? 'Testimonial added.' : 'Testimonial saved.')
      setEditing(null); setDraft(EMPTY); form.reset(); reload()
    } catch (err) { setError(userMessage(err)) } finally { setBusy(false) }
  }
  const remove = async (t: HomeTestimonial) => {
    if (!window.confirm(`Remove the testimonial from ${t.personName}? It disappears from the home page at once.`)) return
    setBusy(true); setError('')
    try { await apiService.deleteHomeTestimonial(t.id); setNote('Testimonial removed.'); reload() }
    catch (err) { setError(userMessage(err)) } finally { setBusy(false) }
  }

  const countLine = (key: string) => {
    const name = COUNT_OF[key]
    if (!name || !counts) return null
    return <span className="prc-help hpa-count">Today: {counts[name] ?? 0}.</span>
  }

  return (
    <div className="page-container hpa-page">
      <div className="page-header">
        <div>
          <h1>Home page and brand</h1>
          <p className="page-subtitle">What the public home page says about the company, and what it shows as proof. <a href="/" target="_blank" rel="noopener noreferrer">Open the home page</a> (signed out) to check.</p>
        </div>
      </div>

      <AdminOptionsCard
        show sectionId="brand" title="Company and brand"
        intro="One record for the company. The home page footer and the company card search engines read come from here, and saving a field also updates the same detail on the prescription and certificate letterhead and on invoices. Each change is kept in the audit log."
        savedNote="The home page shows it within a minute; the letterhead and invoices use it from the next one printed."
        load={loadBrand} save={saveBrand} onNavigate={onNavigate}
      />

      <AdminOptionsCard
        show sectionId="home" title="Live numbers, testimonials and search engines"
        intro="Off until you choose. When live numbers are on, each one is counted from the real records and appears only once it reaches the minimum you set, so the page never says 0 or a number that looks empty. Nothing here lets anyone type a number in."
        savedNote="The home page shows the change within a minute."
        load={loadHome} save={saveHome} onNavigate={onNavigate} extra={countLine}
      />

      <div className="card prc-card" id="settings-section-testimonials">
        <div className="card-header hpa-head">
          <h2>Testimonials</h2>
          {editing === null && <button type="button" className="btn btn-primary" onClick={startNew}>Add a testimonial</button>}
        </div>
        <div className="card-body">
          <p className="prc-help">Only real words from a real person, with their agreement. A testimonial appears on the home page only when it is published, the person agreed, and &ldquo;Show testimonials on the home page&rdquo; above is on. Keep proof of the agreement (a message or signed note) and write where it is kept.</p>
          {note && <p className="cd-note" role="status">{note}</p>}
          {error && editing === null && <p className="cd-note is-error" role="alert">{error}</p>}
          {listError && <p className="cd-note is-error" role="alert">{listError}</p>}
          {!list && !listError && <div className="loading-spinner" />}

          {editing !== null && (
            <form noValidate onSubmit={onSubmit} className="hpa-form">
              <h3>{editing === 'new' ? 'New testimonial' : 'Change testimonial'}</h3>
              <RequiredLegend />
              <FormErrorSummary form={form} />
              <FormField form={form} name="quote" label="Their words" required hint="As they said or wrote it, 10 to 600 characters.">
                {p => <textarea {...p} className="form-input" rows={4} maxLength={600} value={draft.quote} onChange={e => set('quote', e.target.value)} />}
              </FormField>
              <FormField form={form} name="personName" label="Name shown" required hint="As the person agreed to be named, for example Lakshmi R.">
                {p => <input {...p} className="form-input" maxLength={120} value={draft.personName} onChange={e => set('personName', e.target.value)} />}
              </FormField>
              <FormField form={form} name="personRole" label="Who they are" optional hint="For example Dairy farmer or Vet, clinic owner.">
                {p => <input {...p} className="form-input" maxLength={120} value={draft.personRole} onChange={e => set('personRole', e.target.value)} />}
              </FormField>
              <FormField form={form} name="place" label="Place" optional hint="Town or district.">
                {p => <input {...p} className="form-input" maxLength={120} value={draft.place} onChange={e => set('place', e.target.value)} />}
              </FormField>
              <FormField form={form} name="language" label="Language of their words">
                {p => <select {...p} className="form-input" value={draft.language} onChange={e => set('language', e.target.value)}>
                  {LANGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>}
              </FormField>
              <FormField form={form} name="sortOrder" label="Order" optional hint="Lower numbers show first.">
                {p => <input {...p} className="form-input prc-input" type="number" inputMode="numeric" min={0} max={999} value={draft.sortOrder} onChange={e => set('sortOrder', e.target.value)} />}
              </FormField>
              <FormField form={form} name="consentConfirmed" label="The person agreed to have these words and their name on the home page" variant="check">
                {p => <input {...p} type="checkbox" checked={draft.consentConfirmed} onChange={e => set('consentConfirmed', e.target.checked)} />}
              </FormField>
              <FormField form={form} name="consentNote" label="Where the agreement is kept" optional hint="For example: WhatsApp message of 12-01-2027, saved in the company drive.">
                {p => <input {...p} className="form-input" maxLength={500} value={draft.consentNote} onChange={e => set('consentNote', e.target.value)} />}
              </FormField>
              <FormField form={form} name="published" label="Publish on the home page" variant="check">
                {p => <input {...p} type="checkbox" checked={draft.published} onChange={e => set('published', e.target.checked)} />}
              </FormField>
              {error && <p className="cd-note is-error" role="alert">{error}</p>}
              <div className="prc-foot">
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => { setEditing(null); setError(''); form.reset() }}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving...' : 'Save testimonial'}</button>
              </div>
            </form>
          )}

          {list && list.length === 0 && editing === null && (
            <p className="prc-help">No testimonials yet, so the section is hidden on the home page. Add one once a real customer agrees.</p>
          )}
          {list && list.length > 0 && (
            <ul className="hpa-list">
              {list.map(t => (
                <li key={t.id} className="hpa-item">
                  <blockquote lang={t.language}>“{t.quote}”</blockquote>
                  <div className="hpa-meta">
                    <strong>{t.personName}</strong>{t.personRole ? `, ${t.personRole}` : ''}{t.place ? `, ${t.place}` : ''}
                  </div>
                  <div className="hpa-state">
                    <span className={`badge ${t.published && t.consentConfirmed ? 'badge-success' : 'badge-secondary'}`}>
                      {t.published && t.consentConfirmed ? 'Published' : t.consentConfirmed ? 'Not published' : 'Waiting for consent'}
                    </span>
                    <button type="button" className="btn btn-sm btn-outline" disabled={busy} onClick={() => startEdit(t)}>Change</button>
                    <button type="button" className="btn btn-sm btn-outline" disabled={busy} onClick={() => remove(t)}>Remove</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}

export default HomePageAdmin
