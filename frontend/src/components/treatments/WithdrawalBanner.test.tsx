import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import WithdrawalBanner from './WithdrawalBanner'
import { RxLineWithdrawal } from '../prescription/RxLineWithdrawal'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string, o?: Record<string, unknown>) => (o ? `${k} ${JSON.stringify(o)}` : k), i18n: { language: 'en' } }),
}))

const status = {
  milkUntil: '2026-12-12', meatUntil: null, milkActive: true, meatActive: false, active: true,
  items: [{ source: 'prescription', sourceId: 'p1', medicine: 'Product A', startedOn: '2026-12-01', lastDose: '2026-12-03', milkUntil: '2026-12-12', meatUntil: null }],
  members: [{ animalId: 'a1', name: 'Gauri', milkUntil: null, meatUntil: '2026-12-20', medicine: 'Product B' }],
}
const mockApi = vi.hoisted(() => ({ animalWithdrawal: vi.fn(), getGroupWithdrawal: vi.fn() }))
vi.mock('../../services/api', () => ({ default: mockApi }))

afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('WithdrawalBanner (one banner for animal, herd and consultation)', () => {
  it('says what to do next, and for a herd lists the animals with a course of their own', async () => {
    mockApi.getGroupWithdrawal.mockResolvedValue({ data: status })
    render(<WithdrawalBanner groupId="g1" />)
    await screen.findByText(/withdrawal.holdMilk/)
    expect(screen.getByText('withdrawal.nextStepGroup')).toBeTruthy()
    expect(screen.getByText(/withdrawal.memberLine/).textContent).toContain('Gauri')
  })
  it('shows the single-animal next step, and nothing when nothing is held back', async () => {
    mockApi.animalWithdrawal.mockResolvedValueOnce({ data: { ...status, members: undefined } })
    const { unmount } = render(<WithdrawalBanner animalId="a1" />)
    await screen.findByText('withdrawal.nextStep')
    unmount()
    mockApi.animalWithdrawal.mockResolvedValueOnce({ data: { active: false, items: [] } })
    const { container } = render(<WithdrawalBanner animalId="a2" />)
    await Promise.resolve()
    expect(container.textContent).toBe('')
  })
})

describe('HP-041 a milk / egg hold with no end date', () => {
  it('says "until cleared", never the far-off date the server uses for it', async () => {
    mockApi.getGroupWithdrawal.mockResolvedValue({ data: { ...status, milkUntil: '9999-12-31', milkOpen: true, members: [{ animalId: 'a1', name: 'Gauri', milkUntil: '9999-12-31', meatUntil: null, medicine: 'X' }],
      items: [{ ...status.items[0], milkUntil: '9999-12-31' }] } })
    const { container } = render(<WithdrawalBanner groupId="g1" />)
    await screen.findByText(/withdrawal.holdMilkOpen/)
    expect(container.textContent).toContain('withdrawal.milkHeldOpen')
    expect(container.textContent).not.toContain('9999')
    expect(container.textContent).not.toContain('Dec')
  })
})

describe('RxLineWithdrawal (days and dates on every prescription view)', () => {
  it('draws the course and what is held back for a food-animal line, nothing for a pet line', () => {
    const { container, rerender } = render(<RxLineWithdrawal w={{ applies: true, treatmentDays: 3, lastDose: '2026-12-03', milkDays: 4, meatDays: 0, milkUntil: '2026-12-07', meatUntil: null }} />)
    expect(container.textContent).toContain('withdrawal.rxTreatment')
    expect(container.textContent).toContain('withdrawal.rxMilk')
    expect(container.textContent).not.toContain('withdrawal.rxMeat')
    rerender(<RxLineWithdrawal w={{ applies: false, treatmentDays: 5, lastDose: null, milkDays: 0, meatDays: 0, milkUntil: null, meatUntil: null }} />)
    expect(container.textContent).toBe('')
  })
})
