import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import GroupFeedingCard from './GroupFeedingCard'

/**
 * NUT-255: a herd of cattle / buffalo shows its ration card, and under it the herd's open alerts - the pooled milk test
 * (and the feed-against-ration alerts, which until now reached people only as a notification).
 */
const t = ((key: string, p?: Record<string, unknown>) => (p && 'cellCount' in p ? `${key}:${p.cellCount}/${p.limit}` : key)) as any
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t, i18n: { language: 'en', exists: () => false } }) }))
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('../../hooks/useNutritionEnabled', () => ({ useNutritionEnabled: () => ({ enabled: true }) }))
vi.mock('./HerdRationCard', () => ({ default: () => <section>herd ration card</section> }))

const groupFeeding = vi.fn()
vi.mock('../../services/api', () => ({
  default: { groupFeeding: (...a: unknown[]) => groupFeeding(...a), setNutritionFlagStatus: vi.fn() },
}))

beforeEach(() => { vi.clearAllMocks() })

const herdAlert = { id: 'f1', type: 'herd_milk_cells_high', severity: 'watch', params: { cellCount: 520, limit: 400, date: '2026-12-23' } }

describe('herd milk test alert on the herd feed card', () => {
  it('shows the ration card and, under it, the pooled milk alert with the count and the herd limit', async () => {
    groupFeeding.mockResolvedValue({ data: { status: 'herd_ration', group: { id: 'g1' }, model: 'ruminant_dm', flags: [herdAlert], canAct: true } })
    render(<GroupFeedingCard groupId="g1" />)
    await waitFor(() => expect(screen.getByText('herd ration card')).toBeTruthy(), { timeout: 2000 })
    expect(screen.getByText('nutrition.flags.herd_milk_cells_high.title:520/400')).toBeTruthy()
    expect(screen.getByText('nutrition.flags.seen')).toBeTruthy()
  })

  it('a viewer who may not record sees the alert without Seen / Not right', async () => {
    groupFeeding.mockResolvedValue({ data: { status: 'herd_ration', group: { id: 'g1' }, model: 'ruminant_dm', flags: [herdAlert], canAct: false } })
    render(<GroupFeedingCard groupId="g1" />)
    await waitFor(() => expect(screen.getByText('nutrition.flags.herd_milk_cells_high.title:520/400')).toBeTruthy(), { timeout: 2000 })
    expect(screen.queryByText('nutrition.flags.seen')).toBeNull()
  })

  it('a herd with no open alert shows only its ration card', async () => {
    groupFeeding.mockResolvedValue({ data: { status: 'herd_ration', group: { id: 'g1' }, model: 'ruminant_dm', flags: [], canAct: true } })
    render(<GroupFeedingCard groupId="g1" />)
    await waitFor(() => expect(screen.getByText('herd ration card')).toBeTruthy(), { timeout: 2000 })
    expect(screen.queryByText('nutrition.flags.title')).toBeNull()
  })

  it('a pooled test with no herd limit for the species (goats, a mixed herd) says so and sends the farmer to the vet - never silence', async () => {
    groupFeeding.mockResolvedValue({ data: { status: 'herd_ration', group: { id: 'g1' }, model: 'ruminant_dm', flags: [], canAct: true, milkTestNoLimit: { cellCount: 900, date: '2026-12-20' } } })
    render(<GroupFeedingCard groupId="g1" />)
    await waitFor(() => expect(screen.getByText('nutrition.flags.herdMilkNoLimit.body:900/undefined')).toBeTruthy(), { timeout: 2000 })
  })
})
