import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import VetSummary from './VetSummary'

const t = ((key: string) => key) as any
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t, i18n: { language: 'en' } }) }))
const ask = vi.fn().mockResolvedValue({ data: { lines: [{ area: 'body', text: 'Weight 20 kg.' }] } })
vi.mock('../../services/api', () => ({ default: { nutritionVetSummary: (...a: unknown[]) => ask(...a) } }))

describe('vet feeding summary (NUT-082)', () => {
  it('sends nothing until the vet asks, and labels the answer as written by AI', async () => {
    const onOpen = vi.fn()
    render(<VetSummary animalId="a1" onOpen={onOpen} />)
    expect(screen.getByText('nutrition.vetSummary.sends')).toBeTruthy()
    expect(ask).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() => expect(screen.getByText('Weight 20 kg.')).toBeTruthy())
    expect(screen.getByText('nutrition.vetSummary.label')).toBeTruthy()
    fireEvent.click(screen.getByText('nutrition.vetSummary.see.body'))
    expect(onOpen).toHaveBeenCalledWith('body')
  })
})
