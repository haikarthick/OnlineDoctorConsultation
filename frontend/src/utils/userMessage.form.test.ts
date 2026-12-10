import { describe, it, expect, beforeAll } from 'vitest'
import i18n from 'i18next'
import { userMessage } from './userMessage'
import messages from '../locales/ta/modules/serverMessages.json'
import fields from '../locales/ta/modules/formFields.json'

const refusal = (params: Record<string, string>) => ({
  response: { status: 400, data: { message: 'Please fill in: record type.', error: { code: 'FORM_MISSING', message: 'Please fill in: record type.', params } } },
})

describe('userMessage - a rejected form', () => {
  beforeAll(async () => {
    await i18n.init({ lng: 'ta', resources: { ta: { translation: { ...messages, ...fields } } } })
  })

  it("names the fields in the person's language", () => {
    const said = userMessage(refusal({ fields: 'recordType|recordDate' }))
    expect(said).toContain(fields.formFields.recordType)
    expect(said).toContain(fields.formFields.recordDate)
    expect(said).not.toContain('record type')
  })

  it('says the general sentence when no field has a name', () => {
    expect(userMessage(refusal({ fields: 'gatewaySignature' }))).toBe(messages.serverMessages.FORM_INVALID)
  })
})
