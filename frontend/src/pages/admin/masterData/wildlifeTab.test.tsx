import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import WildlifeTab from './WildlifeTab'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'en', loadLanguages: () => Promise.resolve(), getFixedT: (l: string) => (k: string) => `${l}:${k}` } }),
}))
const api = vi.hoisted(() => ({
  adminGetWildlife: vi.fn(), adminSaveWildlifeNote: vi.fn().mockResolvedValue({}), adminSetWildlifeName: vi.fn().mockResolvedValue({}), adminSetWildlifeHold: vi.fn().mockResolvedValue({ namesOff: ['peacock'], stillRefused: ['mor', 'peafowl'] }),
}))
vi.mock('../../../services/api', () => ({ default: api }))
const forget = vi.hoisted(() => vi.fn())
vi.mock('../../../components/shared/ProtectedWildlifeNote', () => ({ forgetWildlifeNames: () => forget() }))

const view = {
  note: [{ locale: 'en', title: null, body: null, updatedAt: null }, { locale: 'hi', title: 'संरक्षित', body: 'वन विभाग', updatedAt: '2026-12-31' },
    ...['kn', 'ml', 'ta', 'te'].map(l => ({ locale: l, title: null, body: null, updatedAt: null }))],
  otherNames: [{ name: 'mor', reason: 'Indian and green peafowl, Schedule I', builtIn: true, active: true }, { name: 'tokay', reason: 'Tokay gecko', builtIn: true, active: false }],
  species: [{ id: 's1', code: 'Peacock', label: 'Peacock', legalHold: 'Schedule I', isActive: false }, { id: 's2', code: 'Dog', label: 'Dog', legalHold: null, isActive: true }],
  breeds: [{ id: 'b1', speciesId: 's3', speciesLabel: 'Parrot', name: 'Alexandrine Parakeet', legalHold: 'Schedule II', speciesHeld: false, isActive: false },
    { id: 'b2', speciesId: 's1', speciesLabel: 'Peacock', name: 'Blue', legalHold: 'Schedule I', speciesHeld: true, isActive: false }],
}

/** Owner 2026-12-31: the protected-wildlife note and list are changed from admin. */
describe('Master Data > Protected wildlife', () => {
  beforeEach(() => { vi.clearAllMocks(); api.adminGetWildlife.mockResolvedValue(view) })
  const onSuccess = vi.fn()
  const show = () => render(<WildlifeTab onError={vi.fn()} onSuccess={onSuccess} clearMessages={vi.fn()} />)

  it('shows each language of the note, the built-in sentence where the admin wrote none', async () => {
    show()
    const hi = await screen.findByTestId('wildlife-note-hi')
    expect(hi.textContent).toContain('संरक्षित')
    expect(screen.getByTestId('wildlife-note-ta').textContent).toContain('ta:animals.protectedWildlife.body')
    expect(screen.getByTestId('wildlife-note-ta').textContent).toContain('Built in')
  })

  it('lists protected species, and breeds only when not protected with their species', async () => {
    show()
    expect((await screen.findAllByTestId('wildlife-held-species')).map(r => r.textContent)).toEqual([expect.stringContaining('Peacock')])
    expect(screen.getAllByTestId('wildlife-held-breed').map(r => r.textContent)).toEqual([expect.stringContaining('Alexandrine Parakeet')])
  })

  it('saves a language of the note and forgets the cached note', async () => {
    show()
    const row = await screen.findByTestId('wildlife-note-ta')
    fireEvent.click(row.querySelector('button')!)
    const inputs = document.querySelectorAll('input[type="text"], textarea')
    fireEvent.change(inputs[0], { target: { value: 'பாதுகாக்கப்பட்ட வனவிலங்கு' } })
    fireEvent.change(inputs[1], { target: { value: 'வனத்துறையிடம் சொல்லுங்கள்' } })
    fireEvent.click(screen.getByRole('button', { name: /recordActions.save|save/i }))
    await waitFor(() => expect(api.adminSaveWildlifeNote).toHaveBeenCalledWith({ locale: 'ta', title: 'பாதுகாக்கப்பட்ட வனவிலங்கு', body: 'வனத்துறையிடம் சொல்லுங்கள்' }))
    expect(forget).toHaveBeenCalled()
  })

  it('switches a built-in name off and on, and searches the names', async () => {
    show()
    const rows = await screen.findAllByTestId('wildlife-name')
    fireEvent.click(rows[0].querySelector('button')!)
    await waitFor(() => expect(api.adminSetWildlifeName).toHaveBeenCalledWith({ name: 'mor', active: false }))
    fireEvent.click(rows[1].querySelector('button')!)
    await waitFor(() => expect(api.adminSetWildlifeName).toHaveBeenCalledWith({ name: 'tokay', active: true }))
    fireEvent.change(screen.getByLabelText('Search names or laws'), { target: { value: 'gecko' } })
    expect(screen.getAllByTestId('wildlife-name').map(r => r.textContent)).toEqual([expect.stringContaining('tokay')])
  })

  it('lifting protection asks why and sends it', async () => {
    show()
    const row = (await screen.findAllByTestId('wildlife-held-species'))[0]
    fireEvent.click(row.querySelector('button')!)
    fireEvent.change(document.querySelector('textarea')!, { target: { value: 'Delisted by a new amendment' } })
    fireEvent.click(screen.getByRole('button', { name: /recordActions.save|save/i }))
    await waitFor(() => expect(api.adminSetWildlifeHold).toHaveBeenCalledWith({ kind: 'species', id: 's1', reason: null, note: 'Delisted by a new amendment' }))
    // the admin is told which names stopped refusing it and which still refuse it
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(expect.stringMatching(/no longer refused: peacock\..*still refused: mor, peafowl/)))
  })
})

describe('Master Data > Protected wildlife: a short reason is told before sending (H18)', () => {
  beforeEach(() => { vi.clearAllMocks(); api.adminGetWildlife.mockResolvedValue(view) })
  it('a lift reason under 10 characters says what to fix and sends nothing', async () => {
    render(<WildlifeTab onError={vi.fn()} onSuccess={vi.fn()} clearMessages={vi.fn()} />)
    const row = (await screen.findAllByTestId('wildlife-held-species'))[0]
    fireEvent.click(row.querySelector('button')!)
    fireEvent.change(document.querySelector('textarea')!, { target: { value: 'short' } })
    fireEvent.click(screen.getByRole('button', { name: /recordActions.save|save/i }))
    expect(await screen.findByText(/at least 10 characters/)).toBeTruthy()
    expect(api.adminSetWildlifeHold).not.toHaveBeenCalled()
  })
})
