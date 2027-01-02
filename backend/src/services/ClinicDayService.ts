/**
 * The clinic's day (VPR-095, 096): the appointments the desk expects, the family's "I am coming", and the animals a vet asked to see again.
 * Clinics outside a hospital network only; the routes name the gates.
 */
import database from '../utils/database';
import NotificationService from './NotificationService';
import { CodedError, ConflictError, NotFoundError } from '../utils/errors';

const TODAY = `(NOW() AT TIME ZONE app_timezone())::date`;
/**
 * An appointment is a clinic's when it was booked there, or when it names no clinic and this is the doctor's own practice. A doctor who works in two
 * clinics never shows one clinic's appointments to the other.
 */
export const clinicBookingSql = (hospital: string, b = 'b') =>
  `(${b}.hospital_id = ${hospital} OR (${b}.hospital_id IS NULL AND vet_practice_id(${b}.veterinarian_id, NULL) = ${hospital}))`;

const DAYS_BACK = 90;
const DAYS_AHEAD = 14;
const REMIND_EVERY_DAYS = 3;
const isId = (v: string) => /^[0-9a-f-]{36}$/i.test(String(v || ''));

class ClinicDayService {
  /** Today's or tomorrow's appointments, for whoever runs the desk: who comes, when, to whom, and whether the family said they are coming. No records. */
  async appointments(hospitalId: string, day: 'today' | 'tomorrow'): Promise<any[]> {
    const r = await database.query(
      `SELECT b.id, b.time_slot_start AS "time", b.status, b.booking_type AS "bookingType", b.priority, b.reason_for_visit AS reason,
              b.attendance_confirmed_at IS NOT NULL AS coming, b.animal_id AS "animalId", b.pet_owner_id AS "ownerId",
              COALESCE(a.name, g.name) AS name, a.species, (b.group_id IS NOT NULL AND b.animal_id IS NULL) AS herd,
              concat_ws(' ', o.first_name, o.last_name) AS "ownerName", concat_ws(' ', v.first_name, v.last_name) AS "vetName",
              EXISTS (SELECT 1 FROM appointment_queue q WHERE q.hospital_id = $1 AND (q.booking_id = b.id OR q.animal_id = b.animal_id)
                        AND app_date(q.checked_in_at) = b.scheduled_date) AS "checkedIn"
         FROM bookings b
         JOIN users v ON v.id = b.veterinarian_id
         LEFT JOIN users o ON o.id = b.pet_owner_id
         LEFT JOIN animals a ON a.id = b.animal_id
         LEFT JOIN animal_groups g ON g.id = b.group_id
        WHERE ${clinicBookingSql('$1')} AND b.status IN ('pending', 'confirmed') AND b.scheduled_date = ${TODAY} + $2::int
        ORDER BY b.time_slot_start, b.id LIMIT 200`, [hospitalId, day === 'tomorrow' ? 1 : 0]);
    return r.rows;
  }

  /** The person who booked says they are coming. Saying it twice is fine. */
  async iAmComing(bookingId: string, userId: string): Promise<{ attendanceConfirmedAt: string }> {
    if (!isId(bookingId)) throw new NotFoundError('Booking', bookingId, 'BK_NOT_FOUND');
    const done = await database.query(
      `UPDATE bookings SET attendance_confirmed_at = COALESCE(attendance_confirmed_at, NOW()), updated_at = NOW()
        WHERE id = $1 AND pet_owner_id = $2 AND status = 'confirmed' AND scheduled_date >= ${TODAY}
        RETURNING attendance_confirmed_at AS "attendanceConfirmedAt"`, [bookingId, userId]);
    if (done.rows[0]) return done.rows[0];
    const mine = await database.query(`SELECT 1 FROM bookings WHERE id = $1 AND pet_owner_id = $2`, [bookingId, userId]);
    if (!mine.rows.length) throw new NotFoundError('Booking', bookingId, 'BK_NOT_FOUND');
    throw new ConflictError('Only an appointment the doctor has confirmed, and that is still to come, can be answered. Nothing was changed. Open My Consultations to see where this one stands.', undefined, 'BK_COMING_NOT_NOW');
  }

  /** Animals this vet asked to see again and has not seen or booked since. One row per animal, the latest date asked for. */
  async rechecks(vetId: string, animalId?: string): Promise<any[]> {
    const r = await database.query(
      `WITH asked AS (
         SELECT DISTINCT ON (s.animal_id) s.animal_id, s.due, s.at FROM (
           SELECT animal_id, follow_up_date AS due, created_at AS at FROM consultations
            WHERE veterinarian_id = $1 AND status = 'completed' AND follow_up_date IS NOT NULL
           UNION ALL
           SELECT animal_id, follow_up_date, created_at FROM medical_records
            WHERE veterinarian_id = $1 AND status = 'active' AND follow_up_date IS NOT NULL
         ) s WHERE s.animal_id IS NOT NULL ORDER BY s.animal_id, s.at DESC
       )
       SELECT a.id AS "animalId", a.name, a.species, to_char(d.due, 'YYYY-MM-DD') AS due, d.due < ${TODAY} AS late,
              u.first_name AS "ownerFirstName",
              (SELECT MAX(n.created_at) FROM notifications n WHERE n.user_id = a.owner_id AND n.metadata->>'reminder' = 'recheck_nudge'
                  AND n.metadata->>'ref' = concat_ws(' ', $1::text, a.id::text)) AS "remindedAt"
         FROM asked d JOIN animals a ON a.id = d.animal_id JOIN users u ON u.id = a.owner_id
        WHERE d.due BETWEEN ${TODAY} - ${DAYS_BACK} AND ${TODAY} + ${DAYS_AHEAD}
          AND ($2::uuid IS NULL OR a.id = $2::uuid)
          AND COALESCE(a.status, 'active') NOT IN ('deceased', 'sold', 'transferred', 'lost') AND a.is_active IS NOT FALSE AND u.is_active = true
          AND NOT EXISTS (SELECT 1 FROM consultations c WHERE c.animal_id = a.id AND c.veterinarian_id = $1::uuid AND c.created_at > d.at AND c.status IN ('in_progress', 'completed'))
          AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.animal_id = a.id AND b.veterinarian_id = $1::uuid AND b.status IN ('pending', 'confirmed') AND b.scheduled_date >= ${TODAY})
        ORDER BY d.due, a.name LIMIT 200`.replace(/veterinarian_id = \$1(?!:)/g, 'veterinarian_id = $1::uuid'), [vetId, animalId || null]);
    return r.rows;
  }

  /** The vet reminds one family, at most once in three days. */
  async remindRecheck(vetId: string, animalId: string): Promise<void> {
    const row = isId(animalId) ? (await this.rechecks(vetId, animalId))[0] : null;
    if (!row) throw new CodedError(404, 'DESK_RECHECK_NONE', 'This animal is not on your recheck list. It may have been seen or booked already, so no reminder was sent.');
    if (row.remindedAt && Date.now() - new Date(row.remindedAt).getTime() < REMIND_EVERY_DAYS * 86400000) {
      throw new CodedError(409, 'DESK_RECHECK_REMINDED', 'This family was reminded in the last 3 days, so no second reminder was sent. Try again later.');
    }
    const who = await database.query(
      `SELECT a.owner_id AS owner, concat_ws(' ', v.first_name, v.last_name) AS vet, vet_practice_id(v.id, NULL) AS clinic FROM animals a JOIN users v ON v.id = $2 WHERE a.id = $1`, [animalId, vetId]);
    const [y, m, d] = String(row.due).split('-');
    const params = { name: row.name, vet: who.rows[0].vet, date: `${d}-${m}-${y}` };
    await NotificationService.createNotification(who.rows[0].owner, 'booking', `${row.name} is due for a recheck`,
      `Dr ${params.vet} asked to see ${row.name} again on ${params.date}. Please book an appointment.`, 'in_app',
      { type: 'recheck', reminder: 'recheck_nudge', ref: `${vetId} ${animalId}`, hospitalId: who.rows[0].clinic || undefined, email: true,
        i18n: { title: { code: 'NOTIF_RECHECK_NUDGE_TITLE', params }, body: { code: 'NOTIF_RECHECK_NUDGE_BODY', params } } });
  }
}

export default new ClinicDayService();
