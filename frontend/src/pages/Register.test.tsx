import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render as rtlRender, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Register from './Register'

/**
 * Register reads ?role= via useSearchParams, so it needs a Router - which it
 * always has in the real app (App.tsx renders it inside the route tree).
 * `initialPath` lets a test drive the query string.
 */
function render(ui: React.ReactElement, initialPath = '/register') {
  return rtlRender(<MemoryRouter initialEntries={[initialPath]}>{ui}</MemoryRouter>)
}

const mockRegister = vi.fn()
const mockGroomingEnabled = vi.fn(() => ({ enabled: false, loading: false }))

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ register: mockRegister }),
}))

// Keep the module-flag probe out of the test - the real hook hits GET /grooming/status.
vi.mock('../hooks/useGroomingEnabled', () => ({
  useGroomingEnabled: () => mockGroomingEnabled(),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

// FRM-024: the anonymous measuring events (field names only)
const mockEvent = vi.fn()
vi.mock('../services/api', () => ({ default: { registrationEvent: (...a: unknown[]) => mockEvent(...a) } }))

describe('Register form validation', () => {
  const onSwitchToLogin = vi.fn()

  beforeEach(() => {
    mockRegister.mockReset()
    mockRegister.mockResolvedValue(undefined)
    mockGroomingEnabled.mockReturnValue({ enabled: false, loading: false })
    mockEvent.mockReset()
  })

  // A label now carries its "*" mark, so fields are found by the start of their label.
  const field = (key: string) => screen.getByLabelText(new RegExp(`^${key.replace('.', '\\.')}`)) as HTMLInputElement
  const submit = () => fireEvent.click(screen.getByRole('button', { name: /register.createAccountBtn/ }))

  function fillRequiredFields(overrides: Partial<Record<'firstName' | 'lastName' | 'email' | 'phone' | 'password' | 'confirmPassword', string>> = {}) {
    const values = {
      firstName: 'Jane',
      lastName: 'Doe',
      email: 'jane@example.com',
      phone: '9876543210',
      password: 'Password1',
      confirmPassword: 'Password1',
      ...overrides,
    }
    fireEvent.change(field('register.firstName'), { target: { value: values.firstName } })
    fireEvent.change(field('register.lastName'), { target: { value: values.lastName } })
    fireEvent.change(field('register.email'), { target: { value: values.email } })
    fireEvent.change(field('register.phone'), { target: { value: values.phone } })
    fireEvent.change(field('register.password'), { target: { value: values.password } })
    fireEvent.change(field('register.confirmPassword'), { target: { value: values.confirmPassword } })
  }

  function acceptTerms() {
    const termsCheckbox = document.querySelector('input[type="checkbox"]') as HTMLInputElement
    fireEvent.click(termsCheckbox)
  }

  // FRM-001/002: the button is never dead; pressing it names every field that needs fixing and takes the person to the first.
  it('pressing Create account on an empty form marks every missing field, lists them and focuses the first', async () => {
    render(<Register onSwitchToLogin={onSwitchToLogin} />)

    const btn = screen.getByRole('button', { name: /register.createAccountBtn/ })
    expect(btn).not.toBeDisabled()
    fireEvent.click(btn)

    for (const k of ['register.firstName', 'register.email', 'register.phone', 'register.password', 'register.confirmPassword']) {
      expect(field(k)).toHaveAttribute('aria-invalid', 'true')
    }
    expect(document.querySelector('input[type="checkbox"]')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getAllByText('register.validation.acceptTermsRequired').length).toBeGreaterThan(0)
    expect(screen.getByRole('alert')).toHaveTextContent('forms.summary')
    await waitFor(() => expect(document.activeElement).toBe(field('register.firstName')))
    expect(mockRegister).not.toHaveBeenCalled()
  })

  // FRM-006: nothing is shouted while a person is still typing for the first time.
  it('shows no error while the person is typing for the first time, then clears it the moment it is right', () => {
    render(<Register onSwitchToLogin={onSwitchToLogin} />)
    fireEvent.change(field('register.email'), { target: { value: 'jane@' } })
    expect(field('register.email')).not.toHaveAttribute('aria-invalid')
    fireEvent.blur(field('register.email'))
    expect(field('register.email')).toHaveAttribute('aria-invalid', 'true')
    fireEvent.change(field('register.email'), { target: { value: 'jane@example.com' } })
    expect(field('register.email')).not.toHaveAttribute('aria-invalid')
  })

  it('passing through an empty field without typing is not an error yet', () => {
    render(<Register onSwitchToLogin={onSwitchToLogin} />)
    fireEvent.blur(field('register.firstName'))
    expect(field('register.firstName')).not.toHaveAttribute('aria-invalid')
  })

  it('says on the password field that the two passwords differ', () => {
    render(<Register onSwitchToLogin={onSwitchToLogin} />)

    fillRequiredFields({ password: 'Password1', confirmPassword: 'Different1' })
    acceptTerms()
    submit()

    expect(field('register.confirmPassword')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('forms.passwordMismatch')).toBeInTheDocument()
    expect(mockRegister).not.toHaveBeenCalled()
  })

  it('says on the password field when it misses a rule, and ticks the rules live', () => {
    render(<Register onSwitchToLogin={onSwitchToLogin} />)

    fillRequiredFields({ password: 'alllowercase', confirmPassword: 'alllowercase' })
    acceptTerms()
    submit()

    expect(field('register.password')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('forms.passwordWeak')).toBeInTheDocument()
    expect(document.querySelectorAll('.ff-pw-met').length).toBe(2) // length + lower
    expect(mockRegister).not.toHaveBeenCalled()
  })

  it('a mobile number that is not a mobile number is explained on its own field', () => {
    render(<Register onSwitchToLogin={onSwitchToLogin} />)
    fillRequiredFields({ phone: '12345' })
    acceptTerms()
    submit()
    expect(field('register.phone')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('forms.mobile')).toBeInTheDocument()
    expect(mockRegister).not.toHaveBeenCalled()
  })

  it('does not reject a name for being written in another script', async () => {
    render(<Register onSwitchToLogin={onSwitchToLogin} />)
    fillRequiredFields({ firstName: 'கார்த்திக்', lastName: 'कुमार' })
    acceptTerms()
    submit()
    await waitFor(() => expect(mockRegister).toHaveBeenCalledTimes(1))
  })

  it('submits successfully and calls register() when the form is valid and terms are accepted', async () => {
    render(<Register onSwitchToLogin={onSwitchToLogin} />)

    fillRequiredFields({ email: '  Jane@Example.COM ', firstName: ' Jane ' })
    acceptTerms()

    const submitBtn = screen.getByRole('button', { name: /register.createAccountBtn/ })
    expect(submitBtn).not.toBeDisabled()
    fireEvent.click(submitBtn)

    await waitFor(() => expect(mockRegister).toHaveBeenCalledTimes(1))
    // forgiving input (FRM-012): spaces trimmed, email case ignored
    expect(mockRegister).toHaveBeenCalledWith(
      expect.objectContaining({
        firstName: 'Jane',
        lastName: 'Doe',
        email: 'jane@example.com',
        phone: '9876543210',
        password: 'Password1',
        role: 'pet_owner',
        acceptTerms: true,
      })
    )
  })

  // FRM-009: a refusal about one field is said ON that field.
  it('shows "email already registered" on the email field, keeps everything typed, and does not resend the same email', async () => {
    mockRegister.mockRejectedValue({ response: { status: 400, data: { success: false, message: 'That email is already registered.', error: { code: 'AU_EMAIL_TAKEN', message: 'Email already registered' } } } })
    render(<Register onSwitchToLogin={onSwitchToLogin} />)
    fillRequiredFields()
    acceptTerms()
    submit()

    await waitFor(() => expect(field('register.email')).toHaveAttribute('aria-invalid', 'true'))
    expect(screen.getAllByText(/already registered/i).length).toBeGreaterThan(0)
    expect(field('register.firstName').value).toBe('Jane') // FRM-013: nothing cleared
    submit()
    expect(mockRegister).toHaveBeenCalledTimes(1) // same email is not sent twice
    fireEvent.change(field('register.email'), { target: { value: 'other@example.com' } })
    expect(field('register.email')).not.toHaveAttribute('aria-invalid')
  })

  it('reveals and re-masks the password when the show/hide toggle is used', () => {
    render(<Register onSwitchToLogin={onSwitchToLogin} />)

    const passwordInput = field('register.password')
    expect(passwordInput.type).toBe('password')

    // Two password fields on this form; each toggle drives only its own input.
    const [toggle] = screen.getAllByLabelText('common.showPassword')
    fireEvent.click(toggle)
    expect(passwordInput.type).toBe('text')
    expect(field('register.confirmPassword').type).toBe('password')

    fireEvent.click(screen.getByLabelText('common.hidePassword'))
    expect(passwordInput.type).toBe('password')
  })

  it('hides the grooming provider role while the grooming module is disabled', () => {
    mockGroomingEnabled.mockReturnValue({ enabled: false, loading: false })
    render(<Register onSwitchToLogin={onSwitchToLogin} />)

    expect(document.querySelector('input[name="role"][value="groomer"]')).toBeNull()
  })

  it('offers the grooming provider role and submits it once the module is enabled', async () => {
    mockGroomingEnabled.mockReturnValue({ enabled: true, loading: false })
    render(<Register onSwitchToLogin={onSwitchToLogin} />)

    const groomerRadio = document.querySelector('input[name="role"][value="groomer"]') as HTMLInputElement
    expect(groomerRadio).not.toBeNull()

    fireEvent.click(groomerRadio)
    fillRequiredFields()
    acceptTerms()
    submit()

    await waitFor(() => expect(mockRegister).toHaveBeenCalledTimes(1))
    expect(mockRegister).toHaveBeenCalledWith(expect.objectContaining({ role: 'groomer' }))
    // groomer is NOT an approval-gated role - no licence field, no review banner
    expect(screen.queryByText('register.pending.noticeTitle')).toBeNull()
  })

  // The home page's "List your business" CTA links to /register?role=groomer,
  // so a visitor lands on the right form instead of hunting for the role.
  describe('?role= preselection', () => {
    it('preselects groomer from the query string when the module is enabled', () => {
      mockGroomingEnabled.mockReturnValue({ enabled: true, loading: false })
      render(<Register onSwitchToLogin={onSwitchToLogin} />, '/register?role=groomer')

      const groomerRadio = document.querySelector('input[name="role"][value="groomer"]') as HTMLInputElement
      expect(groomerRadio.checked).toBe(true)
    })

    it('falls back to pet_owner when the grooming module is disabled', () => {
      // The existing guard effect must still win - otherwise a stale link would
      // submit a role the backend rejects.
      mockGroomingEnabled.mockReturnValue({ enabled: false, loading: false })
      render(<Register onSwitchToLogin={onSwitchToLogin} />, '/register?role=groomer')

      const petOwnerRadio = document.querySelector('input[name="role"][value="pet_owner"]') as HTMLInputElement
      expect(petOwnerRadio.checked).toBe(true)
    })

    it('ignores a role that is not self-registerable', () => {
      render(<Register onSwitchToLogin={onSwitchToLogin} />, '/register?role=admin')

      const petOwnerRadio = document.querySelector('input[name="role"][value="pet_owner"]') as HTMLInputElement
      expect(petOwnerRadio.checked).toBe(true)
      expect(document.querySelector('input[name="role"][value="admin"]')).toBeNull()
    })

    it('defaults to pet_owner with no query string', () => {
      render(<Register onSwitchToLogin={onSwitchToLogin} />)

      const petOwnerRadio = document.querySelector('input[name="role"][value="pet_owner"]') as HTMLInputElement
      expect(petOwnerRadio.checked).toBe(true)
    })
  })

})

describe('Register measuring (FRM-024)', () => {
  beforeEach(() => { mockRegister.mockReset(); mockEvent.mockReset(); mockGroomingEnabled.mockReturnValue({ enabled: false, loading: false }) })
  const field = (key: string) => screen.getByLabelText(new RegExp(`^${key.replace('.', '\\.')}`)) as HTMLInputElement
  const submit = () => fireEvent.click(screen.getByRole('button', { name: /register.createAccountBtn/ }))

  it('counts one start, the refused field names (never what was typed) and the finish of the same visit', async () => {
    mockRegister.mockResolvedValue(undefined)
    render(<Register onSwitchToLogin={() => {}} />)
    fireEvent.change(field('register.firstName'), { target: { value: 'Jane' } })
    fireEvent.change(field('register.lastName'), { target: { value: 'Doe' } })
    expect(mockEvent.mock.calls.filter(c => (c[0] as any).event === 'start')).toHaveLength(1)
    submit()
    const refused = mockEvent.mock.calls.map(c => c[0] as any).find(e => e.event === 'refused')
    expect(refused.fields).toEqual(expect.arrayContaining(['email', 'phone', 'password', 'terms']))
    expect(refused.fields).not.toContain('firstName')
    expect(JSON.stringify(mockEvent.mock.calls)).not.toContain('Jane')
    fireEvent.change(field('register.email'), { target: { value: 'jane@example.com' } })
    fireEvent.change(field('register.phone'), { target: { value: '9876543210' } })
    fireEvent.change(field('register.password'), { target: { value: 'Password1' } })
    fireEvent.change(field('register.confirmPassword'), { target: { value: 'Password1' } })
    fireEvent.click(document.querySelector('input[type="checkbox"]') as HTMLInputElement)
    submit()
    await waitFor(() => expect(mockEvent.mock.calls.some(c => (c[0] as any).event === 'finished')).toBe(true))
    const keys = new Set(mockEvent.mock.calls.map(c => (c[0] as any).visitKey))
    expect(keys.size).toBe(1)
    expect(JSON.stringify(mockEvent.mock.calls)).not.toMatch(/jane@example|9876543210|Password1/)
  })

  it('a server refusal counts against its field, marked as from the server', async () => {
    mockRegister.mockRejectedValue({ response: { status: 400, data: { success: false, message: 'That email is already registered.', error: { code: 'AU_EMAIL_TAKEN', message: 'x' } } } })
    render(<Register onSwitchToLogin={() => {}} />)
    fireEvent.change(field('register.firstName'), { target: { value: 'Jane' } })
    fireEvent.change(field('register.email'), { target: { value: 'jane@example.com' } })
    fireEvent.change(field('register.phone'), { target: { value: '9876543210' } })
    fireEvent.change(field('register.password'), { target: { value: 'Password1' } })
    fireEvent.change(field('register.confirmPassword'), { target: { value: 'Password1' } })
    fireEvent.click(document.querySelector('input[type="checkbox"]') as HTMLInputElement)
    submit()
    await waitFor(() => expect(mockEvent.mock.calls.some(c => (c[0] as any).source === 'server')).toBe(true))
    const ev = mockEvent.mock.calls.map(c => c[0] as any).find(e => e.source === 'server')
    expect(ev).toMatchObject({ event: 'refused', fields: ['email'] })
  })
})
