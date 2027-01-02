import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import AdminOptionsCard, { AdminOptionRow } from './AdminOptionsCard'

const sw = (key: string, label: string, value: string, extra: Partial<AdminOptionRow> = {}): AdminOptionRow =>
  ({ key, kind: 'bool', group: 'Nutrition', label, help: 'What it does.', default: 'true', value, ...extra })

describe('Admin > Settings > Features (2026-12-27: every feature on, each changeable later)', () => {
  it('switches a feature off, saves only that change, and says what happened', async () => {
    const rows = [sw('nutrition.enabled', 'Animal nutrition', 'true'), sw('nutrition.photo_bcs.enabled', 'Photo score', 'true', { parent: 'nutrition.enabled' })]
    const load = vi.fn().mockResolvedValue({ data: rows })
    const save = vi.fn().mockResolvedValue({ data: [{ ...rows[0], value: 'false' }, rows[1]] })
    render(<AdminOptionsCard show sectionId="features" title="Features" intro="i" savedNote="It applies everywhere within a minute." load={load} save={save} />)

    const group = await screen.findByRole('group', { name: 'Animal nutrition' })
    fireEvent.click(group.querySelectorAll('button')[1])
    expect(screen.getByText('Does nothing while Animal nutrition is off.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Save 1 change' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith({ 'nutrition.enabled': 'false' }))
    expect(await screen.findByText('Saved 1 change. It applies everywhere within a minute.')).toBeTruthy()
  })

  it('a feature not built yet has no switch, another screen\'s switch links there, and a refusal is shown in words', async () => {
    const onNavigate = vi.fn()
    const load = vi.fn().mockResolvedValue({ data: [
      sw('nutrition.risk_ml.enabled', 'Learned scores', 'false', { notBuilt: true }),
      sw('sms.enabled', 'SMS messages', 'true', { managedAt: { path: '/admin/sms-settings', name: 'SMS settings' } }),
      sw('grooming.enabled', 'Grooming and spa', 'true', { unreadable: true }),
    ] })
    const save = vi.fn().mockRejectedValue({ response: { data: { message: 'These options were not saved because the value is not allowed here: Grooming and spa. Nothing was changed.' } } })
    render(<AdminOptionsCard show sectionId="features" title="Features" intro="i" savedNote="" load={load} save={save} onNavigate={onNavigate} />)

    expect(await screen.findByText('Not built yet')).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Learned scores' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Change on SMS settings' }))
    expect(onNavigate).toHaveBeenCalledWith('/admin/sms-settings')
    expect(screen.getByText(/saved value could not be read/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByText('Nothing has changed yet. Change an option above, then save.')).toBeTruthy()
    fireEvent.click(screen.getByRole('group', { name: 'Grooming and spa' }).querySelectorAll('button')[1])
    fireEvent.click(screen.getByRole('button', { name: 'Save 1 change' }))
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'These options were not saved because the value is not allowed here: Grooming and spa. Nothing was changed.')
  })

  it('grooming rules: a number, a choice and a series prefix are edited and sent as typed', async () => {
    const load = vi.fn().mockResolvedValue({ data: [
      { key: 'grooming.holdMinutes', kind: 'number', group: 'Bookings', label: 'Hold minutes', help: '', default: '15', value: '15', min: 5, max: 120 },
      { key: 'grooming.refund.defaultDestination', kind: 'choice', group: 'Refunds', label: 'Refunds go', help: '', default: 'gateway', value: 'gateway',
        options: [{ value: 'gateway', label: 'Back to how they paid' }, { value: 'wallet', label: 'Wallet' }] },
      { key: 'grooming.invoicePrefix', kind: 'prefix', group: 'Money', label: 'Invoice series', help: '', default: 'GRM', value: 'GRM' },
    ] })
    const save = vi.fn().mockResolvedValue({ data: [] })
    render(<AdminOptionsCard show sectionId="grooming" title="Grooming rules" intro="i" savedNote="" load={load} save={save} />)
    fireEvent.change(await screen.findByLabelText('Hold minutes'), { target: { value: '30' } })
    fireEvent.change(screen.getByLabelText('Refunds go'), { target: { value: 'wallet' } })
    fireEvent.change(screen.getByLabelText('Invoice series'), { target: { value: 'grm2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save 3 changes' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith({ 'grooming.holdMinutes': '30', 'grooming.refund.defaultDestination': 'wallet', 'grooming.invoicePrefix': 'GRM2' }))
  })
})
