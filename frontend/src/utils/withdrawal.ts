import type { TFunction } from 'i18next'
import { serverErrorCode, serverErrorParams, userMessage, UserFacingError } from './userMessage'
import { findFarmSpecies, groupTypesForSpecies, type FarmMaster } from './farmProfile/resolveFarmProfile'

/**
 * HP-045 (domain review 2026-12-30): may this animal or herd give milk or eggs for people, now or later? The same master-data
 * rule as the server: a male class or a bull / bullock herd does not, a broiler batch does not, a heifer or a dry cow does.
 * An unknown species or group type counts as giving (the safe side). Never a species name in code.
 */
/**
 * HP-050: a prescription's open milk / egg hold may be cleared once the LAST of its marked lines has had its last dose
 * (the server judges on the longest marked line, so the vet's button never offers a clear that is always refused).
 */
export function openHoldReadyToClear(lines: Array<{ milkOpen?: boolean; lastDose?: string | null } | null | undefined> | undefined, today: string, clearFrom?: string | null): boolean {
  const open = (lines || []).filter(w => w?.milkOpen)
  if (!open.length) return false
  // the server also waits the admin's minimum after the last dose and sends that day (clearFrom)
  if (clearFrom && clearFrom > today) return false
  return open.every(w => !!w?.lastDose && (w.lastDose as string) <= today)
}

export function mayGiveMilkOrEggs(master: FarmMaster, s: { species?: string | null; gender?: string | null; animalClass?: string | null; groupType?: string | null; groupMode?: string | null; isGroup: boolean }): boolean {
  const m: FarmMaster = { ...master, classes: master.classes || [], groupTypes: master.groupTypes || [] }
  const sp = findFarmSpecies(m, s.species)
  if (!sp) return true
  const produces = sp.producesMilk || sp.producesEggs
  const classOf = (value?: string | null) => (value ? m.classes.find(c => c.speciesCode === sp.code && c.value === value) : undefined)
  if (s.isGroup) {
    const gt = groupTypesForSpecies(m, sp.code).find(g => g.value === s.groupType)
    if (gt && (gt.managementMode || s.groupMode) === 'batch') return gt.yieldsMilk || gt.yieldsEggs
    return produces && classOf(gt?.suggestedClass)?.impliedGender !== 'male'
  }
  const implied = classOf(s.animalClass)?.impliedGender
  const gender = implied && implied !== 'unknown' ? implied : s.gender
  return produces && gender !== 'male'
}

/**
 * Withdrawal helpers shared by every screen (ledger WDR-*). The server is the authority; these only decide what to SHOW.
 */

/**
 * HP-041: the "through" day the server gives a milk / egg hold that has no end date ("not for milking or laying animals"):
 * it lasts until a person of the farm clears it. Screens say "until it is cleared", never this date.
 */
export const OPEN_HOLD_UNTIL = '9999-12-31'
export const isOpenHold = (until: string | null | undefined): boolean => !!until && String(until).slice(0, 10) === OPEN_HOLD_UNTIL

/** WDR-008: more than any ordinary label gives (treatment over 30 days, milk / eggs over 30, meat over 90) - the vet is asked to check once. */
export function isUnusualCourse(l: { treatmentDays?: number; withdrawalMilkDays?: number; withdrawalMeatDays?: number }): boolean {
  return (l.treatmentDays ?? 0) > 30 || (l.withdrawalMilkDays ?? 0) > 30 || (l.withdrawalMeatDays ?? 0) > 90
}

export interface PrescriptionLine {
  name: string
  dosage: string
  frequency: string
  duration?: string
  instructions?: string
  kind?: 'medicine' | 'medicated_feed' | 'diet' | 'supplement'
  treatmentDays?: number
  withdrawalMilkDays?: number
  withdrawalMeatDays?: number
  withdrawalNone?: boolean
  /** HP-045: the label says "not for animals giving milk or eggs for people" - milk and eggs held until cleared. */
  notForMilkOrEggs?: boolean
}

export interface WithdrawalStatus {
  milkUntil: string | null
  meatUntil: string | null
  milkActive: boolean
  meatActive: boolean
  active: boolean
  /** HP-041: milk / eggs are held until a person clears it (milkUntil is then OPEN_HOLD_UNTIL). */
  milkOpen?: boolean
  /** What the animal or herd gives people, so the words say milk, eggs or both. */
  produce?: 'milk' | 'eggs' | 'both'
  items: Array<{ source: 'prescription' | 'self'; sourceId: string; medicine: string; startedOn: string; lastDose: string; milkUntil: string | null; meatUntil: string | null }>
  /** A herd answer also lists its animals that have a course of their own. */
  members?: Array<{ animalId: string; name: string; milkUntil: string | null; meatUntil: string | null; medicine: string }>
}

/** True when the server answered "please confirm" (a withdrawal warning), not a real failure. */
export function isWithdrawalConfirm(err: unknown): boolean {
  return serverErrorCode(err) === 'WITHDRAWAL_CONFIRM'
}

/** What the server says is held back (values only; the words come from the person's own language). */
export interface WithdrawalWarning {
  what: 'milk' | 'meat'
  name: string | null
  group: boolean
  until: string
  /** HP-041: the hold has no end date (milk / eggs held until cleared). */
  open: boolean
  produce: 'milk' | 'eggs' | 'both'
  medicine: string | null
  /** The server's own sentence: shown only when the values are missing. */
  fallback: string
}

type Asker = (warning: WithdrawalWarning) => Promise<boolean>
let asker: Asker | null = null

/** The one sheet that asks "go ahead anyway?" registers itself here (WithdrawalConfirmHost, mounted once in App). */
export function setWithdrawalAsker(fn: Asker | null): void { asker = fn }

export function warningOf(err: unknown): WithdrawalWarning {
  const p = serverErrorParams(err)
  return {
    what: p?.what === 'meat' ? 'meat' : 'milk',
    name: typeof p?.name === 'string' ? p.name : null,
    group: p?.group === true,
    until: typeof p?.until === 'string' ? p.until : '',
    open: p?.open === true || isOpenHold(typeof p?.until === 'string' ? p.until : ''),
    produce: p?.produce === 'milk' || p?.produce === 'eggs' ? p.produce : 'both',
    medicine: typeof p?.medicine === 'string' ? p.medicine : null,
    fallback: userMessage(err),
  }
}

/**
 * Warn-and-confirm (never a silent block): when the server says milk / eggs or meat is under a withdrawal, the person reads
 * the warning in their own words and chooses. "Save anyway" sends the same request again with confirmWithdrawal; "no" saves nothing.
 */
export async function sendWithWithdrawalConfirm<T>(send: (confirmWithdrawal: boolean) => Promise<T>, t: TFunction): Promise<T> {
  try {
    return await send(false)
  } catch (err) {
    if (!isWithdrawalConfirm(err)) throw err
    const yes = asker ? await asker(warningOf(err)) : false
    if (!yes) throw new UserFacingError(t('withdrawal.notSaved'))
    return send(true)
  }
}
