import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { useViewOnly, VIEW_ONLY_REASON_ID } from './useViewOnly'

// VPR-226 case 34 (design section 4): in "View as" every change button is disabled and says why; outside it nothing changes.
const Save: React.FC<{ saving?: boolean }> = ({ saving = false }) => {
  const lock = useViewOnly()
  return <button type="button" disabled={saving} {...lock}>Save</button>
}
const set = (mode: 'view' | 'act') => sessionStorage.setItem('accessInfo', JSON.stringify({ sessionId: 's', mode, expiresAt: new Date(Date.now() + 60000).toISOString(), adminFirstName: 'Asha', person: { id: 'p', firstName: 'L', lastName: 'R', role: 'pet_owner' } }))

describe('useViewOnly', () => {
  beforeEach(() => { sessionStorage.clear(); vi.clearAllMocks() })

  it('a person signed in as themselves: the button is as the screen made it', () => {
    render(<Save />)
    const b = screen.getByRole('button')
    expect(b).not.toBeDisabled()
    expect(b).not.toHaveAttribute('title')
  })

  it('view as: disabled, with the reason and a pointer to the banner text', () => {
    set('view')
    render(<Save />)
    const b = screen.getByRole('button')
    expect(b).toBeDisabled()
    expect(b.getAttribute('title')).toMatch(/only viewing this account/)
    expect(b).toHaveAttribute('aria-describedby', VIEW_ONLY_REASON_ID)
  })

  it('act as: the button works (the server still refuses money, passwords and consent)', () => {
    set('act')
    render(<Save saving={false} />)
    expect(screen.getByRole('button')).not.toBeDisabled()
  })
})
