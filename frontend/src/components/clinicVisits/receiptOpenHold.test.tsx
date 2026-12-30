import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import ReceiptView from './ReceiptView'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string, o?: Record<string, unknown>) => (o ? `${k} ${JSON.stringify(o)}` : k) }) }))
vi.mock('../../context/SettingsContext', () => ({ useSettings: () => ({ formatDate: (d: string) => `D:${d}`, formatCurrency: (n: number) => `Rs ${n}` }) }))
vi.mock('./FamilyQr', () => ({ default: () => null }))
vi.mock('../../services/api', () => ({ default: {} }))

const receipt: any = {
  receiptNo: 'R-1', visitDate: '2026-12-30', animalName: 'Gauri', lines: [], payments: [], total: 0, due: 0, letterhead: { name: 'Clinic' },
  medicines: [{ name: 'Enrofloxacin', withdrawal: { applies: true, milkOpen: true, milkUntil: '9999-12-31', meatUntil: '2027-01-08', milkClearedOn: null } }],
}

describe('HP-045 completeness audit 2026-12-31: the receipt the family sends on WhatsApp', () => {
  it('says milk and eggs are held until the vet says it is safe, never a 9999 date', () => {
    render(<ReceiptView receipt={receipt} onClose={vi.fn()} />)
    const href = decodeURIComponent((screen.getByText('clinicVisits.whatsapp') as HTMLAnchorElement).getAttribute('href') || '')
    expect(href).toContain('clinicVisits.milkHeldOpen')
    expect(href).not.toContain('9999')
    expect(href).toContain('clinicVisits.meatUntil')
  })
})
