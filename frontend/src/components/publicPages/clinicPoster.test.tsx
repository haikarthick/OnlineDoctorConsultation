import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import ClinicPublicPageSettings from './ClinicPublicPageSettings'

// VPR-124: the clinic owner prints a counter poster whose QR opens the clinic's public page
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))
vi.mock('qrcode', () => ({ toDataURL: (text: string) => Promise.resolve(`data:image/png;base64,QR(${text})`) }))

const get = vi.fn()
const api = { getClinicPublicPage: (...a: unknown[]) => get(...a), setClinicPublicPage: vi.fn() }
vi.mock('../../services/api', () => ({ default: new Proxy({}, { get: (_t, k: string) => (api as any)[k] }) }))

beforeEach(() => {
  vi.clearAllMocks()
  get.mockResolvedValue({ data: { slug: 'green-paws-pune', on: true, verified: true, name: 'Green <Paws> Clinic' } })
})

describe('clinic counter poster', () => {
  it('prints the clinic name, safely escaped, with a QR of the public page address', async () => {
    const written: string[] = []
    const doc = { write: (s: string) => written.push(s), close: vi.fn() }
    const open = vi.spyOn(window, 'open').mockReturnValue({ document: doc } as unknown as Window)
    render(<ClinicPublicPageSettings hospitalId="h1" />)
    fireEvent.click(await screen.findByText(/publicPages\.clinicSettings\.poster$/))
    await waitFor(() => expect(doc.close).toHaveBeenCalled())
    const html = written.join('')
    const url = `${window.location.origin}/clinic/green-paws-pune`
    expect(get).toHaveBeenCalledWith('h1')
    expect(html).toContain(`QR(${url})`)
    expect(html).toContain('Green &lt;Paws&gt; Clinic')
    expect(html).not.toContain('<Paws>')
    expect(html).toContain('publicPages.clinicSettings.posterTitle')
    open.mockRestore()
  })

  it('says so in words when the browser blocks the print window', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    render(<ClinicPublicPageSettings hospitalId="h1" />)
    fireEvent.click(await screen.findByText(/publicPages\.clinicSettings\.poster$/))
    expect(await screen.findByRole('alert')).toHaveTextContent('publicPages.settings.failed')
    open.mockRestore()
  })
})
