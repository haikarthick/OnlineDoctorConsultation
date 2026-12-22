import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSettings } from '../../context/SettingsContext'
import { decimal, doseFromWeight, weightAgeDays, STALE_WEIGHT_DAYS, type WeightFact } from '../../utils/weightDose'

interface Props {
  /** The animal's latest weight from the one weight history; nothing is shown without one. */
  weight: WeightFact | null
  /** Puts the worked-out amount into the line's dose field. */
  onUse: (dosage: string) => void
}

/**
 * Dose by weight (VPR-074): the vet types mg per kg and, if they want ml, the product's mg per ml; the amount is worked
 * out from the animal's latest weight and one tap puts it in the dose field. The platform never proposes the mg per kg.
 */
const WeightDoseHelper: React.FC<Props> = ({ weight, onUse }) => {
  const { t } = useTranslation()
  const { formatDate } = useSettings()
  const [open, setOpen] = useState(false)
  const [perKg, setPerKg] = useState('')
  const [perMl, setPerMl] = useState('')
  if (!weight) return null
  const result = doseFromWeight(weight.kg, decimal(perKg), perMl.trim() ? decimal(perMl) : null)
  const old = weightAgeDays(weight) > STALE_WEIGHT_DAYS
  const kg = Math.round(weight.kg * 100) / 100
  if (!open) return <button type="button" className="wd-link" onClick={() => setOpen(true)}>{t('prescriptionWriter.byWeight.open', { kg })}</button>
  const text = result ? (result.ml !== null ? t('prescriptionWriter.byWeight.resultMl', { mg: result.mg, ml: result.ml }) : t('prescriptionWriter.byWeight.resultMg', { mg: result.mg })) : ''
  return (
    <div className="wd-weight" role="group" aria-label={t('prescriptionWriter.byWeight.title')}>
      <p className={old ? 'wd-error' : 'wd-hint'}>{t(old ? 'prescriptionWriter.byWeight.weightOld' : 'prescriptionWriter.byWeight.weight', { kg, date: formatDate(weight.recordedAt), days: weightAgeDays(weight) })}</p>
      <div className="wd-two">
        <label className="wd-field"><span>{t('prescriptionWriter.byWeight.perKg')}</span><input className="form-input" inputMode="decimal" value={perKg} onChange={e => setPerKg(e.target.value.slice(0, 8))} /></label>
        <label className="wd-field"><span>{t('prescriptionWriter.byWeight.perMl')}</span><input className="form-input" inputMode="decimal" value={perMl} onChange={e => setPerMl(e.target.value.slice(0, 8))} /></label>
      </div>
      {result
        ? <p className="wd-hint">{text} <button type="button" className="wd-link" onClick={() => onUse(text)}>{t('prescriptionWriter.byWeight.use')}</button></p>
        : perKg.trim() !== '' && <p className="wd-error">{t('prescriptionWriter.byWeight.notNumber')}</p>}
      <p className="wd-hint">{t('prescriptionWriter.byWeight.check')}</p>
    </div>
  )
}

export default WeightDoseHelper
