import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { FlockPlanPanel } from './FlockPlanPanel'

/** VPR-135: a batch's plan lists what is due, records one dose for the whole batch, and folds away what is done. */
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string, o?: Record<string, unknown>) => (o?.date ? `${k}:${o.date}` : o?.count !== undefined ? `${k}:${o.count}` : k) }) }))
vi.mock('../../context/SettingsContext', () => ({ useSettings: () => ({ formatDate: (d: string) => `D${d}` }) }))
const create = vi.fn()
vi.mock('../../services/api', () => ({ default: { createVaccination: (...a: unknown[]) => create(...a) } }))

const plan = {
  basis: 'cycle' as const,
  doses: [
    { protocolId: 'pm', name: "Marek's", doseNumber: 1, dueDate: '2026-12-12', status: 'overdue' as const, givenOn: null },
    { protocolId: 'pf', name: 'Fowl pox', doseNumber: 1, dueDate: '2027-01-23', status: 'upcoming' as const, givenOn: null },
    { protocolId: 'pr', name: 'Ranikhet F1', doseNumber: 1, dueDate: '2026-12-19', status: 'done' as const, givenOn: '2026-12-19' },
  ],
}

beforeEach(() => { vi.clearAllMocks(); create.mockResolvedValue({ data: { id: 'v1' } }) })

describe('FlockPlanPanel', () => {
  it('shows an overdue dose with a button, an upcoming one without, and folds the done ones', () => {
    render(<FlockPlanPanel groupId="g1" plan={plan} headCount={500} canRecord onRecorded={() => {}} />)
    expect(screen.getByText('vaccinePlan.flock.overdue:D2026-12-12')).toBeTruthy()
    expect(screen.getByText('vaccinePlan.flock.upcoming:D2027-01-23')).toBeTruthy()
    expect(screen.getAllByText('vaccinePlan.giveDose')).toHaveLength(1)
    expect(screen.queryByText(/Ranikhet F1/)).toBeNull()
    fireEvent.click(screen.getByText('vaccinePlan.flock.doneCount:1'))
    expect(screen.getByText(/Ranikhet F1/)).toBeTruthy()
  })

  it('records one dose for the whole batch, linked to its plan', async () => {
    const onRecorded = vi.fn()
    render(<FlockPlanPanel groupId="g1" plan={plan} headCount={500} canRecord onRecorded={onRecorded} />)
    fireEvent.click(screen.getByText('vaccinePlan.giveDose'))
    expect(screen.getByText('vaccinePlan.flock.oneRecord')).toBeTruthy()
    fireEvent.click(screen.getByText('vaccinePlan.saveDose'))
    await waitFor(() => expect(create).toHaveBeenCalled())
    expect(create.mock.calls[0][0]).toMatchObject({ groupId: 'g1', protocolId: 'pm', vaccineName: "Marek's", headCountTreated: 500 })
    await waitFor(() => expect(onRecorded).toHaveBeenCalled())
  })

  it('a herd with no batch says why there is no plan', () => {
    render(<FlockPlanPanel groupId="g1" plan={{ basis: 'noCycle', doses: [] }} canRecord onRecorded={() => {}} />)
    expect(screen.getByText('vaccinePlan.flock.noCycle')).toBeTruthy()
  })
})
