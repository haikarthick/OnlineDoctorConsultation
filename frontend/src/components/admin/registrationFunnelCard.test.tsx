import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import RegistrationFunnelCard from './RegistrationFunnelCard'

const funnel = vi.fn()
vi.mock('../../services/api', () => ({ default: { adminRegistrationFunnel: (...a: unknown[]) => funnel(...a) } }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))

/** FRM-024: the admin sees starts against finishes and the field that stops people most, in plain words. */
describe('RegistrationFunnelCard', () => {
  beforeEach(() => funnel.mockReset())

  it('shows starts, finishes, the rate and the top field, and changes the period', async () => {
    funnel.mockResolvedValue({ days: 30, started: 8, finished: 2, finishRate: 25, accountsCreated: 3,
      byRole: [{ role: 'farmer', started: 5, finished: 1 }], topFields: [{ field: 'phone', visits: 4, serverVisits: 1 }] })
    const { container } = render(<RegistrationFunnelCard />)
    await screen.findByText(/Mobile number: 4 visits/)
    expect(container.textContent).toContain('(25%)')
    expect(container.textContent).toContain('Farmer: 5 started, 1 finished')
    fireEvent.click(screen.getByRole('button', { name: 'Last 7 days' }))
    await waitFor(() => expect(funnel).toHaveBeenLastCalledWith(7))
  })

  it('says so plainly when nothing has been counted, and a failed load shows words, not a code', async () => {
    funnel.mockResolvedValueOnce({ days: 30, started: 0, finished: 0, finishRate: null, accountsCreated: 0, byRole: [], topFields: [] })
    const { unmount } = render(<RegistrationFunnelCard />)
    await screen.findByText(/No one has opened the Register page/)
    expect(screen.getByText('No field has stopped anyone yet.')).toBeTruthy()
    unmount()
    funnel.mockRejectedValueOnce(new Error('Request failed with status code 500'))
    render(<RegistrationFunnelCard />)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).not.toContain('500')
  })
})
