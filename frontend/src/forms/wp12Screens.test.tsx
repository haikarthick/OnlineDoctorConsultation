import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import LeaveRequestModal from '../components/hospitalNetwork/LeaveRequestModal'
import VacationModal from '../components/manageSchedule/VacationModal'
import WalkInInviteModal from '../components/hospitalNetwork/WalkInInviteModal'
import SettingsTab from '../components/vetHospitalManage/SettingsTab'
import { notBefore, positiveNumber } from './rules'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))

const t = ((k: string) => k) as any

describe('rules added for WP-12', () => {
  it('notBefore: an end earlier than the start is refused, empty or equal passes', () => {
    const rule = notBefore('start')
    expect(rule('2026-12-01', { start: '2026-12-05' })).toEqual({ key: 'forms.endBeforeStart' })
    expect(rule('2026-12-05', { start: '2026-12-05' })).toBeNull()
    expect(rule('', { start: '2026-12-05' })).toBeNull()
    expect(rule('2026-12-01', { start: '' })).toBeNull()
  })
  it('positiveNumber: zero, negative and words are refused, empty passes', () => {
    const rule = positiveNumber('Quantity')
    expect(rule('0', {})).toEqual({ key: 'forms.positiveNumber', params: { field: 'Quantity' } })
    expect(rule('-3', {})).not.toBeNull()
    expect(rule('abc', {})).not.toBeNull()
    expect(rule('2.5', {})).toBeNull()
    expect(rule('', {})).toBeNull()
  })
})

describe('leave request (a form read from the page, useFormDataErrors)', () => {
  it('saving with no dates marks both date fields and sends nothing', () => {
    const onSubmit = vi.fn()
    render(<LeaveRequestModal onClose={() => {}} onSubmit={onSubmit} t={t} />)
    const send = screen.getAllByRole('button', { name: 'hospitalNetworks.leave.requestLeave' })[0]
    expect(send).not.toBeDisabled()
    fireEvent.click(send)
    expect(screen.getByLabelText(/forms.fields.startDate/)).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText(/forms.fields.endDate/)).toHaveAttribute('aria-invalid', 'true')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('an end date before the start date is marked, correct dates are sent', () => {
    const onSubmit = vi.fn()
    render(<LeaveRequestModal onClose={() => {}} onSubmit={onSubmit} t={t} />)
    const start = screen.getByLabelText(/forms.fields.startDate/)
    const end = screen.getByLabelText(/forms.fields.endDate/)
    fireEvent.change(start, { target: { value: '2026-12-10' } })
    fireEvent.change(end, { target: { value: '2026-12-02' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'hospitalNetworks.leave.requestLeave' })[0])
    expect(end).toHaveAttribute('aria-invalid', 'true')
    expect(onSubmit).not.toHaveBeenCalled()
    fireEvent.change(end, { target: { value: '2026-12-12' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'hospitalNetworks.leave.requestLeave' })[0])
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })
})

describe('other converted screens', () => {
  it('vacation: empty dates are marked, the button is never dead', () => {
    const onSubmit = vi.fn()
    render(<VacationModal show onClose={() => {}} vacationForm={{ startDate: '', endDate: '', reason: '' }} setVacationForm={() => {}} todayStr="2026-12-09" submitting={false} onSubmit={onSubmit} />)
    fireEvent.click(screen.getByRole('button', { name: 'manageSchedule.setVacationBtn' }))
    expect(screen.getByLabelText(/manageSchedule.startDate/)).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText(/manageSchedule.endDate/)).toHaveAttribute('aria-invalid', 'true')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('walk-in invitation: name and email are needed, a bad email is explained', () => {
    const onSubmit = vi.fn()
    const form = { patientName: '', patientEmail: 'not-an-email', patientPhone: '', animalName: '', animalSpecies: '', message: '' } as any
    render(<WalkInInviteModal inviteForm={form} setInviteForm={() => {}} inviteLoading={false} inviteSuccess={false} onClose={() => {}} onSubmit={onSubmit} t={t as any} />)
    fireEvent.click(screen.getByRole('button', { name: 'hospitalNetworks.patients.inviteSend' }))
    expect(screen.getByLabelText(/hospitalNetworks.patients.invitePatientName/)).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText(/hospitalNetworks.patients.inviteEmail/)).toHaveAttribute('aria-invalid', 'true')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('hospital settings: a missing name and a bad phone are marked, a good form is saved', () => {
    const onSubmit = vi.fn()
    const { rerender } = render(<SettingsTab t={t} settingsForm={{ name: '', phone: '123' }} setSettingsForm={() => {}} onSubmit={onSubmit} />)
    fireEvent.click(screen.getByRole('button', { name: 'vetHospitalManage.settings.saveBtn' }))
    expect(screen.getByLabelText(/vetHospitals.form.hospitalName/)).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText(/vetHospitals.form.phone/)).toHaveAttribute('aria-invalid', 'true')
    expect(onSubmit).not.toHaveBeenCalled()
    rerender(<SettingsTab t={t} settingsForm={{ name: 'Sunrise', phone: '9876543210' }} setSettingsForm={() => {}} onSubmit={onSubmit} />)
    fireEvent.click(screen.getByRole('button', { name: 'vetHospitalManage.settings.saveBtn' }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })
})
