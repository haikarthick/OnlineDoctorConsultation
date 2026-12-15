import { describe, it, expect, vi } from 'vitest'
import { render, fireEvent } from '@testing-library/react'
import ReferralModal from '../components/consultationRoom/ReferralModal'
import CreateBranchHospitalModal from '../components/hospitalNetwork/CreateBranchHospitalModal'
import AddMemberModal from '../components/hospitalNetwork/AddMemberModal'

// The translator returns the key it was asked for, so any English still typed into a component shows up as plain English text.
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'en' } }),
}))

const t = ((k: string) => k) as any

/** Words a person would read on these dialogs when they are still hardcoded (English left in the component). */
const ENGLISH = [/Hospital Name/i, /Receiving Hospital/, /Select Network/, /Required field/, /Street address/, /Postal Code/, /Search User/, /Filter by name/, /Invite them by email/, /Cancel/, /Priority/]

function leftovers(text: string) {
  return ENGLISH.filter(re => re.test(text)).map(String)
}

/**
 * Screens that non-admin roles open (a vet referring a patient, a corporate admin adding a branch or a member) are translated:
 * no English is typed into the component, and the sentence for a missing field is built from the translated field name.
 * (Admin-only screens are English by owner decision, docs/modules/admin-language.md.)
 */
describe('dialogs other roles open carry no hardcoded English', () => {
  it('referral modal', () => {
    const { container } = render(
      <ReferralModal
        referralForm={{ networkId: '', fromHospitalId: '', toHospitalId: '', reason: '', priority: 'normal', clinicalNotes: '' }}
        onChangeForm={() => {}} networksList={[]} networkHospitals={[]} referralError="" referralSubmitting={false}
        onClose={() => {}} onSubmit={() => {}}
      />,
    )
    expect(leftovers(container.textContent || '')).toEqual([])
    expect(container.textContent).toContain('networkReferrals.modal.receivingHospital')
    expect(container.textContent).toContain('networkReferrals.modal.requiredNote')
  })

  it('create branch hospital: empty submit names the translated field', () => {
    const { container } = render(<CreateBranchHospitalModal networkId="n1" onSuccess={() => {}} onClose={() => {}} t={t} />)
    expect(leftovers(container.textContent || '')).toEqual([])
    fireEvent.click(container.querySelector('button[type="submit"]') as HTMLElement)
    expect(container.querySelector('.ff-error')?.textContent || '').toContain('forms.required')
    expect(container.querySelector('.ff-field label, label')?.textContent || '').toContain('hospitalNetworks.mf.hospitalName')
  })

  it('add member modal', () => {
    const { container } = render(
      <AddMemberModal networkId="n1" networkHospitals={[]} onClose={() => {}} onAdded={() => {}} onInviteInstead={() => {}} t={t} />,
    )
    expect(leftovers(container.textContent || '')).toEqual([])
    expect(container.textContent).toContain('hospitalNetworks.mf.searchUser')
  })
})
