/**
 * "Who can see my animal" (VPR-030): one answer for the person the animal belongs to, built from the same rules that
 * decide access (vetClientRule, the clinic visit window, networks, consents) - never a second copy of them. Records a
 * clinic wrote itself stay readable by that clinic; everything else here is access that ends or can be ended.
 */
import database from '../utils/database';
import AnimalAccessService from './AnimalAccessService';
import { ForbiddenError } from '../utils/errors';
import { liveBookingSql, grantingConsultationSql } from './vetClientRule';
import { clinicWalkInVisitSql } from './hospitalPatients';

const NAME = `concat_ws(' ', u.first_name, u.last_name)`;
const WROTE = ['consultations', 'prescriptions', 'medical_records', 'vaccination_records', 'lab_results', 'vet_certificates'];

type Viewer = { userId: string; role?: string; roles?: string[] };

class WhoCanSeeService {
  async list(user: Viewer, animalId: string) {
    if (!await AnimalAccessService.mayBookFor(user, animalId)) throw new ForbiddenError('Only the owner of this animal or their farm team can see who has access to it.', 'AN_ACCESS_LIST_OWNER_ONLY');
    const q = async (sql: string): Promise<any[]> => (await database.query(sql, [animalId])).rows;

    const vets = await q(`
      SELECT ${NAME} AS name FROM users u WHERE u.id IN (
        SELECT b.veterinarian_id FROM bookings b JOIN animals a ON a.id = $1
         WHERE (b.animal_id = a.id OR (a.group_id IS NOT NULL AND b.group_id = a.group_id)) AND ${liveBookingSql('b')}
        UNION
        SELECT c.veterinarian_id FROM consultations c JOIN animals a ON a.id = $1
         WHERE (c.animal_id = a.id OR (a.group_id IS NOT NULL AND c.group_id = a.group_id)) AND ${grantingConsultationSql('c')})
      ORDER BY 1`);

    // a clinic is listed while its visit window lets its own doctors open the animal
    const visiting = await q(`
      SELECT v.id, v.name FROM vet_hospitals v
       WHERE ${clinicWalkInVisitSql('v.owner_id', '$1').replace('hp.animal_id = $1', 'hp.animal_id = $1 AND hp.hospital_id = v.id')}
       ORDER BY v.name`);

    const wrote = await q(`
      SELECT h.id, h.name FROM vet_hospitals h WHERE h.id IN (
        ${WROTE.map(t => `SELECT practice_id FROM ${t} WHERE animal_id = $1`).join(' UNION ')})
      ORDER BY h.name`);

    const networks = await q(`
      SELECT DISTINCT n.name FROM animal_care_contexts c JOIN hospital_networks n ON n.id = c.network_id
       WHERE c.animal_id = $1 AND c.is_active = true AND c.enrollment_status = 'active' ORDER BY n.name`);

    const farm = await q(`SELECT e.name FROM animals a JOIN enterprises e ON e.id = a.enterprise_id WHERE a.id = $1`);

    const shared = await q(`
      SELECT COUNT(*)::int AS n FROM patient_data_consent p
       WHERE p.animal_id = $1 AND p.is_active = true AND p.allow_view = true AND p.valid_from <= NOW()
         AND (p.valid_until IS NULL OR p.valid_until > NOW())
         AND p.owner_id = (SELECT owner_id FROM animals WHERE id = p.animal_id)`);

    const owner = (await q(`SELECT owner_id FROM animals WHERE id = $1`))[0]?.owner_id === user.userId;
    return {
      vets: vets.map(v => v.name), clinics: visiting, records: wrote.map(w => w.name), networks: networks.map(n => n.name),
      farm: farm[0]?.name || null, consents: shared[0]?.n || 0, canStop: owner,
    };
  }

  /** The owner ends a clinic's visit window early. A later visit to that clinic's desk opens it again. */
  async stop(user: Viewer, animalId: string, hospitalId: string): Promise<void> {
    const done = await database.query(
      `UPDATE hospital_patients hp SET source = 'owner_stopped' FROM animals a
        WHERE a.id = hp.animal_id AND a.owner_id = $3 AND hp.animal_id = $1 AND hp.hospital_id = $2 AND hp.source = 'walk_in'
        RETURNING hp.hospital_id`, [animalId, hospitalId, user.userId]);
    if (!done.rows.length) throw new ForbiddenError('There is no clinic visit of yours to stop here. It may already be closed.', 'DESK_NO_VISIT');
    await database.query(
      `INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, 'clinic_access_stopped', 'desk', 'vet_hospital', $2, $3)`,
      [user.userId, hospitalId, JSON.stringify({ animalId })]);
  }
}

export default new WhoCanSeeService();
