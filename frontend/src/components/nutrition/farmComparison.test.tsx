import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import FarmComparison from './FarmComparison'

const t = ((key: string) => key) as any
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t }) }))
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('../../context/SettingsContext', () => ({ useSettings: () => ({ formatCurrency: (n: number) => `Rs ${n}` }) }))
vi.mock('../../hooks/useNutritionEnabled', () => ({ useNutritionEnabled: () => ({ enabled: true }) }))
const compare = vi.fn()
vi.mock('../../services/api', () => ({ default: { nutritionFarmComparison: () => compare() } }))

const farm = { id: 'f1', name: 'North', feedCost: 100, milkLitres: 50, eggs: 0, costPerLitre: 2, costPerEgg: null, mixedOutput: false, animals: 3, condition: { thin: 1, good: 2, heavy: 0, notScored: 0 } }

describe('farms compared (NUT-021)', () => {
  it('shows one card per farm, names what is missing, and opens a farm', async () => {
    compare.mockResolvedValue({ data: { days: 30, farms: [farm, { ...farm, id: 'f2', name: 'South', feedCost: null, costPerLitre: null }] } })
    const onOpen = vi.fn()
    render(<FarmComparison onOpen={onOpen} />)
    expect(await screen.findByText('North')).toBeTruthy()
    expect(screen.getByText('nutrition.compare.noFeed')).toBeTruthy()
    expect(screen.getByText('nutrition.compare.noOutput')).toBeTruthy()
    fireEvent.click(screen.getAllByText('nutrition.compare.open')[1])
    expect(onOpen).toHaveBeenCalledWith('f2')
  })

  it('says nothing with only one farm', async () => {
    compare.mockResolvedValue({ data: { days: 30, farms: [farm] } })
    const { container } = render(<FarmComparison onOpen={vi.fn()} />)
    await waitFor(() => expect(compare).toHaveBeenCalled())
    expect(container.textContent).toBe('')
  })
})
