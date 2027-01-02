/**
 * Weight-based dosing (VPR-074). The platform suggests no dose: the vet types the mg per kg from the label or their
 * formulary, and the strength of the product. This only does the arithmetic from the animal's latest weight in the one
 * weight history, so nothing is copied by hand.
 */
export interface WeightFact { kg: number; recordedAt: string }

const KG_PER = { kg: 1, g: 0.001, lb: 0.45359237, lbs: 0.45359237 } as Record<string, number>

/** The newest usable weight, in kg, from weight-history rows (newest first or any order). */
export function latestWeight(rows: Array<{ weight: unknown; unit?: string | null; recordedAt?: string | null }>): WeightFact | null {
  const usable = rows
    .map(r => ({ kg: Number(r.weight) * (KG_PER[String(r.unit || 'kg').toLowerCase()] ?? NaN), recordedAt: String(r.recordedAt || '') }))
    .filter(r => Number.isFinite(r.kg) && r.kg > 0 && r.recordedAt)
    .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))
  return usable[0] || null
}

/** Days since the weight was taken (whole days, never negative). */
export function weightAgeDays(w: WeightFact, now: Date = new Date()): number {
  return Math.max(0, Math.floor((now.getTime() - new Date(w.recordedAt).getTime()) / 86400000))
}

/** A weight older than this is shown with a "weigh again" warning: animals that grow change fast. */
export const STALE_WEIGHT_DAYS = 30

const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places

/**
 * mg = kg x mg/kg; ml = mg / (mg per ml) when a strength is given. Returns null when the numbers do not make sense
 * (empty, zero, negative), so the screen never shows a made-up amount.
 */
export function doseFromWeight(kg: number, mgPerKg: number, mgPerMl?: number | null): { mg: number; ml: number | null } | null {
  if (!(kg > 0) || !(mgPerKg > 0)) return null
  const mg = kg * mgPerKg
  const ml = mgPerMl && mgPerMl > 0 ? mg / mgPerMl : null
  return { mg: round(mg, mg < 10 ? 2 : 1), ml: ml === null ? null : round(ml, ml < 10 ? 2 : 1) }
}

/** Reads a typed decimal (comma or point); NaN when it is not a number. */
export const decimal = (v: string): number => (/^\s*\d+([.,]\d+)?\s*$/.test(v) ? Number(v.trim().replace(',', '.')) : NaN)
