import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import PetFeedingCards from './PetFeedingCards'

const t = ((key: string) => key) as any
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t, i18n: { language: 'en', exists: () => false } }) }))
const navigate = vi.fn()
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }))
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'pet_owner' } }) }))
vi.mock('../../context/MasterDataContext', () => ({ useMasterData: () => ({ speciesIcon: () => '🐶' }) }))
vi.mock('../../hooks/useNutritionEnabled', () => ({ useNutritionEnabled: () => ({ enabled: true }) }))
vi.mock('../../hooks/useFeedingLog', () => ({ useFeedingLog: () => ({ outbox: { items: [], waiting: 0 } }) }))
vi.mock('../farmRecords/FarmOutboxBanner', () => ({ FarmOutboxBanner: () => null }))
vi.mock('../../services/api', () => ({
  default: {
    nutritionPetCards: () => Promise.resolve({ data: { more: 0, items: [
      { id: 'a1', name: 'Bruno', species: 'Dog', eatenKcal: 350, targetKcal: 700, weightKg: 12, trend: 'up', next: 'feed' },
    ] } }),
  },
}))

describe('pet cards on the home screen (NUT-121)', () => {
  it("shows today's food, the weight direction and one next step that opens that pet", async () => {
    render(<PetFeedingCards />)
    expect(await screen.findByText('50%')).toBeTruthy()
    expect(screen.getByText(/nutrition\.petCards\.trend\.up/)).toBeTruthy()
    expect(screen.getAllByRole('button')).toHaveLength(1)
    fireEvent.click(screen.getByText('nutrition.petCards.next.feed'))
    expect(navigate).toHaveBeenCalledWith('/nutrition?animal=a1')
  })
})
