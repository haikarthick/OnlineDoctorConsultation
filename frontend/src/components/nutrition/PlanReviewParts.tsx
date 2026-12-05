import React from 'react'
import { useTranslation } from 'react-i18next'
import { formatAmount, formatKcal, planItemName, type DeclinedPlan, type NutritionPlan } from './nutritionShared'

/** Only what differs between the plan before and the plan to check, old and new side by side (NUT-120). */
export const PlanChanges: React.FC<{ before: NutritionPlan; after: NutritionPlan }> = ({ before, after }) => {
  const { t, i18n } = useTranslation()
  const amount = (i: NutritionPlan['items'][number]) => (i.gramsPerDay !== null && i.gramsPerDay !== undefined
    ? t('nutrition.diff.grams', { grams: i.gramsPerDay })
    : t('nutrition.ration.itemLine', { amount: formatAmount(i.amountPerDay) }))
  const rows: Array<{ label: string; was: string; now: string }> = []
  const add = (label: string, was: string, now: string) => { if (was !== now) rows.push({ label, was, now }) }
  const kcal = (p: NutritionPlan) => (p.effectiveKcal ? t('nutrition.summary.kcal', { kcal: formatKcal(p.effectiveKcal, i18n.language) }) : '-')
  if (!after.ration) add(t('nutrition.diff.energy'), kcal(before), kcal(after))
  add(t('nutrition.diff.meals'), String(before.mealsPerDay), String(after.mealsPerDay))
  add(t('nutrition.diff.goal'), t(`nutrition.goals.${before.goal}`), t(`nutrition.goals.${after.goal}`))
  const names = new Map<string, { was?: string; now?: string }>()
  for (const i of before.items) names.set(planItemName(t, i), { was: amount(i) })
  for (const i of after.items) names.set(planItemName(t, i), { ...names.get(planItemName(t, i)), now: amount(i) })
  names.forEach((v, name) => add(name, v.was || t('nutrition.diff.none'), v.now || t('nutrition.diff.none')))

  return (
    <div className="nutri-preview">
      <p><strong>{t('nutrition.diff.title')}</strong></p>
      {rows.length === 0 ? <p className="nutri-hint">{t('nutrition.diff.same')}</p> : (
        <ul className="nutri-list">
          {rows.map(r => (
            <li key={r.label} className="nutri-list-row">
              <span className="nutri-list-main"><strong>{r.label}</strong></span>
              <span className="nutri-list-meta">{t('nutrition.diff.wasNow', { was: r.was, now: r.now })}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** A vet said no: their reason and the next step, until a newer plan is saved. Not styled as the reader's error. */
export const DeclinedNotice: React.FC<{ declined: DeclinedPlan; hasPlan: boolean }> = ({ declined, hasPlan }) => {
  const { t, i18n } = useTranslation()
  return (
    <div className="nutri-note is-warning" role="status">
      <p><strong>{t('nutrition.decline.noticeTitle', { name: declined.byName || t('nutrition.plan.aVet'), date: new Date(declined.at).toLocaleDateString(i18n.language) })}</strong></p>
      <p>“{declined.reason}”</p>
      <p>{t(hasPlan ? 'nutrition.decline.nextKeep' : 'nutrition.decline.nextNew')}</p>
    </div>
  )
}
