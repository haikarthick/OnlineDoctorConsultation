/**
 * Ear tags and microchips (VPR-054). A Pashu Aadhaar ear tag is 12 digits and is read out in groups of four
 * (1234 5678 9012); an ISO microchip is 15 digits, printed 3-4-4-4 by most readers (985 1123 4567 8901).
 * Other tags (a farm's own "KA-01-123") are shown exactly as written.
 */
export const tagDigits = (v: unknown): string => String(v ?? '').replace(/[\s-]/g, '')

export function formatEarTag(v: unknown): string {
  const raw = String(v ?? '').trim()
  const d = tagDigits(raw)
  return /^\d{12}$/.test(d) ? `${d.slice(0, 4)} ${d.slice(4, 8)} ${d.slice(8)}` : raw
}

export function formatMicrochip(v: unknown): string {
  const raw = String(v ?? '').trim()
  const d = tagDigits(raw)
  return /^\d{15}$/.test(d) ? `${d.slice(0, 3)} ${d.slice(3, 7)} ${d.slice(7, 11)} ${d.slice(11)}` : raw
}
