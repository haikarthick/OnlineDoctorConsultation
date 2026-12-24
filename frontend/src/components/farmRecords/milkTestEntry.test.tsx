import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import RecordEntrySheet from './RecordEntrySheet'
import { firstOutOfRange, savedSectionValues, sectionSummary, splitSections, type FarmRecord, type RecordSubject } from './recordShared'

/** NUT-078: optional milk test results on the milk entry - folded away, bounded, kept when the entry is corrected. */
// A field's own refusal falls back to the general one (as i18next does when the field has no sentence of its own).
const t = ((key: string, o?: any) => (key.startsWith('farmRecords.outOfRangeByField.') && key !== 'farmRecords.outOfRangeByField.cellCount' && o?.defaultValue ? o.defaultValue : key)) as any
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t }) }))

const save = vi.fn()
const list = vi.fn()
vi.mock('../../services/api', () => ({
  default: {
    saveFarmRecord: (...a: unknown[]) => save(...a), saveGroupEvent: vi.fn(), listFarmRecords: (...a: unknown[]) => list(...a),
    listFeeds: () => Promise.resolve({ data: { items: [] } }), nutritionOverview: vi.fn(), groupFeeding: vi.fn(), groupRation: vi.fn(),
    animalWithdrawal: () => Promise.resolve({ data: null }), getGroupWithdrawal: () => Promise.resolve({ data: null }), feedCourses: () => Promise.resolve({ data: [] }),
  },
}))
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'farmer' } }) }))
vi.mock('../../context/SettingsContext', () => ({ useSettings: () => ({ formatCurrency: (n: number) => `Rs${n}` }) }))
vi.mock('../../hooks/useNutritionEnabled', () => ({ useNutritionEnabled: () => ({ enabled: false, loading: false }) }))
vi.mock('../../hooks/useFarmOutbox', () => ({ useFarmOutbox: () => ({ items: [], waiting: 0, refused: 0, flush: vi.fn(), add: vi.fn(), discard: vi.fn(), retry: vi.fn() }) }))

const MILK_FIELDS = [
  { key: 'session', type: 'choice', options: ['am', 'pm'], required: true },
  { key: 'quantity', type: 'number', required: true },
  { key: 'fatPct', type: 'number', unit: '%', min: 0.5, max: 15, section: 'test' },
  { key: 'proteinPct', type: 'number', unit: '%', min: 1, max: 10, section: 'test' },
  { key: 'cellCount', type: 'number', min: 1, max: 20000, section: 'test' },
]
const MILK = { code: 'milk', kind: 'daily', label: 'Milk', labelKey: null, icon: 'M', unit: 'L', fields: MILK_FIELDS }
vi.mock('../../hooks/useFarmProfile', () => ({
  useFarmProfile: () => ({ profile: { recordTypes: [{ code: 'milk', kind: 'daily', unit: 'L', subjects: ['animal', 'group'] }], waterQualityRanges: {} }, ready: true }),
}))
vi.mock('../../context/MasterDataContext', () => ({
  useMasterData: () => ({ recordTypeEntry: (c: string) => (c === 'milk' ? MILK : undefined), resolveLabel: (e: any) => e.label, farmMaster: { recordTypes: [{ code: 'milk', kind: 'daily', unit: 'L' }] } }),
}))

const cow: RecordSubject = { kind: 'animal', id: 'a1', name: 'Lakshmi', enterpriseId: 'e1', speciesCode: 'Cattle', animalClass: 'cattle_cow', gender: 'female', managementMode: 'individual', groupType: null }
const input = (label: string) => screen.getByLabelText(label) as HTMLInputElement

beforeEach(() => {
  vi.clearAllMocks()
  list.mockResolvedValue({ data: { items: [] } })
  save.mockResolvedValue({ data: { id: 'r1', replaced: false } })
})

describe('milk entry - test results', () => {
  it('the test results are folded under one optional heading; the daily entry asks for nothing more than before', () => {
    const { container } = render(<RecordEntrySheet subject={cow} date="2026-12-24" records={[]} onClose={() => {}} onSaved={() => {}} />)
    const section = container.querySelector('details.record-section') as HTMLDetailsElement
    expect(section).not.toBeNull()
    expect(section.open).toBe(false)
    expect(screen.getByText('farmRecords.sections.test.title')).toBeInTheDocument()
    expect(section.contains(input('farmRecords.fields.cellCount'))).toBe(true)
    expect(section.contains(input('Milk'))).toBe(false)
  })

  it('saves litres alone exactly as before, and the test results with them when written', async () => {
    render(<RecordEntrySheet subject={cow} date="2026-12-24" records={[]} onClose={() => {}} onSaved={() => {}} />)
    fireEvent.change(input('Milk'), { target: { value: '6' } })
    fireEvent.click(screen.getByText('farmRecords.save'))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(save.mock.calls[0][0].detail).toBeUndefined()

    fireEvent.change(input('farmRecords.fields.fatPct'), { target: { value: '4.1' } })
    fireEvent.change(input('farmRecords.fields.cellCount'), { target: { value: '350' } })
    fireEvent.click(screen.getByText('farmRecords.save'))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    expect(save.mock.calls[1][0]).toMatchObject({ quantity: 6, detail: { fatPct: 4.1, cellCount: 350 } })
  })

  it('a fat % outside 0.5 - 15 is said before saving and nothing is sent', async () => {
    render(<RecordEntrySheet subject={cow} date="2026-12-24" records={[]} onClose={() => {}} onSaved={() => {}} />)
    fireEvent.change(input('Milk'), { target: { value: '6' } })
    fireEvent.change(input('farmRecords.fields.fatPct'), { target: { value: '41' } })
    expect(screen.getByText('farmRecords.outOfRange')).toBeInTheDocument()
    fireEvent.click(screen.getByText('farmRecords.save'))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('farmRecords.outOfRange'))
    expect(save).not.toHaveBeenCalled()
  })

  it('correcting the litres later keeps the test results written earlier, and shows them open', async () => {
    const earlier: FarmRecord = { id: 'r9', enterpriseId: 'e1', animalId: 'a1', groupId: null, recordType: 'milk', recordDate: '2026-12-24', session: 'am',
      quantity: 6, unit: 'L', detail: { fatPct: 4.1, cellCount: 350 } }
    const { container } = render(<RecordEntrySheet subject={cow} date="2026-12-24" records={[earlier, { ...earlier, id: 'r10', session: 'pm' }]} onClose={() => {}} onSaved={() => {}} />)
    await waitFor(() => expect(input('farmRecords.fields.fatPct').value).toBe('4.1'))
    expect((container.querySelector('details.record-section') as HTMLDetailsElement).open).toBe(true)
    fireEvent.change(input('Milk'), { target: { value: '7' } })
    fireEvent.click(screen.getByText('farmRecords.update'))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(save.mock.calls[0][0]).toMatchObject({ quantity: 7, detail: { fatPct: 4.1, cellCount: 350 } })
  })
})

describe('record field helpers', () => {
  it('splits folded fields from the main ones, in order', () => {
    const { main, sections } = splitSections(MILK_FIELDS)
    expect(main.map(f => f.key)).toEqual(['session', 'quantity'])
    expect(sections).toEqual([{ name: 'test', fields: MILK_FIELDS.slice(2) }])
  })
  it('a cell count typed in full (3,50,000) is told it is written in thousands', () => {
    render(<RecordEntrySheet subject={cow} date="2026-12-24" records={[]} onClose={() => {}} onSaved={() => {}} />)
    fireEvent.change(input('Milk'), { target: { value: '6' } }) // a missing amount is said first
    fireEvent.change(input('farmRecords.fields.cellCount'), { target: { value: '350000' } })
    expect(screen.getByText('farmRecords.outOfRangeByField.cellCount')).toBeInTheDocument()
  })
  it('finds the first number outside its bounds, and ignores empty ones', () => {
    expect(firstOutOfRange(MILK_FIELDS, { quantity: '6', fatPct: '' })).toBeNull()
    expect(firstOutOfRange(MILK_FIELDS, { quantity: '6', proteinPct: '0,5' })).toEqual({ key: 'proteinPct', min: 1, max: 10 })
    expect(firstOutOfRange(MILK_FIELDS, { quantity: '600' })).toBeNull() // an unbounded field is never judged here
  })
  it('a list line names only what was written', () => {
    const label = (k: string) => ({ fatPct: 'Fat', proteinPct: 'Protein', cellCount: 'Cells' } as Record<string, string>)[k]
    expect(sectionSummary(MILK_FIELDS, { fatPct: 4.1, cellCount: 350 }, label)).toBe('Fat 4.1 % · Cells 350')
    expect(sectionSummary(MILK_FIELDS, {}, label)).toBe('')
  })
  it('prefills only the empty folded fields from the saved entry', () => {
    const rec = { detail: { fatPct: 4.1, cellCount: 350 } } as unknown as FarmRecord
    expect(savedSectionValues(MILK_FIELDS, rec, { cellCount: '200' })).toEqual({ fatPct: '4.1' })
    expect(savedSectionValues(MILK_FIELDS, undefined, {})).toEqual({})
  })
})
