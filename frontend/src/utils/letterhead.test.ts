import { describe, it, expect } from 'vitest'
import { withLetterhead, templateFromSettings } from './letterhead'
import { DEFAULT_TEMPLATE as CERT_DEFAULT } from '../components/certificates/certificatePrintShared'

const platform = {
  clinicName: 'Platform', clinicTagline: 'T', clinicAddress: 'Platform road', clinicPhone: '1', clinicEmail: 'p@p.in', clinicWebsite: 'p.in',
  registrationNumber: 'P-1', clinicLogo: 'p.png', footerText: 'Footer',
}

describe('withLetterhead (VPR-022)', () => {
  it('prints the clinic and nothing of the platform but the footer', () => {
    expect(withLetterhead(platform, { name: 'Asha Pet Clinic', phone: '98', logoUrl: '/uploads/a.png' })).toEqual({
      clinicName: 'Asha Pet Clinic', clinicTagline: '', clinicAddress: '', clinicPhone: '98', clinicEmail: '', clinicWebsite: '',
      registrationNumber: '', clinicLogo: '/uploads/a.png', footerText: 'Footer',
    })
  })
  it('leaves the paper as it was when it was not written at a clinic', () => {
    expect(withLetterhead(platform, null)).toBe(platform)
    expect(withLetterhead(platform, undefined)).toBe(platform)
  })
})

describe('templateFromSettings (S15: only what the admin wrote)', () => {
  const made = /123 Veterinary|1234 5678|VET-REG|vetcareplatform|waytovet\.com/
  it('copies every Admin template field and leaves empty ones empty', () => {
    const t = templateFromSettings({ clinicName: 'Anbu Vet', clinicAddress: '2 Gandhi St', clinicPhone: '', footerText: 'Valid 30 days' })
    expect(t).toMatchObject({ clinicName: 'Anbu Vet', clinicAddress: '2 Gandhi St', clinicPhone: '', clinicEmail: '', clinicWebsite: '', registrationNumber: '', footerText: 'Valid 30 days' })
  })
  it('never fills a missing field with a made-up address, phone or number', () => {
    expect(JSON.stringify(templateFromSettings(null))).not.toMatch(made)
    expect(templateFromSettings({}).clinicName).toBe('waytovet')
    expect(JSON.stringify(CERT_DEFAULT)).not.toMatch(made)
  })
})
