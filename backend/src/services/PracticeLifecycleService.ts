import database from '../utils/database';
import logger from '../utils/logger';
import { CodedError } from '../utils/errors';
import { CLINIC_STANDALONE_SQL } from './ClinicRoleMatrix';

/**
 * A practice over its life (VPR-024, 116, 117, migration 135), for clinics outside any hospital network only.
 *  - A vet who works at more than one practice says where they are working; what they write is stamped with it (the one
 *    stamping rule, `set_record_practice()`, reads the choice right after an appointment booked at a clinic).
 *  - A vet who leaves a clinic hands their open work to the clinic: future appointments go to the owner, waiting queue
 *    entries go back to the queue; their name stays on everything they wrote; their own practice is not touched.
 *  - A clinic closes: nothing is deleted, the owner keeps reading and exporting it, the team's seats are paused, the public
 *    page goes away, families keep their animals and receipts. It can be opened again. It closes only with no appointment
 *    still booked, so no payment is ever refunded behind anyone's back.
 */
const isId = (v: unknown) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));
const OPEN_QUEUE = `('waiting','in_triage','in_examination','in_treatment','in_observation')`;

/** The practices a vet's records can be stamped with: the same rule as set_record_practice(). */
const ELIGIBLE = `
  SELECT h.id, h.name, h.city, (h.owner_id = u.id) AS own
    FROM vet_hospitals h JOIN users u ON u.id = $1
   WHERE h.is_active = true AND NOT (h.is_network_branch IS TRUE OR EXISTS (SELECT 1 FROM hospital_network_hospitals j WHERE j.hospital_id = h.id AND j.is_active = true))
     AND (h.owner_id = u.id
          OR (EXISTS (SELECT 1 FROM hospital_doctors d WHERE d.hospital_id = h.id AND d.doctor_id = u.id AND d.is_active = true)
              AND EXISTS (SELECT 1 FROM hospital_invites i WHERE i.hospital_id = h.id AND i.status = 'accepted' AND i.staff_position IN ('veterinarian', 'surgeon') AND lower(i.email) = lower(u.email))))
   ORDER BY (h.owner_id = u.id) DESC, h.name`;

class PracticeLifecycleService {
  async practices(vetId: string) {
    const [list, me] = await Promise.all([
      database.query(ELIGIBLE, [vetId]),
      database.query(`SELECT working_practice_id FROM users WHERE id = $1`, [vetId]),
    ]);
    const chosen = me.rows[0]?.working_practice_id || null;
    return { practices: list.rows, workingPracticeId: list.rows.some((p: any) => p.id === chosen) ? chosen : null };
  }

  async choose(vetId: string, hospitalId: string | null) {
    if (hospitalId !== null) {
      const ok = isId(hospitalId) && (await database.query(ELIGIBLE, [vetId])).rows.some((p: any) => p.id === hospitalId);
      if (!ok) throw new CodedError(403, 'DESK_PRACTICE_NOT_YOURS', 'You can only choose a clinic you own or joined as a vet. Accept the clinic\'s invitation first.');
    }
    await database.query(`UPDATE users SET working_practice_id = $2, updated_at = NOW() WHERE id = $1`, [vetId, hospitalId]);
    return this.practices(vetId);
  }

  /** VPR-116: the leaver's open work at a clinic outside a network goes to the clinic. Best effort for the notices. */
  async handOver(hospitalId: string, userId: string): Promise<number> {
    const h = (await database.query(
      `SELECT h.id, h.name, h.owner_id, concat_ws(' ', o.first_name, o.last_name) AS owner_name FROM vet_hospitals h JOIN users o ON o.id = h.owner_id
        WHERE h.id = $1 AND h.owner_id <> $2 AND ${CLINIC_STANDALONE_SQL('h')} AND h.is_network_branch IS NOT TRUE
          AND NOT EXISTS (SELECT 1 FROM hospital_doctors d WHERE d.hospital_id = h.id AND d.doctor_id = $2 AND d.is_active = true)`, [hospitalId, userId])).rows[0];
    if (!h) return 0;
    const moved = await database.query(
      `UPDATE bookings b SET veterinarian_id = $3, updated_at = NOW()
         FROM users l
        WHERE l.id = $2 AND b.hospital_id = $1 AND b.veterinarian_id = $2 AND b.status IN ('pending', 'confirmed') AND b.scheduled_date >= app_today()
        RETURNING b.id, b.pet_owner_id, to_char(b.scheduled_date, 'DD-MM-YYYY') AS date, b.time_slot_start AS time,
                  (SELECT a.name FROM animals a WHERE a.id = b.animal_id) AS animal, concat_ws(' ', l.first_name, l.last_name) AS leaver`,
      [hospitalId, userId, h.owner_id]);
    await database.query(
      `UPDATE appointment_queue SET assigned_vet_id = NULL, updated_at = NOW() WHERE hospital_id = $1 AND assigned_vet_id = $2 AND status IN ${OPEN_QUEUE}`,
      [hospitalId, userId]).catch((err: any) => logger.warn('Queue hand-over failed', { hospitalId, error: err?.message }));
    if (!moved.rows.length) return 0;
    const NotificationService = (await import('./NotificationService')).default;
    for (const b of moved.rows) {
      const params = { name: b.animal || '', date: b.date, time: b.time || '', vet: h.owner_name, clinic: h.name };
      await NotificationService.createNotification(b.pet_owner_id, 'booking', 'Your appointment is with another vet',
        `${b.animal ? `${b.animal}: ` : ''}your appointment at ${h.name} on ${b.date} ${b.time || ''} is now with Dr ${h.owner_name}, because the vet you booked left the clinic. Open My Consultations to keep, move or cancel it.`,
        'in_app', { bookingId: b.id, hospitalId, email: true, i18n: { title: { code: 'NOTIF_BOOKING_HANDED_OVER_TITLE', params }, body: { code: 'NOTIF_BOOKING_HANDED_OVER_BODY', params } } })
        .catch((err: any) => logger.warn('Could not tell a family about the hand-over', { error: err?.message }));
    }
    const params = { name: moved.rows[0].leaver, count: String(moved.rows.length) };
    await NotificationService.createNotification(h.owner_id, 'system', 'Appointments moved to you',
      `${params.name} left the clinic. Their ${params.count} upcoming appointments are now yours; the families were told. Open the desk to give them to another vet.`,
      'in_app', { hospitalId, email: true, i18n: { title: { code: 'NOTIF_CLINIC_HANDOVER_TITLE', params }, body: { code: 'NOTIF_CLINIC_HANDOVER_BODY', params } } })
      .catch((err: any) => logger.warn('Could not tell the owner about the hand-over', { error: err?.message }));
    return moved.rows.length;
  }

  private async ownClinic(hospitalId: string, ownerId: string) {
    const h = isId(hospitalId) ? (await database.query(
      `SELECT h.id, h.name, h.closed_at FROM vet_hospitals h WHERE h.id = $1 AND h.owner_id = $2 AND ${CLINIC_STANDALONE_SQL('h')} AND h.is_network_branch IS NOT TRUE`,
      [hospitalId, ownerId])).rows[0] : null;
    if (!h) throw new CodedError(403, 'DESK_OWNER_ONLY', "Only the clinic's owner can do this. Ask the owner.");
    return h;
  }

  /** VPR-117: close the clinic. Refused while appointments are still booked, so nothing paid is left hanging. */
  async close(hospitalId: string, ownerId: string, reason: string) {
    const h = await this.ownClinic(hospitalId, ownerId);
    if (h.closed_at) throw new CodedError(409, 'DESK_ALREADY_CLOSED', 'This clinic is already closed.');
    const why = String(reason || '').trim();
    if (why.length < 5) throw new CodedError(400, 'DESK_CLOSE_REASON', 'Write a short reason (at least 5 letters). It stays with the clinic\'s record.');
    const booked = (await database.query(
      `SELECT COUNT(*)::int AS n, to_char(MIN(scheduled_date), 'DD-MM-YYYY') AS first FROM bookings
        WHERE hospital_id = $1 AND status IN ('pending', 'confirmed') AND scheduled_date >= app_today()`, [hospitalId])).rows[0];
    if (booked.n > 0) {
      throw new CodedError(409, 'DESK_CLOSE_HAS_BOOKINGS', `${booked.n} appointments are still booked, the first on ${booked.first}. Move or cancel them first (Desk, Appointments), then close the clinic.`, { count: String(booked.n), date: booked.first });
    }
    const team = await database.transaction(async (c: any) => {
      await c.query(`UPDATE vet_hospitals SET is_active = false, closed_at = NOW(), closed_reason = $2, closed_by = $3, updated_at = NOW() WHERE id = $1`, [hospitalId, why.slice(0, 500), ownerId]);
      const s = await c.query(`UPDATE staff_positions SET is_active = false, paused_by_close = true, updated_at = NOW() WHERE hospital_id = $1 AND user_id <> $2 AND is_active = true RETURNING user_id`, [hospitalId, ownerId]);
      const d = await c.query(`UPDATE hospital_doctors SET is_active = false, paused_by_close = true, updated_at = NOW() WHERE hospital_id = $1 AND doctor_id <> $2 AND is_active = true RETURNING doctor_id AS user_id`, [hospitalId, ownerId]);
      await c.query(`INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, 'clinic_closed', 'vet_hospitals', 'hospital', $2, $3)`,
        [ownerId, hospitalId, JSON.stringify({ reason: why })]);
      return [...new Set<string>([...s.rows, ...d.rows].map((r: any) => r.user_id))];
    });
    await this.tellTeam(team, h.name, hospitalId, 'closed');
    return { closed: true };
  }

  async reopen(hospitalId: string, ownerId: string) {
    const h = await this.ownClinic(hospitalId, ownerId);
    if (!h.closed_at) throw new CodedError(409, 'DESK_NOT_CLOSED', 'This clinic is open.');
    const team = await database.transaction(async (c: any) => {
      await c.query(`UPDATE vet_hospitals SET is_active = true, closed_at = NULL, closed_reason = NULL, closed_by = NULL, updated_at = NOW() WHERE id = $1`, [hospitalId]);
      const s = await c.query(`UPDATE staff_positions SET is_active = true, paused_by_close = false, updated_at = NOW() WHERE hospital_id = $1 AND paused_by_close = true RETURNING user_id`, [hospitalId]);
      const d = await c.query(`UPDATE hospital_doctors SET is_active = true, paused_by_close = false, updated_at = NOW() WHERE hospital_id = $1 AND paused_by_close = true RETURNING doctor_id AS user_id`, [hospitalId]);
      await c.query(`INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, 'clinic_reopened', 'vet_hospitals', 'hospital', $2, '{}')`, [ownerId, hospitalId]);
      return [...new Set<string>([...s.rows, ...d.rows].map((r: any) => r.user_id))];
    });
    await this.tellTeam(team, h.name, hospitalId, 'open');
    return { closed: false };
  }

  private async tellTeam(team: string[], clinic: string, hospitalId: string, state: 'closed' | 'open') {
    if (!team.length) return;
    const NotificationService = (await import('./NotificationService')).default;
    const ClinicTeamService = (await import('./ClinicTeamService')).default;
    for (const userId of team) {
      try {
        await ClinicTeamService.syncRole(userId);
        const params = { clinic };
        await NotificationService.createNotification(userId, 'system', state === 'closed' ? 'The clinic closed' : 'The clinic is open again',
          state === 'closed' ? `${clinic} was closed by its owner, so your access to it is paused. Your own account and records are unchanged.`
                             : `${clinic} is open again, and your place on its team is back.`,
          'in_app', { hospitalId, email: true, i18n: {
            title: { code: state === 'closed' ? 'NOTIF_CLINIC_CLOSED_TITLE' : 'NOTIF_CLINIC_REOPENED_TITLE', params },
            body: { code: state === 'closed' ? 'NOTIF_CLINIC_CLOSED_BODY' : 'NOTIF_CLINIC_REOPENED_BODY', params } } });
      } catch (err: any) {
        logger.warn('Could not tell a team member about the clinic', { userId, error: err?.message });
      }
    }
  }
}

export default new PracticeLifecycleService();
