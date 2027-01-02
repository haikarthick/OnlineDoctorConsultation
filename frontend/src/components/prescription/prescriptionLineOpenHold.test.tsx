import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import PrescriptionLineForm from './PrescriptionLineForm'
import RxLineWithdrawal from './RxLineWithdrawal'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string, o?: Record<string, unknown>) => (o ? `${k} ${JSON.stringify(o)}` : k), i18n: { language: 'en' } }) }))
vi.mock('../../context/SettingsContext', () => ({ useSettings: () => ({ formatDate: (d: string) => `fmt:${d}` }) }))

const fill = (placeholder: string, value: string) => fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } })
const numberInputs = () => screen.getAllByRole('textbox').filter(el => (el as HTMLInputElement).inputMode === 'numeric') as HTMLInputElement[]
afterEach(cleanup)

describe('HP-045 the vet marks a line "not for milking or laying animals"', () => {
  const onAdd = vi.fn()
  beforeEach(() => onAdd.mockReset())
  const start = () => {
    fill('prescriptionWriter.medicationName', 'Enrofloxacin'); fill('prescriptionWriter.dosage', '5 ml'); fill('prescriptionWriter.frequency', 'Once daily')
    fireEvent.change(numberInputs()[0], { target: { value: '3' } })
  }

  it('asks no milk / egg days, still asks the meat days, and sends the mark', () => {
    render(<PrescriptionLineForm foodProducing givesMilkOrEggs recent={[]} onAdd={onAdd} />)
    start()
    fireEvent.click(screen.getByTestId('rx-not-for-milk').querySelector('input') as HTMLInputElement)
    expect(screen.getByText('withdrawal.rxNotForMilkHint')).toBeTruthy()
    expect(numberInputs()[1].disabled).toBe(true)
    fireEvent.click(screen.getByText('+ prescriptionWriter.addMedication'))
    expect(screen.getByRole('alert').textContent).toBe('withdrawal.errorWithdrawal')
    fireEvent.change(numberInputs()[2], { target: { value: '7' } })
    fireEvent.click(screen.getByText('+ prescriptionWriter.addMedication'))
    expect(onAdd).toHaveBeenCalledTimes(1)
    expect(onAdd.mock.calls[0][0]).toMatchObject({ notForMilkOrEggs: true, withdrawalMeatDays: 7 })
    expect(onAdd.mock.calls[0][0]).not.toHaveProperty('withdrawalMilkDays')
  })

  it('is not offered for an animal or herd that gives neither milk nor eggs', () => {
    render(<PrescriptionLineForm foodProducing givesMilkOrEggs={false} recent={[]} onAdd={onAdd} />)
    expect(screen.queryByTestId('rx-not-for-milk')).toBeNull()
  })

  it('every prescription view says "held until cleared", never a placeholder date or "0 days"', () => {
    const { container, rerender } = render(<RxLineWithdrawal w={{ applies: true, treatmentDays: 3, lastDose: '2026-12-03', milkDays: 0, meatDays: 7, milkUntil: '9999-12-31', meatUntil: '2026-12-10', milkOpen: true, milkClearedOn: null }} />)
    expect(screen.getByTestId('rx-milk-open').textContent).toContain('withdrawal.rxMilkOpen')
    expect(container.textContent).not.toContain('9999')
    expect(container.textContent).not.toContain('withdrawal.rxNone')
    rerender(<RxLineWithdrawal w={{ applies: true, treatmentDays: 3, lastDose: '2026-12-03', milkDays: 0, meatDays: 7, milkUntil: '2026-12-19', meatUntil: '2026-12-10', milkOpen: false, milkClearedOn: '2026-12-20' }} />)
    expect(screen.getByTestId('rx-milk-open').textContent).toContain('withdrawal.rxMilkCleared')
  })
})
