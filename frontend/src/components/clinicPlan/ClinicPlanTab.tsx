import React, { useCallback, useEffect, useState } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { useSettings } from '../../context/SettingsContext'
import '../clinicDesk/clinicDesk.css'
import '../clinicVisits/clinicVisits.css'
import './clinicPlan.css'

interface Plan { id: string; key?: string; name: string; seats: number | null; monthly: number | null; annually: number | null; whatsapp: number | null; trialDays: number }
interface View {
  plan: Plan; seats: number | null; seatsUsed: number; invitesWaiting: number; whatsappUsed: number
  status: 'free' | 'trial' | 'active' | 'ended'; endsAt: string | null; trialAvailable: boolean
  requested: { planId: string; cycle: 'monthly' | 'annually' } | null; plans: Plan[]
}
type Cycle = 'monthly' | 'annually'

/** The clinic's plan (VPR-109..112): what they have, what is used, and one button per plan they could move to. */
const ClinicPlanTab: React.FC<{ hospitalId: string }> = ({ hospitalId }) => {
  const { t } = useTranslation()
  const { formatCurrency, formatDate } = useSettings()
  const [view, setView] = useState<View | null>(null)
  const [cycle, setCycle] = useState<Cycle>('monthly')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try { const d: View = (await apiService.getClinicPlan(hospitalId)).data; setView(d); if (d.requested) setCycle(d.requested.cycle); setError('') }
    catch (err) { setError(userMessage(err, 'clinicPlan.loadFailed')) }
  }, [hospitalId])
  useEffect(() => { load() }, [load])

  const act = async (planId: string, work: () => Promise<{ data: View }>) => {
    setBusy(planId); setError('')
    try { setView((await work()).data) } catch (err) { setError(userMessage(err, 'clinicPlan.failed')) } finally { setBusy('') }
  }
  // the names we ship are translated; a plan the admin made keeps the name they typed
  const nameOf = (p: Plan) => (p.key ? t(`clinicPlan.names.${p.key}`, { defaultValue: p.name }) : p.name)
  const amount = (used: number, limit: number | null) => (limit === null ? t('clinicPlan.noLimit', { used }) : t('clinicPlan.ofLimit', { used, limit }))
  const price = (p: Plan) => {
    const v = cycle === 'monthly' ? p.monthly : p.annually
    return v === null ? t('clinicPlan.priceAsk') : t(cycle === 'monthly' ? 'clinicPlan.perMonth' : 'clinicPlan.perYear', { price: formatCurrency(v) })
  }
  if (!view) return error ? <p className="cd-note is-error" role="alert">{error}</p> : <div className="loading-spinner" />
  return (
    <div>
      {error && <p className="cd-note is-error" role="alert">{error}</p>}
      <section className="cd-panel">
        <h3>{t('clinicPlan.yourPlan')}: {nameOf(view.plan)}</h3>
        <p className="cd-help">{t(`clinicPlan.status.${view.status}`, { date: view.endsAt ? formatDate(view.endsAt) : '' })}</p>
        <dl className="cv-sums">
          <div className="cv-sum"><dt>{t('clinicPlan.people')}</dt><dd>{amount(view.seatsUsed, view.seats)}</dd></div>
          <div className="cv-sum"><dt>{t('clinicPlan.whatsapp')}</dt><dd>{amount(view.whatsappUsed, view.plan.whatsapp)}</dd></div>
        </dl>
        {view.invitesWaiting > 0 && <p className="cd-help">{t('clinicPlan.waiting', { count: view.invitesWaiting })}</p>}
      </section>
      <section>
        <h3>{t('clinicPlan.choose')}</h3>
        <div className="cv-chips" role="group" aria-label={t('clinicPlan.choose')}>
          {(['monthly', 'annually'] as Cycle[]).map(c => <button key={c} type="button" aria-pressed={cycle === c} className={`cv-chip${cycle === c ? ' is-on' : ''}`} onClick={() => setCycle(c)}>{t(`clinicPlan.${c}`)}</button>)}
        </div>
        <div className="cpl-grid">
          {view.plans.map(p => {
            const mine = p.id === view.plan.id
            const asked = view.requested?.planId === p.id && view.requested.cycle === cycle
            return (
              <article key={p.id} className={`cpl-card${mine ? ' is-current' : ''}`}>
                <h4 className="cpl-name">{nameOf(p)}</h4>
                <span className="cpl-price">{price(p)}</span>
                <ul className="cpl-points">
                  <li>{p.seats === null ? t('clinicPlan.seatsAny') : t('clinicPlan.seats', { count: p.seats })}</li>
                  {!!p.whatsapp && <li>{t('clinicPlan.reminders', { count: p.whatsapp })}</li>}
                  <li>{t('clinicPlan.everything')}</li>
                </ul>
                <div className="cpl-foot">
                  {mine && <strong>{t('clinicPlan.current')}</strong>}
                  {!mine && p.key !== 'free' && view.trialAvailable && p.trialDays > 0 && (
                    <button type="button" className="btn-primary" disabled={!!busy} onClick={() => act(p.id, () => apiService.startClinicTrial(hospitalId, p.id))} {...viewOnlyLock()}>{t('clinicPlan.startTrial', { days: p.trialDays })}</button>
                  )}
                  {p.key !== 'free' && !(mine && view.status === 'active') && (asked
                    ? <p className="cd-help" role="status">{t('clinicPlan.asked')}</p>
                    : <button type="button" className="btn-secondary" disabled={!!busy} onClick={() => act(p.id, () => apiService.askForClinicPlan(hospitalId, p.id, cycle))} {...viewOnlyLock()}>{t('clinicPlan.ask')}</button>)}
                </div>
              </article>
            )
          })}
        </div>
        <p className="cd-help">{t('clinicPlan.gst')} {t('clinicPlan.note')}</p>
      </section>
    </div>
  )
}

export default ClinicPlanTab
