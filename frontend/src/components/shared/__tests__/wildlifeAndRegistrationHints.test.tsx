import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import WildlifeHint from '../WildlifeHint'
import RegistrationHint from '../RegistrationHint'
import VetRegistrationNotice from '../../dashboard/VetRegistrationNotice'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))
const needs = vi.fn()
vi.mock('../../../context/MasterDataContext', () => ({ useMasterData: () => ({ breedNeedsRegistration: needs }) }))
const getMyVetProfile = vi.fn()
vi.mock('../../../services/api', () => ({ default: { getMyVetProfile: () => getMyVetProfile() } }))
const navigate = vi.fn()
vi.mock('react-router-dom', async (orig) => ({ ...(await orig() as object), useNavigate: () => navigate }))

beforeEach(() => { vi.clearAllMocks() })

describe('HP-035 WildlifeHint', () => {
  it('shows under the species that are often protected wild animals, in any case', () => {
    for (const sp of ['parrot', 'Tortoise', ' snake ', 'other']) {
      const { unmount } = render(<WildlifeHint species={sp} />)
      expect(screen.getByTestId('wildlife-hint').textContent).toBe('animals.wildlifeHint')
      unmount()
    }
  })
  it('says nothing for a cow, a dog or no species yet', () => {
    for (const sp of ['cattle', 'dog', '']) {
      const { unmount } = render(<WildlifeHint species={sp} />)
      expect(screen.queryByTestId('wildlife-hint')).toBeNull()
      unmount()
    }
  })
})

describe('HP-037 RegistrationHint', () => {
  it('shows only when the breed must be registered (master data decides)', () => {
    needs.mockReturnValue(true)
    const { unmount } = render(<RegistrationHint species="parrot" breed="African Grey" />)
    expect(screen.getByTestId('registration-hint').textContent).toBe('animals.registrationHint')
    expect(needs).toHaveBeenCalledWith('parrot', 'African Grey')
    unmount()
    needs.mockReturnValue(false)
    render(<RegistrationHint species="parrot" breed="Budgerigar" />)
    expect(screen.queryByTestId('registration-hint')).toBeNull()
  })
})

describe('HP-035 VetRegistrationNotice', () => {
  const show = () => render(<MemoryRouter><VetRegistrationNotice /></MemoryRouter>)
  it('a vet with no registration number is told and sent to add it', async () => {
    getMyVetProfile.mockResolvedValue({ data: { isVerified: false, licenseNumber: '' } })
    show()
    expect(await screen.findByText('dashboard.vetRegistration.noNumber')).toBeTruthy()
    fireEvent.click(screen.getByText('dashboard.vetRegistration.addNumber'))
    expect(navigate).toHaveBeenCalledWith('/settings')
  })
  it('a vet waiting for the check is told so, with no button', async () => {
    getMyVetProfile.mockResolvedValue({ data: { isVerified: false, licenseNumber: 'TN-1234' } })
    show()
    expect(await screen.findByText('dashboard.vetRegistration.waiting')).toBeTruthy()
    expect(screen.queryByText('dashboard.vetRegistration.addNumber')).toBeNull()
  })
  it('a checked vet, or a failed read, shows nothing', async () => {
    getMyVetProfile.mockResolvedValue({ data: { isVerified: true, licenseNumber: 'TN-1' } })
    const { unmount } = show()
    await waitFor(() => expect(getMyVetProfile).toHaveBeenCalled())
    expect(screen.queryByTestId('vet-registration-notice')).toBeNull()
    unmount()
    getMyVetProfile.mockRejectedValue(new Error('x'))
    show()
    await waitFor(() => expect(getMyVetProfile).toHaveBeenCalledTimes(2))
    expect(screen.queryByTestId('vet-registration-notice')).toBeNull()
  })
})
