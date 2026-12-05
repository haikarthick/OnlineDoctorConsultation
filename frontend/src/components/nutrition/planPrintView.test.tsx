import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import PlanVetActions from './PlanVetActions'
import type { NutritionPlan } from './nutritionShared'

const t = ((key: string) => key) as any
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t, i18n: { language: 'en', exists: () => false } }) }))
vi.mock('../../services/api', () => ({ default: {} }))

const plan: NutritionPlan = {
  id: 'p1', status: 'active', validation: 'suggested', goal: 'maintain', targetWeightKg: null, dailyEnergyKcal: 700, vetOverrideKcal: null,
  effectiveKcal: 700, mealsPerDay: 2, energy: null, reviewNote: null, createdByName: 'A', createdAt: '2026-11-20', reviewedByName: '', reviewedAt: null,
  items: [{ id: 'i1', ingredientId: null, label: 'Kibble', sharePct: 100, gramsPerDay: 200, gramsPerMeal: 100, kcalPerDay: 700, kcalPer100g: 350 }],
}

describe('printable feeding plan (NUT-146)', () => {
  it('opens one page with the quantities, says no vet has checked it, and prints with the browser', () => {
    const print = vi.fn()
    window.print = print
    render(<PlanVetActions plan={plan} name="Bruno" canReview={false} onChanged={vi.fn()} />)
    fireEvent.click(screen.getByText('nutrition.print.open'))
    const page = document.getElementById('nutri-print-root')
    expect(page?.parentElement).toBe(document.body)
    expect(page?.textContent).toContain('Kibble')
    expect(page?.textContent).toContain('nutrition.print.notChecked')
    fireEvent.click(screen.getByText('nutrition.print.save'))
    expect(print).toHaveBeenCalled()
    fireEvent.click(screen.getByText('common.close'))
    expect(document.getElementById('nutri-print-root')).toBeNull()
  })

  it('a plan still waiting for a vet is not offered on paper', () => {
    render(<PlanVetActions plan={{ ...plan, status: 'draft' }} name="Bruno" canReview={false} onChanged={vi.fn()} />)
    expect(screen.queryByText('nutrition.print.open')).toBeNull()
  })
})
