import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import FeedAssist from './FeedAssist'

const t = ((key: string) => key) as any
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t, i18n: { language: 'en' } }) }))
const send = vi.fn().mockResolvedValue({ data: { feedId: 'f1', quantityKg: null, heard: null } })
vi.mock('../../services/api', () => ({ default: { feedDraftAvailable: () => Promise.resolve({ data: { available: true } }), feedDraft: (...a: unknown[]) => send(...a) } }))
vi.mock('../../utils/imageCompress', () => ({ compressImage: (f: File) => Promise.resolve(f) }))

describe('scan a feed label (NUT-081)', () => {
  it('needs agreement first, then only fills the entry', async () => {
    const onDraft = vi.fn()
    render(<FeedAssist enterpriseId="e1" onDraft={onDraft} />)
    const scan = await waitFor(() => screen.getByText(/farmRecords.assist.scan/, { selector: 'button' }) as HTMLButtonElement)
    expect(scan.disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox'))
    expect(scan.disabled).toBe(false)
    fireEvent.change(screen.getByLabelText('farmRecords.assist.scan'), { target: { files: [new File(['x'], 'bag.jpg', { type: 'image/jpeg' })] } })
    await waitFor(() => expect(onDraft).toHaveBeenCalledWith({ feedId: 'f1', quantityKg: null, heard: null }))
    expect(screen.getByText('farmRecords.assist.check')).toBeTruthy()
  })
})
