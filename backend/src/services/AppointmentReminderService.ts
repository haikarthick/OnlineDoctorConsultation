/**
 * Reminders about appointments and rechecks (VPR-095, 096): the day before and shortly before a confirmed appointment,
 * and the day before a recheck a vet asked for. Each is sent once; it reaches the app and, like every notification,
 * the person's email. Times are read in the business timezone. Nothing is sent about an animal that has died.
 */
import database from '../utils/database';
import logger from '../utils/logger';
import NotificationService from './NotificationService';

const APPOINTMENT_AT = `((b.scheduled_date + b.time_slot_start::time) AT TIME ZONE app_timezone())`;
const TODAY = `(NOW() AT TIME ZONE app_timezone())::date`;
// A rescheduled appointment is a new thing to remind about, so date and time are part of what was told.
const BOOKING_REF = `concat_ws(' ', b.id::text, b.scheduled_date::text, b.time_slot_start)`;
const notSent = (key: string, id: string) =>
  `NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = ${key} AND n.metadata->>'reminder' = $1 AND n.metadata->>'ref' = ${id})`;

const APPOINTMENTS = (when: string) => `
  SELECT b.id, ${BOOKING_REF} AS ref, b.pet_owner_id AS "userId", COALESCE(a.name, g.name, '') AS name, b.time_slot_start AS time,
         to_char(b.scheduled_date, 'DD-MM-YYYY') AS date, concat_ws(' ', v.first_name, v.last_name) AS vet
    FROM bookings b
    JOIN users v ON v.id = b.veterinarian_id
    LEFT JOIN animals a ON a.id = b.animal_id
    LEFT JOIN animal_groups g ON g.id = b.group_id
   WHERE b.status = 'confirmed' AND b.time_slot_start ~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$'
     AND COALESCE(a.status, '') <> 'deceased' AND ${when} AND ${notSent('b.pet_owner_id', BOOKING_REF)}
   LIMIT 500`;

const RECHECKS = `
  SELECT c.id::text AS ref, c.user_id AS "userId", a.name, to_char(c.follow_up_date, 'DD-MM-YYYY') AS date,
         concat_ws(' ', v.first_name, v.last_name) AS vet
    FROM consultations c
    JOIN users v ON v.id = c.veterinarian_id
    JOIN animals a ON a.id = c.animal_id
   WHERE c.status = 'completed' AND c.follow_up_date = ${TODAY} + 1 AND COALESCE(a.status, '') <> 'deceased'
     AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.animal_id = c.animal_id AND b.veterinarian_id = c.veterinarian_id
                       AND b.status IN ('pending', 'confirmed') AND b.scheduled_date >= ${TODAY})
     AND ${notSent('c.user_id', 'c.id::text')}
   LIMIT 500`;

type Kind = 'day_before' | 'soon' | 'recheck';

const WORDS: Record<Kind, { titleCode: string; bodyCode: string; title: (r: any) => string; body: (r: any) => string }> = {
  day_before: {
    titleCode: 'NOTIF_APPT_TOMORROW_TITLE', bodyCode: 'NOTIF_APPT_TOMORROW_BODY',
    title: r => `Appointment tomorrow at ${r.time}`,
    body: r => `${r.name ? `${r.name}: ` : ''}your appointment with Dr ${r.vet} is tomorrow, ${r.date}, at ${r.time}. If you cannot come, reschedule or cancel it in My Consultations.`,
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
};

class AppointmentReminderService {
  /** What the timer calls: the day-ahead reminders wait for daytime, the "today" one never waits. */
  async scheduled(): Promise<number> {
    const { rows } = await database.query(`SELECT EXTRACT(HOUR FROM NOW() AT TIME ZONE app_timezone())::int AS hour`);
    return rows[0].hour >= 8 && rows[0].hour < 21 ? this.run() : this.soon();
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
      const params = { name: r.name, time: r.time, date: r.date, vet: r.vet };
      try {
        await NotificationService.createNotification(r.userId, 'booking', w.title(r), w.body(r), 'in_app', {
          reminder: kind, ref: r.ref, ...(kind === 'recheck' ? { type: 'recheck' } : { bookingId: r.id }),
          i18n: { title: { code: w.titleCode, params }, body: { code: w.bodyCode, params } },
        });
        sent++;
      } catch (err: any) {
        logger.warn('A reminder could not be sent', { kind, ref: r.ref, error: err.message });
      }
    }
    return sent;
  }
}

export default new AppointmentReminderService();
