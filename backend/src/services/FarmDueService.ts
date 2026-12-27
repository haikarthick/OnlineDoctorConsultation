import database from '../utils/database';
import FarmRecordService from './FarmRecordService';
import WithdrawalService from './withdrawal/WithdrawalService';

/**
 * What is coming up on a farm - the "due list" on the Daily records screen.
 *
 * Only dates the farm has actually recorded are used: an expected birth date (calculated when the
 * mating was recorded, from the species' gestation days in master data), a vaccination's next-due
 * date, the first dose of a vaccination plan the animal was put on (no dose recorded yet), and a medicine's withdrawal end.
 * Two reminders count days from a recorded date with a per-species value from master data (migration 157, admin-editable,
 * 0 = off): a pregnancy check that many days after the latest mating, while no check is recorded; and drying off an
 * animal in milk that many days before her expected birth, while no dry-off is recorded for this lactation. Nothing is
 * guessed from a species name.
 *
 * Read access only - every member of the farm may see it.
 */
const BIRTH_WINDOW_DAYS = 14;
const VACCINATION_WINDOW_DAYS = 14;
const WITHDRAWAL_WINDOW_DAYS = 7;
const PREGNANCY_CHECK_WINDOW_DAYS = 7;
const DRY_OFF_WINDOW_DAYS = 7;

export type DueKind = 'birth_expected' | 'pregnancy_check_due' | 'dry_off_due' | 'vaccination_due' | 'withdrawal_ending';

export interface DueItem {
  kind: DueKind;
  /** The date it falls on (YYYY-MM-DD). */
  date: string;
  /** Whole days from today: negative = overdue. */
  inDays: number;
  animalId: string | null;
  groupId: string | null;
  name: string;
  /** Vaccine name, or "milk" / "meat" for a withdrawal. */
  detail: string | null;
}

class FarmDueService {

  async list(enterpriseId: string, caller: { userId: string; role?: string }): Promise<DueItem[]> {
    await FarmRecordService.assertFarmAccess(enterpriseId, caller);
    return this.listForFarm(enterpriseId);
  }

  /** The due items of a farm with no caller check - for the daily reminder job, which has no caller. */
  async listForFarm(enterpriseId: string): Promise<DueItem[]> {

    const births = await database.query(
      `SELECT a.id, a.name, a.expected_due_date::text AS due, (a.expected_due_date - app_today()) AS in_days
         FROM animals a
        WHERE a.enterprise_id = $1 AND a.status = 'active' AND a.breeding_status = 'pregnant'
          AND a.expected_due_date IS NOT NULL AND a.expected_due_date <= app_today() + $2::int
        ORDER BY a.expected_due_date`,
      [enterpriseId, BIRTH_WINDOW_DAYS]
    );

    // The latest mating of each animal with no pregnancy check yet. It stays on the list until the birth would be due
    // (or three times the check days when the species has no pregnancy length) - after that the mating is stale.
    const checks = await database.query(
      `SELECT a.id, a.name, (br.breeding_date + ms.pregnancy_check_days)::text AS due,
              (br.breeding_date + ms.pregnancy_check_days - app_today()) AS in_days
         FROM animals a
         JOIN master_species ms ON lower(ms.code) = lower(a.species) AND ms.pregnancy_check_days > 0
         JOIN LATERAL (
           SELECT b.breeding_date, b.status, b.pregnancy_check_date, b.gestation_days FROM breeding_records b
            WHERE b.dam_id = a.id ORDER BY b.breeding_date DESC, b.created_at DESC LIMIT 1
         ) br ON true
        WHERE a.enterprise_id = $1 AND a.status = 'active' AND br.status = 'bred' AND br.pregnancy_check_date IS NULL
          AND br.breeding_date + ms.pregnancy_check_days <= app_today() + $2::int
          AND app_today() < br.breeding_date + COALESCE(br.gestation_days, ms.gestation_days, ms.pregnancy_check_days * 3)
        ORDER BY 3`,
      [enterpriseId, PREGNANCY_CHECK_WINDOW_DAYS]
    );

    // A pregnant animal already in milk (she has given birth before) and not dried off since that birth.
    const dryOffs = await database.query(
      `SELECT a.id, a.name, (a.expected_due_date - ms.dry_off_days)::text AS due,
              (a.expected_due_date - ms.dry_off_days - app_today()) AS in_days
         FROM animals a
         JOIN master_species ms ON lower(ms.code) = lower(a.species) AND ms.dry_off_days > 0 AND ms.produces_milk = true
        WHERE a.enterprise_id = $1 AND a.status = 'active' AND a.breeding_status = 'pregnant'
          AND a.expected_due_date IS NOT NULL AND a.expected_due_date > app_today()
          AND (a.last_birth_date IS NOT NULL OR COALESCE(a.parity, 0) > 0)
          AND (a.dry_off_date IS NULL OR a.dry_off_date < COALESCE(a.last_birth_date, a.dry_off_date + 1))
          AND a.expected_due_date - ms.dry_off_days <= app_today() + $2::int
        ORDER BY 3`,
      [enterpriseId, DRY_OFF_WINDOW_DAYS]
    );

    // The latest dose of each vaccine per animal: an older dose's next-due date is superseded.
    const vaccinations = await database.query(
      `SELECT a.id, a.name, v.vaccine_name, v.next_due_date::text AS due, (v.next_due_date - app_today()) AS in_days
         FROM animals a
         JOIN LATERAL (
           SELECT DISTINCT ON (vaccine_name) vaccine_name, next_due_date
             FROM vaccination_records WHERE animal_id = a.id AND entered_by_mistake_at IS NULL
            ORDER BY vaccine_name, date_administered DESC, created_at DESC
         ) v ON true
        WHERE a.enterprise_id = $1 AND a.status = 'active'
          AND v.next_due_date IS NOT NULL AND v.next_due_date <= app_today() + $2::int
        ORDER BY v.next_due_date`,
      [enterpriseId, VACCINATION_WINDOW_DAYS]
    );

    // A vaccine plan's dose that is still waiting. It drops out only when a recorded dose of that vaccine actually covers it
    // (given from two weeks before its date). An old record, or one with no next date, hides nothing.
    const planned = await database.query(
      `SELECT a.id, a.name, vp.name AS vaccine_name, s.due::text AS due, (s.due - app_today()) AS in_days
         FROM animals a
         JOIN LATERAL (
           SELECT vs.protocol_id, MIN(vs.due_date) AS due FROM vaccine_schedule vs
             JOIN vaccine_protocols p ON p.id = vs.protocol_id
            WHERE vs.animal_id = a.id AND vs.status IN ('pending', 'overdue')
              AND NOT EXISTS (SELECT 1 FROM vaccination_records r WHERE r.animal_id = a.id AND r.entered_by_mistake_at IS NULL
                               AND (r.protocol_id = vs.protocol_id OR lower(r.vaccine_name) = lower(p.name))
                               AND r.date_administered::date >= vs.due_date - 14)
            GROUP BY vs.protocol_id
         ) s ON true
         JOIN vaccine_protocols vp ON vp.id = s.protocol_id
        WHERE a.enterprise_id = $1 AND a.status = 'active' AND s.due <= app_today() + $2::int
        ORDER BY s.due`,
      [enterpriseId, VACCINATION_WINDOW_DAYS]
    );

    // One line per animal and vaccine: the earlier of the record's next date and the plan's date.
    const dueByVaccine = new Map<string, any>();
    for (const r of [...vaccinations.rows, ...planned.rows]) {
      const key = `${r.id}|${String(r.vaccine_name).toLowerCase()}`;
      const seen = dueByVaccine.get(key);
      if (!seen || Number(r.in_days) < Number(seen.in_days)) dueByVaccine.set(key, r);
    }

    // Withdrawal ends come from the ONE withdrawal service (prescriptions + the farmer's own treatments).
    const withdrawals = await WithdrawalService.listForFarm(enterpriseId, { endingWithinDays: WITHDRAWAL_WINDOW_DAYS });

    const items: DueItem[] = [
      ...births.rows.map((r: any): DueItem => ({ kind: 'birth_expected', date: r.due, inDays: Number(r.in_days), animalId: r.id, groupId: null, name: r.name, detail: null })),
      ...checks.rows.map((r: any): DueItem => ({ kind: 'pregnancy_check_due', date: r.due, inDays: Number(r.in_days), animalId: r.id, groupId: null, name: r.name, detail: null })),
      ...dryOffs.rows.map((r: any): DueItem => ({ kind: 'dry_off_due', date: r.due, inDays: Number(r.in_days), animalId: r.id, groupId: null, name: r.name, detail: null })),
      ...[...dueByVaccine.values()].map((r: any): DueItem => ({ kind: 'vaccination_due', date: r.due, inDays: Number(r.in_days), animalId: r.id, groupId: null, name: r.name, detail: r.vaccine_name })),
      ...withdrawals.map((r): DueItem => ({ kind: 'withdrawal_ending', date: r.until, inDays: r.inDays, animalId: r.animalId, groupId: r.groupId, name: r.name, detail: r.what })),
    ];
    // Overdue first, then soonest.
    return items.sort((a, b) => a.inDays - b.inDays || a.name.localeCompare(b.name));
  }
}

export default new FarmDueService();
