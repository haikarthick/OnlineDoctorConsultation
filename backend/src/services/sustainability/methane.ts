/**
 * Methane from the feed a farm recorded (NUT-022). Always an ESTIMATE, never a measurement.
 *
 * IPCC 2006 Guidelines, Volume 4, Chapter 10 (Emissions from Livestock), read 2026-12-08:
 *   - Equation 10.21: CH4 (kg) = GE (MJ) x (Ym / 100) / 55.65, where 55.65 MJ/kg is the energy content of methane, and the
 *     365 days of the equation are replaced by the days of the period (here, the days the farm recorded).
 *   - Table 10.12: Ym = 6.5% (+/- 1.0) for dairy cows (cattle and buffalo) and their young, and for other cattle and buffalo
 *     fed crop residues or grazing; Table 10.13: 6.5% for mature sheep. One value for every animal fed as a ruminant.
 *   - Page 10.21 (Section 10.2): 18.45 MJ per kg of dry matter converts dry matter intake to gross energy when no
 *     feed-specific value is known.
 * Dry matter comes from each feed's own dry-matter share in the feed library. Feed with no known share is left out and
 * named, never guessed. Milk is recorded in litres; 1.03 kg per litre turns it into kg.
 */
export const METHANE_METHOD = {
  version: 'ipcc2006-eq10.21-ym6.5',
  ymPct: 6.5,
  mjPerKgDryMatter: 18.45,
  mjPerKgMethane: 55.65,
  kgPerLitreMilk: 1.03,
  days: 28,
} as const;

export interface MethaneInput {
  /** Dry matter eaten (kg) by animals fed as ruminants, over the period. */
  dryMatterKg: number;
  /** Feed recorded (kg as fed) whose dry-matter share is not known, so it is not counted. */
  feedWithoutTypeKg: number;
  /** Milk recorded (litres) from the same animals, over the period. */
  milkLitres: number;
}

export interface MethaneEstimate {
  estimate: true;
  method: string;
  days: number;
  dryMatterKg: number;
  feedWithoutTypeKg: number;
  methaneKg: number | null;
  milkKg: number;
  gramsPerKgMilk: number | null;
  /** What is missing for a number to be shown: no feed, or no milk (then only the total is shown). */
  missing: 'feed' | 'milk' | null;
}

const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;

export function estimateMethane(input: MethaneInput): MethaneEstimate {
  const dm = Math.max(Number(input.dryMatterKg) || 0, 0);
  const milkKg = Math.max(Number(input.milkLitres) || 0, 0) * METHANE_METHOD.kgPerLitreMilk;
  const methaneKg = dm > 0 ? (dm * METHANE_METHOD.mjPerKgDryMatter * (METHANE_METHOD.ymPct / 100)) / METHANE_METHOD.mjPerKgMethane : null;
  return {
    estimate: true,
    method: METHANE_METHOD.version,
    days: METHANE_METHOD.days,
    dryMatterKg: round(dm, 1),
    feedWithoutTypeKg: round(Math.max(Number(input.feedWithoutTypeKg) || 0, 0), 1),
    methaneKg: methaneKg === null ? null : round(methaneKg, 1),
    milkKg: round(milkKg, 1),
    gramsPerKgMilk: methaneKg !== null && milkKg > 0 ? round((methaneKg * 1000) / milkKg, 1) : null,
    missing: methaneKg === null ? 'feed' : milkKg > 0 ? null : 'milk',
  };
}
