import React from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { formatAmount, formatKcal, planItemName, type NutritionPlan } from './nutritionShared'
import './PlanPrintView.css'

/**
 * A feeding plan on one large-print page (NUT-146, J3.2), in the reader's language, saved as PDF or printed by the
 * browser itself - the same way a prescription is. It shows only what the saved plan holds.
 */
export const PlanPrintView: React.FC<{ plan: NutritionPlan; name: string; onClose: () => void }> = ({ plan, name, onClose }) => {
  const { t, i18n } = useTranslation()
  const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(i18n.language) : '')
  const reviewed = plan.validation === 'vet_reviewed'
  const herd = plan.ration?.herd

  return createPortal(
    <div id="nutri-print-root" className="nutri-print" role="dialog" aria-modal="true" aria-label={t('nutrition.print.title', { name })}>
      <div className="nutri-print-bar">
        <button type="button" className="btn btn-primary" onClick={() => window.print()}>{t('nutrition.print.save')}</button>
        <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.close')}</button>
      </div>
      <article className="nutri-print-page">
        <h1>{t('nutrition.print.title', { name })}</h1>
        <p className="nutri-print-lead">
          {plan.ration
            ? (herd ? t('nutrition.ration.perHead') : plan.dailyDmKg ? t('nutrition.ration.perDay', { kg: plan.dailyDmKg }) : '')
            : `${t('nutrition.plan.perDay', { kcal: formatKcal(plan.effectiveKcal, i18n.language) })} · ${t('nutrition.plan.mealsCount', { count: plan.mealsPerDay })}`}
        </p>
        <table>
          <thead>
            <tr>
              <th>{t('nutrition.print.food')}</th>
              <th>{t('nutrition.print.perDay')}</th>
              {!plan.ration && <th>{t('nutrition.print.perMeal')}</th>}
            </tr>
          </thead>
          <tbody>
            {plan.items.map(i => (
              <tr key={i.id}>
                <td>{planItemName(t, i)}</td>
                <td>{plan.ration ? t('nutrition.ration.itemLine', { amount: formatAmount(i.amountPerDay) }) : i.gramsPerDay === null ? '-' : t('nutrition.diff.grams', { grams: i.gramsPerDay })}</td>
                {!plan.ration && <td>{i.gramsPerMeal === null ? '-' : t('nutrition.diff.grams', { grams: i.gramsPerMeal })}</td>}
              </tr>
            ))}
          </tbody>
        </table>
        {herd && (
          <>
            <h2>{t('nutrition.print.herd', { count: herd.headCount })}</h2>
            <table>
              <tbody>
                {herd.lines.map(l => (
                  <tr key={l.key}>
                    <td>{t(`nutrition.foods.${l.key}`, { defaultValue: l.label })}</td>
                    <td>{t('nutrition.ration.herdLine', { amount: formatAmount(l.kgAsFedPerDay) })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        {plan.incompleteDiet && <p>{t('nutrition.plan.incompleteDiet')}</p>}
        {plan.allergies && plan.allergies.length > 0 && <p>{t('nutrition.vet.allergies', { list: plan.allergies.join(', ') })}</p>}
        {plan.reviewNote && <p>“{plan.reviewNote}”</p>}
        <p className="nutri-print-lead">
          {reviewed
            ? t('nutrition.plan.reviewedBy', { name: plan.reviewedByName || t('nutrition.plan.aVet'), date: date(plan.reviewedAt) })
            : t('nutrition.print.notChecked')}
        </p>
        <p>{t('nutrition.plan.madeBy', { name: plan.createdByName || '-', date: date(plan.createdAt) })}</p>
      </article>
    </div>,
    document.body,
  )
}

export default PlanPrintView
