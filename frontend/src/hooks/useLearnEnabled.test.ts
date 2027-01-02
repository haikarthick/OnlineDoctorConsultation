import { describe, it, expect, vi, beforeEach } from 'vitest'

const learnMe = vi.fn()
vi.mock('../services/api', () => ({ default: { learnMe: (...a: unknown[]) => learnMe(...a) } }))

import { probeLearnEnabled, resetLearnEnabledCache } from './useLearnEnabled'

/** BLG-001: the Learn menu entry follows `blog.enabled`, and a failed probe never hides Learn (it is on by default). */
describe('probeLearnEnabled', () => {
  beforeEach(() => { resetLearnEnabledCache(); learnMe.mockReset() })

  it('is off only when the server says Learn is switched off', async () => {
    learnMe.mockResolvedValue({ data: { enabled: false } })
    await expect(probeLearnEnabled()).resolves.toBe(false)
  })

  it('is on when the server says so or says nothing', async () => {
    learnMe.mockResolvedValue({ data: { enabled: true } })
    await expect(probeLearnEnabled()).resolves.toBe(true)
    resetLearnEnabledCache(); learnMe.mockResolvedValue({})
    await expect(probeLearnEnabled()).resolves.toBe(true)
  })

  it('stays on when the probe fails (offline, server trouble), even if it throws at once', async () => {
    learnMe.mockRejectedValue(new Error('Network Error'))
    await expect(probeLearnEnabled()).resolves.toBe(true)
    resetLearnEnabledCache(); learnMe.mockImplementation(() => { throw new Error('boom') })
    await expect(probeLearnEnabled()).resolves.toBe(true)
  })

  it('asks the server once per page session', async () => {
    learnMe.mockResolvedValue({ data: { enabled: true } })
    await probeLearnEnabled(); await probeLearnEnabled()
    expect(learnMe).toHaveBeenCalledTimes(1)
  })
})
