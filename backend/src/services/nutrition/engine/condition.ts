import type { NutritionModel } from './models';

/**
 * Body condition score helpers. Two scales are in use: 1-9 (dogs, cats - WSAVA/AAHA) and 1-5 (cattle and
 * most farm species). Everything is compared on the 9-point scale internally; the stored row keeps the
 * scale it was taken on.
 */

/** 5-point -> 9-point: 1->1, 2->3, 3->5, 4->7, 5->9 (half points map linearly). */
export function toNinePoint(score: number, scale: 5 | 9): number {
  if (scale === 9) return score;
  return Math.round((2 * score - 1) * 10) / 10;
}

/**
 * The scale a score was most likely taken on when the screen did not say (the farm health observation
 * form accepts 1-9 with no scale). Companion animals are scored 1-9; anything above 5 can only be 1-9.
 */
export function inferBcsScale(model: NutritionModel | null, score: number): 5 | 9 {
  if (score > 5) return 9;
  return model === 'companion_energy' ? 9 : 5;
}

/**
 * Estimated ideal weight from current weight and a 9-point score: each point away from 5 is taken as about
 * 10% of ideal weight. A widely used clinical rule of thumb (WSAVA / AAHA body condition charts); stored as a
 * starting point the vet can override, never as a diagnosis.
 */
export const BCS_PERCENT_PER_POINT = 10;

export function estimateIdealWeight(weightKg: number, bcs9: number | null): number {
  if (bcs9 === null || !Number.isFinite(bcs9) || bcs9 === 5) return weightKg;
  const ratio = 1 + (BCS_PERCENT_PER_POINT / 100) * (bcs9 - 5);
  if (ratio <= 0.3) return weightKg; // nonsense input - do not divide toward infinity
  return Math.round((weightKg / ratio) * 100) / 100;
}

export type ConditionBand = 'very_thin' | 'thin' | 'ideal' | 'overweight' | 'obese';

/**
 * Body condition the alerts treat as ideal, on the 9-point scale, per nutrition model (a farm cow at 3 of 5 is ideal -
 * the pet range 4-5 of 9 would call her thin). Platform defaults for the owner's vet to confirm; data, not species names.
 */
export const IDEAL_BCS9: Record<string, { low: number; high: number }> = {
  companion_energy: { low: 4, high: 5 },
  ruminant_dm: { low: 4.5, high: 6.5 },   // 2.5-3.5 of 5
  equine_dm: { low: 4, high: 6 },         // Henneke 4-6 of 9
  monogastric_spec: { low: 4, high: 6 },
  guidance_only: { low: 4, high: 5 },
  aqua_biomass: { low: 4, high: 6 },
};

/** The ideal range for a model (the pet range when the model is unknown). */
export const idealRangeFor = (model?: string | null): { low: number; high: number } => (model && IDEAL_BCS9[model]) || IDEAL_BCS9.guidance_only;

/**
 * Where a 9-point score sits for this kind of animal: thin below the ideal range, overweight above it. Without a model it is the
 * AAHA pet screening (outside 4-5 is a nutritional risk factor). ONE rule: the alerts, the scorecard and every screen read this.
 */
export function conditionBand(bcs9: number, model?: string | null): ConditionBand {
  const { low, high } = idealRangeFor(model);
  if (bcs9 <= low - 2) return 'very_thin';
  if (bcs9 < low) return 'thin';
  if (bcs9 <= high) return 'ideal';
  if (bcs9 < high + 3) return 'overweight';
  return 'obese';
}
