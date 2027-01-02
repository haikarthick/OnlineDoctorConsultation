import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'

const updateProfile = vi.fn(() => Promise.resolve({}))
vi.mock('../services/api', () => ({ default: { updateProfile: (...a: unknown[]) => updateProfile(...(a as [])) } }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'ta', resolvedLanguage: 'ta' } }) }))

/** EN-16: leaving an access tab happens once, and an access tab never saves the admin's browser language onto the person's account. */
describe('access tab', () => {
  beforeEach(() => { sessionStorage.clear(); updateProfile.mockClear(); vi.resetModules() })

  it('leaves once, however many refused reads come back', async () => {
    const { startLeaving } = await import('./accessSession')
    expect(startLeaving()).toBe(true)
    expect(startLeaving()).toBe(false)
    expect(startLeaving()).toBe(false)
  })

  it('stays "leaving" after the token is gone, so a late refused read is not taken for an ordinary sign-out', async () => {
    vi.stubGlobal('location', { ...window.location, assign: vi.fn() })
    sessionStorage.setItem('accessToken', 't')
    const { startLeaving, backToAdmin, isLeaving, accessToken } = await import('./accessSession')
    expect(isLeaving()).toBe(false)
    startLeaving(); backToAdmin()
    expect(accessToken()).toBeNull()
    expect(isLeaving()).toBe(true)
    vi.unstubAllGlobals()
  })

  it('backToAdmin drops the access token and goes to the Users screen', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    sessionStorage.setItem('accessToken', 't'); sessionStorage.setItem('accessInfo', '{}')
    const { backToAdmin, accessToken } = await import('./accessSession')
    backToAdmin()
    expect(accessToken()).toBeNull()
    expect(assign).toHaveBeenCalledWith('/admin/users')
    vi.unstubAllGlobals()
  })

  it('a person signed in as themselves keeps their language on the account', async () => {
    const { useSaveLanguage } = await import('../hooks/useSaveLanguage')
    renderHook(() => useSaveLanguage('u1'))
    expect(updateProfile).toHaveBeenCalledWith({ language: 'ta' })
  })

  it('an admin access tab never writes the language onto the person', async () => {
    sessionStorage.setItem('accessToken', 'act-token')
    const { useSaveLanguage } = await import('../hooks/useSaveLanguage')
    renderHook(() => useSaveLanguage('person-1'))
    expect(updateProfile).not.toHaveBeenCalled()
  })
})
