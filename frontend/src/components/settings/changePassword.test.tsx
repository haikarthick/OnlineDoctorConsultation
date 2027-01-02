import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

// CPW-001/003/008/009/021: Settings > Security > Change password, the same for every role.
const changePassword = vi.fn()
vi.mock('../../services/api', () => ({ default: { changePassword: (...a: unknown[]) => changePassword(...a), logoutAll: vi.fn() } }))
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { email: 'ravi@example.in' }, logout: vi.fn() }) }))
const viewOnly = vi.fn(() => ({}))
vi.mock('../../hooks/useViewOnly', () => ({ viewOnlyLock: () => viewOnly(), useViewOnly: () => viewOnly() }))

import { SecuritySection } from './SecuritySection'

const open = () => {
  render(<MemoryRouter><SecuritySection /></MemoryRouter>)
  fireEvent.click(screen.getByRole('button', { name: 'settings.security.changePassword' }))
}
const type = (id: string, value: string) => fireEvent.change(document.getElementById(id)!, { target: { value } })
const submit = () => fireEvent.click(screen.getAllByRole('button', { name: 'settings.security.changePassword' }).pop()!)
const refusal = (code: string, message: string) => Object.assign(new Error('x'), { response: { status: 400, data: { success: false, message, error: { code, message } } } })

beforeEach(() => { vi.clearAllMocks(); viewOnly.mockReturnValue({}) })

describe('Change password', () => {
  it('sits in Security next to Sign out all devices, for every role', () => {
    render(<MemoryRouter><SecuritySection /></MemoryRouter>)
    expect(document.getElementById('security')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'settings.security.changePassword' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'accountTools.signOutAll' })).toBeInTheDocument()
  })

  it('the button is never dead: an empty or weak form says what to fix on each field and sends nothing', async () => {
    open()
    submit()
    await waitFor(() => expect(document.querySelectorAll('.ff-invalid').length).toBe(3))
    expect(changePassword).not.toHaveBeenCalled()
    type('cpw-current', 'OldPass1'); type('cpw-new', 'weak'); type('cpw-confirm', 'weak')
    submit()
    await waitFor(() => expect(document.getElementById('cpw-new')).toHaveAttribute('aria-invalid', 'true'))
    expect(changePassword).not.toHaveBeenCalled()
  })

  it('sends the current and new password, keeps this device signed in with the fresh sign-in, and says what happened', async () => {
    changePassword.mockResolvedValue({ success: true, data: { token: 'new-access', refreshToken: 'new-refresh' } })
    open()
    type('cpw-current', 'OldPass1'); type('cpw-new', 'NewPass12'); type('cpw-confirm', 'NewPass12')
    submit()
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('accountTools.pwDone'))
    expect(changePassword).toHaveBeenCalledWith('OldPass1', 'NewPass12')
    expect(localStorage.getItem('authToken')).toBe('new-access')
    expect(localStorage.getItem('refreshToken')).toBe('new-refresh')
  })

  it('a wrong current password is said on that field, and what was typed stays', async () => {
    changePassword.mockRejectedValue(refusal('AU_PW_CURRENT_WRONG', 'That is not your current password, so nothing was changed.'))
    open()
    type('cpw-current', 'Wrong1aa'); type('cpw-new', 'NewPass12'); type('cpw-confirm', 'NewPass12')
    submit()
    await waitFor(() => expect(document.getElementById('cpw-current')).toHaveAttribute('aria-invalid', 'true'))
    expect((document.getElementById('cpw-new') as HTMLInputElement).value).toBe('NewPass12')
  })

  it('a lock (or any refusal not about one field) is said above the button', async () => {
    changePassword.mockRejectedValue(refusal('AU_PW_LOCKED', 'The password was wrong too many times, so this is locked for 15 minutes.'))
    open()
    type('cpw-current', 'OldPass1'); type('cpw-new', 'NewPass12'); type('cpw-confirm', 'NewPass12')
    submit()
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())
  })

  it('offline: nothing is queued, it says the password was not changed, the typing stays', async () => {
    changePassword.mockRejectedValue(Object.assign(new TypeError('Failed to fetch'), { isAxiosError: true, code: 'ERR_NETWORK' }))
    open()
    type('cpw-current', 'OldPass1'); type('cpw-new', 'NewPass12'); type('cpw-confirm', 'NewPass12')
    submit()
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('accountTools.pwOffline'))
    expect((document.getElementById('cpw-current') as HTMLInputElement).value).toBe('OldPass1')
  })

  it('an admin only viewing the account cannot open it', () => {
    viewOnly.mockReturnValue({ disabled: true, title: 'view only' })
    render(<MemoryRouter><SecuritySection /></MemoryRouter>)
    expect(screen.getByRole('button', { name: 'settings.security.changePassword' })).toBeDisabled()
  })
})
