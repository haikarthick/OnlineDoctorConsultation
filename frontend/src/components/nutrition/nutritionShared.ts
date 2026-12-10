/**
 * Types and pure helpers for the nutrition screens (docs/NUTRITION_PLAN.md). Every number shown comes from the
 * server's engine; these helpers only format and classify, so the same rule never lives in two places.
 */
export type NutritionModel = 'companion_energy' | 'ruminant_dm' | 'monogastric_spec' | 'aqua_biomass' | 'equine_dm' | 'guidance_only'

export interface NutritionFacts {
  speciesCode: string
  model: NutritionModel
  dateOfBirth: string | null
  gender: string | null
  isNeutered: boolean | null
  activityLevel: string | null
  housing: string | null
  breedingStatus: string | null
  avgDailyMilkLitres?: number | null
  weightKg: number | null
  weightRecordedAt: string | null
  bcs9: number | null
  /** Where the latest score sits for this kind of animal - decided by the server, never worked out on the screen. */
  bcsBand?: ConditionBand | null
  bcsRecordedAt: string | null
  muscleCondition: string | null
}

export interface MissingFact { key: 'weight' | 'dateOfBirth' | 'gender' | 'isNeutered' | 'activityLevel' | 'housing' | 'bodyCondition'; owner: string; required: boolean }

export interface Measurement {
  id: string
  weight: number | null
  unit: string
  weightKg: number | null
  bodyConditionScore: number | null
  bcsScale: number | null
  bcs9: number | null
  band?: ConditionBand | null
  muscleCondition: string | null
  source: string
  recordedAt: string
  recordedByName: string
}

export interface PlanItem {
  id: string
  ingredientId: string | null
  label: string
  /** Translation key of a library food; the name is shown in the person's language, `label` is the English fallback. */
  labelKey?: string | null
  sharePct: number | null
  /** 'g' for a pet plan, 'kg' (as fed, per day) for a farm ration. */
  unit?: 'g' | 'kg'
  amountPerDay?: number | null
  costPerDay?: number | null
  gramsPerDay: number | null
  gramsPerMeal: number | null
  kcalPerDay: number | null
  kcalPer100g: number | null
}

export interface DeclinedPlan { reason: string; byName: string; at: string }

export interface NutritionPlan {
  id: string
  status: string
  validation: 'suggested' | 'vet_reviewed'
  goal: string
  targetWeightKg: number | null
  dailyEnergyKcal: number | null
  vetOverrideKcal: number | null
  effectiveKcal: number | null
  mealsPerDay: number
  energy: { reasons?: string[]; requiresVet?: boolean; factorSource?: string; idealWeightKg?: number | null; suggestedGoal?: string } | null
  reviewNote: string | null
  /** Home-cooked food only: not a complete diet (shown as a warning). */
  incompleteDiet?: boolean
  /** A vet should look before the plan is followed (energy rules, or a recorded allergy). */
  requiresVet?: boolean
  /** Active allergies from the medical record at the time the plan was made. */
  allergies?: string[]
  /** Recorded conditions (kidney, diabetes, ...) that sent this plan to a vet first. */
  conditions?: string[]
  /** Set once a vet prescribed this plan as a diet (an ordinary prescription). */
  prescriptionId?: string | null
  dailyDmKg?: number | null
  ration?: {
    /** Ruminants: nelMcal. Horses / donkeys: deMcal, cpMinG. */
    need: { nelMcal?: number; deMcal?: number; cpMinG?: number; dmiMinKg: number; dmiMaxKg: number } | null
    supplied: { dmKg: number; nelMcal?: number; deMcal?: number; concentratePct?: number } | null
    state: 'lactating' | 'dry' | 'maintenance' | null
    totalCostPerDay: number | null
    costPerLitre: number | null
    milkLitresPerDay: number | null
    work?: string | null
    weightKg?: number | null
    /** The same ration at today's feed prices, when they have moved by 10% or more (NUT-249). */
    priceNow?: { was: number; now: number; changePct: number } | null
    /** Herd rations: the per-head plan times the head count. */
    herd?: { headCount: number; notCounted?: number; totalCostPerDay: number; lines: Array<{ key: string; label: string; kgAsFedPerDay: number; costPerDay: number }> } | null
  } | null
  model?: NutritionModel
  groupId?: string | null
  createdByName: string
  createdAt: string
  reviewedByName: string
  reviewedAt: string | null
  items: PlanItem[]
}

export interface RiskFlag { id: string; type: string; severity: 'info' | 'watch' | 'act'; params: Record<string, string | number> }

export interface UnsafeFood {
  id: string; code: string; label: string; labelKey: string | null
  labelHi?: string | null; labelKn?: string | null; labelMl?: string | null; labelTa?: string | null; labelTe?: string | null
  severity: 'caution' | 'danger'; source: string; status: string
}

export interface NutritionOverview {
  animal: { id: string; name: string; species: string; enterpriseId: string | null }
  model: NutritionModel
  calculatorAvailable: boolean
  facts: NutritionFacts
  missingFacts: MissingFact[]
  canCalculate: boolean
  measurements: Measurement[]
  plan: NutritionPlan | null
  /** A plan saved for an animal with a recorded condition: it waits for a vet and the plan in use stays unchanged. */
  pendingPlan?: NutritionPlan | null
  previousPlan?: NutritionPlan | null
  /** An admin has switched photo scoring on and this person may record for the animal. */
  photoBcs?: boolean
  /** Scan label / speak is switched on and this person may record for the animal. */
  feedDraft?: boolean
  /** An admin has switched the AI feeding summary on and this person is a vet reviewing the animal. */
  vetSummary?: boolean
  /** Pet food recalls this animal was fed in the last 90 days (NUT-089). */
  recalls?: Array<{ id: string; product: string; batches: string | null; reason: string; lastFedOn: string }>
  declined?: DeclinedPlan | null
  /** The ration of the herd this animal belongs to (read-only here; change it on the herd), and the herd's name. */
  herdPlan?: NutritionPlan | null
  herdName?: string | null
  feeding: { today: { mealKcal: number; treatKcal: number; entries: number }; last7: { mealKcal: number; treatKcal: number; days: number } }
  flags: RiskFlag[]
  unsafeFoods: UnsafeFood[]
  permissions: { canWrite: boolean; canReview: boolean; via: 'admin' | 'owner' | 'farm' | 'vet' }
}

export interface Food {
  id: string; code: string | null; label: string; labelKey: string | null
  labelHi?: string | null; labelKn?: string | null; labelMl?: string | null; labelTa?: string | null; labelTe?: string | null
  kind: string; kcalPer100g: number | null; isOwn: boolean; status: string
  /** The farm's price per kg for this feed, from its stock (Feed Inventory); null when the feed is not in stock. */
  stockPricePerKg?: number | null
}

/** Dogs and cats: 1-9. Horses: Henneke 1-9. Farm ruminants and the rest: 1-5. */
export const bcsScaleFor = (model: NutritionModel): 5 | 9 => (model === 'companion_energy' || model === 'guidance_only' || model === 'equine_dm' ? 9 : 5)

/** The scores a person can pick: whole numbers on the 1-9 scales, half points on the 1-5 scale (a 0.5 drop is how a transition loss starts to show). */
export const bcsChoices = (scale: 5 | 9): number[] => (scale === 9 ? Array.from({ length: 9 }, (_, i) => i + 1) : Array.from({ length: 9 }, (_, i) => 1 + i * 0.5))

export type ConditionBand = 'very_thin' | 'thin' | 'ideal' | 'overweight' | 'obese'

/** 0-100 for a progress bar; 100 when over target (the label says by how much). */
export function progressPct(eaten: number, target: number | null): number {
  if (!target || target <= 0) return 0
  return Math.max(0, Math.min(100, Math.round((eaten / target) * 100)))
}

/** Whole number with a thousands separator in the reader's locale. */
export function formatKcal(n: number | null | undefined, locale?: string): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '-'
  return Math.round(n).toLocaleString(locale)
}

/** A feed amount a farmer reads at a glance: grams under 1 kg ("50 g" of mineral mixture, never "0 kg"), else kg. */
export function formatAmount(kg: number | null | undefined): string {
  if (kg === null || kg === undefined || !Number.isFinite(kg)) return '-'
  return kg < 1 ? `${Math.round(kg * 1000)} g` : `${Math.round(kg * 10) / 10} kg`
}

export function formatKg(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '-'
  return String(Math.round(n * 100) / 100)
}

/** Shares that add up to 100 for N foods (the last one takes the rounding remainder). */
export function evenShares(count: number): number[] {
  if (count <= 0) return []
  const base = Math.floor(100 / count)
  return Array.from({ length: count }, (_, i) => (i === count - 1 ? 100 - base * (count - 1) : base))
}

export const FLAG_ICON: Record<RiskFlag['severity'], string> = { act: '⚠️', watch: '👀', info: 'ℹ️' }

/** A plan line's name in the person's language (library foods are translated; a food the person typed shows as typed). */
export const planItemName = (t: (k: string, o?: Record<string, unknown>) => string, item: { label: string; labelKey?: string | null }): string =>
  item.labelKey ? t(item.labelKey, { defaultValue: item.label }) : item.label
