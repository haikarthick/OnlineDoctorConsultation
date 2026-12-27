import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { missingChannelDetails, notSendingYet } from './channelReady'

const getWhatsAppSettings = vi.fn()
vi.mock('../../services/api', () => ({ default: { getWhatsAppSettings: (...a: unknown[]) => getWhatsAppSettings(...a) } }))
import WhatsAppSettingsTab from './WhatsAppSettingsTab'

const row = (key: string, value: string | null, isSecret = false) => ({ key, value: isSecret ? null : value, isSecret, isSet: !!value })
const data = (settings: ReturnType<typeof row>[]) => ({ data: { settings, templates: [], log: [], month: {} } })

describe('SMS and WhatsApp: switched on is not the same as sending (2026-12-27 every feature on)', () => {
  it('lists the provider details still missing, and nothing for the test provider', () => {
    expect(missingChannelDetails('whatsapp', 'meta', [row('whatsapp.meta.phoneNumberId', '123')])).toEqual(['Meta access token'])
    expect(missingChannelDetails('sms', 'msg91', [])).toEqual(['MSG91 auth key'])
    expect(missingChannelDetails('sms', 'log', [])).toEqual([])
    expect(missingChannelDetails('whatsapp', 'twilio', [row('whatsapp.twilio.accountSid', 'a'), row('whatsapp.twilio.authToken', 's', true), row('whatsapp.twilio.from', '+1')])).toEqual([])
    expect(notSendingYet(['MSG91 auth key'])).toContain('nothing is sent yet')
  })

  beforeEach(() => getWhatsAppSettings.mockReset())

  it('the WhatsApp tab says "on, but nothing is sent yet" until the account is entered, then "on"', async () => {
    getWhatsAppSettings.mockResolvedValueOnce(data([row('whatsapp.enabled', 'true'), row('whatsapp.provider', 'meta'), row('whatsapp.languages', 'en')]))
    const first = render(<WhatsAppSettingsTab />)
    expect(await screen.findByText(/Switched on, but nothing is sent yet: enter the Meta phone number id, Meta access token/)).toBeTruthy()
    first.unmount()

    getWhatsAppSettings.mockResolvedValueOnce(data([row('whatsapp.enabled', 'true'), row('whatsapp.provider', 'meta'), row('whatsapp.languages', 'en'),
      row('whatsapp.meta.phoneNumberId', '123'), row('whatsapp.meta.accessToken', 'secret', true)]))
    render(<WhatsAppSettingsTab />)
    expect(await screen.findByText('WhatsApp reminders are on.')).toBeTruthy()
  })
})
