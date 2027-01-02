import { describe, it, expect, vi } from 'vitest'
import { useState } from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import RejectRegistrationModal from '../components/userManagement/RejectRegistrationModal'
import ResetPasswordModal from '../components/userManagement/ResetPasswordModal'
import ComplianceExportModal from '../components/hospitalNetwork/ComplianceExportModal'
import CancelBookingModal from '../components/consultations/CancelBookingModal'
import Step1SelectDoctor from '../components/bookConsultation/Step1SelectDoctor'
import { SellStep4Review } from '../components/marketplace/SellStep4Review'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'en' } }),
}))

vi.mock('../components/shared/RefundPreview', () => ({ RefundPreview: () => null }))

const t = ((k: string) => k) as any

/**
 * WP-12 part 2: a dialog's main button is never dead. Pressing it with something missing marks the field, says what is wrong,
 * and sends nothing; once the field is right the same press goes through.
 */
describe('dialogs whose main button used to be disabled by missing input', () => {
  it('reject registration: empty reason is marked and nothing is sent; with a reason it is sent', () => {
    const onConfirm = vi.fn()
    const Harness = () => {
      const [reason, setReason] = useState('')
      return (
        <RejectRegistrationModal
          showRejectRegistrationModal={{ id: 'u1', firstName: 'Asha', lastName: 'K' } as any}
          setShowRejectRegistrationModal={() => {}}
          rejectRegistrationReason={reason}
          setRejectRegistrationReason={setReason}
          onRejectConfirm={onConfirm}
          processing={null}
        />
      )
    }
    render(<Harness />)
    const button = screen.getAllByRole('button', { name: 'Reject Registration' })[0]
    expect(button).not.toBeDisabled()
    fireEvent.click(button)
    const box = screen.getByLabelText(/Reason for Rejection/)
    expect(box).toHaveAttribute('aria-invalid', 'true')
    expect(onConfirm).not.toHaveBeenCalled()
    fireEvent.change(box, { target: { value: 'License could not be verified' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Reject Registration' })[0])
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('reset password: a short or all-small password is marked (the one rule, CPW-005), a valid one is sent; a refusal shows inside the window', () => {
    const onConfirm = vi.fn()
    const Harness = () => {
      const [pw, setPw] = useState('abc')
      return (
        <ResetPasswordModal
          showResetPasswordModal={{ id: 'u1', firstName: 'Asha', lastName: 'K' } as any}
          setShowResetPasswordModal={() => {}}
          resetPasswordMsg=""
          resetPasswordValue={pw}
          setResetPasswordValue={setPw}
          resetPasswordSaving={false}
          resetPasswordError={pw === 'Password1' ? 'That password is published with the software. Choose a different password.' : ''}
          onConfirm={onConfirm}
        />
      )
    }
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'userManagement.resetPasswordBtn' }))
    expect(onConfirm).not.toHaveBeenCalled()
    expect(document.querySelector('[aria-invalid="true"]')).not.toBeNull()
    const input = document.querySelector('input[autocomplete="new-password"]') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'longenough1' } })
    fireEvent.click(screen.getByRole('button', { name: 'userManagement.resetPasswordBtn' }))
    expect(onConfirm).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: 'Longenough1' } })
    fireEvent.click(screen.getByRole('button', { name: 'userManagement.resetPasswordBtn' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    fireEvent.change(input, { target: { value: 'Password1' } })
    expect(screen.getByRole('alert')).toHaveTextContent('published with the software')
  })

  it('compliance export: no dates and an end before the start are both marked; right dates are sent', () => {
    const onExport = vi.fn()
    const Harness = () => {
      const [from, setFrom] = useState('')
      const [to, setTo] = useState('')
      return <ComplianceExportModal complianceFrom={from} setComplianceFrom={setFrom} complianceTo={to} setComplianceTo={setTo}
        complianceGenerating={false} complianceError="" onClose={() => {}} onExport={onExport} t={t} />
    }
    render(<Harness />)
    const go = () => fireEvent.click(screen.getByRole('button', { name: /complianceExport.downloadReport/ }))
    expect(screen.getByRole('button', { name: /complianceExport.downloadReport/ })).not.toBeDisabled()
    go()
    expect(onExport).not.toHaveBeenCalled()
    expect(screen.getByLabelText(/complianceExport.exportFrom/)).toHaveAttribute('aria-invalid', 'true')
    fireEvent.change(screen.getByLabelText(/complianceExport.exportFrom/), { target: { value: '2026-12-10' } })
    fireEvent.change(screen.getByLabelText(/complianceExport.exportTo/), { target: { value: '2026-12-01' } })
    go()
    expect(onExport).not.toHaveBeenCalled()
    expect(screen.getByLabelText(/complianceExport.exportTo/)).toHaveAttribute('aria-invalid', 'true')
    fireEvent.change(screen.getByLabelText(/complianceExport.exportTo/), { target: { value: '2026-12-20' } })
    go()
    expect(onExport).toHaveBeenCalledTimes(1)
  })

  it('cancel booking: the reason is asked for on press, not by a dead button', () => {
    const onConfirm = vi.fn()
    const Harness = () => {
      const [reason, setReason] = useState('')
      return <CancelBookingModal t={((k: string, o?: any) => (o?.returnObjects ? [] : k)) as any} reason={reason} cancelError="" isVet={false} isPetOwner
        refundLoading={false} refundPreview={null} onClose={() => {}} onReasonChange={setReason} onConfirm={onConfirm} />
    }
    render(<Harness />)
    const confirm = screen.getByRole('button', { name: 'consultations.cancelModal.confirmCancel' })
    expect(confirm).not.toBeDisabled()
    fireEvent.click(confirm)
    expect(onConfirm).not.toHaveBeenCalled()
    expect(document.querySelector('textarea[aria-invalid="true"]')).not.toBeNull()
    fireEvent.change(document.querySelector('textarea') as HTMLTextAreaElement, { target: { value: 'Emergency at home' } })
    fireEvent.click(screen.getByRole('button', { name: 'consultations.cancelModal.confirmCancel' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('book consultation step 1: Continue with no vet chosen says so and does not move on', () => {
    const onContinue = vi.fn()
    render(<Step1SelectDoctor vets={[]} selectedVet={null} onSelectVet={() => {}} onContinue={onContinue} formatCurrency={n => String(n)} />)
    const next = screen.getByRole('button', { name: 'bookConsultation.ui.continue' })
    expect(next).not.toBeDisabled()
    fireEvent.click(next)
    expect(onContinue).not.toHaveBeenCalled()
    expect(document.querySelector('.ff-error')).not.toBeNull()
  })

  it('marketplace publish: both ticks are asked for on press, then it publishes', () => {
    const onPublish = vi.fn()
    const Harness = () => {
      const [form, setForm] = useState<Record<string, any>>({ welfareAttestation: false, termsAccepted: false })
      return <SellStep4Review sellForm={form} sf={(k, v) => setForm(f => ({ ...f, [k]: v }))} currency="INR"
        speciesLabel={s => s} breedLabel={(_s, b) => b} findClassTerm={() => null} resolveLabel={() => ''}
        genderLabels={{}} vaxLabels={{}} onBack={() => {}} onPublish={onPublish} t={t} />
    }
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'marketplace.sell.publish' }))
    expect(onPublish).not.toHaveBeenCalled()
    expect(document.querySelectorAll('[aria-invalid="true"]').length).toBe(2)
    for (const box of Array.from(document.querySelectorAll('input[type="checkbox"]'))) fireEvent.click(box)
    fireEvent.click(screen.getByRole('button', { name: 'marketplace.sell.publish' }))
    expect(onPublish).toHaveBeenCalledTimes(1)
  })
})
