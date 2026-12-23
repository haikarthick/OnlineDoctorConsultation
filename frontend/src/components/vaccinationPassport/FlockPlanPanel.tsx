import { useState } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { BottomSheet } from '../mobile/BottomSheet'
import { DateQuick, localIsoDate } from '../mobile/DateQuick'
import { userMessage } from '../../utils/userMessage'
import { useFormErrors, FormField, required, positiveNumber, type FormSchema } from '../../forms'
import { useSettings } from '../../context/SettingsContext'
import type { FlockPlanDose } from './vaccinationPassportShared'
import './VaccinePlanPanel.css'

interface Props {
  groupId: string
  plan: { basis: 'cycle' | 'noCycle'; doses: FlockPlanDose[] } | undefined
  /** Birds placed in this batch: the head count a dose is given to by default. */
  headCount?: number | null
  /** Farm team and vets record doses; the server still decides who may write for this group. */
  canRecord: boolean
  onRecorded: () => void
}

/**
 * VPR-135: a flock's (batch's) vaccination plan, dated from the day the batch was placed. Each dose is one record for the
 * whole batch - never one per bird - and is linked to its plan, so the plan shows it done. Done doses fold away.
 */
export function FlockPlanPanel({ groupId, plan, headCount, canRecord, onRecorded }: Props) {
  const { t } = useTranslation()
  const { formatDate } = useSettings()
  const [giving, setGiving] = useState<FlockPlanDose | null>(null)
  const [date, setDate] = useState(localIsoDate())
  const [birds, setBirds] = useState('')
  const [batch, setBatch] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [showDone, setShowDone] = useState(false)
  const dateLabel = t('vaccinePlan.dateGiven')
  const birdsLabel = t('vaccinePlan.flock.birds')
  const form = useFormErrors({
    date: { label: dateLabel, rules: [required(dateLabel)] },
    birds: { label: birdsLabel, rules: [required(birdsLabel), positiveNumber(birdsLabel)] },
  } as FormSchema, { date, birds })

  if (!plan) return null
  if (plan.basis === 'noCycle') {
    return <div className="vp-plan-panel"><h4>{t('vaccinePlan.flock.title')}</h4><p className="vp-plan-muted">{t('vaccinePlan.flock.noCycle')}</p></div>
  }
  const open = plan.doses.filter(d => d.status !== 'done')
  const done = plan.doses.filter(d => d.status === 'done')

  const save = async () => {
    if (!giving || busy || !form.validate()) return
    setBusy(true); setError('')
    try {
      await apiService.createVaccination({
        groupId, protocolId: giving.protocolId, vaccineName: giving.name, dateAdministered: date,
        headCountTreated: Number(birds), batchNumber: batch.trim() || undefined,
      } as any)
      setGiving(null); setBatch(''); setNote(t('vaccinePlan.doseSaved')); onRecorded()
    } catch (err) { setError(userMessage(err, 'vaccinePlan.saveFailed')) }
    finally { setBusy(false) }
  }

  return (
    <div className="vp-plan-panel">
      <h4>{t('vaccinePlan.flock.title')}</h4>
      <p className="vp-plan-muted">{t('vaccinePlan.flock.explain')}</p>
      {note && <div className="vp-plan-ok" role="status">{note}</div>}
      {open.length === 0 ? <p className="vp-plan-muted">{t('vaccinePlan.flock.allDone')}</p> : (
        <ul className="vp-plan-doses">
          {open.map(d => (
            <li key={`${d.protocolId}-${d.doseNumber}`}>
              <span>
                <strong>{d.name}</strong>{d.doseNumber > 1 ? ` · ${t('vaccinationPassport.dose')} #${d.doseNumber}` : ''}
                <br /><span className={d.status === 'overdue' ? 'vp-plan-late' : 'vp-plan-muted'}>{t(`vaccinePlan.flock.${d.status}`, { date: formatDate(d.dueDate) })}</span>
              </span>
              {canRecord && d.status !== 'upcoming' && (
                <button type="button" className="module-btn primary" disabled={busy}
                  onClick={() => { setError(''); setNote(''); setDate(localIsoDate()); setBirds(headCount ? String(headCount) : ''); setGiving(d) }}>
                  {t('vaccinePlan.giveDose')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {done.length > 0 && (
        <>
          <button type="button" className="vp-plan-link" aria-expanded={showDone} onClick={() => setShowDone(v => !v)}>
            {t('vaccinePlan.flock.doneCount', { count: done.length })}
          </button>
          {showDone && (
            <ul className="vp-plan-doses">
              {done.map(d => <li key={`${d.protocolId}-${d.doseNumber}`}><span>✓ {d.name} · {formatDate(d.givenOn || d.dueDate)}</span></li>)}
            </ul>
          )}
        </>
      )}

      <BottomSheet open={!!giving} title={giving?.name || ''} onClose={busy ? () => {} : () => setGiving(null)}>
        {giving && (
          <div className="vp-plan-sheet">
            <p className="vp-plan-muted">{t('vaccinePlan.flock.oneRecord')}</p>
            {error && <div className="vp-plan-error" role="alert">{error}</div>}
            <FormField form={form} name="date" labelClassName="ff-sr" label={dateLabel} required>
              {({ id, 'aria-invalid': ai, 'aria-describedby': ad }) => (
                <div id={id} tabIndex={-1} aria-invalid={ai} aria-describedby={ad}>
                  <DateQuick label={dateLabel} value={date} onChange={setDate} />
                </div>
              )}
            </FormField>
            <FormField form={form} name="birds" label={birdsLabel} required>
              {p => <input {...p} inputMode="numeric" value={birds} onChange={e => setBirds(e.target.value.replace(/[^\d]/g, ''))} />}
            </FormField>
            <label>{t('vaccinePlan.batchNumber')}
              <input value={batch} onChange={e => setBatch(e.target.value)} autoComplete="off" />
            </label>
            <div className="record-sheet-actions">
              <button type="button" className="module-btn" onClick={() => setGiving(null)} disabled={busy}>{t('common.cancel')}</button>
              <button type="button" className="module-btn primary" disabled={busy} onClick={save} {...viewOnlyLock()}>{busy ? t('vaccinePlan.saving') : t('vaccinePlan.saveDose')}</button>
            </div>
          </div>
        )}
      </BottomSheet>
    </div>
  )
}
