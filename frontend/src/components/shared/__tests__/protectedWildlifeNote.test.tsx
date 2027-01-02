import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import ProtectedWildlifeNote from '../ProtectedWildlifeNote'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))
const get = vi.fn()
vi.mock('../../../services/api', () => ({ apiService: { get: (...a: unknown[]) => get(...a) } }))

// HP-038: the names come from GET /master-data/wildlife (WildlifeRule.names()), read once per page load.
get.mockResolvedValue({ data: { success: true, data: { names: ['peacock', 'indian ringneck', 'indian star tortoise'] } } })

describe('HP-038 ProtectedWildlifeNote', () => {
  it('a recorded peacock or Indian Ringneck carries the note to tell the forest department', async () => {
    const { unmount } = render(<ProtectedWildlifeNote species="Peacock" />)
    expect((await screen.findByTestId('protected-wildlife-note')).textContent).toContain('animals.protectedWildlife.body')
    unmount()
    render(<ProtectedWildlifeNote species="Bird" breed="Indian-Ringneck" />)
    expect(await screen.findByTestId('protected-wildlife-note')).toBeTruthy()
    expect(get).toHaveBeenCalledTimes(1)
    expect(get).toHaveBeenCalledWith('/master-data/wildlife')
  })

  it('a dog, a lawful parrot breed or no species shows nothing', async () => {
    for (const [sp, br] of [['Dog', 'Labrador'], ['Parrot', 'African Grey'], ['', '']]) {
      const { unmount, container } = render(<ProtectedWildlifeNote species={sp} breed={br} />)
      await waitFor(() => expect(container.querySelector('[data-testid="protected-wildlife-note"]')).toBeNull())
      unmount()
    }
  })
})
