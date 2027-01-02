/**
 * Reminders about appointments and rechecks (VPR-095, 096): the day before and shortly before a confirmed appointment,
 * and the day before a recheck a vet asked for. Each is sent once; it reaches the app and, like every notification,
 * the person's email. Times are read in the business timezone. Nothing is sent about an animal that has died.
 */
import database from '../utils/database';
import logger from '../utils/logger';
import NotificationService from './NotificationService';
import { clinicBookingSql } from './ClinicDayService';

const APPOINTMENT_AT = `((b.scheduled_date + b.time_slot_start::time) AT TIME ZONE app_timezone())`;
const TODAY = `(NOW() AT TIME ZONE app_timezone())::date`;
// A rescheduled appointment is a new thing to remind about, so date and time are part of what was told.
const BOOKING_REF = `concat_ws(' ', b.id::text, b.scheduled_date::text, b.time_slot_start)`;
const notSent = (key: string, id: string) =>
  `NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = ${key} AND n.metadata->>'reminder' = $1 AND n.metadata->>'ref' = ${id})`;

const APPOINTMENTS = (when: string) => `
  SELECT b.id, ${BOOKING_REF} AS ref, b.pet_owner_id AS "userId", COALESCE(a.name, g.name, '') AS name, b.time_slot_start AS time,
         to_char(b.scheduled_date, 'DD-MM-YYYY') AS date, concat_ws(' ', v.first_name, v.last_name) AS vet,
         COALESCE(b.hospital_id, vet_practice_id(b.veterinarian_id, NULL)) AS clinic
    FROM bookings b
    JOIN users v ON v.id = b.veterinarian_id
    LEFT JOIN animals a ON a.id = b.animal_id
    LEFT JOIN animal_groups g ON g.id = b.group_id
   WHERE b.status = 'confirmed' AND b.time_slot_start ~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$'
     AND COALESCE(a.status, '') <> 'deceased' AND ${when} AND ${notSent('b.pet_owner_id', BOOKING_REF)}
   LIMIT 500`;

// The next-visit date is written on the visit (prescription writer), on a medical record or on a clinic receipt (VPR-099);
// any one counts, once. A receipt's reminder also reaches the person who brought the animal, when they said yes at the desk.
const RECHECKS = `
  SELECT d.ref, a.owner_id AS "userId", a.name, to_char(d.due, 'DD-MM-YYYY') AS date, concat_ws(' ', v.first_name, v.last_name) AS vet, d.id,
         COALESCE(d.hospital_id, vet_practice_id(d.vet_id, NULL)) AS clinic,
         -- VPR-244: the person who brought the animal is texted only while their family still owns it
         CASE WHEN d.visit_owner IS NULL OR d.visit_owner = a.owner_id THEN d.extra_phone END AS "extraPhone",
         (SELECT h.name FROM vet_hospitals h WHERE h.id = COALESCE(d.hospital_id, vet_practice_id(d.vet_id, NULL))) AS "clinicName"
    FROM (
      SELECT DISTINCT ON (s.animal_id) s.animal_id, s.vet_id, s.due, s.id, s.hospital_id, s.extra_phone, s.visit_owner, concat_ws(' ', s.animal_id::text, s.due::text) AS ref
        FROM (
          SELECT id, animal_id, veterinarian_id AS vet_id, follow_up_date AS due, NULL::uuid AS hospital_id, NULL::text AS extra_phone, NULL::uuid AS visit_owner FROM consultations
           WHERE status = 'completed' AND follow_up_date = ${TODAY} + 1
          UNION ALL
          SELECT id, animal_id, veterinarian_id, follow_up_date, NULL::uuid, NULL::text, NULL::uuid FROM medical_records
           WHERE status = 'active' AND is_confidential IS NOT TRUE AND follow_up_date = ${TODAY} + 1
          UNION ALL
          SELECT cv.id, cv.animal_id, h.owner_id, cv.next_visit_date, cv.hospital_id, CASE WHEN cv.remind_brought_by THEN cv.brought_by_phone END, cv.owner_id
            FROM clinic_visits cv JOIN vet_hospitals h ON h.id = cv.hospital_id
           WHERE cv.cancelled_at IS NULL AND cv.next_visit_date = ${TODAY} + 1
        ) s
       ORDER BY s.animal_id, s.extra_phone NULLS LAST, s.id
    ) d
    JOIN users v ON v.id = d.vet_id
    JOIN animals a ON a.id = d.animal_id
   WHERE COALESCE(a.status, '') <> 'deceased'
     AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.animal_id = d.animal_id AND b.veterinarian_id = d.vet_id
                       AND b.status IN ('pending', 'confirmed') AND b.scheduled_date >= ${TODAY})
     AND ${notSent('a.owner_id', 'd.ref')}
   LIMIT 500`;

// Late in the day, once per clinic and date: the receptionists of a clinic outside a network hear how many come tomorrow and who has not answered.
const DESK = `
  SELECT s.user_id AS "userId", concat_ws(' ', h.id::text, (${TODAY} + 1)::text) AS ref, h.id, h.name, to_char(${TODAY} + 1, 'DD-MM-YYYY') AS date, d.total, d.waiting
    FROM vet_hospitals h
    JOIN staff_positions s ON s.hospital_id = h.id AND s.is_active = true AND s.position = 'receptionist'
    JOIN LATERAL (SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE b.attendance_confirmed_at IS NULL)::int AS waiting
                    FROM bookings b WHERE ${clinicBookingSql('h.id')} AND b.status = 'confirmed' AND b.scheduled_date = ${TODAY} + 1) d ON d.total > 0
   WHERE h.is_active = true AND h.is_network_branch IS NOT TRUE AND h.branch_network_id IS NULL
     AND ${notSent('s.user_id', `concat_ws(' ', h.id::text, (${TODAY} + 1)::text)`)}
   LIMIT 500`;
const DESK_FROM_HOUR = 16;

type Kind = 'day_before' | 'soon' | 'recheck' | 'desk_tomorrow';

const WORDS: Record<Kind, { titleCode: string; bodyCode: string; title: (r: any) => string; body: (r: any) => string }> = {
  day_before: {
    titleCode: 'NOTIF_APPT_TOMORROW_TITLE', bodyCode: 'NOTIF_APPT_TOMORROW_BODY',
    title: r => `Appointment tomorrow at ${r.time}`,
    body: r => `${r.name ? `${r.name}: ` : ''}your appointment with Dr ${r.vet} is tomorrow, ${r.date}, at ${r.time}. Open My Consultations to say you are coming, or to reschedule or cancel.`,
  },
  soon: {
    titleCode: 'NOTIF_APPT_SOON_TITLE', bodyCode: 'NOTIF_APPT_SOON_BODY',
    title: r => `Appointment today at ${r.time}`,
    body: r => `${r.name ? `${r.name}: ` : ''}your appointment with Dr ${r.vet} is today at ${r.time}.`,
  },
  recheck: {
    titleCode: 'NOTIF_RECHECK_TITLE', bodyCode: 'NOTIF_RECHECK_BODY',
    title: r => `Recheck due tomorrow for ${r.name}`,
    body: r => `Dr ${r.vet} asked to see ${r.name} again on ${r.date}. Book an appointment if you have not yet.`,
  },
  desk_tomorrow: {
    titleCode: 'NOTIF_DESK_TOMORROW_TITLE', bodyCode: 'NOTIF_DESK_TOMORROW_BODY',
    title: r => `Tomorrow at ${r.name}`,
    body: r => `Appointments on ${r.date}: ${r.total}. Families who have not answered yet: ${r.waiting}. Open the desk to see the list.`,
  },
};

class AppointmentReminderService {
  /** What the timer calls: the day-ahead reminders wait for daytime, the "today" one never waits. */
  async scheduled(): Promise<number> {
    const { rows } = await database.query(`SELECT EXTRACT(HOUR FROM NOW() AT TIME ZONE app_timezone())::int AS hour`);
    const hour = rows[0].hour;
    if (hour < 8 || hour >= 21) return this.soon();
    // the desk hears late, so the families had the day to answer
    return await this.run() + (hour >= DESK_FROM_HOUR ? await this.desk() : 0);
  }

  /** Tell the receptionists about tomorrow. */
  desk(): Promise<number> {
    return this.send('desk_tomorrow', DESK);
  }

  private soon(): Promise<number> {
    return this.send('soon', APPOINTMENTS(`${APPOINTMENT_AT} > NOW() AND ${APPOINTMENT_AT} <= NOW() + INTERVAL '2 hours'`));
  }

  async run(): Promise<number> {
    const tomorrow = await this.send('day_before', APPOINTMENTS(`b.scheduled_date = ${TODAY} + 1`));
    const soon = await this.soon();
    const recheck = await this.send('recheck', RECHECKS);
    return tomorrow + soon + recheck;
  }

  private async send(kind: Kind, sql: string): Promise<number> {
    let sent = 0;
    const due = await database.query(sql, [kind]);
    for (const r of due.rows) {
      const w = WORDS[kind];
      // the name carries its own separator, so a booking with no animal named reads cleanly
      const params = { name: kind === 'recheck' || kind === 'desk_tomorrow' || !r.name ? r.name : `${r.name}: `, time: r.time, date: r.date, vet: r.vet, ...(kind === 'desk_tomorrow' ? { total: r.total, waiting: r.waiting } : {}) };
      try {
        await NotificationService.createNotification(r.userId, 'booking', w.title(r), w.body(r), 'in_app', {
          reminder: kind, ref: r.ref, ...(kind === 'recheck' ? { type: 'recheck', hospitalId: r.clinic || undefined } : kind === 'desk_tomorrow' ? { type: 'desk_tomorrow', hospitalId: r.id } : { bookingId: r.id, hospitalId: r.clinic || undefined }),
          i18n: { title: { code: w.titleCode, params }, body: { code: w.bodyCode, params } },
        });
        sent++;
        if (kind === 'recheck' && r.extraPhone) {
          const SmsService = (await import('./SmsService')).default;
          await SmsService.send({ to: r.extraPhone, template: 'clinic_recheck', vars: { clinic: r.clinicName || '', name: r.name, date: r.date } });
        }
      } catch (err: any) {
        logger.warn('A reminder could not be sent', { kind, ref: r.ref, error: err.message });
      }
    }
    return sent;
  }
}

export default new AppointmentReminderService();
