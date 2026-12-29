import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ReactNode } from 'react'
import { renderHook, waitFor, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider, useAuth } from './AuthContext'

const mockNavigate = vi.fn()

import i18n from 'i18next'
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  }
})

const wrapper = ({ children }: { children: ReactNode }) => (
  <MemoryRouter>
    <AuthProvider>{children}</AuthProvider>
  </MemoryRouter>
)

describe('AuthContext', () => {
  beforeEach(() => {
    localStorage.clear()
    mockNavigate.mockClear()
    vi.restoreAllMocks()
  })

  it('does not sign in a registration that is waiting for approval', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({ success: true, pending: true }), { status: 201 }))
    const { result } = renderHook(() => useAuth(), { wrapper })

    let reply: unknown
    await act(async () => {
      reply = await result.current.register({ email: 'v@example.com', password: 'x', firstName: 'V', lastName: 'V', role: 'veterinarian' } as Parameters<typeof result.current.register>[0])
    })

    expect(reply).toEqual({ pending: true })
    expect(result.current.isAuthenticated).toBe(false)
    expect(localStorage.getItem('authToken')).toBeNull()
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  describe('persistence on mount', () => {
    it('hydrates from localStorage when both authToken and authUser are present', async () => {
      const storedUser = { id: '1', email: 'vet@example.com', firstName: 'Val', lastName: 'Vet', role: 'veterinarian', roles: ['veterinarian'] }
      localStorage.setItem('authToken', 'stored-token')
      localStorage.setItem('authUser', JSON.stringify(storedUser))

      const { result } = renderHook(() => useAuth(), { wrapper })

      await waitFor(() => expect(result.current.loading).toBe(false))

      expect(result.current.isAuthenticated).toBe(true)
      expect(result.current.token).toBe('stored-token')
      expect(result.current.user).toEqual(storedUser)
    })

    it('stays unauthenticated when authToken is missing', async () => {
      localStorage.setItem('authUser', JSON.stringify({ id: '1', email: 'a@b.com', firstName: 'A', lastName: 'B', role: 'pet_owner' }))

      const { result } = renderHook(() => useAuth(), { wrapper })

      await waitFor(() => expect(result.current.loading).toBe(false))

      expect(result.current.isAuthenticated).toBe(false)
      expect(result.current.user).toBeNull()
      expect(result.current.token).toBeNull()
    })

    it('stays unauthenticated when authUser is missing', async () => {
      localStorage.setItem('authToken', 'orphan-token')

      const { result } = renderHook(() => useAuth(), { wrapper })

      await waitFor(() => expect(result.current.loading).toBe(false))

      expect(result.current.isAuthenticated).toBe(false)
      expect(result.current.user).toBeNull()
    })

    it('stays unauthenticated when localStorage has nothing', async () => {
      const { result } = renderHook(() => useAuth(), { wrapper })

      await waitFor(() => expect(result.current.loading).toBe(false))

      expect(result.current.isAuthenticated).toBe(false)
      expect(result.current.user).toBeNull()
      expect(result.current.token).toBeNull()
    })
  })

  describe('login', () => {
    it('stores auth data, flips isAuthenticated, and navigates to /dashboard on success', async () => {
      const serverUser = { id: '42', email: 'pet@example.com', firstName: 'Pat', lastName: 'Owner', role: 'pet_owner', roles: ['pet_owner'] }
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ data: { token: 'new-token', refreshToken: 'new-refresh', user: serverUser } }),
      }) as any

      const { result } = renderHook(() => useAuth(), { wrapper })
      await waitFor(() => expect(result.current.loading).toBe(false))

      await act(async () => {
        await result.current.login('pet@example.com', 'Password123')
      })

      expect(localStorage.getItem('authToken')).toBe('new-token')
      expect(localStorage.getItem('refreshToken')).toBe('new-refresh')
      expect(JSON.parse(localStorage.getItem('authUser') || '{}')).toEqual(serverUser)
      expect(result.current.isAuthenticated).toBe(true)
      expect(result.current.user).toEqual(serverUser)
      expect(mockNavigate).toHaveBeenCalledWith('/dashboard', { replace: true })
    })

    it('throws and leaves storage/state untouched when the server responds with an error', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({ error: { message: 'Invalid credentials' } }),
      }) as any

      const { result } = renderHook(() => useAuth(), { wrapper })
      await waitFor(() => expect(result.current.loading).toBe(false))

      await expect(
        act(async () => {
          await result.current.login('pet@example.com', 'wrong-password')
        })
      ).rejects.toThrow('Invalid credentials')

      expect(localStorage.getItem('authToken')).toBeNull()
      expect(result.current.isAuthenticated).toBe(false)
      expect(mockNavigate).not.toHaveBeenCalledWith('/dashboard', expect.anything())
    })

    /**
     * A blocked account replies { success:false, accountStatus, message } with NO `error` key.
     * The extraction used to read only data.error, so the real explanation was dropped and the
     * user got the literal string 'Login failed' - identical to a mistyped password. Vets
     * waiting on approval concluded their registration had failed and signed up again.
     */
    describe('blocked account states', () => {
      const PENDING_MSG =
        'Your registration is currently under review by our platform team. ' +
        'You will be notified by email once your credentials have been verified.'

      async function loginExpectingThrow(body: unknown) {
        globalThis.fetch = vi.fn().mockResolvedValue({ ok: false, json: async () => body }) as any
        const { result } = renderHook(() => useAuth(), { wrapper })
        await waitFor(() => expect(result.current.loading).toBe(false))
        let caught: (Error & { accountStatus?: string }) | undefined
        await act(async () => {
          await result.current.login('vet@example.com', 'Password1').catch((e) => { caught = e })
        })
        return caught
      }

      it('surfaces the pending_approval message instead of a bare "Login failed"', async () => {
        const err = await loginExpectingThrow({
          success: false, accountStatus: 'pending_approval', message: PENDING_MSG,
        })
        expect(err?.message).toBe(PENDING_MSG)
        expect(err?.message).not.toBe('Login failed')
      })

      it('passes accountStatus through so the UI can render it as information', async () => {
        const err = await loginExpectingThrow({
          success: false, accountStatus: 'pending_approval', message: PENDING_MSG,
        })
        expect(err?.accountStatus).toBe('pending_approval')
      })

      it('surfaces frozen/suspended messages too', async () => {
        const err = await loginExpectingThrow({
          success: false, accountStatus: 'frozen', message: 'Temporarily restricted.',
        })
        expect(err?.message).toBe('Temporarily restricted.')
        expect(err?.accountStatus).toBe('frozen')
      })

      it('leaves a genuine credential failure unchanged and carries no accountStatus', async () => {
        const err = await loginExpectingThrow({
          success: false,
          message: 'Invalid email or password',
          error: { message: 'Invalid email or password', code: 'UNAUTHORIZED' },
        })
        expect(err?.message).toBe('Invalid email or password')
        expect(err?.accountStatus).toBeUndefined()
      })

      it('falls back to a generic message when the body carries nothing usable', async () => {
        const err = await loginExpectingThrow({ success: false })
        expect(err?.message).toBe(i18n.t('login.fallback.signIn'))
      })
    })
  })

  describe('logout', () => {
    it('clears all auth localStorage keys and navigates to / ', async () => {
      const storedUser = { id: '1', email: 'vet@example.com', firstName: 'Val', lastName: 'Vet', role: 'veterinarian', roles: ['veterinarian'] }
      localStorage.setItem('authToken', 'stored-token')
      localStorage.setItem('authUser', JSON.stringify(storedUser))
      localStorage.setItem('refreshToken', 'stored-refresh')

      globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }) as any

      const { result } = renderHook(() => useAuth(), { wrapper })
      await waitFor(() => expect(result.current.isAuthenticated).toBe(true))

      await act(async () => {
        await result.current.logout()
      })

      expect(localStorage.getItem('authToken')).toBeNull()
      expect(localStorage.getItem('authUser')).toBeNull()
      expect(localStorage.getItem('refreshToken')).toBeNull()
      expect(result.current.isAuthenticated).toBe(false)
      expect(result.current.user).toBeNull()
      expect(mockNavigate).toHaveBeenCalledWith('/')
    })
  })

  describe('hasRole (role visibility)', () => {
    it('checks the roles array when present and non-empty', async () => {
      const storedUser = { id: '1', email: 'multi@example.com', firstName: 'Multi', lastName: 'Role', role: 'veterinarian', roles: ['veterinarian', 'pharmacist'] }
      localStorage.setItem('authToken', 'tok')
      localStorage.setItem('authUser', JSON.stringify(storedUser))

      const { result } = renderHook(() => useAuth(), { wrapper })
      await waitFor(() => expect(result.current.isAuthenticated).toBe(true))

      expect(result.current.hasRole('pharmacist')).toBe(true)
      expect(result.current.hasRole('veterinarian')).toBe(true)
      expect(result.current.hasRole('admin')).toBe(false)
    })

    it('falls back to the single role field when roles array is absent', async () => {
      const storedUser = { id: '2', email: 'single@example.com', firstName: 'Single', lastName: 'Role', role: 'pet_owner' }
      localStorage.setItem('authToken', 'tok')
      localStorage.setItem('authUser', JSON.stringify(storedUser))

      const { result } = renderHook(() => useAuth(), { wrapper })
      await waitFor(() => expect(result.current.isAuthenticated).toBe(true))

      expect(result.current.hasRole('pet_owner')).toBe(true)
      expect(result.current.hasRole('admin')).toBe(false)
    })

    it('returns false for any role when logged out', async () => {
      const { result } = renderHook(() => useAuth(), { wrapper })
      await waitFor(() => expect(result.current.loading).toBe(false))

      expect(result.current.hasRole('admin')).toBe(false)
      expect(result.current.hasRole('pet_owner')).toBe(false)
    })
  })
})
