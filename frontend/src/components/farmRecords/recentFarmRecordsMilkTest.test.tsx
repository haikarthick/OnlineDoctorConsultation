import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import RecentFarmRecords from './RecentFarmRecords'

/** NUT-251: the vet's farm card shows the latest milk test the farm wrote on a milk entry (fat, protein, cell count). */
const t = ((key: string, o?: any) => (o && o.value !== undefined ? `${key}|${o.value}|${o.date}` : (o && o.defaultValue !== undefined ? o.defaultValue : key))) as any
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t }) }))
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'v1' } }) }))
vi.mock('../../hooks/useFarmRecordsEnabled', () => ({ useFarmRecordsEnabled: () => ({ enabled: true }) }))
vi.mock('../shared/AuthorLine', () => ({ default: () => null }))
const fields = [
  { key: 'quantity', type: 'number' },
  { key: 'fatPct', type: 'number', unit: '%', section: 'test' },
  { key: 'cellCount', type: 'number', section: 'test' },
]
vi.mock('../../context/MasterDataContext', () => ({
  useMasterData: () => ({ recordTypeEntry: () => ({ code: 'milk', icon: '🥛', label: 'Milk', fields }), resolveLabel: (e: any) => e.label }),
}))
const listFarmRecords = vi.fn()
vi.mock('../../services/api', () => ({ default: { listFarmRecords: (...a: unknown[]) => listFarmRecords(...a) } }))

describe('vet farm card - milk test line', () => {
  it('shows the latest entry that has test results, with its date; entries without results do not hide it', async () => {
    listFarmRecords.mockResolvedValue({ data: { items: [
      { id: 'r1', recordType: 'milk', recordDate: '2026-12-23', quantity: 8, unit: 'L', detail: {} },
      { id: 'r2', recordType: 'milk', recordDate: '2026-12-21', quantity: 7, unit: 'L', detail: { fatPct: 5.4, cellCount: 450 } },
    ] } })
    const { container } = render(<RecentFarmRecords animalId="a1" />)
    await screen.findByText('Milk')
    const line = container.querySelector('.recent-farm-record-test')
    expect(line?.textContent).toBe('farmRecords.recent.test|fatPct 5.4 % · cellCount 450|2026-12-21')
  })

  it('no milk test written: no test line', async () => {
    listFarmRecords.mockResolvedValue({ data: { items: [{ id: 'r1', recordType: 'milk', recordDate: '2026-12-23', quantity: 8, unit: 'L', detail: {} }] } })
    const { container } = render(<RecentFarmRecords animalId="a1" />)
    await screen.findByText('Milk')
    expect(container.querySelector('.recent-farm-record-test')).toBeNull()
  })
})
