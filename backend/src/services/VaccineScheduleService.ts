import database from '../utils/database';
import logger from '../utils/logger';
import { isFarmRecordsEnabled } from './farmRecords/FarmRecordsConfig';
import NotificationService from './NotificationService';

/** SQL over `animals a`: its owner already gets the farm's daily due reminder (FarmDueNotifier), so no second note. */
const FARM_REMINDER_COVERS = `(a.enterprise_id IS NOT NULL AND a.status = 'active' AND (
  EXISTS (SELECT 1 FROM enterprises e WHERE e.id = a.enterprise_id AND e.owner_id = a.owner_id)
  OR EXISTS (SELECT 1 FROM enterprise_members m WHERE m.enterprise_id = a.enterprise_id AND m.user_id = a.owner_id
              AND m.is_active = true AND m.role IN ('owner', 'manager', 'supervisor'))))`;
import { ValidationError, CodedError } from '../utils/errors';
import { visibleUserSql } from './accountVisibility';
import VaccineProtocolService, { VaccineProtocol } from './VaccineProtocolService';

// ─── Interfaces ──────────────────────────────────────────────────────────────

export interface ScheduleRow {
  id: string;
  animalId: string;
  animalName?: string;
  animalUniqueId?: string;
  protocolId: string;
  protocolName?: string;
  disease?: string;
  vaccineCategory?: string;
  assignmentId: string | null;
  doseNumber: number;
  dueDate: string;
  administeredAt: string | null;
  vaccinationRecordId: string | null;
  status: 'pending' | 'administered' | 'overdue' | 'skipped' | 'waived';
  reminderSent: boolean;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PassportAnimal {
  animalId: string;
  animalName: string;
  animalUniqueId: string;
  species: string;
  breed: string;
  ownerName: string;
  /** the family's number, printed with its QR on the vaccination card (VPR-046); the route already limits who opens it */
  familyNumber?: string | null;
  overallCompliancePercent: number;
  protocols: PassportProtocolStatus[];
}

export interface PassportDose {
  scheduleId: string;
  doseNumber: number;
  dueDate: string;
  administeredAt: string | null;
  status: 'pending' | 'administered' | 'overdue' | 'skipped' | 'waived';
  reminderSent: boolean;
  vaccinationRecordId: string | null;
}

export interface PassportProtocolStatus {
  protocolId: string;
  /** 'vaccine' or 'deworming' (VPR-097): one card, one plan engine */
  kind: 'vaccine' | 'deworming';
  protocolName: string;
  disease: string;
  vaccineCategory: string;
  category: string;
  isZoonotic: boolean;
  waived: boolean;
  waiverReason: string | null;
  assignedAt: string;
  status: 'current' | 'due_soon' | 'overdue' | 'not_started' | 'waived';
  nextDueDate: string | null;
  lastAdministeredDate: string | null;
  lastAdministeredAt: string | null;
  lastVaccineName: string | null;
  overdueCount: number;
  compliancePercent: number;
  doses: PassportDose[];
  upcomingSchedule: ScheduleRow[];
  history: any[];
}

// ─── Service ─────────────────────────────────────────────────────────────────

class VaccineScheduleService {
  /**
   * Generate or refresh schedule rows for an animal + protocol.
   * Idempotent - skips existing pending/waived rows.
   */
  async generateScheduleForAnimal(
    animalId: string,
    protocolId: string,
    animalDobOrAge?: string | null  // ISO date string
  ): Promise<ScheduleRow[]> {
    const protocol = await VaccineProtocolService.getProtocol(protocolId);
    if (!protocol) throw new Error('Protocol not found');

    // Get the assignment row
    const assignRes = await database.query(
      `SELECT id FROM animal_vaccine_assignments
       WHERE animal_id = $1 AND protocol_id = $2`,
      [animalId, protocolId]
    );
    const assignmentId = assignRes.rows[0]?.id ?? null;

    // Check if any doses already exist
    const existingRes = await database.query(
      `SELECT dose_number, due_date, status
       FROM vaccine_schedule
       WHERE animal_id = $1 AND protocol_id = $2
       ORDER BY dose_number`,
      [animalId, protocolId]
    );
    const existingDoses = existingRes.rows;

    const newRows: ScheduleRow[] = [];
    const today = new Date();

    // Calculate base date for first dose
    let baseDate = today;
    if (animalDobOrAge) {
      const dob = new Date(animalDobOrAge);
      if (!isNaN(dob.getTime())) {
        const firstDoseWeeks = protocol.initialDoseAgeWeeks ?? 0;
        baseDate = new Date(dob.getTime() + firstDoseWeeks * 7 * 24 * 60 * 60 * 1000);
        if (baseDate < today) baseDate = today;
      }
    }

    // A young animal's deworming plan stops at its upper age (VPR-097), so a pup started late gets no doses past it.
    const dob = animalDobOrAge ? new Date(animalDobOrAge) : null;
    const endsAt = protocol.kind === 'deworming' && protocol.maxAgeWeeks && dob && !isNaN(dob.getTime())
      ? dob.getTime() + protocol.maxAgeWeeks * 7 * 24 * 60 * 60 * 1000 : null;

    // For series (multiple initial doses), generate series rows
    const totalDosesToGenerate = Math.max(protocol.seriesDoseCount ?? 1, 1);
    for (let dose = 1; dose <= totalDosesToGenerate; dose++) {
      const alreadyExists = existingDoses.find((r: any) => r.dose_number === dose);
      if (alreadyExists) continue;

      let dueDate: Date;
      if (dose === 1) {
        dueDate = baseDate;
      } else {
        // Series: subsequent doses spaced by seriesIntervalDays
        dueDate = new Date(
          baseDate.getTime() + (dose - 1) * (protocol.seriesIntervalDays ?? 21) * 24 * 60 * 60 * 1000
        );
      }
      if (endsAt !== null && dose > 1 && dueDate.getTime() > endsAt) break;

      const result = await database.query(
        `INSERT INTO vaccine_schedule
           (animal_id, protocol_id, assignment_id, dose_number, due_date)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT DO NOTHING
         RETURNING *`,
        [animalId, protocolId, assignmentId, dose, dueDate.toISOString().split('T')[0]]
      );
      if (result.rows[0]) newRows.push(this.mapScheduleRow(result.rows[0]));
    }

    return newRows;
  }

  /**
   * Rabies after a bite (VPR-135): the course starts on the day of the bite, not at an age. The plan is chosen by whether the
   * animal had a valid rabies vaccination (fewer doses) or not; its dose_days set each dose's day after the bite. A second bite
   * months later starts a new course on the same plan: its doses carry on the numbering. Refused while a course is still open.
   */
  async startAfterBite(animalId: string, userId: string, biteDate: unknown, vaccinated: unknown): Promise<{ protocolId: string; name: string; doses: string[] }> {
    const day = String(biteDate ?? '').slice(0, 10);
    const ok = /^\d{4}-\d{2}-\d{2}$/.test(day)
      && (await database.query(`SELECT ($1::date BETWEEN app_today() - 30 AND app_today()) AS ok`, [day])).rows[0]?.ok === true;
    if (!ok) throw new CodedError(400, 'HSP_BITE_DATE', 'Choose the day of the bite: today or a day in the last 30 days.');
    const animal = (await database.query(`SELECT species FROM animals WHERE id = $1`, [animalId])).rows[0];
    const plans = (await database.query(
      `SELECT id, name, dose_days FROM vaccine_protocols
        WHERE after_bite = true AND is_active IS NOT FALSE AND COALESCE(array_length(dose_days, 1), 0) > 0
          AND LOWER($1) = ANY(SELECT LOWER(s) FROM unnest(species) s)
        ORDER BY array_length(dose_days, 1), name`, [animal?.species || ''])).rows;
    if (!plans.length) throw new CodedError(409, 'HSP_NO_AFTER_BITE_PLAN', 'There is no after-bite rabies plan for this kind of animal yet. Ask your vet for the doses and record each one as a vaccination.');
    const plan = vaccinated === true ? plans[0] : plans[plans.length - 1];
    const open = (await database.query(
      `SELECT 1 FROM vaccine_schedule s JOIN vaccine_protocols p ON p.id = s.protocol_id
        WHERE s.animal_id = $1 AND p.after_bite = true AND s.status IN ('pending', 'overdue') LIMIT 1`, [animalId])).rows.length > 0;
    if (open) throw new CodedError(409, 'HSP_AFTER_BITE_OPEN', 'An after-bite course is already running for this animal. Give its open doses; a new course can start when it is finished.');
    await VaccineProtocolService.assignProtocolToAnimal(animalId, plan.id, userId, `After a bite on ${day}`);
    const assignmentId = (await database.query(`SELECT id FROM animal_vaccine_assignments WHERE animal_id = $1 AND protocol_id = $2`, [animalId, plan.id])).rows[0]?.id ?? null;
    const from = Number((await database.query(`SELECT COALESCE(MAX(dose_number), 0)::int AS n FROM vaccine_schedule WHERE animal_id = $1 AND protocol_id = $2`, [animalId, plan.id])).rows[0]?.n ?? 0);
    const doses: string[] = [];
    for (const [i, offset] of (plan.dose_days as number[]).entries()) {
      const r = await database.query(
        `INSERT INTO vaccine_schedule (animal_id, protocol_id, assignment_id, dose_number, due_date)
         VALUES ($1, $2, $3, $4, $5::date + $6::int) ON CONFLICT DO NOTHING RETURNING due_date::text AS d`,
        [animalId, plan.id, assignmentId, from + i + 1, day, offset]);
      if (r.rows[0]) doses.push(r.rows[0].d);
    }
    return { protocolId: plan.id, name: plan.name, doses };
  }

  /**
   * Mark a schedule row as administered and link to a vaccination_record.
   */
  async markDoseAdministered(
    scheduleId: string,
    vaccinationRecordId: string,
    administeredAt: string
  ): Promise<void> {
    // The vaccination entry named in the request must belong to the SAME animal as the schedule row (H15: an id from the body never
    // decides access, and a dose can never be linked to someone else's record).
    const same = await database.query(
      `SELECT 1 FROM vaccine_schedule vs JOIN vaccination_records vr ON vr.animal_id = vs.animal_id
       WHERE vs.id = $1 AND vr.id = $2 AND vr.entered_by_mistake_at IS NULL`, [scheduleId, vaccinationRecordId]);
    if (same.rows.length === 0) {
      throw new ValidationError('That vaccination entry does not belong to this animal, so the dose was not marked as given. Save the dose again from this animal\'s plan.', undefined, 'MD_DOSE_OTHER_ANIMAL');
    }
    await database.query(
      `UPDATE vaccine_schedule
       SET status = 'administered',
           vaccination_record_id = $2,
           administered_at = $3,
           updated_at = NOW()
       WHERE id = $1`,
      [scheduleId, vaccinationRecordId, administeredAt]
    );

    // Update the vaccination_records row to link schedule
    await database.query(
      `UPDATE vaccination_records SET schedule_id = $2 WHERE id = $1`,
      [vaccinationRecordId, scheduleId]
    );

    // Auto-generate next booster dose row
    const schedRow = await database.query(
      `SELECT * FROM vaccine_schedule WHERE id = $1`, [scheduleId]
    );
    if (!schedRow.rows[0]) return;
    const sr = schedRow.rows[0];

    const protocol = await VaccineProtocolService.getProtocol(sr.protocol_id);
    if (!protocol || protocol.boosterIntervalDays <= 0) return;

    const nextDose = sr.dose_number + 1;
    // Inside a series the next dose already exists (made with the series gap): never add a second one at the booster gap.
    const made = await database.query(
      `SELECT 1 FROM vaccine_schedule WHERE animal_id = $1 AND protocol_id = $2 AND dose_number = $3 LIMIT 1`,
      [sr.animal_id, sr.protocol_id, nextDose]);
    if (made.rows.length) return;
    const nextDue = new Date(
      new Date(administeredAt).getTime() + protocol.boosterIntervalDays * 24 * 60 * 60 * 1000
    );
    // A young animal's deworming plan ends at its upper age (VPR-097): from then the adult plan, with its longer gap, applies.
    // Vaccine plans are unchanged (their upper age only decides who may start them).
    if (protocol.kind === 'deworming' && protocol.maxAgeWeeks) {
      const born = (await database.query(`SELECT date_of_birth FROM animals WHERE id = $1`, [sr.animal_id])).rows[0]?.date_of_birth;
      if (born && nextDue.getTime() > new Date(born).getTime() + protocol.maxAgeWeeks * 7 * 24 * 60 * 60 * 1000) return;
    }

    await database.query(
      `INSERT INTO vaccine_schedule
         (animal_id, protocol_id, assignment_id, dose_number, due_date)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT DO NOTHING`,
      [
        sr.animal_id, sr.protocol_id, sr.assignment_id,
        nextDose, nextDue.toISOString().split('T')[0],
      ]
    );
  }

  /**
   * Get full vaccination passport for an animal.
   */
  async getAnimalPassport(animalId: string): Promise<PassportAnimal | null> {
    const animalRes = await database.query(
      `SELECT a.id, a.name, a.unique_id, a.species, a.breed,
              u.first_name || ' ' || u.last_name AS owner_name,
              -- a closed or paused owner's phone is never shown (VPR-226 J3), as on the desk
              CASE WHEN ${visibleUserSql('u')} THEN u.phone END AS family_number
       FROM animals a
       JOIN users u ON u.id = a.owner_id
       WHERE a.id = $1`,
      [animalId]
    );
    if (!animalRes.rows[0]) return null;
    const animal = animalRes.rows[0];

    // Get all assignments for the animal
    const assignments = await VaccineProtocolService.getAnimalAssignments(animalId);

    const protocolStatuses: PassportProtocolStatus[] = [];

    for (const asgn of assignments) {
      if (asgn.waived) {
        protocolStatuses.push({
          protocolId: asgn.protocol_id,
          kind: asgn.kind === 'deworming' ? 'deworming' : 'vaccine',
          protocolName: asgn.protocol_name,
          disease: asgn.disease,
          vaccineCategory: asgn.vaccine_category,
          category: asgn.vaccine_category,
          isZoonotic: asgn.is_zoonotic,
          waived: true,
          waiverReason: asgn.waiver_reason ?? null,
          assignedAt: asgn.assigned_at,
          status: 'waived',
          nextDueDate: null,
          lastAdministeredDate: null,
          lastAdministeredAt: null,
          lastVaccineName: null,
          overdueCount: 0,
          compliancePercent: 100,
          doses: [],
          upcomingSchedule: [],
          history: [],
        });
        continue;
      }

      // Get schedule rows
      const schedRes = await database.query(
        `SELECT vs.*
         FROM vaccine_schedule vs
         WHERE vs.animal_id = $1 AND vs.protocol_id = $2
         ORDER BY vs.dose_number`,
        [animalId, asgn.protocol_id]
      );
      const schedRows: ScheduleRow[] = schedRes.rows.map((r: any) => this.mapScheduleRow(r));

      // Get vaccination history
      const histRes = await database.query(
        `SELECT vr.*, u.first_name || ' ' || u.last_name AS administered_by_name
         FROM vaccination_records vr
         LEFT JOIN users u ON u.id = vr.administered_by
         WHERE vr.animal_id = $1 AND vr.protocol_id = $2 AND vr.is_valid = true
         ORDER BY vr.date_administered DESC`,
        [animalId, asgn.protocol_id]
      );

      const lastAdministered = histRes.rows[0];
      const pending = schedRows.filter(r => r.status === 'pending' || r.status === 'overdue');
      const upcoming = pending.filter(r => {
        const due = new Date(r.dueDate);
        return due >= new Date();
      });

      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const thirtyDaysOut = new Date(today.getTime() + 30 * 24 * 60 * 60 * 1000);

      let status: PassportProtocolStatus['status'] = 'not_started';
      if (pending.some(r => new Date(r.dueDate) < today)) {
        status = 'overdue';
      } else if (pending.some(r => new Date(r.dueDate) <= thirtyDaysOut)) {
        status = 'due_soon';
      } else if (lastAdministered) {
        status = 'current';
      }

      // Compute per-protocol stats the frontend needs
      const overdueCount = schedRows.filter(r => r.status === 'overdue').length;
      const administered = schedRows.filter(r => r.status === 'administered').length;
      const compliancePercent = schedRows.length === 0
        ? 100
        : Math.round((administered / schedRows.length) * 100);

      // Map schedule rows to the PassportDose shape the frontend expects
      const doses = schedRows.map(r => ({
        scheduleId: r.id,
        doseNumber: r.doseNumber,
        dueDate: r.dueDate,
        administeredAt: r.administeredAt,
        status: r.status,
        reminderSent: r.reminderSent,
        vaccinationRecordId: r.vaccinationRecordId,
      }));

      protocolStatuses.push({
        protocolId: asgn.protocol_id,
        kind: asgn.kind === 'deworming' ? 'deworming' : 'vaccine',
        protocolName: asgn.protocol_name,
        disease: asgn.disease,
        vaccineCategory: asgn.vaccine_category,
        // Frontend uses both 'category' and 'vaccineCategory'
        category: asgn.vaccine_category,
        isZoonotic: asgn.is_zoonotic,
        waived: false,
        waiverReason: null,
        assignedAt: asgn.assigned_at,
        status,
        nextDueDate: upcoming[0]?.dueDate ?? null,
        lastAdministeredDate: lastAdministered?.date_administered ?? null,
        // Frontend uses 'lastAdministeredAt'
        lastAdministeredAt: lastAdministered?.date_administered ?? null,
        lastVaccineName: lastAdministered?.vaccine_name ?? null,
        overdueCount,
        compliancePercent,
        doses,
        upcomingSchedule: upcoming,
        history: histRes.rows,
      });
    }

    // Compliance %: among non-waived, how many are 'current'
    const nonWaived = protocolStatuses.filter(p => p.status !== 'waived');
    const compliant = nonWaived.filter(p => p.status === 'current').length;
    const overallCompliancePercent = nonWaived.length === 0
      ? 100
      : Math.round((compliant / nonWaived.length) * 100);

    return {
      animalId: animal.id,
      animalName: animal.name,
      animalUniqueId: animal.unique_id,
      species: animal.species,
      breed: animal.breed,
      ownerName: animal.owner_name,
      familyNumber: animal.family_number || null,
      overallCompliancePercent,
      protocols: protocolStatuses,
    };
  }

  /**
   * Get all schedule rows for an animal, with protocol info.
   */
  async getAnimalSchedule(animalId: string): Promise<ScheduleRow[]> {
    const result = await database.query(
      `SELECT vs.*,
         vp.name AS protocol_name, vp.disease, vp.vaccine_category
       FROM vaccine_schedule vs
       JOIN vaccine_protocols vp ON vp.id = vs.protocol_id
       WHERE vs.animal_id = $1
       ORDER BY vs.due_date, vs.dose_number`,
      [animalId]
    );
    return result.rows.map((r: any) => this.mapScheduleRow(r));
  }

  /**
   * Get multi-animal compliance summary (for farmers/vets).
   * Accepts array of animal_ids or enterprise_id.
   */
  async getComplianceSummary(filters: {
    enterpriseId?: string;
    ownerId?: string;
    species?: string;
  }): Promise<any[]> {
    let query = `
      SELECT
        a.id AS animal_id, a.name AS animal_name, a.unique_id, a.species, a.breed,
        u.first_name || ' ' || u.last_name AS owner_name,
        COUNT(ava.id) FILTER (WHERE NOT ava.waived) AS total_protocols,
        COUNT(vs_pending.id) FILTER (
          WHERE vs_pending.status = 'overdue'
        ) AS overdue_count,
        COUNT(vs_pending.id) FILTER (
          WHERE vs_pending.status = 'pending'
            AND vs_pending.due_date BETWEEN app_today() AND app_today() + 30
        ) AS due_soon_count
      FROM animals a
      JOIN users u ON u.id = a.owner_id
      LEFT JOIN animal_vaccine_assignments ava ON ava.animal_id = a.id
      LEFT JOIN vaccine_schedule vs_pending ON vs_pending.animal_id = a.id
        AND vs_pending.protocol_id = ava.protocol_id
        AND vs_pending.status IN ('pending','overdue')
      WHERE a.is_active = true AND COALESCE(a.status, '') <> 'deceased'
    `;
    const params: any[] = [];
    let idx = 1;

    if (filters.enterpriseId) {
      query += ` AND a.enterprise_id = $${idx++}`;
      params.push(filters.enterpriseId);
    }
    if (filters.ownerId) {
      query += ` AND a.owner_id = $${idx++}`;
      params.push(filters.ownerId);
    }
    if (filters.species) {
      query += ` AND a.species = $${idx++}`;
      params.push(filters.species);
    }

    query += ` GROUP BY a.id, a.name, a.unique_id, a.species, a.breed, u.first_name, u.last_name`;
    query += ` ORDER BY overdue_count DESC, a.name`;

    const result = await database.query(query, params);
    return result.rows;
  }

  /**
   * Daily reminder job:
   * - Mark overdue any pending rows past due date
   * - Create notifications for dues within 7 days
   *
   * A farm animal whose owner gets the farm's daily due reminder (FarmDueNotifier, built from the same dates) is left
   * out here, so one booster never sends two notes (VPR-014).
   */
  async runDailyReminderJob(): Promise<void> {
    logger.info('[VaccineSchedule] Running daily reminder job...');

    // 1. Mark overdue
    await database.query(
      `UPDATE vaccine_schedule
       SET status = 'overdue', updated_at = NOW()
       WHERE status = 'pending' AND due_date < app_today()`
    );

    // 2. Fetch pending/overdue within 7 days for notifications
    const farmReminderOn = await isFarmRecordsEnabled();
    const dueRows = await database.query(
      `SELECT vs.id AS schedule_id, vs.animal_id, vs.protocol_id, vs.due_date, vs.status,
              vs.dose_number, vs.reminder_sent,
              a.name AS animal_name, a.owner_id,
              to_char(vs.due_date, 'DD-MM-YYYY') AS due_text, vp.name AS protocol_name, vp.disease, vp.kind
       FROM vaccine_schedule vs
       JOIN animals a ON a.id = vs.animal_id
       JOIN vaccine_protocols vp ON vp.id = vs.protocol_id
       WHERE vs.status IN ('pending','overdue')
         AND vs.due_date <= app_today() + 7
         AND COALESCE(a.status, '') <> 'deceased'
         -- an overdue dose is mentioned again at most once a day: the job also runs at every server start (L16)
         AND (vs.reminder_sent = false OR (vs.status = 'overdue' AND (vs.reminder_sent_at IS NULL OR vs.reminder_sent_at < NOW() - INTERVAL '20 hours')))
         AND NOT ($1::boolean AND ${FARM_REMINDER_COVERS})
         AND NOT EXISTS (SELECT 1 FROM vaccination_records r WHERE r.animal_id = vs.animal_id AND r.entered_by_mistake_at IS NULL
                           AND (r.protocol_id = vs.protocol_id OR lower(r.vaccine_name) = lower(vp.name))
                           AND r.date_administered::date >= vs.due_date - 14)
       ORDER BY vs.due_date`,
      [farmReminderOn]
    );

    for (const row of dueRows.rows) {
      try {
        const isOverdue = row.status === 'overdue';
        const notifType = isOverdue ? 'vaccination_overdue' : 'vaccination_due';
        const deworm = row.kind === 'deworming';
        const what = deworm ? 'Deworming' : 'Vaccination';
        const title = isOverdue
          ? `${what} Overdue: ${row.animal_name}`
          : `${what} Due: ${row.animal_name}`;
        const message = isOverdue
          ? `${row.protocol_name} (${row.disease}) for ${row.animal_name} is overdue. Please have it given as soon as possible.`
          : `${row.protocol_name} (${row.disease}) for ${row.animal_name} is due on ${row.due_text}.`;
        const params = { name: row.animal_name, vaccine: row.protocol_name, date: row.due_text };
        const words = deworm
          ? (isOverdue ? ['NOTIF_DEWORM_OVERDUE_TITLE', 'NOTIF_DEWORM_OVERDUE_BODY'] : ['NOTIF_DEWORM_DUE_TITLE', 'NOTIF_DEWORM_DUE_BODY'])
          : (isOverdue ? ['NOTIF_VACC_OVERDUE_TITLE', 'NOTIF_VACC_OVERDUE_BODY'] : ['NOTIF_VACC_DUE_TITLE', 'NOTIF_VACC_DUE_BODY']);

        // Check if a notification already exists for this schedule within 3 days
        const existing = await database.query(
          `SELECT id FROM notifications
           WHERE user_id = $1 AND type = $2
             AND metadata->>'scheduleId' = $3
             AND created_at > NOW() - INTERVAL '3 days'`,
          [row.owner_id, notifType, row.schedule_id]
        );
        if (existing.rows.length > 0) continue;

        // An overdue dose is shown again every few days, and emailed only the first time.
        const told = await database.query(
          `SELECT 1 FROM notifications WHERE user_id = $1 AND type = $2 AND metadata->>'scheduleId' = $3 LIMIT 1`,
          [row.owner_id, notifType, row.schedule_id]);
        await NotificationService.createNotification(row.owner_id, notifType, title, message, 'in_app', {
          ...(told.rows.length ? { email: false } : {}),
          scheduleId: row.schedule_id,
          animalId: row.animal_id,
          protocolId: row.protocol_id,
          dueDate: row.due_date,
          i18n: { title: { code: words[0], params }, body: { code: words[1], params } },
        });

        // Mark reminder_sent
        await database.query(
          `UPDATE vaccine_schedule
           SET reminder_sent = true, reminder_sent_at = NOW()
           WHERE id = $1`,
          [row.schedule_id]
        );
      } catch (err: any) {
        logger.warn('[VaccineSchedule] Failed to send reminder for schedule', {
          scheduleId: row.schedule_id,
          error: err.message,
        });
      }
    }

    logger.info(`[VaccineSchedule] Reminder job complete. Processed ${dueRows.rows.length} rows.`);
  }

  /**
   * A recorded vaccination whose next date is 7 days away. Skipped when the farm reminder covers the animal, or a plan dose
   * of the same vaccine falls due by then (runDailyReminderJob tells them), so one booster sends one note (VPR-014).
   */
  async runRecordReminderJob(): Promise<void> {
    const farmReminderOn = await isFarmRecordsEnabled();
    const upcoming = await database.query(
      `SELECT v.id, v.animal_id AS "animalId", v.vaccine_name AS "vaccineName", to_char(v.next_due_date, 'DD-MM-YYYY') AS "nextDueDate",
              a.name AS "animalName", a.owner_id AS "ownerId",
              (SELECT p.kind FROM vaccine_protocols p WHERE p.id = v.protocol_id) = 'deworming' AS deworm
         FROM vaccination_records v
         JOIN animals a ON a.id = v.animal_id
        WHERE v.next_due_date = app_today() + 7 AND v.is_valid = true AND v.entered_by_mistake_at IS NULL
          AND COALESCE(a.status, '') <> 'deceased'
          AND NOT ($1::boolean AND ${FARM_REMINDER_COVERS})
          AND NOT EXISTS (SELECT 1 FROM vaccine_schedule vs JOIN vaccine_protocols p ON p.id = vs.protocol_id
                           WHERE vs.animal_id = v.animal_id AND vs.status IN ('pending', 'overdue')
                             AND (p.id = v.protocol_id OR lower(p.name) = lower(v.vaccine_name)) AND vs.due_date <= v.next_due_date
                             AND vs.due_date > v.date_administered::date + 14)`,
      [farmReminderOn]
    );
    for (const row of upcoming.rows) {
      try {
        const existing = await database.query(
          `SELECT id FROM notifications WHERE user_id = $1 AND type = 'reminder'
             AND metadata->>'vaccinationId' = $2 AND created_at > NOW() - INTERVAL '3 days'`,
          [row.ownerId, row.id]
        );
        if (existing.rows.length > 0) continue;
        await NotificationService.createNotification(
          row.ownerId, 'reminder', row.deworm ? 'Deworming Due in 7 Days' : 'Vaccination Due in 7 Days',
          row.deworm
            ? `${row.animalName}'s ${row.vaccineName} deworming is due on ${row.nextDueDate}.`
            : `${row.animalName}'s ${row.vaccineName} vaccination is due on ${row.nextDueDate}. Please schedule an appointment.`,
          'all', { animalId: row.animalId, vaccinationId: row.id, i18n: {
            title: { code: row.deworm ? 'NOTIF_DEWORM_DUE_TITLE' : 'NOTIF_VACC_DUE_TITLE', params: { name: row.animalName } },
            body: { code: row.deworm ? 'NOTIF_DEWORM_DUE_BODY' : 'NOTIF_VACC_DUE_BODY', params: { name: row.animalName, vaccine: row.vaccineName, date: row.nextDueDate } } } }
        );
      } catch (err: any) {
        logger.warn('[VaccinationReminder] One reminder failed', { vaccinationId: row.id, error: err.message });
      }
    }
  }

  // ── Mapper ───────────────────────────────────────────────────

  private mapScheduleRow(row: any): ScheduleRow {
    return {
      id: row.id,
      animalId: row.animal_id,
      animalName: row.animal_name,
      animalUniqueId: row.animal_unique_id,
      protocolId: row.protocol_id,
      protocolName: row.protocol_name,
      disease: row.disease,
      vaccineCategory: row.vaccine_category,
      assignmentId: row.assignment_id,
      doseNumber: row.dose_number,
      dueDate: row.due_date,
      administeredAt: row.administered_at,
      vaccinationRecordId: row.vaccination_record_id,
      status: row.status,
      reminderSent: row.reminder_sent,
      notes: row.notes,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}

export default new VaccineScheduleService();
