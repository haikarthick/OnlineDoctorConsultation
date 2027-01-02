import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { BottomSheet } from '../mobile/BottomSheet'
import { DateQuick, localIsoDate } from '../mobile/DateQuick'
import { userMessage } from '../../utils/userMessage'
import { correctionError } from '../recordCorrections/correctionMessage'
import type { PassportAnimal, PassportDose } from './vaccinationPassportShared'
import { useFormErrors, FormField, required, minLength, chosen, type FormSchema } from '../../forms'
import './VaccinePlanPanel.css'

interface Protocol { id: string; name: string; disease?: string; kind?: 'vaccine' | 'deworming'; afterBite?: boolean }
interface ScheduleRow { id: string; protocolId: string; protocolName?: string; doseNumber: number; dueDate: string; status: string }
interface Props {
  animal: PassportAnimal
  /** Called after anything was saved so the passport reloads. */
  onChanged: () => void
}

/**
 * The vaccination PLAN of one animal: add a plan from the protocol list (the server then builds the dose dates) and give a due dose.
 * Giving a dose writes ONE vaccination entry and links the schedule row to it in the same action, so the passport's counts and the
 * animal's vaccination history can never disagree. A person who is not allowed to reach this animal is refused by the server in plain words.
 */
export function VaccinePlanPanel({ animal, onChanged }: Props) {
  const { t } = useTranslation()
  const [protocols, setProtocols] = useState<Protocol[]>([])
  const [choice, setChoice] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null)
  const [giving, setGiving] = useState<{ dose: PassportDose; protocolName: string } | null>(null)
  const [date, setDate] = useState(localIsoDate())
  const [batch, setBatch] = useState('')
  // The entry already saved for a dose whose link failed: a retry links it, it never writes a second vaccination.
  const savedEntry = useRef<Record<string, string>>({})
  const [waiving, setWaiving] = useState<{ protocolId: string; name: string } | null>(null)
  const [waiveReason, setWaiveReason] = useState('')
  const [waiveError, setWaiveError] = useState('')

  const [schedule, setSchedule] = useState<ScheduleRow[]>([])
  const [assignedIds, setAssignedIds] = useState<Set<string>>(new Set(animal.protocols.map(p => p.protocolId)))
  const [reload, setReload] = useState(0)
  const [bite, setBite] = useState<{ day: string; vaccinated: '' | 'yes' | 'no' } | null>(null)

  // The plan's own lists come from the plan endpoints, so they are right the moment something is saved.
  useEffect(() => {
    let live = true
    Promise.all([apiService.getAnimalVaccineSchedule(animal.animalId), apiService.getAnimalVaccineAssignments(animal.animalId)])
      .then(([s, a]) => {
        if (!live) return
        setSchedule(Array.isArray(s?.data) ? s.data : [])
        const rows: Array<{ protocolId?: string; protocol_id?: string }> = Array.isArray(a?.data) ? a.data : []
        setAssignedIds(new Set(rows.map(r => String(r.protocolId ?? r.protocol_id)).filter(Boolean)))
      })
      .catch(() => { /* the passport below still shows what is saved */ })
    return () => { live = false }
  }, [animal.animalId, reload])
  const openDoses = schedule
    .filter(r => r.status === 'pending' || r.status === 'overdue')
    .map(r => ({ dose: { scheduleId: r.id, doseNumber: r.doseNumber, dueDate: r.dueDate, administeredAt: null, status: r.status as PassportDose['status'], reminderSent: false, vaccinationRecordId: null }, protocolName: r.protocolName || '' }))
  const assigned = assignedIds
  useEffect(() => {
    let live = true
    apiService.listVaccineProtocols({ species: animal.species })
      .then(res => { if (live) setProtocols(Array.isArray(res?.data) ? res.data : []) })
      .catch(() => { if (live) setProtocols([]) })
    return () => { live = false }
  }, [animal.species])
  // An after-bite rabies plan starts on the bite date, so it is its own button below, never in the age list (VPR-135).
  const choices = protocols.filter(p => !assigned.has(p.id) && !p.afterBite)
  const hasAfterBite = protocols.some(p => p.afterBite)
  const planLabel = t('vaccinePlan.addLabel')
  const waiveLabel = t('recordCorrections.waiveReason')
  const dateLabel = t('vaccinePlan.dateGiven')
  const planForm = useFormErrors({ plan: { label: planLabel, id: `vp-plan-${animal.animalId}`, rules: [chosen(planLabel)] } } as FormSchema, { plan: choice })
  const waiveForm = useFormErrors({ reason: { label: waiveLabel, rules: [required(waiveLabel), minLength(waiveLabel, 3)] } } as FormSchema, { reason: waiveReason })
  const biteDayLabel = t('vaccinePlan.bite.day')
  const biteVaxLabel = t('vaccinePlan.bite.vaccinated')
  const biteForm = useFormErrors({
    day: { label: biteDayLabel, rules: [required(biteDayLabel)] },
    vaccinated: { label: biteVaxLabel, id: `vp-bite-vax-${animal.animalId}`, rules: [chosen(biteVaxLabel)] },
  } as FormSchema, { day: bite?.day || '', vaccinated: bite?.vaccinated || '' })
  const doseForm = useFormErrors({ date: { label: dateLabel, rules: [required(dateLabel)] } } as FormSchema, { date })

  const run = async (fn: () => Promise<unknown>, okText: string) => {
    if (busy) return
    setBusy(true); setMessage(null)
    try { await fn(); setMessage({ text: okText, ok: true }); setReload(n => n + 1); onChanged() }
    catch (e) { setMessage({ text: userMessage(e, 'vaccinePlan.saveFailed'), ok: false }) }
    finally { setBusy(false) }
  }

  const addPlan = () => planForm.validate() ? run(async () => { await apiService.assignVaccineProtocol(animal.animalId, { protocolId: choice }); setChoice('') }, t('vaccinePlan.planAdded')) : undefined

  const giveDose = () => {
    if (!giving || !doseForm.validate()) return
    const { dose, protocolName } = giving
    return run(async () => {
      let recordId = savedEntry.current[dose.scheduleId]
      if (!recordId) {
        const created = await apiService.createVaccination({ animalId: animal.animalId, vaccineName: protocolName, dateAdministered: date, batchNumber: batch.trim() || undefined })
        recordId = created?.data?.id
        if (!recordId) throw new Error('no record')
        savedEntry.current[dose.scheduleId] = recordId
      }
      await apiService.markVaccineDoseAdministered(dose.scheduleId, { vaccinationRecordId: recordId, administeredAt: date })
      setGiving(null); setBatch('')
    }, t('vaccinePlan.doseSaved'))
  }

  const startBite = () => {
    if (!bite || !biteForm.validate()) return
    const { day, vaccinated } = bite
    return run(async () => {
      const res = await apiService.startRabiesAfterBite(animal.animalId, { biteDate: day, vaccinated: vaccinated === 'yes' })
      setBite(null)
      return res
    }, t('vaccinePlan.bite.started'))
  }

  const followed = animal.protocols.filter(p => !p.waived)
  const waivePlan = async () => {
    if (!waiving || busy || !waiveForm.validate()) return
    setBusy(true); setWaiveError('')
    try {
      await apiService.waiveVaccineProtocol(animal.animalId, waiving.protocolId, waiveReason.trim())
      setWaiving(null); setWaiveReason('')
      setMessage({ text: t('recordCorrections.waived'), ok: true }); setReload(n => n + 1); onChanged()
    } catch (e) { setWaiveError(correctionError(e)) }
    finally { setBusy(false) }
  }

  return (
    <div className="vp-plan-panel">
      <h4>{t('vaccinePlan.title')}</h4>
      {message && <div className={message.ok ? 'vp-plan-ok' : 'vp-plan-error'} role={message.ok ? 'status' : 'alert'}>{message.text}</div>}

      {openDoses.length > 0 && (
        <ul className="vp-plan-doses">
          {openDoses.map(({ dose, protocolName }) => (
            <li key={dose.scheduleId}>
              <span>{protocolName} · {t('vaccinationPassport.dose')} #{dose.doseNumber}</span>
              <button type="button" className="module-btn primary" disabled={busy} onClick={() => { setGiving({ dose, protocolName }); setDate(localIsoDate()) }}>{t('vaccinePlan.giveDose')}</button>
            </li>
          ))}
        </ul>
      )}

      {followed.length > 0 && (
        <ul className="vp-plan-doses">
          {followed.map(p => (
            <li key={p.protocolId}>
              <span>{p.protocolName}</span>
              <button type="button" className="module-btn" disabled={busy} onClick={() => { setWaiveError(''); setWaiveReason(''); setWaiving({ protocolId: p.protocolId, name: p.protocolName }) }}>{t('recordCorrections.waiveButton')}</button>
            </li>
          ))}
        </ul>
      )}

      <div className="vp-plan-add">
        {choices.length === 0 ? <p className="vp-plan-muted">{t('vaccinePlan.nothingToAdd')}</p> : (
          <FormField form={planForm} name="plan" label={planLabel} required>
            {p => (
              <div className="vp-plan-row">
                <select {...p} value={choice} onChange={e => setChoice(e.target.value)}>
                  <option value="">{t('vaccinePlan.choose')}</option>
                  {(['vaccine', 'deworming'] as const).map(kind => {
                    const list = choices.filter(pr => (pr.kind || 'vaccine') === kind)
                    return list.length ? (
                      <optgroup key={kind} label={t(kind === 'deworming' ? 'vaccinationPassport.deworming' : 'vaccinationPassport.vaccines')}>
                        {list.map(pr => <option key={pr.id} value={pr.id}>{pr.name}{pr.disease ? ` (${pr.disease})` : ''}</option>)}
                      </optgroup>
                    ) : null
                  })}
                </select>
                <button type="button" className="module-btn primary" disabled={busy} onClick={addPlan}>{t('vaccinePlan.add')}</button>
              </div>
            )}
          </FormField>
        )}
      </div>

      {hasAfterBite && (
        <div className="vp-plan-bite">
          <p className="vp-plan-muted">{t('vaccinePlan.bite.hint')}</p>
          <button type="button" className="module-btn" disabled={busy} onClick={() => { setMessage(null); setBite({ day: localIsoDate(), vaccinated: '' }) }}>{t('vaccinePlan.bite.button')}</button>
        </div>
      )}

      <BottomSheet open={!!bite} title={t('vaccinePlan.bite.title', { name: animal.animalName })} onClose={() => setBite(null)}>
        {bite && (
          <div className="vp-plan-sheet">
            <p className="vp-plan-muted">{t('vaccinePlan.bite.explain')}</p>
            <FormField form={biteForm} name="day" labelClassName="ff-sr" label={biteDayLabel} required>
              {({ id, 'aria-invalid': ai, 'aria-describedby': ad }) => (
                <div id={id} tabIndex={-1} aria-invalid={ai} aria-describedby={ad}>
                  <DateQuick label={biteDayLabel} value={bite.day} onChange={day => setBite({ ...bite, day })} />
                </div>
              )}
            </FormField>
            <FormField form={biteForm} name="vaccinated" label={biteVaxLabel} required>
              {p => (
                <select {...p} value={bite.vaccinated} onChange={e => setBite({ ...bite, vaccinated: e.target.value as 'yes' | 'no' | '' })}>
                  <option value="">{t('vaccinePlan.choose')}</option>
                  <option value="yes">{t('vaccinePlan.bite.yes')}</option>
                  <option value="no">{t('vaccinePlan.bite.no')}</option>
                </select>
              )}
            </FormField>
            <p className="vp-plan-warn">{t('vaccinePlan.bite.people')}</p>
            <div className="record-sheet-actions">
              <button type="button" className="module-btn" onClick={() => setBite(null)}>{t('common.cancel')}</button>
              <button type="button" className="module-btn primary" disabled={busy} onClick={startBite}>{busy ? t('vaccinePlan.saving') : t('vaccinePlan.bite.start')}</button>
            </div>
          </div>
        )}
      </BottomSheet>

      <BottomSheet open={!!waiving} title={t('recordCorrections.waiveTitle', { plan: waiving?.name || '' })} onClose={() => setWaiving(null)}>
        <div className="vp-plan-sheet">
          <p className="vp-plan-muted">{t('recordCorrections.waiveExplain')}</p>
          {waiveError && <div className="vp-plan-error" role="alert">{waiveError}</div>}
          <FormField form={waiveForm} name="reason" label={waiveLabel} required>
            {p => <textarea {...p} value={waiveReason} onChange={e => setWaiveReason(e.target.value)} maxLength={500} placeholder={t('recordCorrections.waiveReasonPlaceholder')} />}
          </FormField>
          <div className="record-sheet-actions">
            <button type="button" className="module-btn" onClick={() => setWaiving(null)}>{t('common.cancel')}</button>
            <button type="button" className="module-btn primary" disabled={busy} onClick={waivePlan}>{busy ? t('recordCorrections.saving') : t('recordCorrections.waiveConfirm')}</button>
          </div>
        </div>
      </BottomSheet>

      <BottomSheet open={!!giving} title={t('vaccinePlan.giveTitle', { name: animal.animalName })} onClose={() => setGiving(null)}>
        {giving && (
          <div className="vp-plan-sheet">
            <p><strong>{giving.protocolName}</strong> · {t('vaccinationPassport.dose')} #{giving.dose.doseNumber}</p>
            <FormField form={doseForm} name="date" labelClassName="ff-sr" label={dateLabel} required>
              {({ id, 'aria-invalid': ai, 'aria-describedby': ad }) => (
                <div id={id} tabIndex={-1} aria-invalid={ai} aria-describedby={ad}>
                  <DateQuick label={dateLabel} value={date} onChange={setDate} />
                </div>
              )}
            </FormField>
            <label>{t('vaccinePlan.batchNumber')}
              <input value={batch} onChange={e => setBatch(e.target.value)} autoComplete="off" />
            </label>
            <div className="record-sheet-actions">
              <button type="button" className="module-btn" onClick={() => setGiving(null)}>{t('common.cancel')}</button>
              <button type="button" className="module-btn primary" disabled={busy} onClick={giveDose}>{busy ? t('vaccinePlan.saving') : t('vaccinePlan.saveDose')}</button>
            </div>
          </div>
        )}
      </BottomSheet>
    </div>
  )
}
