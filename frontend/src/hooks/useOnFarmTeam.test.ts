import { describe, it, expect, vi, beforeEach } from 'vitest'

const listEnterprises = vi.fn()
vi.mock('../services/api', () => ({ default: { listEnterprises: (...a: unknown[]) => listEnterprises(...a) } }))

import { probeOnFarmTeam, resetOnFarmTeamCache } from './useOnFarmTeam'

describe('is the vet on a farm (VPR-105 menu)', () => {
  beforeEach(() => { listEnterprises.mockReset(); resetOnFarmTeamCache() })

  it('a vet with a farm keeps the farm pages, a clinic vet with none does not', async () => {
    listEnterprises.mockResolvedValueOnce({ data: { items: [{ id: 'f1' }] } })
    expect(await probeOnFarmTeam('vet-a')).toBe(true)
    listEnterprises.mockResolvedValueOnce({ data: { items: [], total: 0 } })
    expect(await probeOnFarmTeam('vet-b')).toBe(false)
  })

  it('remembers the answer per person, and another person asks again', async () => {
    listEnterprises.mockResolvedValue({ data: { items: [] } })
    await probeOnFarmTeam('vet-b'); await probeOnFarmTeam('vet-b')
    expect(listEnterprises).toHaveBeenCalledTimes(1)
    await probeOnFarmTeam('vet-c')
    expect(listEnterprises).toHaveBeenCalledTimes(2)
  })

  it('a failed check never hides the pages, and is asked again next time', async () => {
    listEnterprises.mockRejectedValueOnce(new Error('offline'))
    expect(await probeOnFarmTeam('vet-d')).toBe(true)
    listEnterprises.mockResolvedValueOnce({ data: { items: [] } })
    expect(await probeOnFarmTeam('vet-d')).toBe(false)
  })
})
