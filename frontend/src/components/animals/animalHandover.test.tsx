import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { GiveAnimal, ReceiveAnimalSheet } from './AnimalHandover'

/** VPR-056: the giver's line and sheets, and the receiver's code sheet, open and say what happens in words. */
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string, o?: { defaultValue?: string }) => (k.startsWith('serverMessages.') && o?.defaultValue ? `${k}|${o.defaultValue}` : k) }) }))
vi.mock('../../context/SettingsContext', () => ({ useSettings: () => ({ formatDate: (d: string) => `D:${String(d).slice(0, 10)}` }) }))
vi.mock('../../context/MasterDataContext', () => ({ useMasterData: () => ({ speciesLabel: (s: string) => `S:${s}` }) }))
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))

const status = vi.fn(); const start = vi.fn(); const preview = vi.fn(); const accept = vi.fn()
const api = { animalHandover: (...a: unknown[]) => status(...a), startAnimalHandover: (...a: unknown[]) => start(...a), cancelAnimalHandover: vi.fn(), previewAnimalHandover: (...a: unknown[]) => preview(...a), acceptAnimalHandover: (...a: unknown[]) => accept(...a) }
vi.mock('../../services/api', () => ({ default: new Proxy({}, { get: (_t, k: string) => (api as any)[k] }) }))

const dog = { id: 'a1', name: 'Bruno', species: 'Dog', ownerId: 'me', status: 'active' } as any

beforeEach(() => {
  vi.clearAllMocks()
  status.mockResolvedValue({ data: { open: null, blocked: null } })
  start.mockResolvedValue({ data: { code: 'ABCD-2345', expiresAt: '2026-12-30' } })
  preview.mockResolvedValue({ data: { name: 'Bruno', species: 'Dog', breed: 'Indie', fromName: 'Asha' } })
  accept.mockResolvedValue({ data: { name: 'Bruno' } })
})

describe('GiveAnimal', () => {
  it('explains what moves, then shows the one-time code with copy and share', async () => {
    render(<GiveAnimal animal={dog} />)
    fireEvent.click(await screen.findByText('animals.handover.give'))
    expect(screen.getByText('animals.handover.moves')).toBeTruthy()
    expect(screen.getByText('animals.handover.lose')).toBeTruthy()
    fireEvent.click(screen.getByText('animals.handover.makeCode'))
    expect(await screen.findByText('ABCD-2345')).toBeTruthy()
    expect(screen.getByText('animals.handover.copy')).toBeTruthy()
    expect((screen.getByText('animals.handover.share') as HTMLAnchorElement).href).toContain('wa.me')
  })

  it('a farm animal says why, in words, instead of a button', async () => {
    status.mockResolvedValue({ data: { open: null, blocked: { code: 'AN_TRANSFER_FARM', message: 'Record its sale in Daily records.' } } })
    render(<GiveAnimal animal={{ ...dog, enterpriseId: 'f1' }} />)
    expect(await screen.findByText(/serverMessages\.AN_TRANSFER_FARM/)).toBeTruthy()
    expect(screen.queryByText('animals.handover.give')).toBeNull()
  })

  it('shows nothing to someone who is not the owner', () => {
    const { container } = render(<GiveAnimal animal={{ ...dog, ownerId: 'other' }} />)
    expect(container.textContent).toBe('')
    expect(status).not.toHaveBeenCalled()
  })
})

describe('ReceiveAnimalSheet', () => {
  it('a short code is refused at the field; a full code shows the animal, then accepts it', async () => {
    const onReceived = vi.fn()
    render(<ReceiveAnimalSheet open onClose={() => {}} onReceived={onReceived} />)
    const input = screen.getByLabelText(/animals.handover.codeLabel/) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'abc' } })
    fireEvent.click(screen.getByText('animals.handover.check'))
    expect(document.querySelector('.ff-error')).not.toBeNull()
    expect(preview).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: 'abcd-2345' } })
    fireEvent.click(screen.getByText('animals.handover.check'))
    await waitFor(() => expect(preview).toHaveBeenCalledWith('ABCD-2345'))
    expect(await screen.findByText('Bruno')).toBeTruthy()
    expect(screen.getByText(/S:Dog/)).toBeTruthy()
    fireEvent.click(screen.getByText('animals.handover.accept'))
    await waitFor(() => expect(onReceived).toHaveBeenCalledWith('Bruno'))
  })
})
