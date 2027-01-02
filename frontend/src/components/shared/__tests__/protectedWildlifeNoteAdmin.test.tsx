import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ProtectedWildlifeNote, forgetWildlifeNames } from '../ProtectedWildlifeNote'

let lang = 'hi'
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k, i18n: { language: lang } }) }))
const get = vi.fn()
vi.mock('../../../services/api', () => ({ apiService: { get: (...a: unknown[]) => get(...a) } }))

// Owner 2026-12-31: the note's wording is changed from Admin > Master Data > Protected wildlife, per language.
describe('ProtectedWildlifeNote uses the admin wording', () => {
  beforeEach(() => {
    forgetWildlifeNames()
    get.mockReset()
    get.mockResolvedValue({ data: { data: { names: ['peacock'], note: { hi: { title: 'संरक्षित वन्यजीव (admin)', body: 'वन विभाग को बताएं (admin)' } } } } })
  })

  it('shows the admin words in the person language', async () => {
    lang = 'hi'
    render(<ProtectedWildlifeNote species="Peacock" />)
    const note = await screen.findByTestId('protected-wildlife-note')
    expect(note.textContent).toContain('संरक्षित वन्यजीव (admin)')
    expect(note.textContent).toContain('वन विभाग को बताएं (admin)')
  })

  it('a language the admin did not write keeps the built-in sentence', async () => {
    lang = 'ta-IN'
    render(<ProtectedWildlifeNote species="Peacock" />)
    const note = await screen.findByTestId('protected-wildlife-note')
    expect(note.textContent).toContain('animals.protectedWildlife.title')
    expect(note.textContent).toContain('animals.protectedWildlife.body')
  })

  it('after an admin change the next note reads the server again', async () => {
    lang = 'en'
    const a = render(<ProtectedWildlifeNote species="Peacock" />)
    await screen.findByTestId('protected-wildlife-note')
    a.unmount()
    forgetWildlifeNames()
    render(<ProtectedWildlifeNote species="Peacock" />)
    await screen.findByTestId('protected-wildlife-note')
    expect(get).toHaveBeenCalledTimes(2)
  })
})
