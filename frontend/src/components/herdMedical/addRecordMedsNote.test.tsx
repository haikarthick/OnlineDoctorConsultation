import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import AddRecordModal from './AddRecordModal'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'en' } }) }))
afterEach(cleanup)

const base = { subjectType: 'group', animalId: '', groupId: 'g1', recordType: 'treatment', title: 'Mastitis', content: 'x', severity: 'normal', eventDate: '', followUpDate: '', medications: '', headCountTreated: '', affectedCount: '', mortalityCount: '' } as any
const props = (over: Record<string, unknown> = {}) => ({ recordForm: base, setRecordForm: vi.fn(), onSubmit: vi.fn(), onClose: vi.fn(), saving: false, isVet: false, isAdmin: false, animals: [], groups: [{ id: 'g1', name: 'Milking line', groupType: 'lactating' }], speciesLabel: (s: string) => s, ...over })

describe('HP-052 medicines on a herd medical record are a note: the form says so and points to the one place that counts them', () => {
  it('says nothing until a medicine is written', () => {
    render(<AddRecordModal {...props()} />)
    expect(screen.queryByTestId('herd-med-notes-only')).toBeNull()
  })
  it('a farmer is sent to Daily records', () => {
    render(<AddRecordModal {...props({ recordForm: { ...base, medications: 'Oxytetracycline' } })} />)
    const note = screen.getByTestId('herd-med-notes-only')
    expect(note.textContent).toContain('herdMedical.modal.medsNotesOnly')
    expect(note.querySelector('a')?.getAttribute('href')).toBe('/farm-records')
  })
  it('a vet is sent to write a prescription for the same herd', () => {
    render(<AddRecordModal {...props({ isVet: true, recordForm: { ...base, medications: 'Oxytetracycline' } })} />)
    expect(screen.getByTestId('herd-med-notes-only').querySelector('a')?.getAttribute('href')).toBe('/doctor/prescriptions/new?groupId=g1')
  })
})
