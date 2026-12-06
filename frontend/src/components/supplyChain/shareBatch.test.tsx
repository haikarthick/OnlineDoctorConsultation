import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { ShareBatchSheet } from './ShareBatchSheet'

const t = ((key: string) => key) as any
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t, i18n: { language: 'en' } }) }))
vi.mock('qrcode', () => ({ toDataURL: () => Promise.resolve('data:image/png;base64,AA') }))
const get = vi.fn()
const publish = vi.fn()
vi.mock('../../services/api', () => ({ default: { getBatchShare: (...a: unknown[]) => get(...a), publishBatchShare: (...a: unknown[]) => publish(...a), stopBatchShare: vi.fn() } }))

const preview = { product: 'milk', batchNumber: 'B-1', productionDate: '2026-12-01', useByDate: null, farmName: 'Green Farm', district: null, state: 'TN', recalled: false, steps: [] }
const base = { published: false, code: null, blocked: null, needsDistrict: true, district: null, mayPublish: true, preview }

beforeEach(() => { vi.clearAllMocks() })

describe('share a batch with a buyer (EN-01)', () => {
  it('shows the preview and asks for the district before publishing, then gives the code and link', async () => {
    get.mockResolvedValue({ data: base })
    publish.mockResolvedValue({ data: { ...base, published: true, code: 'abc', district: 'Erode' } })
    const onChanged = vi.fn()
    render(<ShareBatchSheet batchId="b1" onClose={vi.fn()} onChanged={onChanged} />)
    const button = await screen.findByText('supplyChain.share.publish') as HTMLButtonElement
    expect(screen.getByText('Green Farm')).toBeTruthy()
    expect(button.disabled).toBe(true)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Erode' } })
    fireEvent.click(button)
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(publish).toHaveBeenCalledWith('b1', 'Erode')
    expect(screen.getAllByText(`${window.location.origin}/b/abc`).length).toBeGreaterThan(0)
    expect(screen.getByText('supplyChain.share.stop')).toBeTruthy()
  })

  it('a batch under withdrawal says why and offers no Publish', async () => {
    get.mockResolvedValue({ data: { ...base, blocked: 'TRC_WITHDRAWAL' } })
    render(<ShareBatchSheet batchId="b1" onClose={vi.fn()} onChanged={vi.fn()} />)
    expect(await screen.findByText('serverMessages.TRC_WITHDRAWAL')).toBeTruthy()
    expect(screen.queryByText('supplyChain.share.publish')).toBeNull()
  })

  it('someone who may not publish sees the state and why, without the buttons', async () => {
    get.mockResolvedValue({ data: { ...base, mayPublish: false } })
    render(<ShareBatchSheet batchId="b1" onClose={vi.fn()} onChanged={vi.fn()} />)
    expect(await screen.findByText('serverMessages.TRC_PUBLISH_ROLE')).toBeTruthy()
    expect(screen.queryByText('supplyChain.share.publish')).toBeNull()
  })
})
