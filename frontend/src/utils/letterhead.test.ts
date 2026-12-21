import { describe, it, expect } from 'vitest'
import { withLetterhead } from './letterhead'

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
