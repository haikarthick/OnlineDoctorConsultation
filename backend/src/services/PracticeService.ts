/**
 * A vet's own practice (VPR-020; owner 2026-12-16: every vet has one). It is a `vet_hospitals` row the vet owns, so the
 * clinic screens, the desk and the access rules apply to it as they are. Behind the `practice.enabled` setting.
 *
 * Vets who work inside a hospital network are left alone: network behaviour does not change (VPR-170).
 */
import { v4 as uuidv4 } from 'uuid';
import database from '../utils/database';
import logger from '../utils/logger';

class PracticeService {
  async enabled(): Promise<boolean> {
    const r = await database.query(`SELECT value FROM system_settings WHERE key = 'practice.enabled'`);
    return String(r.rows[0]?.value ?? '').toLowerCase() === 'true';
  }

  /** The vet's own practice, made if they have none. Null while the switch is off, or for a network or non-vet account. */
  async ensureOwn(vetId: string): Promise<{ id: string } | null> {
    if (!(await this.enabled())) return null;
    const who = await database.query(
      `SELECT u.first_name AS "firstName", u.last_name AS "lastName", u.phone, p.clinic_name AS "clinicName", p.clinic_address AS "clinicAddress",
              EXISTS (SELECT 1 FROM hospital_network_members m WHERE m.user_id = u.id AND m.is_active = true) AS networked
         FROM users u LEFT JOIN vet_profiles p ON p.user_id = u.id
        WHERE u.id = $1 AND u.role = 'veterinarian' AND u.is_active = true`, [vetId]);
    const vet = who.rows[0];
    if (!vet || vet.networked) return null;

    // A clinic the vet already made is their practice; no second one is added beside it.
    const own = await this.find(vetId);
    if (own) return own;

    const name = vet.clinicName?.trim() || `Dr ${[vet.firstName, vet.lastName].filter(Boolean).join(' ')}`;
    // The unique index on (owner, own practice) makes two first visits at once still give one practice.
    await database.query(
      `INSERT INTO vet_hospitals (id, name, hospital_type, address, phone, owner_id, metadata)
       VALUES ($1, $2, 'solo_clinic', $3, $4, $5, '{"ownPractice": "true"}'::jsonb)
       ON CONFLICT DO NOTHING`,
      [uuidv4(), name, vet.clinicAddress || null, vet.phone || null, vetId]);
    const made = await this.find(vetId);
    if (made) {
      await database.query(
        `INSERT INTO hospital_doctors (id, hospital_id, doctor_id, hospital_role, is_primary_hospital)
         VALUES ($1, $2, $3, 'owner', true) ON CONFLICT (hospital_id, doctor_id) DO NOTHING`, [uuidv4(), made.id, vetId]);
      logger.info('Own practice ready', { vetId, hospitalId: made.id });
    }
    return made;
  }

  private async find(vetId: string): Promise<{ id: string } | null> {
    const r = await database.query(
      `SELECT id FROM vet_hospitals h WHERE h.owner_id = $1 AND h.is_active = true AND h.branch_network_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM hospital_network_hospitals j WHERE j.hospital_id = h.id AND j.is_active = true)
        ORDER BY h.created_at LIMIT 1`, [vetId]);
    return r.rows[0] ?? null;
  }
}

export default new PracticeService();
