import database from '../utils/database';

/**
 * Clinic team access (VPR-210, owner decision 2026-12-18). A person on the team of a clinic that runs on its own - a
 * receptionist, nurse, technician - keeps the account and role they already have; the desk and ward screens come from
 * ONE extra role row, 'hospital_staff', that this class alone writes. It is added while the person has an active position
 * at such a clinic and taken away when the last one ends. Only a row it wrote itself is ever removed.
 */
const GRANT_NOTE = 'clinic staff';

class ClinicTeamService {
  async syncRole(userId: string): Promise<void> {
    const who = await database.query(`SELECT role FROM users WHERE id = $1`, [userId]);
    const primary = who.rows[0]?.role;
    if (!primary) return;
    const active = await database.query(
      `SELECT 1 FROM staff_positions sp JOIN vet_hospitals h ON h.id = sp.hospital_id
        WHERE sp.user_id = $1 AND sp.is_active = true AND h.is_active IS NOT FALSE
          AND h.branch_network_id IS NULL AND h.is_network_branch IS NOT TRUE
          AND NOT EXISTS (SELECT 1 FROM hospital_network_hospitals j WHERE j.hospital_id = h.id AND j.is_active = true)
          -- consent: the person accepted this clinic's invitation; a position an owner typed in by id never grants a role
          AND EXISTS (SELECT 1 FROM hospital_invites i JOIN users iu ON lower(iu.email) = lower(i.email)
                       WHERE iu.id = sp.user_id AND i.hospital_id = sp.hospital_id AND i.status = 'accepted'
                         AND i.staff_position NOT IN ('veterinarian', 'surgeon'))
        LIMIT 1`, [userId]);
    // these roles already open the desk screens, or must never gain a second identity this way
    const alreadyCovered = ['hospital_staff', 'veterinarian', 'admin', 'corporate_admin'].includes(primary);
    if (active.rows.length && !alreadyCovered) {
      await database.query(
        `INSERT INTO user_roles (user_id, role, is_primary, notes) VALUES ($1, 'hospital_staff', false, $2) ON CONFLICT (user_id, role) DO NOTHING`,
        [userId, GRANT_NOTE]);
    } else if (!active.rows.length) {
      await database.query(`DELETE FROM user_roles WHERE user_id = $1 AND role = 'hospital_staff' AND notes = $2`, [userId, GRANT_NOTE]);
    }
  }
}

export default new ClinicTeamService();
