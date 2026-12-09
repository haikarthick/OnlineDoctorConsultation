/**
 * Methane from the feed a farm recorded (NUT-022). Always an ESTIMATE, never a measurement.
 *
 * 2019 Refinement to the 2006 IPCC Guidelines, Volume 4, Chapter 10 (Emissions from Livestock), read 2026-12-09
 * (19R_V4_Ch10_Livestock.pdf, pages 10.45 to 10.47):
 *   - Equation 10.21: CH4 (kg) = GE (MJ) x (Ym / 100) / 55.65, where 55.65 MJ/kg is the energy content of methane, and the
 *     365 days of the equation are replaced by the days of the period (here, the days the farm recorded).
 *   - Table 10.12 (cattle and buffalo, Ym = % of gross energy that becomes methane):
 *       dairy cows by yearly milk per head: >8500 kg  5.7 (feed digestibility DE >= 70 and fibre NDF <= 35) or 6.0 (NDF >= 35);
 *       5000-8500 kg 6.3; <5000 kg 6.5; >75% low-quality forage 7.0.
 *       non-dairy: mixed ration / high-quality forage 6.3; >75% forage of low digestibility 7.0;
 *       feedlot (0-15% forage) 4.0; steam-flaked corn feedlot 3.0.
 *   - Table 10.13: sheep 6.7, goats 5.5. Other ruminants take the non-dairy cattle value (page 10.47 says so for camels).
 *   - Milk-fed young (milk only) are zero; feed they eat is not recorded as milk-fed here, so nothing is added.
 *   - Page 10.21 (Section 10.2): 18.45 MJ per kg of dry matter converts dry matter intake to gross energy when no
 *     feed-specific value is known.
 * What the farm does not record (feed digestibility DE and fibre NDF) is never guessed: where the table splits on them
 * the middle value is used (high milk yield 6.0, mixed ration 6.3). The estimate stays labelled an estimate.
 * Dry matter comes from each feed's own dry-matter share in the feed library. Feed with no known share is left out and
 * named. Milk is recorded in litres; 1.03 kg per litre turns it into kg.
 */
export const METHANE_METHOD = {
  version: 'ipcc2019-eq10.21-table10.12-10.13',
  mjPerKgDryMatter: 18.45,
  mjPerKgMethane: 55.65,
  kgPerLitreMilk: 1.03,
  days: 28,
  /** Used for whole-farm feed (no animal named) and for any ruminant with no class set: the non-dairy cattle value. */
  defaultYmPct: 6.3,
} as const;

/** master_species.methane_class: which table row a species uses. Set by the admin, never read from a species name. */
export type MethaneClass = 'cattle_buffalo' | 'sheep' | 'goat' | 'other_ruminant';
export const METHANE_CLASSES: readonly MethaneClass[] = ['cattle_buffalo', 'sheep', 'goat', 'other_ruminant'];

/** One animal or one group's recorded feed and milk over the period. */
export interface MethaneSubject {
  klass: MethaneClass | null;
  dryMatterKg: number;
  /** Milk recorded for the subject (litres) and how many animals it covers (an animal is 1). */
  milkLitres: number;
  heads: number;
  /** Dry matter from forage feeds, to tell a grain-fed (feedlot) ration from a mixed one. */
  forageDryMatterKg: number;
}

export interface MethaneInput {
  subjects: MethaneSubject[];
  /** Feed recorded (kg as fed) whose dry-matter share is not known, so it is not counted. */
  feedWithoutTypeKg: number;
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
  /** The share of feed energy that became methane, averaged over the feed counted (shown so the figure can be checked). */
  ymPct: number | null;
  /** What is missing for a number to be shown: no feed, or no milk (then only the total is shown). */
  missing: 'feed' | 'milk' | null;
}

const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;
const positive = (n: unknown) => Math.max(Number(n) || 0, 0);

/** The Ym (%) for one subject, from Tables 10.12 and 10.13 (see the header for what is and is not known). */
export function ymFor(s: Pick<MethaneSubject, 'klass' | 'dryMatterKg' | 'milkLitres' | 'heads' | 'forageDryMatterKg'>): number {
  switch (s.klass) {
    case 'sheep': return 6.7;
    case 'goat': return 5.5;
    case 'cattle_buffalo': {
      const heads = Math.max(positive(s.heads), 1);
      // Milk kg per head per year, from the period's records (the table's bands are per year).
      const yearlyPerHead = (positive(s.milkLitres) * METHANE_METHOD.kgPerLitreMilk / heads) * (365 / METHANE_METHOD.days);
      if (yearlyPerHead > 0) {
        if (yearlyPerHead > 8500) return 6.0;
        if (yearlyPerHead >= 5000) return 6.3;
        return 6.5;
      }
      const dm = positive(s.dryMatterKg);
      // Non-dairy: almost no forage (0-15%) is a feedlot ration, anything else the mixed-ration value.
      if (dm > 0 && positive(s.forageDryMatterKg) / dm < 0.15) return 4.0;
      return 6.3;
    }
    default: return METHANE_METHOD.defaultYmPct;
  }
}

export function estimateMethane(input: MethaneInput): MethaneEstimate {
  let dm = 0; let milkL = 0; let methane = 0;
  for (const s of input.subjects || []) {
    const sdm = positive(s.dryMatterKg);
    milkL += positive(s.milkLitres);
    dm += sdm;
    if (sdm > 0) methane += (sdm * METHANE_METHOD.mjPerKgDryMatter * (ymFor(s) / 100)) / METHANE_METHOD.mjPerKgMethane;
  }
  const milkKg = milkL * METHANE_METHOD.kgPerLitreMilk;
  const methaneKg = dm > 0 ? methane : null;
  return {
    estimate: true,
    method: METHANE_METHOD.version,
    days: METHANE_METHOD.days,
    dryMatterKg: round(dm, 1),
    feedWithoutTypeKg: round(positive(input.feedWithoutTypeKg), 1),
    methaneKg: methaneKg === null ? null : round(methaneKg, 1),
    milkKg: round(milkKg, 1),
    gramsPerKgMilk: methaneKg !== null && milkKg > 0 ? round((methaneKg * 1000) / milkKg, 1) : null,
    ymPct: methaneKg === null ? null : round((methane * METHANE_METHOD.mjPerKgMethane * 100) / (dm * METHANE_METHOD.mjPerKgDryMatter), 1),
    missing: methaneKg === null ? 'feed' : milkKg > 0 ? null : 'milk',
  };
}
