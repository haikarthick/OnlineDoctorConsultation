import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import TreatmentsCard from './TreatmentsCard'
import ClearHoldSheet from './ClearHoldSheet'
import { mayGiveMilkOrEggs, openHoldReadyToClear } from '../../utils/withdrawal'
import type { FarmMaster } from '../../utils/farmProfile/resolveFarmProfile'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string, o?: Record<string, unknown>) => (o ? `${k} ${JSON.stringify(o)}` : k), i18n: { language: 'en' } }),
}))
vi.mock('../../hooks/useFarmOutbox', () => ({ useFarmOutbox: () => ({ items: [], waiting: 0, refused: 0, flush: vi.fn(), add: vi.fn(), discard: vi.fn(), retry: vi.fn() }) }))
const mockApi = vi.hoisted(() => ({ farmTreatments: vi.fn(), clearMilkHold: vi.fn(), clearPrescriptionMilkHold: vi.fn(), correctSelfTreatmentCourse: vi.fn(), correctTreatmentCourse: vi.fn() }))
vi.mock('../../services/api', () => ({ default: mockApi }))
vi.mock('react-router-dom', async (orig) => ({ ...(await orig() as object), Link: ({ to, children, ...p }: any) => <a href={to} {...p}>{children}</a> }))
afterEach(() => { cleanup(); vi.clearAllMocks() })

const sp = (code: string, milk: boolean, eggs: boolean) => ({ code, farmSegment: 'dairy', producesMilk: milk, producesEggs: eggs } as any)
const master: FarmMaster = {
  species: [sp('cattle', true, false), sp('poultry', false, true), sp('pig', false, false)],
  classes: [
    { speciesCode: 'cattle', value: 'bull', impliedGender: 'male' } as any,
    { speciesCode: 'cattle', value: 'heifer', impliedGender: 'female' } as any,
    { speciesCode: 'cattle', value: 'bullock', impliedGender: 'male' } as any,
  ],
  groupTypes: [
    { speciesCode: 'cattle', farmSegment: null, value: 'bullocks', managementMode: 'individual', suggestedClass: 'bullock', yieldsMilk: false, yieldsEggs: false, sortOrder: 1 } as any,
    { speciesCode: 'cattle', farmSegment: null, value: 'heifers', managementMode: 'individual', suggestedClass: 'heifer', yieldsMilk: false, yieldsEggs: false, sortOrder: 2 } as any,
    { speciesCode: 'poultry', farmSegment: null, value: 'broilers', managementMode: 'batch', suggestedClass: null, yieldsMilk: false, yieldsEggs: false, sortOrder: 1 } as any,
    { speciesCode: 'poultry', farmSegment: null, value: 'layers', managementMode: 'batch', suggestedClass: null, yieldsMilk: false, yieldsEggs: true, sortOrder: 2 } as any,
  ],
  recordTypes: [],
}

describe('HP-045 the "not for milking or laying animals" choice is offered by master data, not by species alone', () => {
  it('a bull, a bullock herd, a broiler batch and a pig get none; a heifer, a cow, a layer batch and an unknown species do', () => {
    expect(mayGiveMilkOrEggs(master, { isGroup: false, species: 'cattle', animalClass: 'bull', gender: 'female' })).toBe(false)
    expect(mayGiveMilkOrEggs(master, { isGroup: false, species: 'cattle', gender: 'male' })).toBe(false)
    expect(mayGiveMilkOrEggs(master, { isGroup: false, species: 'cattle', animalClass: 'heifer' })).toBe(true)
    expect(mayGiveMilkOrEggs(master, { isGroup: false, species: 'cattle', gender: 'female' })).toBe(true)
    expect(mayGiveMilkOrEggs(master, { isGroup: true, species: 'cattle', groupType: 'bullocks' })).toBe(false)
    expect(mayGiveMilkOrEggs(master, { isGroup: true, species: 'cattle', groupType: 'heifers' })).toBe(true)
    expect(mayGiveMilkOrEggs(master, { isGroup: true, species: 'poultry', groupType: 'broilers' })).toBe(false)
    expect(mayGiveMilkOrEggs(master, { isGroup: true, species: 'poultry', groupType: 'layers' })).toBe(true)
    expect(mayGiveMilkOrEggs(master, { isGroup: false, species: 'pig' })).toBe(false)
    expect(mayGiveMilkOrEggs(master, { isGroup: false, species: 'yak' })).toBe(true)
  })
})

describe('HP-050 the vet clears an open hold from their Prescriptions list', () => {
  it('is offered only after the LAST marked line\'s last dose (the server waits for the longest line)', () => {
    expect(openHoldReadyToClear([{ milkOpen: true, lastDose: '2026-12-20' }, { milkOpen: true, lastDose: '2027-01-05' }], '2026-12-30')).toBe(false)
    expect(openHoldReadyToClear([{ milkOpen: true, lastDose: '2026-12-20' }, { milkOpen: false, lastDose: '2027-01-05' }], '2026-12-30')).toBe(true)
    expect(openHoldReadyToClear([{ milkOpen: true, lastDose: null }], '2026-12-30')).toBe(false)
    expect(openHoldReadyToClear([], '2026-12-30')).toBe(false)
  })

  it('speaks in the vet\'s words and, when the vet\'s access has ended, says who can clear it instead', async () => {
    const err = Object.assign(new Error('x'), { response: { status: 403, data: { message: 'no', error: { message: 'no', code: 'RECORD_ACCESS_DENIED' } } } })
    const onConfirm = vi.fn().mockRejectedValue(err)
    render(<ClearHoldSheet target={{ medicine: 'Enrofloxacin', name: 'Gauri', produce: 'milk' }} defaultVetName="Dr Meena" asVet onClose={vi.fn()} onConfirm={onConfirm} />)
    expect(screen.getByText(/withdrawal.clearTitleVet/)).toBeTruthy()
    expect((screen.getByDisplayValue('Dr Meena') as HTMLInputElement).value).toBe('Dr Meena')
    fireEvent.click(screen.getByTestId('clear-milk-hold-confirm'))
    expect((await screen.findByRole('alert')).textContent).toBe('withdrawal.clearVetNoAccess')
    expect(screen.getByTestId('clear-milk-hold-confirm').textContent).toBe('withdrawal.clearConfirmVet')
  })
})

describe('HP-041 domain review: Daily records lists one open hold per prescription and keeps "stopped early"', () => {
  const row = (over: Record<string, unknown>) => ({ animalId: null, groupId: 'g1', name: 'Milking line', what: 'milk', until: '9999-12-31', inDays: 2900000, source: 'prescription', sourceId: 'rx1', open: true, produce: 'milk', lastDose: '2026-12-01', ...over })

  it('two marked lines of one prescription are one row naming both medicines', async () => {
    mockApi.farmTreatments.mockResolvedValue({ data: { underWithdrawal: [row({ medicine: 'Enrofloxacin' }), row({ medicine: 'Oxytetracycline' })], history: [], mayClearHold: true } })
    render(<TreatmentsCard farmId="f1" subjects={[]} />)
    await screen.findByText(/withdrawal.holdMilkOpen/)
    expect(screen.getAllByTestId('clear-milk-hold')).toHaveLength(1)
    expect(screen.getByText(/withdrawal.because/).textContent).toContain('Enrofloxacin, Oxytetracycline')
    expect(screen.getAllByText('withdrawal.stoppedEarly')).toHaveLength(1)
  })

  it('no Clear button while doses are still being given', async () => {
    mockApi.farmTreatments.mockResolvedValue({ data: { underWithdrawal: [row({ medicine: 'Enrofloxacin', lastDose: '2999-01-01' })], history: [], mayClearHold: true } })
    render(<TreatmentsCard farmId="f1" subjects={[]} />)
    await waitFor(() => expect(screen.getByTestId('clear-after-last-dose')).toBeTruthy())
    expect(screen.queryByTestId('clear-milk-hold')).toBeNull()
  })
})

describe('HP-049 / HP-050 journey finding 2026-12-31: Clear is offered only from the day the server accepts it', () => {
  it('the vet\'s list waits for the admin minimum the server sends', () => {
    const lines = [{ milkOpen: true, lastDose: '2026-12-28' }]
    expect(openHoldReadyToClear(lines, '2026-12-31', '2027-01-04')).toBe(false)
    expect(openHoldReadyToClear(lines, '2027-01-04', '2027-01-04')).toBe(true)
  })

  it('Daily records says from which day instead of a button that is always refused', async () => {
    mockApi.farmTreatments.mockResolvedValue({ data: { underWithdrawal: [{ animalId: null, groupId: 'g1', name: 'Milking line', what: 'milk', until: '9999-12-31', inDays: 2900000, medicine: 'Enrofloxacin', source: 'self', sourceId: 's1', open: true, produce: 'milk', lastDose: '2026-12-01', clearFrom: '2999-01-01' }], history: [], mayClearHold: true } })
    render(<TreatmentsCard farmId="f1" subjects={[]} />)
    await waitFor(() => expect(screen.getByTestId('clear-from')).toBeTruthy())
    expect(screen.queryByTestId('clear-milk-hold')).toBeNull()
  })
})

describe('completeness audit 2026-12-31: Daily records', () => {
  const held = { animalId: null, groupId: 'g1', name: 'Milking line', what: 'milk', until: '9999-12-31', inDays: 2900000, medicine: 'Oxytetracycline', source: 'self', sourceId: 's1', open: true, produce: 'milk', lastDose: '2026-12-01' }

  it('a campaign still marked running says to finish it first, with no Clear button', async () => {
    mockApi.farmTreatments.mockResolvedValue({ data: { underWithdrawal: [{ ...held, campaignRunning: true }], history: [], mayClearHold: true } })
    render(<TreatmentsCard farmId="f1" subjects={[]} />)
    await waitFor(() => expect(screen.getByTestId('clear-after-campaign')).toBeTruthy())
    expect(screen.queryByTestId('clear-milk-hold')).toBeNull()
  })

  it('HP-046: every open hold offers a way to reach a vet', async () => {
    mockApi.farmTreatments.mockResolvedValue({ data: { underWithdrawal: [held], history: [], mayClearHold: false } })
    render(<TreatmentsCard farmId="f1" subjects={[]} />)
    const link = await screen.findByTestId('open-hold-ask-vet')
    expect(link.getAttribute('href')).toBe('/find-doctor')
  })
})
