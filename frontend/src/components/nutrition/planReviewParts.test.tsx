import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import PlanVetActions from './PlanVetActions'
import { DeclinedNotice, PlanChanges } from './PlanReviewParts'
import type { NutritionPlan } from './nutritionShared'

const t = ((key: string, p?: Record<string, unknown>) => (p ? `${key} ${Object.values(p).join('|')}` : key)) as any
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t, i18n: { language: 'en', exists: () => false } }) }))
const decline = vi.fn().mockResolvedValue({})
vi.mock('../../services/api', () => ({ default: { declineNutritionPlan: (...a: unknown[]) => decline(...a) } }))

const plan: NutritionPlan = {
  id: 'p1', status: 'draft', validation: 'suggested', goal: 'lose', targetWeightKg: null, dailyEnergyKcal: 700, vetOverrideKcal: null,
  effectiveKcal: 700, mealsPerDay: 3, energy: null, reviewNote: null, createdByName: 'A', createdAt: '2026-11-20', reviewedByName: '', reviewedAt: null,
  items: [{ id: 'i1', ingredientId: null, label: 'Kibble', sharePct: 100, gramsPerDay: 200, gramsPerMeal: 67, kcalPerDay: 700, kcalPer100g: 350 }],
}

describe('vet review: changes, decline and the notice (NUT-120)', () => {
  it('lists only what changed', () => {
    render(<PlanChanges before={{ ...plan, mealsPerDay: 2 }} after={plan} />)
    expect(screen.getByText('nutrition.diff.meals')).toBeTruthy()
    expect(screen.queryByText('Kibble')).toBeNull()
    expect(screen.queryByText('nutrition.diff.goal')).toBeNull()
  })

  it('a decline cannot be sent without a reason', async () => {
    const onChanged = vi.fn()
    render(<PlanVetActions plan={plan} name="Bruno" canReview onChanged={onChanged} />)
    fireEvent.click(screen.getByText('nutrition.decline.button'))
    const confirm = screen.getByText('nutrition.decline.confirm') as HTMLButtonElement
    expect(confirm.disabled).toBe(false)
    fireEvent.click(confirm)
    expect(decline).not.toHaveBeenCalled()
    expect(screen.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true')
    fireEvent.change(screen.getByRole('textbox'), { target: { value: ' Too much ' } })
    fireEvent.click(confirm)
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(decline).toHaveBeenCalledWith('p1', 'Too much')
  })

  it('the owner reads the reason and the next step', () => {
    render(<DeclinedNotice declined={{ reason: 'Too much protein', byName: 'Dr V', at: '2026-12-05' }} hasPlan />)
    expect(screen.getByText('“Too much protein”')).toBeTruthy()
    expect(screen.getByText('nutrition.decline.nextKeep')).toBeTruthy()
  })
})
