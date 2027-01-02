/** What a clinic prints on its papers (VPR-022). The server sends it with the prescription or certificate that was written there. */
export interface Letterhead {
  name?: string | null; tagline?: string | null; address?: string | null; phone?: string | null; email?: string | null
  website?: string | null; registrationNumber?: string | null; logoUrl?: string | null
}
interface PaperTemplate {
  clinicName: string; clinicAddress: string; clinicPhone: string; clinicEmail: string; clinicWebsite: string
  registrationNumber: string; clinicLogo: string; clinicTagline?: string
}

/**
 * S15 (owner 2026-12-29): every word on the platform's letterhead comes from the Admin template
 * (Admin > Prescription / Certificate settings, keys prescription.* and cert.*). One place reads it for
 * every paper; a field the admin left empty is left off the paper, never filled with a made-up address.
 */
export function templateFromSettings(map: Record<string, string> | null | undefined) {
  const m = map || {}
  return {
    clinicName: m.clinicName || 'waytovet', clinicTagline: m.clinicTagline || '', clinicAddress: m.clinicAddress || '',
    clinicPhone: m.clinicPhone || '', clinicEmail: m.clinicEmail || '', clinicWebsite: m.clinicWebsite || '',
    registrationNumber: m.registrationNumber || '', clinicLogo: m.clinicLogo || '', footerText: m.footerText || '',
  }
}

/** The clinic's own letterhead replaces the platform's whole: never one clinic's name above another's phone number. The footer text stays. */
export function withLetterhead<T extends PaperTemplate>(template: T, l?: Letterhead | null): T {
  if (!l?.name) return template
  return {
    ...template,
    ...('clinicTagline' in template ? { clinicTagline: l.tagline || '' } : {}),
    clinicName: l.name, clinicAddress: l.address || '', clinicPhone: l.phone || '', clinicEmail: l.email || '',
    clinicWebsite: l.website || '', registrationNumber: l.registrationNumber || '', clinicLogo: l.logoUrl || '',
  }
}
