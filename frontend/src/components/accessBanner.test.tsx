import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'

// VPR-200: while an admin acts as a person, every screen carries a red band naming both and the time left; at the end it says so
const info = vi.fn()
vi.mock('../utils/accessSession', () => ({ ACCESS_REFUSED: 'access-refused', ACCESS_ENDED: 'access-ended', accessInfo: () => info(), backToAdmin: vi.fn(), startLeaving: () => true }))
vi.mock('../services/api', () => ({ default: { accessSession: () => Promise.resolve({ data: {} }), accessEnd: () => Promise.resolve({}) } }))

import AccessBanner from './AccessBanner'

const person = { firstName: 'Lakshmi', lastName: 'Rao' }
beforeEach(() => { vi.clearAllMocks() })

describe('access banner', () => {
  it('names the admin and the person and counts down the 30 minutes', () => {
    info.mockReturnValue({ sessionId: 's1', mode: 'act', person, adminFirstName: 'Asha', expiresAt: new Date(Date.now() + 30 * 60000).toISOString() })
    const { container } = render(<AccessBanner />)
    expect(screen.getByRole('status')).toHaveTextContent('Admin Asha is acting as Lakshmi Rao.')
    expect(container.querySelector('.access-banner__time')?.textContent).toMatch(/^(29:5\d|30:00)$/)
    expect(container.querySelector('.access-banner')?.className).not.toContain('access-banner--view')
    expect(screen.getByRole('button')).toHaveTextContent('End now')
  })

  it('view as is the read-only band', () => {
    info.mockReturnValue({ sessionId: 's2', mode: 'view', person, adminFirstName: 'Asha', expiresAt: new Date(Date.now() + 60000).toISOString() })
    const { container } = render(<AccessBanner />)
    expect(screen.getByRole('status')).toHaveTextContent("viewing Lakshmi Rao's account, read only")
    expect(container.querySelector('.access-banner')?.className).toContain('access-banner--view')
  })

  it('says the session has ended once its time is up', () => {
    info.mockReturnValue({ sessionId: 's3', mode: 'act', person, adminFirstName: 'Asha', expiresAt: new Date(Date.now() - 1000).toISOString() })
    render(<AccessBanner />)
    expect(screen.getByRole('status')).toHaveTextContent('This session has ended.')
    expect(screen.getByRole('button')).toHaveTextContent('Back to admin')
  })

  it('VPR-226 case 25: a session ended on the server is said on the screen, and the tab stays where it is', () => {
    info.mockReturnValue({ sessionId: 's4', mode: 'act', person, adminFirstName: 'Asha', expiresAt: new Date(Date.now() + 20 * 60000).toISOString() })
    render(<AccessBanner />)
    act(() => { window.dispatchEvent(new CustomEvent('access-ended')) })
    expect(screen.getByRole('status')).toHaveTextContent(/This session has ended, so nothing more is saved. What you typed stays on screen/)
    expect(screen.getByRole('button')).toHaveTextContent('Back to admin')
  })

  it('a reload of an ended tab still says it has ended', () => {
    info.mockReturnValue({ sessionId: 's5', mode: 'view', person, adminFirstName: 'Asha', expiresAt: new Date(Date.now() + 20 * 60000).toISOString(), endedAt: new Date().toISOString() })
    const { container } = render(<AccessBanner />)
    expect(screen.getByRole('status')).toHaveTextContent('This session has ended')
    // the view-only explanation every locked button points at
    expect(container.querySelector('#access-view-only-reason')).not.toBeNull()
  })
})
