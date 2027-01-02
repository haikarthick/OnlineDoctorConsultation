import database from '../../utils/database';
import logger from '../../utils/logger';
import { CodedError, WithdrawalConfirmError } from '../../utils/errors';
import {
  CourseLine, WithdrawalItem, WithdrawalSummary, addDays, daysBetween, itemFor, summarise, wholeDays, isOpenHold, isNotForMilkLine,
} from './withdrawalMath';
import { businessToday } from '../../utils/businessDate';
import { farmRule } from '../farm/FarmRules';

/**
 * "Is this animal or herd under a milk / egg or meat withdrawal, until when?" - the ONE answer every screen reads
 * (ration, due list, animal and herd banners, milk / sale warnings). Computed from the vet's prescription lines and the
 * farmer's own treatments; nothing is copied into a second place. The platform supplies no drug figure: the label's days are
 * typed by the vet on the prescription (or by the farmer on their own treatment). See withdrawalMath.ts for the sums.
 */
export type Subject = { animalId?: string | null; groupId?: string | null };
export interface MemberCourse { animalId: string; name: string; milkUntil: string | null; meatUntil: string | null; medicine: string }
/** Animals that have left the farm's keeping: their courses stay in their history but stop showing on the farm lists (WDR-023). */
const GONE = `('sold', 'deceased', 'transferred', 'lost')`;

const todayIso = () => businessToday();
const DAYS = (col: string) => `CASE WHEN (${col}) ~ '^[0-9]+$' THEN (${col})::int ELSE 0 END`;

/**
 * Prescription lines and the farmer's own treatments, as raw rows (dates are added in TypeScript, withdrawalMath.ts).
 * $1 is always the filter value; `where` says what it is matched against.
 */
function linesSql(where: { rx: string; self: string }): string {
  return `
    SELECT 'prescription'::text AS source, p.id AS source_id, p.animal_id, p.group_id,
           COALESCE(m->>'name', '') AS medicine, COALESCE(m->>'kind', 'medicine') AS kind,
           COALESCE(p.course_start_on, ((p.created_at AT TIME ZONE 'UTC') AT TIME ZONE app_timezone())::date)::text AS started_on,
           GREATEST(${DAYS("m->>'treatmentDays'")}, 1) AS treatment_days,
           p.last_dose_on::text AS last_dose_on,
           ${DAYS("m->>'withdrawalMilkDays'")} AS milk_days, ${DAYS("m->>'withdrawalMeatDays'")} AS meat_days,
           (COALESCE(m->>'kind', 'medicine') IN ('medicine', 'medicated_feed') AND (m->>'withdrawalMilkDays') IS NULL AND (m->>'withdrawalMeatDays') IS NULL AND COALESCE((m->>'withdrawalNone')::text, '') <> 'true'
             AND EXISTS (SELECT 1 FROM master_species ms2 WHERE ms2.code = COALESCE((SELECT species FROM animals WHERE id = p.animal_id), (SELECT species FROM animal_groups WHERE id = p.group_id)) AND ms2.is_food_producing)) AS label_missing,
           p.veterinarian_id AS by_user, p.created_at,
           (COALESCE(m->>'notForMilkOrEggs', '') = 'true') AS milk_open, p.milk_hold_cleared_on::text AS milk_cleared_on
      FROM prescriptions p
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(p.medications) = 'array' THEN p.medications ELSE '[]'::jsonb END) m
     WHERE (p.is_active = true OR p.last_dose_on IS NOT NULL) AND ${where.rx}
    UNION ALL
    SELECT 'self'::text, s.id, s.animal_id, s.group_id, s.medicine_name, 'medicine',
           s.started_on::text, s.treatment_days, s.last_dose_on::text, s.withdrawal_milk_days, s.withdrawal_meat_days,
           false, s.entered_by, s.created_at, s.milk_hold_open AS milk_open, s.milk_hold_cleared_on::text AS milk_cleared_on
      FROM self_treatments s
     WHERE s.is_active = true AND ${where.self}`;
}

const toLine = (r: any): CourseLine => ({
  source: r.source, sourceId: r.source_id, medicine: String(r.medicine || ''), kind: r.kind,
  startedOn: String(r.started_on).slice(0, 10), treatmentDays: Number(r.treatment_days) || 1,
  lastDoseOn: r.last_dose_on ? String(r.last_dose_on).slice(0, 10) : null,
  milkDays: Number(r.milk_days) || 0, meatDays: Number(r.meat_days) || 0, labelDaysMissing: r.label_missing === true,
  milkOpen: r.milk_open === true, milkClearedOn: r.milk_cleared_on ? String(r.milk_cleared_on).slice(0, 10) : null,
});

/** HP-041: what an animal or herd gives people, so a warning says "milk", "eggs" or both - never eggs for a cow. */
export type Produce = 'milk' | 'eggs' | 'both';

/**
 * HP-045 (domain review 2026-12-30): may this animal or herd give milk or eggs for people, now or later? Decided by master data
 * (the farm-profile flags), never by a species name: a male class or a bull / bullock herd does not, a broiler batch does not
 * (its group type yields no eggs), a heifer or a dry cow does (the hold matters when she calves). An unknown species or an
 * old free-text group type counts as giving (the safe side). `where` picks the subjects: ids, or one farm.
 */
async function givesRows(where: 'ids' | 'farm', arg: string[] | string): Promise<Array<{ id: string; milk: boolean; eggs: boolean; gives: boolean }>> {
  const filter = where === 'ids' ? 'id = ANY($1::uuid[])' : 'enterprise_id = $1';
  const r = await database.query(
    `SELECT x.id, ms.produces_milk AS milk, ms.produces_eggs AS eggs,
            CASE
              WHEN ms.id IS NULL THEN true
              WHEN x.is_group AND gt.id IS NOT NULL AND COALESCE(gt.management_mode, x.mode) = 'batch' THEN (gt.yields_milk OR gt.yields_eggs)
              WHEN x.is_group THEN (ms.produces_milk OR ms.produces_eggs) AND COALESCE(gc.implied_gender, 'unknown') <> 'male'
              ELSE (ms.produces_milk OR ms.produces_eggs) AND COALESCE(NULLIF(ac.implied_gender, 'unknown'), x.gender, 'unknown') <> 'male'
            END AS gives
       FROM (SELECT id, species, false AS is_group, gender, animal_class, NULL::text AS group_type, NULL::text AS mode FROM animals WHERE ${filter}
             UNION ALL SELECT id, species, true, NULL, NULL, group_type, management_mode FROM animal_groups WHERE ${filter}) x
       LEFT JOIN master_species ms ON ms.code = x.species
       LEFT JOIN master_animal_classes ac ON ac.species_id = ms.id AND ac.value = x.animal_class
       LEFT JOIN LATERAL (SELECT t.* FROM master_group_types t WHERE t.value = x.group_type AND (t.species_id = ms.id OR (t.species_id IS NULL AND t.farm_segment = ms.farm_segment))
                           ORDER BY (t.species_id IS NULL) LIMIT 1) gt ON true
       LEFT JOIN master_animal_classes gc ON gc.species_id = ms.id AND gc.value = gt.suggested_class`, [arg]);
  return (r.rows || []).map((row: any) => ({ id: row.id, milk: row.milk !== false, eggs: row.eggs !== false, gives: row.gives !== false }));
}
async function produceOf(ids: string[]): Promise<Map<string, Produce>> {
  const out = new Map<string, Produce>();
  const list = [...new Set(ids.filter(Boolean))];
  if (!list.length) return out;
  const r = await database.query(
    `SELECT x.id, COALESCE(ms.produces_milk, false) AS milk, COALESCE(ms.produces_eggs, false) AS eggs
       FROM (SELECT id, species FROM animals WHERE id = ANY($1::uuid[]) UNION ALL SELECT id, species FROM animal_groups WHERE id = ANY($1::uuid[])) x
       LEFT JOIN master_species ms ON ms.code = x.species`, [list]);
  for (const row of r.rows || []) out.set(row.id, row.milk && !row.eggs ? 'milk' : row.eggs && !row.milk ? 'eggs' : 'both');
  return out;
}

/**
 * HP-041 / HP-049 (domain review 2026-12-30): a "not for milking or laying animals" medicine has no label interval for milk or
 * eggs, so the hold is never cleared sooner than the admin's minimum after the last dose (Admin > Farm advice & rules; defaults
 * 7 days for milk, 10 for eggs, from the EU cascade minimums - no Indian figure is published). Refused in words with the day.
 */
/** The minimum for what the subject gives: milk only, eggs only, or the longer of the two (both, or not known). */
async function minHeldDays(produce: Produce | undefined): Promise<number> {
  const [milkMin, eggMin] = await Promise.all([farmRule('farm.withdrawal.open_hold_min_milk_days'), farmRule('farm.withdrawal.open_hold_min_egg_days')]);
  return produce === 'milk' ? milkMin : produce === 'eggs' ? eggMin : Math.max(milkMin, eggMin);
}
const produceOfRow = (row?: { milk: boolean; eggs: boolean }): Produce | undefined =>
  (row && row.milk && !row.eggs ? 'milk' : row && row.eggs && !row.milk ? 'eggs' : undefined);

async function assertMinimumHeld(lastDose: string, subject: { animalId?: string | null; groupId?: string | null }): Promise<void> {
  const id = subject.animalId || subject.groupId;
  const row = id ? (await givesRows('ids', [id]))[0] : undefined;
  const min = await minHeldDays(produceOfRow(row));
  const earliest = addDays(lastDose, min);
  if (todayIso() < earliest) {
    throw new CodedError(409, 'WD_HOLD_TOO_SOON', `This medicine has no safe day for milk or eggs on its label, so the hold stays at least ${min} days after the last dose. It can be cleared from ${earliest}, when your vet says it is safe - a residue test of the milk or eggs is the surest check. Nothing was changed.`, { days: min, date: earliest });
  }
}

class WithdrawalService {
  /** What holds back milk / eggs or meat for this subject right now. An animal also carries its herd's treatments. */
  async status(subject: Subject): Promise<WithdrawalSummary> {
    const id = subject.groupId || subject.animalId;
    if (!id) throw new CodedError(400, 'WD_CHOOSE_SUBJECT', 'Choose an animal or a group.');
    const where = subject.groupId
      ? { rx: 'p.group_id = $1', self: 's.group_id = $1' }
      : {
          // A herd's course reaches a current member (a joiner inherits the open withdrawal) and anyone who left the herd
          // on or after the course began (a leaver carries it with them) - WDR-022.
          rx: `(p.animal_id = $1 OR p.group_id IN (SELECT mm.group_id FROM animal_group_memberships mm WHERE mm.animal_id = $1 AND (mm.left_at IS NULL OR mm.left_at >= COALESCE(p.course_start_on, ((p.created_at AT TIME ZONE 'UTC') AT TIME ZONE app_timezone())::date))))`,
          self: `(s.animal_id = $1 OR s.group_id IN (SELECT mm.group_id FROM animal_group_memberships mm WHERE mm.animal_id = $1 AND (mm.left_at IS NULL OR mm.left_at >= s.started_on)))`,
        };
    const r = await database.query(linesSql(where), [id]);
    const summary: WithdrawalSummary & { members?: MemberCourse[]; produce?: Produce } = summarise(r.rows.map((x: any) => itemFor(toLine(x))), todayIso());
    if (subject.groupId) summary.members = await this.memberCourses(subject.groupId);
    if (summary.milkActive) summary.produce = (await produceOf([id])).get(id) || 'both';
    return summary;
  }

  /** WDR-024: the animals of a herd that are under a course of their own (the herd answer lists them, so the two never disagree). */
  async memberCourses(groupId: string): Promise<MemberCourse[]> {
    const r = await database.query(linesSql({
      rx: `p.animal_id IN (SELECT animal_id FROM animal_group_memberships WHERE group_id = $1 AND left_at IS NULL)`,
      self: `s.animal_id IN (SELECT animal_id FROM animal_group_memberships WHERE group_id = $1 AND left_at IS NULL)`,
    }), [groupId]);
    const today = todayIso();
    const byAnimal = new Map<string, MemberCourse>();
    for (const row of r.rows) {
      const item = itemFor(toLine(row));
      const milk = item.milkUntil && item.milkUntil >= today ? item.milkUntil : null;
      const meat = item.meatUntil && item.meatUntil >= today ? item.meatUntil : null;
      if (!milk && !meat) continue;
      const cur = byAnimal.get(row.animal_id) || { animalId: row.animal_id, name: '', milkUntil: null, meatUntil: null, medicine: item.medicine };
      if (milk && (!cur.milkUntil || milk > cur.milkUntil)) cur.milkUntil = milk;
      if (meat && (!cur.meatUntil || meat > cur.meatUntil)) cur.meatUntil = meat;
      byAnimal.set(row.animal_id, cur);
    }
    if (!byAnimal.size) return [];
    const names = await database.query(`SELECT id, name FROM animals WHERE id = ANY($1::uuid[])`, [[...byAnimal.keys()]]);
    for (const n of names.rows) { const c = byAnimal.get(n.id); if (c) c.name = n.name; }
    return [...byAnimal.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Everything on a farm that is under a withdrawal today or ends within `endingWithinDays` (used by the due list, the
   * reminders and the "under withdrawal" card). One row per animal or herd and kind.
   */
  async listForFarm(enterpriseId: string, opts: { endingWithinDays?: number } = {}): Promise<Array<{
    animalId: string | null; groupId: string | null; name: string; what: 'milk' | 'meat'; until: string; inDays: number; medicine: string; source: string; sourceId: string; open: boolean; produce?: Produce; lastDose: string; clearFrom?: string; campaignRunning?: boolean;
  }>> {
    const r = await database.query(linesSql({
      rx: `(p.animal_id IN (SELECT id FROM animals WHERE enterprise_id = $1 AND status NOT IN ${GONE}) OR p.group_id IN (SELECT id FROM animal_groups WHERE enterprise_id = $1 AND COALESCE(is_active, true)))`,
      self: `s.enterprise_id = $1 AND (s.animal_id IS NULL OR s.animal_id IN (SELECT id FROM animals WHERE status NOT IN ${GONE}))
             AND (s.group_id IS NULL OR s.group_id IN (SELECT id FROM animal_groups WHERE COALESCE(is_active, true)))`,
    }), [enterpriseId]);
    const names = await database.query(
      `SELECT id, name, 'animal' AS kind FROM animals WHERE enterprise_id = $1 UNION ALL SELECT id, name, 'group' FROM animal_groups WHERE enterprise_id = $1`, [enterpriseId]);
    const nameOf = new Map<string, string>(names.rows.map((n: any) => [n.id, n.name]));
    const today = todayIso();
    const limit = opts.endingWithinDays ?? 365;
    const out: Array<any> = [];
    for (const row of r.rows) {
      const item = itemFor(toLine(row));
      for (const [what, until] of [['milk', item.milkUntil], ['meat', item.meatUntil]] as const) {
        if (!until || until < today) continue;
        const open = isOpenHold(until);
        const inDays = daysBetween(today, until);
        // A hold with no end date is listed as held back, never as "ending soon" (the due list and its reminders ask for that).
        if (open ? opts.endingWithinDays !== undefined : inDays > limit) continue;
        out.push({ animalId: row.animal_id, groupId: row.group_id, name: nameOf.get(row.animal_id || row.group_id) || '', what, until, inDays, medicine: item.medicine, source: item.source, sourceId: item.sourceId, open, lastDose: item.lastDose });
      }
    }
    if (out.some(o => o.what === 'milk')) {
      const produce = await produceOf(out.filter(o => o.what === 'milk').map(o => o.animalId || o.groupId));
      for (const o of out) if (o.what === 'milk') o.produce = produce.get(o.animalId || o.groupId) || 'both';
      for (const o of out) if (o.open && o.lastDose) o.clearFrom = addDays(o.lastDose, await minHeldDays(o.produce));
      const selfOpen = out.filter(o => o.open && o.source === 'self').map(o => o.sourceId);
      if (selfOpen.length) {
        const running = await database.query(
          `SELECT s.id FROM self_treatments s JOIN treatment_campaigns tc ON tc.id = s.campaign_id
            WHERE s.id = ANY($1::uuid[]) AND tc.status NOT IN ('completed', 'cancelled')`, [selfOpen]);
        const ids = new Set((running.rows || []).map((x: any) => x.id));
        for (const o of out) if (o.open && ids.has(o.sourceId)) { o.campaignRunning = true; delete o.clearFrom; }
      }
    }
    return out.sort((a, b) => a.inDays - b.inDays || a.name.localeCompare(b.name));
  }

  /** HP-041: what each animal and herd of a farm gives people - milk, eggs, both, or none (the entry offers the mark only where it applies). */
  async produceOfFarm(enterpriseId: string): Promise<Record<string, Produce | 'none'>> {
    const out: Record<string, Produce | 'none'> = {};
    for (const row of await givesRows('farm', enterpriseId)) {
      out[row.id] = !row.gives ? 'none' : row.milk && !row.eggs ? 'milk' : row.eggs && !row.milk ? 'eggs' : 'both';
    }
    return out;
  }

  /** The farm's treatment history ("my medicines"): the vet's prescription lines and the farmer's own, newest first. */
  async history(enterpriseId: string, limit = 60): Promise<Array<WithdrawalItem & { animalId: string | null; groupId: string | null; name: string; treatmentDays: number; boughtOn: string | null;
    produce?: Produce; clearedByName?: string | null; clearVetName?: string | null; clearNote?: string | null }>> {
    const r = await database.query(`SELECT * FROM (${linesSql({
      rx: `(p.animal_id IN (SELECT id FROM animals WHERE enterprise_id = $1) OR p.group_id IN (SELECT id FROM animal_groups WHERE enterprise_id = $1))`,
      self: `s.enterprise_id = $1`,
    })}) t ORDER BY created_at DESC LIMIT ${Math.min(Math.max(Number(limit) || 60, 1), 200)}`, [enterpriseId]);
    const names = await database.query(
      `SELECT id, name FROM animals WHERE enterprise_id = $1 UNION ALL SELECT id, name FROM animal_groups WHERE enterprise_id = $1`, [enterpriseId]);
    const nameOf = new Map<string, string>(names.rows.map((n: any) => [n.id, n.name]));
    // When the pharmacy handed the medicine over: information only, it never restarts or shortens the withdrawal.
    const rxIds = [...new Set<string>(r.rows.filter((x: any) => x.source === 'prescription').map((x: any) => x.source_id))];
    const bought = rxIds.length
      ? await database.query(
          `SELECT prescription_id, MAX(COALESCE(handed_over_at, prepared_at, created_at))::date::text AS on_day
             FROM dispensing_records WHERE prescription_id = ANY($1::uuid[]) AND dispensing_status IN ('handed_over', 'delivered') GROUP BY prescription_id`, [rxIds])
      : { rows: [] as any[] };
    const boughtOn = new Map<string, string>(bought.rows.map((b: any) => [b.prescription_id, b.on_day]));
    // HP-041 (audit 2026-12-30): an open hold's evidence - who cleared it, on which vet's word, the note - is shown, not only kept.
    const openIds = [...new Set<string>(r.rows.filter((x: any) => x.milk_open === true).map((x: any) => x.source_id))];
    const evidence = openIds.length
      ? await database.query(
          `SELECT h.id, h.milk_hold_vet_name AS vet_name, h.milk_hold_clear_note AS note, NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), '') AS by_name
             FROM (SELECT id, milk_hold_vet_name, milk_hold_clear_note, milk_hold_cleared_by FROM self_treatments WHERE id = ANY($1::uuid[])
                   UNION ALL SELECT id, milk_hold_vet_name, milk_hold_clear_note, milk_hold_cleared_by FROM prescriptions WHERE id = ANY($1::uuid[])) h
             LEFT JOIN users u ON u.id = h.milk_hold_cleared_by`, [openIds])
      : { rows: [] as any[] };
    const proof = new Map<string, any>(evidence.rows.map((e: any) => [e.id, e]));
    const produce = await produceOf(r.rows.filter((x: any) => x.milk_open === true).map((x: any) => x.animal_id || x.group_id));
    return r.rows
      .filter((x: any) => x.kind !== 'diet' && x.kind !== 'supplement')
      .map((x: any) => {
        const item = itemFor(toLine(x));
        const e = item.milkClearedOn ? proof.get(x.source_id) : null;
        return { ...item, animalId: x.animal_id, groupId: x.group_id, name: nameOf.get(x.animal_id || x.group_id) || '', treatmentDays: Number(x.treatment_days) || 1, boughtOn: x.source === 'prescription' ? (boughtOn.get(x.source_id) || null) : null,
          ...(x.milk_open === true ? { produce: produce.get(x.animal_id || x.group_id) || 'both' } : {}),
          ...(e ? { clearedByName: e.by_name || null, clearVetName: e.vet_name || null, clearNote: e.note || null } : {}) };
      });
  }

  /** Medicated-feed courses still running for this subject (shown on the Daily records feed entry). */
  async activeFeedCourses(subject: Subject): Promise<Array<{ medicine: string; startedOn: string; lastDose: string; daysLeft: number; dosage: string | null }>> {
    const id = subject.groupId || subject.animalId;
    if (!id) return [];
    const col = subject.groupId ? 'p.group_id' : 'p.animal_id';
    const r = await database.query(
      `SELECT m->>'name' AS medicine, m->>'dosage' AS dosage, COALESCE(p.course_start_on, ((p.created_at AT TIME ZONE 'UTC') AT TIME ZONE app_timezone())::date)::text AS started_on, p.last_dose_on::text AS last_dose_on,
              GREATEST(${DAYS("m->>'treatmentDays'")}, 1) AS treatment_days
         FROM prescriptions p
         CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(p.medications) = 'array' THEN p.medications ELSE '[]'::jsonb END) m
        WHERE p.is_active = true AND ${col} = $1 AND m->>'kind' = 'medicated_feed'`, [id]);
    const today = todayIso();
    return r.rows.map((x: any) => {
      const lastDose = x.last_dose_on ? String(x.last_dose_on).slice(0, 10) : addDays(String(x.started_on), Number(x.treatment_days) - 1);
      return { medicine: x.medicine, dosage: x.dosage || null, startedOn: String(x.started_on), lastDose, daysLeft: daysBetween(today, lastDose) + 1 };
    }).filter((c: any) => c.daysLeft > 0);
  }

  /**
   * Cancelling a prescription must not erase doses already given (WDR-019). If the course has begun and holds something back,
   * the caller must say when the last dose was (`lastDoseOn`) or that none was given (`noDoseGiven`); otherwise the service
   * answers WD_CANCEL_ASK_LAST_DOSE and the screen asks. A given date keeps the withdrawal running after the cancel.
   */
  async prepareCancel(prescriptionId: string, input: { lastDoseOn?: string | null; noDoseGiven?: boolean }, userId: string): Promise<void> {
    const r = await database.query(
      `SELECT COALESCE(course_start_on, ((created_at AT TIME ZONE 'UTC') AT TIME ZONE app_timezone())::date)::text AS started, last_dose_on::text AS last_dose_on, medications FROM prescriptions WHERE id = $1`, [prescriptionId]);
    const rx = r.rows[0];
    if (!rx) throw new CodedError(404, 'WD_NOT_FOUND', 'We could not find this treatment. It may have been removed.');
    const holds = (Array.isArray(rx.medications) ? rx.medications : []).some((l: any) => isNotForMilkLine(l) || wholeDays(l?.withdrawalMilkDays) > 0 || wholeDays(l?.withdrawalMeatDays) > 0);
    if (!holds || rx.started > todayIso()) return;               // nothing held back, or the course never began: nothing to keep
    if (input.noDoseGiven === true) { await database.query(`UPDATE prescriptions SET last_dose_on = NULL, course_corrected_by = $2 WHERE id = $1`, [prescriptionId, userId]); return; }
    if (input.lastDoseOn) { await this.correctCourse(prescriptionId, input.lastDoseOn, userId); return; }
    if (rx.last_dose_on) return;                                  // the farmer already said when the last dose was
    throw new CodedError(409, 'WD_CANCEL_ASK_LAST_DOSE', 'Before you cancel: when was the last dose given? Milk, eggs or meat may still have to be held back.');
  }

  /** The farmer's correction on a prescription's course: "stopped early" / "last dose on". null puts it back as prescribed. */
  async correctCourse(prescriptionId: string, lastDoseOn: string | null, userId: string): Promise<void> {
    if (lastDoseOn !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(lastDoseOn) || Number.isNaN(Date.parse(lastDoseOn)))) throw new CodedError(400, 'WD_DATE_INVALID', 'That date is not valid.');
    const rx = await database.query(`SELECT COALESCE(course_start_on, ((created_at AT TIME ZONE 'UTC') AT TIME ZONE app_timezone())::date)::text AS started FROM prescriptions WHERE id = $1`, [prescriptionId]);
    if (!rx.rows[0]) throw new CodedError(404, 'WD_NOT_FOUND', 'We could not find this treatment. It may have been removed.');
    if (lastDoseOn !== null && lastDoseOn < rx.rows[0].started) throw new CodedError(400, 'WD_LAST_DOSE_BEFORE_START', 'The last dose cannot be before the treatment started.');
    if (lastDoseOn !== null && lastDoseOn > addDays(todayIso(), 1)) throw new CodedError(400, 'WD_LAST_DOSE_TOO_FAR', 'That last dose date is too far ahead. Choose today or an earlier day.');
    // HP-049: a changed last dose opens a cleared "not for milking" hold again (as for the farmer's own entry and campaigns).
    await database.query(
      `UPDATE prescriptions SET last_dose_on = $2, course_corrected_by = $3,
              milk_hold_cleared_on = CASE WHEN last_dose_on IS DISTINCT FROM $2::date THEN NULL ELSE milk_hold_cleared_on END,
              milk_hold_cleared_by = CASE WHEN last_dose_on IS DISTINCT FROM $2::date THEN NULL ELSE milk_hold_cleared_by END,
              milk_hold_vet_name = CASE WHEN last_dose_on IS DISTINCT FROM $2::date THEN NULL ELSE milk_hold_vet_name END,
              milk_hold_clear_note = CASE WHEN last_dose_on IS DISTINCT FROM $2::date THEN NULL ELSE milk_hold_clear_note END,
              updated_at = NOW() WHERE id = $1`, [prescriptionId, lastDoseOn, userId]);
  }

  /** The withdrawal of the animal or herd a prescription is for (returned after a correction, so the screen updates at once). */
  async statusForPrescription(prescriptionId: string): Promise<WithdrawalSummary> {
    const r = await database.query(`SELECT animal_id, group_id FROM prescriptions WHERE id = $1`, [prescriptionId]);
    if (!r.rows[0]) throw new CodedError(404, 'WD_NOT_FOUND', 'We could not find this treatment. It may have been removed.');
    return this.status(r.rows[0].animal_id ? { animalId: r.rows[0].animal_id } : { groupId: r.rows[0].group_id });
  }

  /** The vet's own most recent line for each medicine name, with the label days they typed - pre-fills the next prescription. */
  async recentLinesOf(vetId: string): Promise<Array<{ name: string; kind: string; dosage: string; frequency: string; treatmentDays: number | null; withdrawalMilkDays: number | null; withdrawalMeatDays: number | null; notForMilkOrEggs: boolean }>> {
    const r = await database.query(
      `SELECT DISTINCT ON (lower(m->>'name')) m->>'name' AS name, COALESCE(m->>'kind', 'medicine') AS kind, m->>'dosage' AS dosage, m->>'frequency' AS frequency,
              CASE WHEN m->>'treatmentDays' ~ '^[0-9]+$' THEN (m->>'treatmentDays')::int END AS treatment_days,
              CASE WHEN m->>'withdrawalMilkDays' ~ '^[0-9]+$' THEN (m->>'withdrawalMilkDays')::int END AS milk_days,
              CASE WHEN m->>'withdrawalMeatDays' ~ '^[0-9]+$' THEN (m->>'withdrawalMeatDays')::int END AS meat_days,
              (COALESCE(m->>'notForMilkOrEggs', '') = 'true') AS not_for_milk
         FROM (SELECT medications, created_at FROM prescriptions WHERE veterinarian_id = $1 ORDER BY created_at DESC LIMIT 200) p
         CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(p.medications) = 'array' THEN p.medications ELSE '[]'::jsonb END) m
        WHERE COALESCE(m->>'name', '') <> '' AND COALESCE(m->>'kind', 'medicine') IN ('medicine', 'medicated_feed')
        ORDER BY lower(m->>'name'), p.created_at DESC`, [vetId]);
    return r.rows.map((x: any) => ({
      name: x.name, kind: x.kind, dosage: x.dosage || '', frequency: x.frequency || '',
      treatmentDays: x.treatment_days ?? null, withdrawalMilkDays: x.milk_days ?? null, withdrawalMeatDays: x.meat_days ?? null,
      notForMilkOrEggs: x.not_for_milk === true,
    }));
  }

  /** The same correction for a treatment the farmer entered themselves. */
  async correctSelfCourse(id: string, lastDoseOn: string | null): Promise<void> {
    if (lastDoseOn !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(lastDoseOn) || Number.isNaN(Date.parse(lastDoseOn)))) throw new CodedError(400, 'WD_DATE_INVALID', 'That date is not valid.');
    const r = await database.query(`SELECT started_on::text AS started FROM self_treatments WHERE id = $1`, [id]);
    if (!r.rows[0]) throw new CodedError(404, 'WD_NOT_FOUND', 'We could not find this treatment. It may have been removed.');
    if (lastDoseOn !== null && lastDoseOn < r.rows[0].started) throw new CodedError(400, 'WD_LAST_DOSE_BEFORE_START', 'The last dose cannot be before the treatment started.');
    if (lastDoseOn !== null && lastDoseOn > addDays(todayIso(), 1)) throw new CodedError(400, 'WD_LAST_DOSE_TOO_FAR', 'That last dose date is too far ahead. Choose today or an earlier day.');
    // HP-041 (audit 2026-12-30): a changed last dose on a "not for milking" course opens a cleared hold again, as for a campaign.
    await database.query(
      `UPDATE self_treatments SET last_dose_on = $2,
              milk_hold_cleared_on = CASE WHEN milk_hold_open AND last_dose_on IS DISTINCT FROM $2::date THEN NULL ELSE milk_hold_cleared_on END,
              milk_hold_cleared_by = CASE WHEN milk_hold_open AND last_dose_on IS DISTINCT FROM $2::date THEN NULL ELSE milk_hold_cleared_by END,
              milk_hold_vet_name = CASE WHEN milk_hold_open AND last_dose_on IS DISTINCT FROM $2::date THEN NULL ELSE milk_hold_vet_name END,
              milk_hold_clear_note = CASE WHEN milk_hold_open AND last_dose_on IS DISTINCT FROM $2::date THEN NULL ELSE milk_hold_clear_note END,
              updated_at = NOW() WHERE id = $1`, [id, lastDoseOn]);
  }

  /**
   * HP-041: a person of the farm clears a milk / egg hold that has no end date ("not for milking or laying animals"), on the
   * vet's word. Kept: who and on which day. Meat keeps its own days. Clearing twice says so and changes nothing.
   */
  async clearMilkHold(id: string, userId: string, evidence: { vetName?: string | null; note?: string | null } = {}): Promise<void> {
    const cur = await database.query(
      `SELECT s.started_on::text AS started, s.treatment_days, s.last_dose_on::text AS last_dose_on, s.milk_hold_open, s.milk_hold_cleared_on, tc.status AS campaign_status
         FROM self_treatments s LEFT JOIN treatment_campaigns tc ON tc.id = s.campaign_id WHERE s.id = $1`, [id]);
    const row = cur.rows[0];
    if (!row || !row.milk_hold_open || row.milk_hold_cleared_on) {
      throw new CodedError(409, 'WD_NO_OPEN_HOLD', 'This milk and egg hold was already cleared, or this treatment has none. Nothing was changed.');
    }
    // Never while doses are still being given (review 2026-12-30): a running campaign, or a course whose last day is still ahead.
    const lastDose = row.last_dose_on ? String(row.last_dose_on).slice(0, 10) : addDays(String(row.started).slice(0, 10), Math.max(1, Number(row.treatment_days) || 1) - 1);
    // A cancelled campaign gives no more doses: like a completed one, its last dose decides (audit 2026-12-30).
    if (row.campaign_status && row.campaign_status !== 'completed' && row.campaign_status !== 'cancelled') {
      throw new CodedError(409, 'WD_HOLD_CAMPAIGN_RUNNING', 'This hold comes from a medicine campaign that is still marked as running, so it cannot be cleared yet. Mark the campaign finished on Treatment campaigns first; then clear the hold here when your vet says it is safe. Nothing was changed.');
    }
    if (lastDose > todayIso()) {
      throw new CodedError(409, 'WD_HOLD_COURSE_RUNNING', 'The medicine is still being given, so the milk and egg hold cannot be cleared yet. Clear it after the last dose, when your vet says it is safe. Nothing was changed.');
    }
    await assertMinimumHeld(lastDose, await this.subjectOfSelf(id));
    const clean = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
    const r = await database.query(
      `UPDATE self_treatments SET milk_hold_cleared_on = app_today(), milk_hold_cleared_by = $2, milk_hold_vet_name = $3, milk_hold_clear_note = $4, updated_at = NOW()
        WHERE id = $1 AND milk_hold_open AND milk_hold_cleared_on IS NULL RETURNING id`, [id, userId, clean(evidence.vetName, 120), clean(evidence.note, 500)]);
    if (!r.rows.length) {
      throw new CodedError(409, 'WD_NO_OPEN_HOLD', 'This milk and egg hold was already cleared, or this treatment has none. Nothing was changed.');
    }
    logger.info('Open milk / egg hold cleared', { selfTreatmentId: id, userId });
  }

  /**
   * HP-049 / HP-050: the same clear for a vet's prescription whose lines are "not for milking or laying animals". One clear per
   * prescription (its lines share the course start and last dose); never while doses are still being given.
   */
  async clearPrescriptionMilkHold(id: string, userId: string, evidence: { vetName?: string | null; note?: string | null } = {}): Promise<void> {
    const cur = await database.query(
      `SELECT COALESCE(course_start_on, ((created_at AT TIME ZONE 'UTC') AT TIME ZONE app_timezone())::date)::text AS started,
              last_dose_on::text AS last_dose_on, medications, milk_hold_cleared_on, animal_id, group_id FROM prescriptions WHERE id = $1`, [id]);
    const row = cur.rows[0];
    const marked = (Array.isArray(row?.medications) ? row.medications : []).filter((l: any) => isNotForMilkLine(l));
    if (!row || !marked.length || row.milk_hold_cleared_on) {
      throw new CodedError(409, 'WD_NO_OPEN_HOLD', 'This milk and egg hold was already cleared, or this treatment has none. Nothing was changed.');
    }
    const longest = Math.max(1, ...marked.map((l: any) => wholeDays(l.treatmentDays) || 1));
    const lastDose = row.last_dose_on ? String(row.last_dose_on).slice(0, 10) : addDays(String(row.started).slice(0, 10), longest - 1);
    if (lastDose > todayIso()) {
      throw new CodedError(409, 'WD_HOLD_COURSE_RUNNING', 'The medicine is still being given, so the milk and egg hold cannot be cleared yet. Clear it after the last dose, when your vet says it is safe. Nothing was changed.');
    }
    await assertMinimumHeld(lastDose, { animalId: row.animal_id, groupId: row.group_id });
    const clean = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
    const r = await database.query(
      `UPDATE prescriptions SET milk_hold_cleared_on = app_today(), milk_hold_cleared_by = $2, milk_hold_vet_name = $3, milk_hold_clear_note = $4, updated_at = NOW()
        WHERE id = $1 AND milk_hold_cleared_on IS NULL RETURNING id`, [id, userId, clean(evidence.vetName, 120), clean(evidence.note, 500)]);
    if (!r.rows.length) {
      throw new CodedError(409, 'WD_NO_OPEN_HOLD', 'This milk and egg hold was already cleared, or this treatment has none. Nothing was changed.');
    }
    logger.info('Open milk / egg hold cleared on a prescription', { prescriptionId: id, userId });
  }

  private async subjectOfSelf(id: string): Promise<{ animalId: string | null; groupId: string | null }> {
    const r = await database.query(`SELECT animal_id, group_id FROM self_treatments WHERE id = $1`, [id]);
    return { animalId: r.rows[0]?.animal_id || null, groupId: r.rows[0]?.group_id || null };
  }

  /** HP-045: does this animal or herd give milk or eggs? An unknown species counts as yes (the safe side). */
  /**
   * HP-050 (journey finding 2026-12-31): the first day each prescription's open hold may be cleared - the longest marked line's
   * last dose plus the admin minimum - so the vet's list offers Clear only when the server will accept it.
   */
  async attachClearFrom<T extends { animalId?: string | null; groupId?: string | null; withdrawalLines?: any[]; milkHoldClearedOn?: string | null }>(rows: T[]): Promise<T[]> {
    const open = rows.filter(r => !r.milkHoldClearedOn && (r.withdrawalLines || []).some(w => w?.milkOpen));
    if (!open.length) return rows;
    const ids = [...new Set(open.map(r => r.animalId || r.groupId).filter(Boolean) as string[])];
    const gives = new Map((ids.length ? await givesRows('ids', ids) : []).map(g => [g.id, g]));
    for (const r of open) {
      const last = (r.withdrawalLines || []).filter(w => w?.milkOpen).map(w => String(w.lastDose || '')).sort().pop();
      if (!last) continue;
      const min = await minHeldDays(produceOfRow(gives.get((r.animalId || r.groupId) as string)));
      (r as any).milkClearFrom = addDays(last, min);
    }
    return rows;
  }

  async givesMilkOrEggs(subject: { animalId?: string | null; groupId?: string | null }): Promise<boolean> {
    const id = subject.animalId || subject.groupId;
    if (!id) return true;
    const rows = await givesRows('ids', [id]);
    return rows[0]?.gives !== false;
  }

  /** A farmer who treated an animal or herd without a vet: same facts as a prescription line, entered once. */
  async addSelfTreatment(enterpriseId: string, input: {
    id?: string; animalId?: string | null; groupId?: string | null; medicineName: string; treatmentDays: number;
    withdrawalMilkDays: number; withdrawalMeatDays: number; startedOn?: string | null; note?: string | null;
    /** HP-041: the label says "not for animals giving milk or eggs for people" (no milk / egg days on it). */
    notForMilkOrEggs?: boolean;
  }, userId: string): Promise<{ id: string }> {
    const name = String(input.medicineName || '').trim().slice(0, 255);
    if (!name) throw new CodedError(400, 'WD_NAME_REQUIRED', 'Write the name of the medicine, as it is on the label.');
    if (!!input.animalId === !!input.groupId) throw new CodedError(400, 'WD_ONE_SUBJECT', 'Choose one animal or one group.');
    const subject = input.animalId
      ? await database.query(`SELECT 1 FROM animals WHERE id = $1 AND enterprise_id = $2`, [input.animalId, enterpriseId])
      : await database.query(`SELECT 1 FROM animal_groups WHERE id = $1 AND enterprise_id = $2`, [input.groupId, enterpriseId]);
    if (!subject.rows.length) throw new CodedError(400, 'WD_SUBJECT_NOT_ON_FARM', 'That animal or group is not on this farm.');
    const started = input.startedOn || todayIso();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(started) || Number.isNaN(Date.parse(started))) throw new CodedError(400, 'WD_DATE_INVALID', 'That date is not valid.');
    if (started > addDays(todayIso(), 1)) throw new CodedError(400, 'WD_START_IN_FUTURE', 'The treatment cannot start in the future. Choose today or an earlier day.');
    const days = wholeDays(input.treatmentDays);
    if (days < 1) throw new CodedError(400, 'WD_DAYS_REQUIRED', 'How many days was it given? Enter a number of days, 1 or more.');
    const missing = (v: unknown) => v === undefined || v === null || v === '';
    // The mark means the label gives no milk / egg days; an open hold only for an animal or herd that gives milk or eggs,
    // the same rule as a campaign (audit 2026-12-30) - a pig herd keeps its meat days and is never held "until cleared".
    const marked = input.notForMilkOrEggs === true;
    const openMilk = marked && await this.givesMilkOrEggs({ animalId: input.animalId, groupId: input.groupId });
    const milk = marked ? 0 : missing(input.withdrawalMilkDays) ? NaN : Number(input.withdrawalMilkDays);
    const meat = missing(input.withdrawalMeatDays) ? NaN : Number(input.withdrawalMeatDays);
    // Both numbers are required, 0 meaning the label says none - the farmer reads the label, the platform never assumes.
    if (!Number.isFinite(milk) || !Number.isFinite(meat) || milk < 0 || meat < 0 || milk > 365 || meat > 365) {
      throw new CodedError(400, 'WD_LABEL_DAYS_REQUIRED', 'Enter the milk / egg and the meat withdrawal days from the label. Enter 0 if the label says none.');
    }
    // A phone that was offline sends the entry again with the same id: the first row stands, no second one is made.
    const r = await database.query(
      `INSERT INTO self_treatments (id, enterprise_id, animal_id, group_id, medicine_name, treatment_days, withdrawal_milk_days, withdrawal_meat_days, started_on, note, entered_by, milk_hold_open)
       VALUES (COALESCE($11::uuid, gen_random_uuid()),$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$12)
       ON CONFLICT (id) DO NOTHING RETURNING id`,
      [enterpriseId, input.animalId || null, input.groupId || null, name, days, Math.round(milk), Math.round(meat), started, input.note ? String(input.note).slice(0, 500) : null, userId, input.id || null, openMilk]);
    return { id: r.rows[0]?.id || String(input.id) };
  }

  /** The farm owner and the managers are told when a prescription holds milk / eggs or meat back, and until when. */
  async notifyStarted(rx: { id: string; animalId: string | null; groupId: string | null; medications: any[] }): Promise<void> {
    const held = rx.medications.filter(l => isNotForMilkLine(l) || wholeDays(l.withdrawalMilkDays) > 0 || wholeDays(l.withdrawalMeatDays) > 0);
    if (!held.length) return;
    const subject = rx.animalId ? { animalId: rx.animalId } : { groupId: rx.groupId };
    const s = await this.status(subject);
    if (!s.active) return;
    const info = rx.animalId
      ? await database.query(`SELECT a.name, a.enterprise_id, e.owner_id FROM animals a LEFT JOIN enterprises e ON e.id = a.enterprise_id WHERE a.id = $1`, [rx.animalId])
      : await database.query(`SELECT g.name, g.enterprise_id, e.owner_id FROM animal_groups g LEFT JOIN enterprises e ON e.id = g.enterprise_id WHERE g.id = $1`, [rx.groupId]);
    const x = info.rows[0];
    if (!x?.enterprise_id) return;
    const people = await database.query(
      `SELECT owner_id AS id FROM enterprises WHERE id = $1
       UNION SELECT user_id FROM enterprise_members WHERE enterprise_id = $1 AND is_active = true AND role IN ('manager', 'supervisor')`, [x.enterprise_id]);
    // HP-041 (audit 2026-12-30): an open hold already on this animal has no end date - never show the placeholder day.
    const open = isOpenHold(s.milkUntil);
    const parts = [s.milkUntil ? (open ? 'milk and eggs until the hold is cleared on your vet\'s word' : `milk and eggs through ${s.milkUntil}`) : '', s.meatUntil ? `meat through ${s.meatUntil}` : ''].filter(Boolean).join(', ');
    const bodyCode = open ? (s.meatUntil ? 'NOTIF_WD_MILK_OPEN_MEAT' : 'NOTIF_WD_MILK_OPEN')
      : s.milkUntil && s.meatUntil ? 'NOTIF_WD_MILK_MEAT' : s.milkUntil ? 'NOTIF_WD_MILK' : 'NOTIF_WD_MEAT';
    const NotificationService = (await import('../NotificationService')).default;
    for (const p of people.rows) {
      if (!p.id) continue;
      const key = `withdrawal-rx:${rx.id}`;
      const seen = await database.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND metadata->>'dedupeKey' = $2 LIMIT 1`, [p.id, key]);
      if (seen.rows.length) continue;
      await NotificationService.createNotification(p.id, 'system', `Withdrawal: ${x.name}`,
        `${x.name} was treated - hold back ${parts}. Open Daily records to see what is under withdrawal.`, 'in_app',
        { type: 'withdrawal_started', prescriptionId: rx.id, dedupeKey: key,
          i18n: { title: { code: 'NOTIF_WD_TITLE', params: { name: x.name } },
                  body: { code: bodyCode, params: { name: x.name, milk: open ? '' : (s.milkUntil || ''), meat: s.meatUntil || '' } } } });
    }
  }

  /**
   * WDR-072: what the admin may see - counts only, never a vet's figures or a farm's names. How complete the label days are on
   * prescriptions for food animals, and how often a person confirmed a warning ("record anyway"), over the last 30 days.
   */
  async adminCounts(): Promise<{ days: number; foodLines: number; withLabelDays: number; markedNone: number; missingLabelDays: number; warningsConfirmed: number }> {
    const lines = await database.query(
      `WITH l AS (
         SELECT m
           FROM prescriptions p
           CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(p.medications) = 'array' THEN p.medications ELSE '[]'::jsonb END) m
           LEFT JOIN animals a ON a.id = p.animal_id
           LEFT JOIN animal_groups g ON g.id = p.group_id
           JOIN master_species ms ON ms.code = COALESCE(a.species, g.species)
          WHERE p.created_at > NOW() - INTERVAL '30 days' AND ms.is_food_producing
            AND COALESCE(m->>'kind', 'medicine') IN ('medicine', 'medicated_feed'))
       SELECT COUNT(*)::int AS food_lines,
              COUNT(*) FILTER (WHERE ((m->>'withdrawalMilkDays') IS NOT NULL OR m->>'notForMilkOrEggs' = 'true') AND (m->>'withdrawalMeatDays') IS NOT NULL)::int AS with_days,
              COUNT(*) FILTER (WHERE m->>'withdrawalNone' = 'true')::int AS none_lines
         FROM l`, []);
    const o = await database.query(`SELECT COUNT(*)::int AS n FROM withdrawal_overrides WHERE created_at > NOW() - INTERVAL '30 days'`, []);
    const r = lines.rows[0] || {};
    const foodLines = Number(r.food_lines) || 0; const withLabelDays = Number(r.with_days) || 0;
    return { days: 30, foodLines, withLabelDays, markedNone: Number(r.none_lines) || 0, missingLabelDays: Math.max(0, foodLines - withLabelDays), warningsConfirmed: Number(o.rows[0]?.n) || 0 };
  }

  /** Is this a food-producing animal or herd (master data: the species' "used for food" answer), so the vet must give label days? */
  async isFoodProducing(subject: Subject): Promise<boolean> {
    const r = subject.groupId
      ? await database.query(`SELECT ms.is_food_producing FROM animal_groups g JOIN master_species ms ON ms.code = g.species WHERE g.id = $1`, [subject.groupId])
      : subject.animalId
        ? await database.query(`SELECT ms.is_food_producing FROM animals a JOIN master_species ms ON ms.code = a.species WHERE a.id = $1`, [subject.animalId])
        : { rows: [] as any[] };
    return r.rows[0]?.is_food_producing === true;
  }

  /**
   * Warn-and-confirm (not a block): when milk / eggs or meat must be withheld, the action says so in words and goes ahead only
   * when the person confirms (the client sends the request again with confirmWithdrawal). `what` is the thing about to leave.
   */
  async guard(subject: Subject, what: 'milk' | 'meat', confirmed: boolean | undefined, ctx: { userId: string; action: string }): Promise<void> {
    if (!subject.animalId && !subject.groupId) return;
    await this.guardSources({ animalIds: subject.groupId ? [] : [subject.animalId!], groupIds: subject.groupId ? [subject.groupId] : [] }, [what], confirmed, ctx);
  }

  /**
   * The same warn-and-confirm for produce from several sources (a product batch). A herd counts its own course AND each
   * member's own course (TRC-004). With `onDate` (the day the produce was collected) a course counts when it had started and
   * had not ended on that day, even if it has ended since (TRC-003); without it, anything still held back today.
   */
  async guardSources(sources: { animalIds: string[]; groupIds: string[] }, whats: Array<'milk' | 'meat'>, confirmed: boolean | undefined,
    ctx: { userId: string; action: string }, onDate?: string): Promise<void> {
    const { animalIds, groupIds } = sources;
    if (!whats.length || (!animalIds.length && !groupIds.length)) return;
    const day = onDate || todayIso();
    let members: string[] = [];
    if (groupIds.length) {
      const m = await database.query(
        `SELECT DISTINCT animal_id FROM animal_group_memberships WHERE group_id = ANY($1::uuid[]) AND joined_at <= $2::date AND (left_at IS NULL OR left_at >= $2::date)`, [groupIds, day]);
      members = m.rows.map((x: any) => x.animal_id).filter(Boolean);
    }
    const animals = [...new Set([...animalIds, ...members])];
    // An animal also carries the courses of any herd it was in once the course had begun (WDR-022). $1 animals, $2 herds.
    const left = (start: string, mm: string) => `(${mm}.left_at IS NULL OR ${mm}.left_at >= ${start})`;
    const r = await database.query(linesSql({
      rx: `(p.animal_id = ANY($1::uuid[]) OR p.group_id = ANY($2::uuid[]) OR p.group_id IN (SELECT mm.group_id FROM animal_group_memberships mm WHERE mm.animal_id = ANY($1::uuid[]) AND ${left("COALESCE(p.course_start_on, ((p.created_at AT TIME ZONE 'UTC') AT TIME ZONE app_timezone())::date)", 'mm')}))`,
      self: `(s.animal_id = ANY($1::uuid[]) OR s.group_id = ANY($2::uuid[]) OR s.group_id IN (SELECT mm.group_id FROM animal_group_memberships mm WHERE mm.animal_id = ANY($1::uuid[]) AND ${left('s.started_on', 'mm')}))`,
    }), [animals, groupIds]);

    for (const what of whats) {
      const held: Array<{ row: any; until: string; medicine: string }> = [];
      for (const row of r.rows) {
        const item = itemFor(toLine(row));
        const until = what === 'milk' ? item.milkUntil : item.meatUntil;
        if (!until || until < day || (onDate && item.startedOn > day)) continue;
        held.push({ row, until, medicine: item.medicine });
      }
      if (!held.length) continue;
      held.sort((a, b) => b.until.localeCompare(a.until));
      await this.answerHeld(held, what, confirmed, ctx);
    }
  }

  /** Says who is held back (or, once confirmed, keeps who confirmed what). `held` is newest-ending first. */
  private async answerHeld(held: Array<{ row: any; until: string; medicine: string }>, what: 'milk' | 'meat', confirmed: boolean | undefined,
    ctx: { userId: string; action: string }): Promise<void> {
    const latest = held[0];
    const idOf = (row: any): string => row.animal_id || row.group_id;
    const ids = [...new Set(held.map(h => idOf(h.row)))];
    const found = await database.query(
      `SELECT id, name, enterprise_id FROM animals WHERE id = ANY($1::uuid[]) UNION ALL SELECT id, name, enterprise_id FROM animal_groups WHERE id = ANY($1::uuid[])`, [ids]);
    const rowFor = (id: string) => found.rows.find((x: any) => x.id === id) || (ids.length === 1 ? found.rows[0] : undefined);
    const names = ids.map(id => rowFor(id)?.name).filter(Boolean) as string[];
    const name = names.length ? names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3}` : '') : null;
    const isGroup = ids.length === 1 && !latest.row.animal_id;
    // "Record anyway": the person has read the warning and confirmed. Keep who, when, what and until when - for a buyer or inspector.
    if (confirmed === true) {
      await database.query(
        `INSERT INTO withdrawal_overrides (user_id, enterprise_id, animal_id, group_id, action, withheld, until_date, medicine)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [ctx.userId || null, rowFor(idOf(latest.row))?.enterprise_id || null, latest.row.animal_id || null, latest.row.animal_id ? null : latest.row.group_id, ctx.action, what, latest.until, latest.medicine || null]
      ).catch((e: any) => logger.warn('Could not record a withdrawal confirmation', { error: e?.message }));
      return;
    }
    const thing = what === 'milk' ? 'Milk and eggs' : 'Meat';
    if (what === 'milk' && isOpenHold(latest.until)) {
      const ids0 = idOf(latest.row);
      const produce = (await produceOf([ids0])).get(ids0) || 'both';
      throw new WithdrawalConfirmError(
        `${name || (isGroup ? 'This group' : 'This animal')} was given ${latest.medicine || 'a medicine'}, which is not for animals giving milk or eggs for people, so there is no end date. ` +
        `You may record it, but keep it held: do not sell it or send it to the dairy until the hold is cleared on your vet's word.`,
        { what, name, group: isGroup, until: latest.until, open: true, produce, medicine: latest.medicine || null, action: ctx.action }
      );
    }
    throw new WithdrawalConfirmError(
      `${name || (isGroup ? 'This group' : 'This animal')} is under a ${what === 'milk' ? 'milk / egg' : 'meat'} withdrawal until ${latest.until}${latest.medicine ? ` because of ${latest.medicine}` : ''}. ` +
      `${thing} from ${isGroup ? 'this group' : 'this animal'} must not be sold or eaten before then. Save anyway only if you are sure.`,
      // The screen builds the same warning in the person's own language from these values.
      { what, name, group: isGroup, until: latest.until, medicine: latest.medicine || null, action: ctx.action }
    );
  }
}

export default new WithdrawalService();
