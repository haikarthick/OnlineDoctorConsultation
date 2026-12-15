import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import PhotoBcs from './PhotoBcs'

const t = ((key: string) => key) as any
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t }) }))
const suggest = vi.fn().mockResolvedValue({ data: { score: 4, scale: 9, confidence: 'medium' } })
vi.mock('../../services/api', () => ({ default: { suggestBcsFromPhoto: (...a: unknown[]) => suggest(...a) } }))
vi.mock('../../utils/imageCompress', () => ({ compressImage: (f: File) => Promise.resolve(f) }))

describe('photo body condition (NUT-079)', () => {
  it('sends nothing before the person agrees, and only offers the score for them to take', async () => {
    const onUse = vi.fn()
    render(<PhotoBcs animalId="a1" onUse={onUse} />)
    const button = screen.getByRole('button') as HTMLButtonElement
    expect(button.disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox'))
    expect(button.disabled).toBe(false)
    const input = screen.getByLabelText('nutrition.photo.take') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['x'], 'cow.jpg', { type: 'image/jpeg' })] } })
    await waitFor(() => expect(screen.getByText('nutrition.photo.use')).toBeTruthy())
    expect(onUse).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('nutrition.photo.use'))
    expect(onUse).toHaveBeenCalledWith(4)
    expect(suggest.mock.calls[0][0]).toBe('a1')
  })
})
