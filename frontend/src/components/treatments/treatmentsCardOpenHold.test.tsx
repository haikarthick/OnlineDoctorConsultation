import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import TreatmentsCard from './TreatmentsCard'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string, o?: Record<string, unknown>) => (o ? `${k} ${JSON.stringify(o)}` : k), i18n: { language: 'en' } }),
}))
vi.mock('../../hooks/useFarmOutbox', () => ({ useFarmOutbox: () => ({ items: [], waiting: 0, refused: 0, flush: vi.fn(), add: vi.fn(), discard: vi.fn(), retry: vi.fn() }) }))
const mockApi = vi.hoisted(() => ({ farmTreatments: vi.fn(), clearMilkHold: vi.fn(), clearPrescriptionMilkHold: vi.fn(), correctSelfTreatmentCourse: vi.fn(), correctTreatmentCourse: vi.fn() }))
vi.mock('../../services/api', () => ({ default: mockApi }))
vi.mock('react-router-dom', async (orig) => ({ ...(await orig() as object), Link: ({ to, children, ...p }: any) => <a href={to} {...p}>{children}</a> }))

afterEach(() => { cleanup(); vi.clearAllMocks() })

const open = { animalId: null, groupId: 'g1', name: 'Milking line', what: 'milk', until: '9999-12-31', inDays: 2900000, medicine: 'Enrofloxacin', source: 'self', sourceId: 's1', open: true, produce: 'milk' }
const dated = { ...open, what: 'meat', until: '2027-01-05', inDays: 6, open: false }

describe('HP-041 Medicines and withdrawal: a milk / egg hold with no end date', () => {
  it('says "until cleared" and offers a clear action instead of "stopped early"; meat keeps its date', async () => {
    mockApi.farmTreatments.mockResolvedValue({ data: { underWithdrawal: [open, dated], history: [], mayClearHold: true } })
    const { container } = render(<TreatmentsCard farmId="f1" subjects={[]} />)
    await screen.findByText(/withdrawal.holdMilkOpen/)
    expect(screen.getByText(/withdrawal.holdMilkOpen/).textContent).toContain('withdrawal.produce.milk')
    expect(container.textContent).not.toContain('9999')
    expect(screen.getAllByTestId('clear-milk-hold')).toHaveLength(1)
    // domain review 2026-12-30: the last dose decides when the open hold may be cleared, so "stopped early" stays on it too
    expect(screen.getAllByText('withdrawal.stoppedEarly')).toHaveLength(2)
  })

  it('clearing asks first (on the vet\'s word), then clears and reloads; a refusal is said in words', async () => {
    mockApi.farmTreatments.mockResolvedValue({ data: { underWithdrawal: [open], history: [], mayClearHold: true } })
    mockApi.clearMilkHold.mockResolvedValueOnce({ success: true })
    render(<TreatmentsCard farmId="f1" subjects={[]} />)
    fireEvent.click(await screen.findByTestId('clear-milk-hold'))
    expect(screen.getByText(/withdrawal.clearTitle/)).toBeTruthy()
    expect(mockApi.clearMilkHold).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('withdrawal.clearVetName'), { target: { value: 'Dr Meena' } })
    fireEvent.click(screen.getByTestId('clear-milk-hold-confirm'))
    await waitFor(() => expect(mockApi.clearMilkHold).toHaveBeenCalledWith('s1', { vetName: 'Dr Meena', note: undefined }))
    await waitFor(() => expect(mockApi.farmTreatments).toHaveBeenCalledTimes(2))

    mockApi.clearMilkHold.mockRejectedValueOnce({ response: { status: 409, data: { error: { code: 'WD_NO_OPEN_HOLD', message: 'already cleared' } } } })
    fireEvent.click(await screen.findByTestId('clear-milk-hold'))
    fireEvent.click(screen.getByTestId('clear-milk-hold-confirm'))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).not.toMatch(/409|status code/i)
  })

  it('history says the held days and the day it was cleared, never the placeholder date', async () => {
    mockApi.farmTreatments.mockResolvedValue({ data: { underWithdrawal: [], history: [{ source: 'self', sourceId: 's1', medicine: 'Enrofloxacin', kind: 'medicine', startedOn: '2026-12-01', lastDose: '2026-12-01', milkUntil: '2026-12-19', meatUntil: null, name: 'Milking line', treatmentDays: 1, milkClearedOn: '2026-12-20', produce: 'milk', clearedByName: 'Ravi Kumar', clearVetName: 'Dr Meena', clearNote: 'milk test clear' }] } })
    const { container } = render(<TreatmentsCard farmId="f1" subjects={[]} />)
    await screen.findByText(/withdrawal.clearedLine/)
    expect(container.textContent).not.toContain('9999')
    // the evidence is shown, not only kept (audit 2026-12-30), and the words follow what the animal gives
    expect(container.textContent).toContain('withdrawal.clearedBy')
    expect(container.textContent).toContain('withdrawal.clearedVet')
    expect(container.textContent).toContain('withdrawal.clearedNote')
  })

  it('a farm worker sees why they cannot clear the hold and whom to ask, never a button that always refuses', async () => {
    mockApi.farmTreatments.mockResolvedValue({ data: { underWithdrawal: [open], history: [], mayClearHold: false } })
    render(<TreatmentsCard farmId="f1" subjects={[]} />)
    expect(await screen.findByTestId('clear-ask-owner')).toBeTruthy()
    expect(screen.queryByTestId('clear-milk-hold')).toBeNull()
  })
})

describe('HP-041 a farmer\'s own treatment: "not for milking or laying animals"', () => {
  it('ticking it asks no milk / egg days and sends the open hold', async () => {
    mockApi.farmTreatments.mockResolvedValue({ data: { underWithdrawal: [], history: [] } })
    ;(mockApi as any).addSelfTreatment = vi.fn().mockResolvedValue({ data: { id: 'x' } })
    render(<TreatmentsCard farmId="f1" subjects={[{ kind: 'animal', id: 'a1', name: 'Gauri' } as any]} />)
    fireEvent.click(await screen.findByText('withdrawal.treatedMyself'))
    fireEvent.change(screen.getByLabelText('withdrawal.selfWho'), { target: { value: 'animal:a1' } })
    fireEvent.change(screen.getByLabelText('withdrawal.medicineName'), { target: { value: 'Enrofloxacin' } })
    fireEvent.change(screen.getByLabelText('withdrawal.treatmentDays'), { target: { value: '3' } })
    fireEvent.click(screen.getByTestId('self-not-for-milk').querySelector('input') as HTMLInputElement)
    expect(screen.getByText('withdrawal.selfNotForMilkHint')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('withdrawal.meatDays'), { target: { value: '7' } })
    fireEvent.click(screen.getByText('withdrawal.save'))
    await waitFor(() => expect((mockApi as any).addSelfTreatment).toHaveBeenCalled())
    expect((mockApi as any).addSelfTreatment.mock.calls[0][1]).toMatchObject({ animalId: 'a1', notForMilkOrEggs: true, withdrawalMilkDays: 0, withdrawalMeatDays: 7 })
  })

  it('is not offered for an animal or herd that gives neither milk nor eggs (pigs keep their meat days)', async () => {
    mockApi.farmTreatments.mockResolvedValue({ data: { underWithdrawal: [], history: [], produceBySubject: { g1: 'none' } } })
    render(<TreatmentsCard farmId="f1" subjects={[{ kind: 'group', id: 'g1', name: 'Pig pen' } as any]} />)
    fireEvent.click(await screen.findByText('withdrawal.treatedMyself'))
    fireEvent.change(screen.getByLabelText('withdrawal.selfWho'), { target: { value: 'group:g1' } })
    expect(screen.queryByTestId('self-not-for-milk')).toBeNull()
  })
})

describe('HP-049 a hold from a vet\'s prescription is cleared the same way', () => {
  it('the farm clears it with the vet\'s name; the prescription route is used', async () => {
    mockApi.farmTreatments.mockResolvedValue({ data: { underWithdrawal: [{ ...open, source: 'prescription', sourceId: 'rx1' }], history: [], mayClearHold: true } })
    mockApi.clearPrescriptionMilkHold.mockResolvedValueOnce({ success: true })
    render(<TreatmentsCard farmId="f1" subjects={[]} />)
    fireEvent.click(await screen.findByTestId('clear-milk-hold'))
    fireEvent.change(screen.getByLabelText('withdrawal.clearVetName'), { target: { value: 'Dr Meena' } })
    fireEvent.click(screen.getByTestId('clear-milk-hold-confirm'))
    await waitFor(() => expect(mockApi.clearPrescriptionMilkHold).toHaveBeenCalledWith('rx1', { vetName: 'Dr Meena', note: undefined }))
    expect(mockApi.clearMilkHold).not.toHaveBeenCalled()
  })
})
