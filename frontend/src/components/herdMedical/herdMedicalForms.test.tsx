import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import AddAllergyModal from './AddAllergyModal'
import AddRecordModal from './AddRecordModal'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))

const animals = [{ id: 'a1', name: 'Lakshmi', species: 'Cattle' }] as any
const label = (s: string) => s

describe('herd medical modals on the forms pattern (FRM-017)', () => {
  it('allergy: saving with the animal and allergen missing marks both inside the modal and sends nothing', () => {
    const onSubmit = vi.fn()
    render(
      <AddAllergyModal allergyForm={{ animalId: '', allergen: '', reaction: '', severity: 'normal', notes: '' }} setAllergyForm={() => {}}
        onSubmit={onSubmit} onClose={() => {}} saving={false} animals={animals} speciesLabel={label} />,
    )
    const save = screen.getByRole('button', { name: 'herdMedical.modal.recordAllergy' })
    expect(save).not.toBeDisabled()
    fireEvent.click(save)
    expect(screen.getByLabelText(/herdMedical.modal.animal/)).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText(/herdMedical.table.allergen/)).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('alert')).toHaveTextContent('forms.summary')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('allergy: a complete form is sent', () => {
    const onSubmit = vi.fn()
    render(
      <AddAllergyModal allergyForm={{ animalId: 'a1', allergen: 'Penicillin', reaction: '', severity: 'normal', notes: '' }} setAllergyForm={() => {}}
        onSubmit={onSubmit} onClose={() => {}} saving={false} animals={animals} speciesLabel={label} />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'herdMedical.modal.recordAllergy' }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })

  it('record: the subject, title and notes are each marked when missing', () => {
    const onSubmit = vi.fn()
    render(
      <AddRecordModal recordForm={{ subjectType: 'animal', animalId: '', groupId: '', recordType: 'diagnosis', title: '', content: '', severity: 'normal', followUpDate: '', medications: '', eventDate: '2026-12-09', headCountTreated: '', affectedCount: '', mortalityCount: '' }}
        setRecordForm={() => {}} onSubmit={onSubmit} onClose={() => {}} saving={false} isVet={false} isAdmin={false} animals={animals} groups={[]} speciesLabel={label} />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'herdMedical.modal.createRecord' }))
    for (const k of ['herdMedical.modal.animal', 'herdMedical.table.title', 'herdMedical.modal.contentNotes']) {
      expect(screen.getByLabelText(new RegExp(k))).toHaveAttribute('aria-invalid', 'true')
    }
    expect(onSubmit).not.toHaveBeenCalled()
  })
})
