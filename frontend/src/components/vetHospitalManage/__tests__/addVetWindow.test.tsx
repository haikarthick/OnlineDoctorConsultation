import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { TFunction } from 'i18next'
import AddEditDoctorModal from '../AddEditDoctorModal'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'en' } }) }))

const t = ((k: string, o?: Record<string, unknown>) => (o ? `${k} ${JSON.stringify(o)}` : k)) as unknown as TFunction
const form = { doctorId: '', hospitalRole: 'staff', employmentType: 'full_time', departmentId: '', title: '', consultationFee: '', isPrimaryHospital: false }
const noop = () => undefined
const show = (over: Record<string, unknown>) => render(
  <AddEditDoctorModal roles={['staff']} t={t} show editDoctor={null} doctorForm={form} setDoctorForm={noop} modalMsg={null}
    vetSearch="" setVetSearch={noop} allVets={[]} vetSearchLoading={false} selectedVetName="" setSelectedVetName={noop}
    specFilter="" setSpecFilter={noop} filteredVets={[]} allSpecializations={[]} existingDoctorIdsCount={0}
    departments={[]} currency="INR" onClose={noop} onSubmit={noop} {...over} />)

const vet = { userId: 'u1', firstName: 'Anitha', lastName: 'R', email: 'a@example.com', yearsOfExperience: 6, isAvailable: true, isVerified: true }

/** HP-044 (owner approved 2026-12-31): the Add existing vet window says why only checked vets are listed and what to do. */
describe('HP-044 Add existing vet window', () => {
  it('says only checked vets are listed and what to do about a missing one', () => {
    show({})
    expect(screen.getByTestId('add-vet-checked-only').textContent).toBe('vetHospitalManage.modal.checkedOnlyNote')
    expect(screen.getByTestId('add-vet-empty').textContent).toBe('vetHospitalManage.modal.noVetsYet')
  })

  it('a list that could not load says so in words, not as an empty list', () => {
    show({ vetLoadFailed: true })
    const empty = screen.getByTestId('add-vet-empty')
    expect(empty.textContent).toBe('vetHospitalManage.modal.loadFailed')
    expect(empty.getAttribute('role')).toBe('alert')
  })

  it('no match, the counts and the vet details are in the person language', () => {
    const { unmount } = show({ allVets: [vet] })
    expect(screen.getByTestId('add-vet-empty').textContent).toBe('vetHospitalManage.modal.noMatch')
    unmount()
    const { container } = show({ allVets: [vet, { ...vet, userId: 'u2', isVerified: false }], filteredVets: [vet, { ...vet, userId: 'u2', isVerified: false }], existingDoctorIdsCount: 1 })
    const text = container.textContent || ''
    expect(text).toContain('vetHospitalManage.modal.yearsExp {"count":6}')
    expect(text).toContain('vetHospitalManage.modal.available')
    expect(text).toContain('vetHospitalManage.modal.showing {"shown":2,"total":2}')
    expect(text).toContain('vetHospitalManage.modal.alreadyAdded {"count":1}')
    expect(text).not.toMatch(/yrs exp|Showing \d/)
    // only the admin is ever sent an unchecked vet; the row says so
    expect(screen.getAllByTestId('add-vet-not-checked')).toHaveLength(1)
  })
})
