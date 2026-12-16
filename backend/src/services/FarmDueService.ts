import database from '../utils/database';
import FarmRecordService from './FarmRecordService';
import WithdrawalService from './withdrawal/WithdrawalService';

/**
 * What is coming up on a farm - the "due list" on the Daily records screen.
 *
 * Only dates the farm has actually recorded are used: an expected birth date (calculated when the
 * mating was recorded, from the species' gestation days in master data), a vaccination's next-due
 * date, the first dose of a vaccination plan the animal was put on (no dose recorded yet), and a medicine's withdrawal end. Nothing is guessed from a species name (no "check
 * pregnancy at day 45"): a rule like that needs a sourced value in master data first.
 *
 * Read access only - every member of the farm may see it.
 */
const BIRTH_WINDOW_DAYS = 14;
const VACCINATION_WINDOW_DAYS = 14;
const WITHDRAWAL_WINDOW_DAYS = 7;

export type DueKind = 'birth_expected' | 'vaccination_due' | 'withdrawal_ending';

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
      ...[...dueByVaccine.values()].map((r: any): DueItem => ({ kind: 'vaccination_due', date: r.due, inDays: Number(r.in_days), animalId: r.id, groupId: null, name: r.name, detail: r.vaccine_name })),
      ...withdrawals.map((r): DueItem => ({ kind: 'withdrawal_ending', date: r.until, inDays: r.inDays, animalId: r.animalId, groupId: r.groupId, name: r.name, detail: r.what })),
    ];
    // Overdue first, then soonest.
    return items.sort((a, b) => a.inDays - b.inDays || a.name.localeCompare(b.name));
  }
}

export default new FarmDueService();
