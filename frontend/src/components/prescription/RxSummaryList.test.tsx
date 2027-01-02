import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import RxSummaryList from './RxSummaryList'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string, o?: Record<string, unknown>) => (o ? `${k} ${JSON.stringify(o)}` : k), i18n: { language: 'en' } }),
}))

afterEach(cleanup)

const fmt = (d: any) => `on ${String(d).slice(0, 10)}`

describe('RxSummaryList (WDR-055: a hospital reads a prescription like every other screen)', () => {
  it('shows each medicine with its dose and the milk and meat dates from the server', () => {
    render(<RxSummaryList formatDateTime={fmt} items={[{
      id: 'p1', diagnosis: 'Mastitis', created_at: '2026-12-20T10:00:00Z', valid_until: '2027-01-19', vet_first_name: 'Asha', vet_last_name: 'Rao',
      medications: [{ name: 'Product A', dosage: '10 ml', frequency: 'twice a day' }, { name: 'Mineral mix' }],
      withdrawalLines: [
        { applies: true, treatmentDays: 3, lastDose: '2026-12-22', milkDays: 4, meatDays: 10, milkUntil: '2026-12-26', meatUntil: '2027-01-01' },
        { applies: false, treatmentDays: null, lastDose: null, milkDays: 0, meatDays: 0, milkUntil: null, meatUntil: null },
      ],
    }]} />)
    expect(screen.getByText('Mastitis')).toBeTruthy()
    expect(screen.getByText('Product A')).toBeTruthy()
    expect(document.body.textContent).toContain('10 ml · twice a day')
    expect(document.body.textContent).toContain('withdrawal.rxMilk')
    expect(document.body.textContent).toContain('2026-12-26'.slice(8, 10))
    expect(document.body.textContent).toContain('withdrawal.rxMeat')
    // the supplement line holds nothing back, so nothing is drawn for it
    expect(document.querySelectorAll('.wd-rxline').length).toBe(1)
    expect(document.body.textContent).toContain('Dr. Asha Rao')
    expect(document.body.textContent).toContain('on 2026-12-20')
  })

  it('never shows an English fallback: an empty prescription reads the translated word, an unknown vet "a vet"', () => {
    render(<RxSummaryList formatDateTime={fmt} items={[{ id: 'p2', medications: [] }]} />)
    expect(screen.getByText('prescriptions.single')).toBeTruthy()
    expect(document.body.textContent).toContain('groupPrescriptions.aVet')
    expect(document.body.textContent).not.toContain('Prescription ')
  })

  it('draws nothing for no prescriptions, and keeps to the limit', () => {
    const { container, unmount } = render(<RxSummaryList formatDateTime={fmt} items={[]} />)
    expect(container.textContent).toBe('')
    unmount()
    render(<RxSummaryList formatDateTime={fmt} limit={2} items={[1, 2, 3].map(i => ({ id: `p${i}`, instructions: `Rest ${i}` }))} />)
    expect(document.querySelectorAll('.rx-summary-item').length).toBe(2)
  })
})
