import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useFeedingLog } from './useFeedingLog'
import { getOutbox, resetOutboxCache } from '../utils/farmOutbox'

const logFeeding = vi.fn()
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u9' } }) }))
vi.mock('../services/api', () => ({ default: { logFeeding: (...a: unknown[]) => logFeeding(...a) } }))

beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); resetOutboxCache() })

describe('useFeedingLog (NUT-102)', () => {
  it('keeps the entry on the phone when the server cannot be reached, under the key already tried', async () => {
    logFeeding.mockRejectedValue(new Error('network'))
    const { result } = renderHook(() => useFeedingLog())
    let out: any
    await act(async () => { out = await result.current.log('a1', { planItemId: 'i1' } as any, 'Bruno - Kibble') })
    expect(out.queued).toBe(true)
    const [item] = getOutbox('u9')
    expect(item).toMatchObject({ kind: 'feeding', label: 'Bruno - Kibble', payload: { animalId: 'a1' } })
    expect(item.id).toBe(logFeeding.mock.calls[0][2])
  })

  it('does not queue what the server refused', async () => {
    logFeeding.mockRejectedValue({ response: { status: 400 } })
    const { result } = renderHook(() => useFeedingLog())
    await expect(result.current.log('a1', {} as any, 'x')).rejects.toBeTruthy()
    expect(getOutbox('u9')).toHaveLength(0)
  })
})
