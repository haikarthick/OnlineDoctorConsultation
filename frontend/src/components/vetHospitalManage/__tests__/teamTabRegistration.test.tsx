import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { TFunction } from 'i18next'
import TeamTab from '../TeamTab'
import type { HospitalDoctor } from '../../../types'

const t = ((k: string) => k) as unknown as TFunction
const noop = () => undefined
const vet = (over: Partial<HospitalDoctor>): HospitalDoctor => ({
  id: 'hd1', hospitalId: 'h1', doctorId: 'u1', hospitalRole: 'staff', isActive: true, isAcceptingPatients: true,
  doctorName: 'Dr Anitha Ramasubramanian', doctorEmail: 'anitha@example.com', ...over,
} as HospitalDoctor)

const show = (doctors: HospitalDoctor[]) => render(
  <TeamTab t={t} ownerId="owner" doctors={doctors} departments={[]} staff={[]} invites={[]} linkCopied=""
    onInviteNew={noop} onRevokeInvite={noop} onResendInvite={noop} onCopyInviteLink={noop}
    onEditDoctor={noop} onRemoveDoctor={noop} onRemoveStaff={noop} onChangeStaffPosition={noop} />)

describe('HP-035 clinic team: a vet whose registration is not checked', () => {
  it('says why families cannot book them yet and what the vet does about it', () => {
    show([vet({ registrationChecked: false })])
    const note = screen.getByTestId('vet-not-checked')
    expect(note.textContent).toContain('vetHospitalManage.doctors.notCheckedBadge')
    expect(note.textContent).toContain('vetHospitalManage.doctors.notCheckedHelp')
  })

  it('a checked vet, or a list without the field, shows no note', () => {
    const { unmount } = show([vet({ registrationChecked: true })])
    expect(screen.queryByTestId('vet-not-checked')).toBeNull()
    unmount()
    show([vet({})])
    expect(screen.queryByTestId('vet-not-checked')).toBeNull()
  })
})
