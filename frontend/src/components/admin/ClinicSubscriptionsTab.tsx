import React, { useCallback, useEffect, useState } from 'react'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { useSettings } from '../../context/SettingsContext'
import { BottomSheet } from '../mobile/BottomSheet'
import ClinicSalesPanel from './ClinicSalesPanel'
import { downloadCsv } from '../../utils/downloadCsv'
import '../clinicDesk/clinicDesk.css'
import '../clinicVisits/clinicVisits.css'

interface Plan { id: string; name: string; planKey?: string | null; priceMonthly?: number; priceAnnually?: number }
interface Clinic {
  id: string; name: string; city?: string; type?: string; owner: string; registration?: string; council?: string; verification?: string; verified?: boolean; documents: number
  planId?: string; plan?: string; status: string; cycle?: string; endsAt?: string; seatLimit?: number; notes?: string
  requestedPlan?: string; requestedPlanId?: string; requestedCycle?: string; requestedAt?: string; seatsUsed: number; whatsappUsed: number; paid: number; credit?: number
}
const SHOWN = 30
const FILTERS = [['all', 'All'], ['asked', 'Asked for a plan'], ['trial', 'On trial'], ['active', 'Paying'], ['ending', 'Ending in 14 days'], ['ended', 'Ended'], ['free', 'Free']] as const
const STATUS: Record<string, string> = { free: 'Free', trial: 'Trial', active: 'Paying', ended: 'Ended (on Free)' }
const endsSoon = (c: Clinic) => ['trial', 'active'].includes(c.status) && !!c.endsAt && new Date(c.endsAt).getTime() - Date.now() < 14 * 86400000
const fits = (c: Clinic, f: string) => (f === 'all' ? true : f === 'asked' ? !!c.requestedPlanId : f === 'ending' ? endsSoon(c) : c.status === f)

/** Admin: every clinic outside a hospital network, its plan, what it paid, and the two things an admin does - write down a payment, or change the plan. */
const ClinicSubscriptionsTab: React.FC<{ plans: Plan[] }> = ({ plans }) => {
  const { formatCurrency, formatDate } = useSettings()
  const [data, setData] = useState<{ clinics: Clinic[]; revenue: { allTime: number; month: number } } | null>(null)
  const [filter, setFilter] = useState<string>('all')
  const [q, setQ] = useState('')
  const [all, setAll] = useState(false)
  const [error, setError] = useState('')
  const [open, setOpen] = useState<{ kind: 'pay' | 'set'; clinic: Clinic } | null>(null)
  const [f, setF] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState('')
  const paid = plans.filter(p => p.planKey !== 'free')

  const load = useCallback(async () => {
    try { setData((await apiService.adminListClinicPlans()).data); setError('') } catch (err) { setError(userMessage(err)) }
  }, [])
  useEffect(() => { load() }, [load])

  const priceOf = (planId: string, cycle: string) => { const p = plans.find(x => x.id === planId); const v = cycle === 'annually' ? p?.priceAnnually : p?.priceMonthly; return v === undefined || v === null ? '' : String(v) }
  const openPay = (c: Clinic) => {
    const planId = c.requestedPlanId || c.planId || paid[0]?.id || ''; const cycle = c.requestedCycle || (c.cycle === 'annually' ? 'annually' : 'monthly')
    setF({ planId, cycle, amount: priceOf(planId, cycle), mode: 'upi', reference: '', useCredit: '' }); setFormError(''); setOpen({ kind: 'pay', clinic: c })
  }
  const openSet = (c: Clinic) => {
    setF({ planId: c.planId || paid[0]?.id || '', status: c.status === 'trial' || c.status === 'active' ? c.status : 'free', billingCycle: c.cycle || 'none', endsAt: c.endsAt ? String(c.endsAt).slice(0, 10) : '', seatLimit: c.seatLimit ? String(c.seatLimit) : '', adminNotes: c.notes || '' })
    setFormError(''); setOpen({ kind: 'set', clinic: c })
  }
  const put = (k: string, v: string) => setF(p => { const next = { ...p, [k]: v }; return open?.kind === 'pay' && (k === 'planId' || k === 'cycle') ? { ...next, amount: priceOf(next.planId, next.cycle) } : next })
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!open) return
    if (open.kind === 'pay' && (!f.planId || f.amount === '' || Number(f.amount) < 0)) { setFormError('Choose the plan and type the amount received.'); return }
    setBusy(true); setFormError('')
    try {
      if (open.kind === 'pay') await apiService.adminAddClinicPlanPayment(open.clinic.id, { planId: f.planId, cycle: f.cycle, amount: Number(f.amount), mode: f.mode, reference: f.reference || null, useCredit: f.useCredit === 'yes' })
      else await apiService.adminSetClinicPlan(open.clinic.id, { planId: f.status === 'free' ? null : f.planId || null, status: f.status, billingCycle: f.billingCycle, endsAt: f.endsAt || null, seatLimit: f.seatLimit ? Number(f.seatLimit) : null, adminNotes: f.adminNotes || null })
      setOpen(null); await load()
    } catch (err) { setFormError(userMessage(err)) } finally { setBusy(false) }
  }
  if (!data) return error ? <p className="cd-note is-error" role="alert">{error}</p> : <div className="loading-spinner" />
  const words = q.trim().toLowerCase()
  const rows = data.clinics.filter(c => fits(c, filter) && (!words || `${c.name} ${c.owner} ${c.city || ''} ${c.registration || ''}`.toLowerCase().includes(words)))
  const download = () => downloadCsv('clinic-plans.csv', ['Clinic', 'City', 'Owner', 'Registration', 'Council', 'Plan', 'Status', 'Ends', 'People', 'WhatsApp this month', 'Paid in all'],
    rows.map(c => [c.name, c.city, c.owner, c.registration, c.council, c.plan || 'Free', STATUS[c.status], c.endsAt ? formatDate(c.endsAt) : '', c.seatsUsed, c.whatsappUsed, c.paid]))
  const field = (id: string, label: string, control: React.ReactNode) => <div className="record-sheet-field"><label htmlFor={`cs-${id}`}>{label}</label>{control}</div>
  const pick = (k: string, options: Array<[string, string]>) => <select id={`cs-${k}`} value={f[k] || ''} onChange={e => put(k, e.target.value)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
  const type = (k: string, more: React.InputHTMLAttributes<HTMLInputElement> = {}) => <input id={`cs-${k}`} value={f[k] || ''} onChange={e => put(k, e.target.value)} {...more} />
  return (
    <div>
      <ClinicSalesPanel />
      {error && <p className="cd-note is-error" role="alert">{error}</p>}
      <dl className="cv-sums">
        <div className="cv-sum"><dt>Clinics</dt><dd>{data.clinics.length}</dd></div>
        <div className="cv-sum"><dt>Paying</dt><dd>{data.clinics.filter(c => c.status === 'active').length}</dd></div>
        <div className="cv-sum"><dt>On trial</dt><dd>{data.clinics.filter(c => c.status === 'trial').length}</dd></div>
        <div className="cv-sum"><dt>Received this month</dt><dd>{formatCurrency(data.revenue.month)}</dd></div>
        <div className="cv-sum"><dt>Received in all</dt><dd>{formatCurrency(data.revenue.allTime)}</dd></div>
      </dl>
      <p className="cd-help">These are plan payments only. What families pay at a clinic is the clinic&apos;s own record and is never counted here.</p>
      <div className="cv-bar">
        <input type="search" className="form-input" aria-label="Find a clinic" placeholder="Clinic, owner, city or registration" value={q} onChange={e => { setQ(e.target.value); setAll(false) }} />
        <span className="cv-grow" />
        {rows.length > 0 && <button type="button" className="cd-action" onClick={download}>Download</button>}
      </div>
      <div className="cv-chips" role="group" aria-label="Show">
        {FILTERS.map(([k, l]) => <button key={k} type="button" aria-pressed={filter === k} className={`cv-chip${filter === k ? ' is-on' : ''}`} onClick={() => { setFilter(k); setAll(false) }}>{l} ({data.clinics.filter(c => fits(c, k)).length})</button>)}
      </div>
      <section className="cd-panel">
        {rows.length === 0 ? <p className="cd-note">No clinic matches.</p> : (
          <ul className="cd-list">
            {(all ? rows : rows.slice(0, SHOWN)).map(c => (
              <li key={c.id} className="cd-row">
                <div className="cd-who">
                  <strong>{c.name}</strong> · {STATUS[c.status] || c.status}{c.plan && c.status !== 'free' ? `, ${c.plan}` : ''}{c.endsAt && c.status !== 'free' ? ` until ${formatDate(c.endsAt)}` : ''}
                  <span className="cd-line">{[c.owner, c.city, c.registration && `Reg. ${c.registration}`, c.council, c.verified ? 'Verified' : 'Not verified', `${c.documents} document(s)`].filter(Boolean).join(' · ')}</span>
                  <span className="cd-line">{c.seatsUsed} people · {c.whatsappUsed} WhatsApp this month · paid {formatCurrency(c.paid)}{c.credit ? ` · credit ${formatCurrency(c.credit)}` : ''}</span>
                  {c.requestedPlan && <span className="cd-line"><strong>Asked for {c.requestedPlan}, {c.requestedCycle === 'annually' ? 'yearly' : 'monthly'}{c.requestedAt ? `, on ${formatDate(c.requestedAt)}` : ''}</strong></span>}
                  {c.notes && <span className="cd-line">Note: {c.notes}</span>}
                </div>
                <button type="button" className="cd-action" onClick={() => openPay(c)}>Payment received</button>
                <button type="button" className="cd-action" onClick={() => openSet(c)}>Change plan</button>
              </li>
            ))}
          </ul>
        )}
        {!all && rows.length > SHOWN && <button type="button" className="cd-more" onClick={() => setAll(true)}>Show all {rows.length}</button>}
      </section>
      <BottomSheet open={!!open} title={open ? `${open.kind === 'pay' ? 'Payment received' : 'Change plan'}: ${open.clinic.name}` : ''} onClose={() => { if (!busy) setOpen(null) }}>
        <form className="record-sheet" onSubmit={save} noValidate>
          {open?.kind === 'pay' ? <>
            {field('planId', 'Plan', pick('planId', paid.map(p => [p.id, p.name])))}
            {field('cycle', 'Paid for', pick('cycle', [['monthly', 'One month'], ['annually', 'One year']]))}
            {field('amount', 'Amount received', type('amount', { type: 'number', inputMode: 'decimal', min: 0, step: 'any' }))}
            {field('mode', 'How it was paid', pick('mode', [['upi', 'UPI'], ['bank', 'Bank transfer'], ['card', 'Card'], ['cash', 'Cash'], ['other', 'Other']]))}
            {field('reference', 'Reference (optional)', type('reference', { maxLength: 120 }))}
            {!!open?.clinic.credit && field('useCredit', `Use the clinic's credit (${formatCurrency(open.clinic.credit)}, up to the plan price)`, pick('useCredit', [['', 'No'], ['yes', 'Yes, take it off the price']]))}
            <p className="cd-help">The plan starts now. If the same plan is still running, the new period is added to its end date. The clinic is told.</p>
          </> : <>
            {field('status', 'Status', pick('status', [['free', 'Free plan'], ['trial', 'Trial'], ['active', 'Paying']]))}
            {f.status !== 'free' && <>
              {field('planId', 'Plan', pick('planId', paid.map(p => [p.id, p.name])))}
              {field('endsAt', 'Runs until (empty = no end)', type('endsAt', { type: 'date' }))}
              {field('seatLimit', 'People allowed (empty = as in the plan)', type('seatLimit', { type: 'number', inputMode: 'numeric', min: 1 }))}
            </>}
            {field('adminNotes', 'Note (only admins see it)', type('adminNotes', { maxLength: 2000 }))}
          </>}
          {formError && <div className="record-sheet-error" role="alert">{formError}</div>}
          <div className="record-sheet-buttons">
            <button type="button" className="btn-secondary" onClick={() => setOpen(null)} disabled={busy}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving...' : 'Save'}</button>
          </div>
        </form>
      </BottomSheet>
    </div>
  )
}

export default ClinicSubscriptionsTab
