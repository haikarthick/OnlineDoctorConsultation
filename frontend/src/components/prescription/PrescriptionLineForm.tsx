import React, { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChipSelect } from '../mobile/ChipSelect'
import { isUnusualCourse, type PrescriptionLine } from '../../utils/withdrawal'
import { classifyMedicine, useAntimicrobials } from '../../utils/antimicrobial'
import type { WeightFact } from '../../utils/weightDose'
import WeightDoseHelper from './WeightDoseHelper'

export interface RecentLine {
  name: string; kind: string; dosage: string; frequency: string
  treatmentDays: number | null; withdrawalMilkDays: number | null; withdrawalMeatDays: number | null
  notForMilkOrEggs?: boolean
}

interface Props {
  /** A food-producing animal or herd: the label's treatment days and milk / egg and meat withdrawal days are required. */
  foodProducing: boolean
  /** HP-045: the animal or herd gives milk or eggs (master data), so "not for milking or laying animals" may be chosen. */
  givesMilkOrEggs?: boolean
  /** The vet's OWN recent medicines (their data, never a list from the platform). */
  recent: RecentLine[]
  /** A line to start from, e.g. one from the consultation link. */
  start?: Partial<PrescriptionLine> | null
  onAdd: (line: PrescriptionLine) => void
  /** The animal's latest weight, for working out a dose by weight (VPR-074); absent for a herd or an animal never weighed. */
  weight?: WeightFact | null
}

const KINDS = ['medicine', 'medicated_feed', 'diet', 'supplement'] as const
const empty = (): PrescriptionLine => ({ name: '', dosage: '', frequency: '', duration: '', instructions: '', kind: 'medicine' })
const num = (v: string): number | undefined => (v.trim() === '' || !/^\d+$/.test(v.trim()) ? undefined : Number(v.trim()))

/**
 * One medicine, diet, supplement or medicated-feed line on a prescription. The platform lists no medicine and suggests no
 * dose: the vet types the product and, for a food-producing animal, the label's treatment days and withdrawal days (or
 * "none"). Their own recent medicines fill the form in one tap, label days included.
 */
export const PrescriptionLineForm: React.FC<Props> = ({ foodProducing, givesMilkOrEggs = false, recent, start, onAdd, weight }) => {
  const { t } = useTranslation()
  const [line, setLine] = useState<PrescriptionLine>(() => ({ ...empty(), ...(start || {}) }))
  const [days, setDays] = useState(start?.treatmentDays ? String(start.treatmentDays) : '')
  const [milk, setMilk] = useState(start?.withdrawalMilkDays !== undefined ? String(start.withdrawalMilkDays) : '')
  const [meat, setMeat] = useState(start?.withdrawalMeatDays !== undefined ? String(start.withdrawalMeatDays) : '')
  const [none, setNone] = useState(!!start?.withdrawalNone)
  const [notForMilk, setNotForMilk] = useState(!!start?.notForMilkOrEggs)
  const [error, setError] = useState('')
  // WDR-008: numbers higher than any usual label are asked about once before they are accepted
  const [unusualOk, setUnusualOk] = useState(false)

  const kind = line.kind || 'medicine'
  const needsLabel = foodProducing && (kind === 'medicine' || kind === 'medicated_feed')
  const markedNotForMilk = notForMilk && givesMilkOrEggs && needsLabel
  const names = useMemo(() => recent.map(r => r.name), [recent])
  const antibiotic = classifyMedicine(line.name, useAntimicrobials())

  const fillFrom = (r: RecentLine) => {
    setLine(l => ({ ...l, name: r.name, kind: (r.kind as PrescriptionLine['kind']) || 'medicine', dosage: r.dosage, frequency: r.frequency }))
    setDays(r.treatmentDays ? String(r.treatmentDays) : '')
    const sawLabel = r.withdrawalMilkDays !== null && r.withdrawalMeatDays !== null
    setMilk(r.withdrawalMilkDays !== null ? String(r.withdrawalMilkDays) : '')
    setMeat(r.withdrawalMeatDays !== null ? String(r.withdrawalMeatDays) : '')
    setNotForMilk(r.notForMilkOrEggs === true)
    setNone(r.notForMilkOrEggs !== true && sawLabel && r.withdrawalMilkDays === 0 && r.withdrawalMeatDays === 0)
    setError('')
  }

  // Typing a name the vet used before fills the rest.
  const onName = (value: string) => {
    setLine(l => ({ ...l, name: value }))
    const hit = recent.find(r => r.name.toLowerCase() === value.trim().toLowerCase())
    if (hit && !line.dosage && !line.frequency) fillFrom(hit)
  }

  const add = () => {
    if (!line.name.trim() || !line.dosage.trim() || !line.frequency.trim()) { setError(t('prescriptionWriter.errorNameDosageFrequency')); return }
    const out: PrescriptionLine = { ...line, name: line.name.trim() }
    const d = num(days)
    if (d) { out.treatmentDays = d; out.duration = out.duration || t('withdrawal.daysText', { count: d }) }
    if (needsLabel) {
      if (!d) { setError(t('withdrawal.errorDays')); return }
      if (none) { out.withdrawalNone = true; out.withdrawalMilkDays = 0; out.withdrawalMeatDays = 0 }
      else if (markedNotForMilk) {
        // HP-045: no milk / egg days on such a label - held until cleared; the meat days are still the label's.
        const e = num(meat)
        if (e === undefined) { setError(t('withdrawal.errorWithdrawal')); return }
        // Domain review 2026-12-30: such a label often gives no meat day either - 0 is asked about once.
        if (e === 0 && !unusualOk) { setError(t('withdrawal.confirmZeroMeat')); setUnusualOk(true); return }
        out.notForMilkOrEggs = true; out.withdrawalMeatDays = e; delete out.withdrawalMilkDays
      } else {
        const m = num(milk); const e = num(meat)
        if (m === undefined || e === undefined) { setError(t('withdrawal.errorWithdrawal')); return }
        out.withdrawalMilkDays = m; out.withdrawalMeatDays = e
      }
    }
    const odd = isUnusualCourse(out)
    if (odd && !unusualOk) {
      setError(t('withdrawal.confirmUnusual', { days: out.treatmentDays ?? 0, milk: out.withdrawalMilkDays ?? 0, meat: out.withdrawalMeatDays ?? 0 }))
      setUnusualOk(true)
      return
    }
    onAdd(out)
    setLine(empty()); setDays(''); setMilk(''); setMeat(''); setNone(false); setNotForMilk(false); setError(''); setUnusualOk(false)
  }

  return (
    <div className="wd-line-form">
      {recent.length > 0 && (
        <div className="wd-recent">
          <p className="wd-hint">{t('withdrawal.recentTitle')}</p>
          <div className="wd-chips">
            {recent.slice(0, 8).map(r => (
              <button key={r.name} type="button" className="btn btn-outline btn-sm" onClick={() => fillFrom(r)}>+ {r.name}</button>
            ))}
          </div>
        </div>
      )}
      <ChipSelect label={t('withdrawal.kindLabel')} value={kind} onChange={v => setLine(l => ({ ...l, kind: v as PrescriptionLine['kind'] }))}
        options={KINDS.map(k => ({ value: k, label: t(`withdrawal.kind.${k}`) }))} />
      <div className="form-group">
        <input className="form-input" list="wd-recent-names" placeholder={t('prescriptionWriter.medicationName')} value={line.name} onChange={e => onName(e.target.value)} />
        <datalist id="wd-recent-names">{names.map(n => <option key={n} value={n} />)}</datalist>
      </div>
      <div className="wd-two">
        <input className="form-input" placeholder={t('prescriptionWriter.dosage')} value={line.dosage} onChange={e => setLine(l => ({ ...l, dosage: e.target.value }))} />
        <input className="form-input" placeholder={t('prescriptionWriter.frequency')} value={line.frequency} onChange={e => setLine(l => ({ ...l, frequency: e.target.value }))} />
      </div>
      {kind === 'medicine' && <WeightDoseHelper weight={weight || null} onUse={d => setLine(l => ({ ...l, dosage: d }))} />}
      <div className="wd-two">
        <label className="wd-field">
          <span>{t('withdrawal.treatmentDays')}</span>
          <input className="form-input" inputMode="numeric" value={days} onChange={e => { setDays(e.target.value.replace(/\D/g, '').slice(0, 3)); setUnusualOk(false) }} />
        </label>
        <input className="form-input" placeholder={t('prescriptionWriter.instructions')} value={line.instructions || ''} onChange={e => setLine(l => ({ ...l, instructions: e.target.value }))} />
      </div>
      {antibiotic && (
        <p className={antibiotic.highestPriority && foodProducing ? 'wd-error' : 'wd-hint'} role="note">
          {t(antibiotic.highestPriority && foodProducing ? 'prescriptionWriter.antibioticHighFood' : antibiotic.highestPriority ? 'prescriptionWriter.antibioticHigh' : 'prescriptionWriter.antibioticClass', { name: antibiotic.name, drugClass: antibiotic.drugClass })}
        </p>
      )}
      {needsLabel && (
        <fieldset className="wd-label-box">
          <legend>{t('withdrawal.fromLabel')}</legend>
          <p className="wd-hint">{t('withdrawal.labelHint')}</p>
          <div className="wd-two">
            <label className="wd-field">
              <span>{t('withdrawal.milkDays')}</span>
              <input className="form-input" inputMode="numeric" disabled={none || markedNotForMilk} value={none ? '0' : markedNotForMilk ? '' : milk} onChange={e => { setMilk(e.target.value.replace(/\D/g, '').slice(0, 3)); setUnusualOk(false) }} />
            </label>
            <label className="wd-field">
              <span>{t('withdrawal.meatDays')}</span>
              <input className="form-input" inputMode="numeric" disabled={none} value={none ? '0' : meat} onChange={e => { setMeat(e.target.value.replace(/\D/g, '').slice(0, 3)); setUnusualOk(false) }} />
            </label>
          </div>
          <label className="wd-none">
            <input type="checkbox" checked={none} onChange={e => { setNone(e.target.checked); if (e.target.checked) setNotForMilk(false) }} /> {t('withdrawal.none')}
          </label>
          {givesMilkOrEggs && (
            <label className="wd-none" data-testid="rx-not-for-milk">
              <input type="checkbox" checked={notForMilk} onChange={e => { setNotForMilk(e.target.checked); if (e.target.checked) setNone(false) }} /> {t('withdrawal.selfNotForMilk')}
            </label>
          )}
          {markedNotForMilk && <p className="wd-hint" role="status">{t('withdrawal.rxNotForMilkHint')}</p>}
        </fieldset>
      )}
      {error && <p className="wd-error" role="alert">{error}</p>}
      <button type="button" className="btn btn-outline" onClick={add}>+ {t('prescriptionWriter.addMedication')}</button>
    </div>
  )
}

export default PrescriptionLineForm
