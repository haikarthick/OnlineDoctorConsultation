import database from '../utils/database';
import { CodedError } from '../utils/errors';
import logger from '../utils/logger';
import NotificationService from './NotificationService';
import SmsService from './SmsService';
import { getFrontendUrl } from '../config';
import { liveBookingSql, grantingConsultationSql, VET_ACCESS_DAYS } from './vetClientRule';
import { visibleUserSql } from './accountVisibility';

/**
 * WHO IS A HOSPITAL'S PATIENT - one rule for the desk search, check-in, cases, admissions and desk referrals.
 *
 * A hospital works only on animals it already has a real link to. Knowing an animal's id is not a link. The links are:
 *   1. the hospital registered the animal itself (walk-in)           - hospital_patients
 *   2. a live appointment with one of the hospital's doctors         - bookings / consultations
 *   3. the owner accepted the hospital's network enrolment           - animal_care_contexts
 *   4. the owner gave the hospital (or its network) view consent     - patient_data_consent
 * `hospital` and `animal` are SQL expressions (a parameter such as $1, or a column) - never user input.
 */
export const hospitalNetworkSql = (hospital: string): string =>
  `(SELECT COALESCE(hh.branch_network_id, (SELECT j.network_id FROM hospital_network_hospitals j WHERE j.hospital_id = hh.id AND j.is_active = true LIMIT 1))
      FROM vet_hospitals hh WHERE hh.id = ${hospital})`;

export const hospitalPatientSql = (hospital: string, animal: string, ignoreWalkIn = false): string => `(
  EXISTS (SELECT 1 FROM hospital_patients hp WHERE hp.hospital_id = ${hospital} AND hp.animal_id = ${animal} AND hp.source NOT IN (${ignoreWalkIn ? "'walk_in', " : ''}'former_owner', 'owner_refused', 'owner_stopped'))
  OR EXISTS (SELECT 1 FROM bookings hb WHERE hb.animal_id = ${animal} AND ${liveBookingSql('hb')}
       AND (hb.hospital_id = ${hospital} OR hb.veterinarian_id IN (SELECT hd.doctor_id FROM hospital_doctors hd WHERE hd.hospital_id = ${hospital} AND hd.is_active = true)))
  OR EXISTS (SELECT 1 FROM consultations hc WHERE hc.animal_id = ${animal} AND ${grantingConsultationSql('hc')}
       AND hc.veterinarian_id IN (SELECT hd.doctor_id FROM hospital_doctors hd WHERE hd.hospital_id = ${hospital} AND hd.is_active = true))
  OR EXISTS (SELECT 1 FROM animal_care_contexts acc WHERE acc.animal_id = ${animal} AND acc.is_active = true AND acc.enrollment_status = 'active'
       AND (acc.hospital_id = ${hospital} OR acc.network_id = ${hospitalNetworkSql(hospital)}))
  OR EXISTS (SELECT 1 FROM patient_data_consent pc WHERE pc.animal_id = ${animal} AND pc.is_active = true AND pc.revoked_at IS NULL
       AND pc.allow_view = true AND (pc.valid_until IS NULL OR pc.valid_until > NOW())
       AND pc.owner_id = (SELECT po.owner_id FROM animals po WHERE po.id = pc.animal_id)
       AND (pc.granted_to_hospital_id = ${hospital} OR pc.granted_to_network_id = ${hospitalNetworkSql(hospital)}))
)`;

/**
 * A STANDALONE clinic's own walk-in patient, during a visit and for VET_ACCESS_DAYS after (owner decision 2026-12-16, the
 * two-layer rule): its doctors (and its owner vet) may then open the animal. Only an animal this clinic registered itself
 * counts, and a visit is the registration, a check-in or an admission. Hospitals inside a network keep their own rules.
 * `vet` and `animal` are SQL expressions - never user input.
 */
export const clinicWalkInVisitSql = (vet: string, animal: string): string => `EXISTS (
  SELECT 1 FROM hospital_patients hp JOIN vet_hospitals h ON h.id = hp.hospital_id
   WHERE hp.animal_id = ${animal} AND hp.source = 'walk_in' AND h.is_active IS NOT FALSE
     AND NOT EXISTS (SELECT 1 FROM animal_care_contexts pc WHERE pc.animal_id = hp.animal_id AND pc.is_active = true
                       AND pc.visibility = 'private' AND pc.enrollment_status = 'active')
     AND h.branch_network_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM hospital_network_hospitals j WHERE j.hospital_id = h.id AND j.is_active = true)
     AND (h.owner_id = ${vet} OR EXISTS (SELECT 1 FROM hospital_doctors d WHERE d.hospital_id = h.id AND d.doctor_id = ${vet} AND d.is_active = true AND (d.ends_at IS NULL OR d.ends_at > NOW())))
     AND (hp.created_at >= NOW() - INTERVAL '${VET_ACCESS_DAYS} days'
       OR EXISTS (SELECT 1 FROM appointment_queue q WHERE q.hospital_id = h.id AND q.animal_id = hp.animal_id AND q.status <> 'no_show'
                    AND q.checked_in_at >= NOW() - INTERVAL '${VET_ACCESS_DAYS} days')
       OR EXISTS (SELECT 1 FROM inpatient_admissions i WHERE i.hospital_id = h.id AND i.animal_id = hp.animal_id
                    AND (CASE WHEN i.status IN ('discharged', 'transferred', 'deceased') THEN i.discharged_at
                              ELSE COALESCE(i.updated_at, i.admitted_at) END) >= NOW() - INTERVAL '${VET_ACCESS_DAYS} days')))`;

export const NOT_PATIENT_MESSAGE =
  "This animal is not a patient of this hospital, so nothing was saved. Register the animal as a walk-in first, or ask the owner to book an appointment or share the animal's records with the hospital.";
export const NOT_YOUR_HOSPITAL_RECORD_MESSAGE =
  'That booking, visit or case does not belong to this hospital, so nothing was saved. Choose one from this hospital\'s own list.';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

/** Remember that this hospital registered this animal itself (a walk-in), so it stays the hospital's patient. */
export async function recordHospitalPatient(hospitalId: string, animalId: string, userId: string | null, source = 'walk_in'): Promise<void> {
  await database.query(
    `INSERT INTO hospital_patients (hospital_id, animal_id, source, added_by) VALUES ($1, $2, $3, $4)
     ON CONFLICT (hospital_id, animal_id) DO UPDATE SET source = EXCLUDED.source, created_at = NOW(), added_by = EXCLUDED.added_by
       WHERE hospital_patients.source = 'owner_stopped'`, // the family came back: what they stopped starts again
    [hospitalId, animalId, source, userId]
  );
}

/** The owner said "not me" to this clinic, or to another clinic of the same vet: the desk cannot check it in again. */
export async function refusedThisClinic(hospitalId: string, animalId: string): Promise<boolean> {
  const r = await database.query(
    `SELECT 1 FROM hospital_patients hp JOIN vet_hospitals h ON h.id = hp.hospital_id
      WHERE hp.animal_id = $2 AND hp.source = 'owner_refused' AND h.owner_id = (SELECT owner_id FROM vet_hospitals WHERE id = $1)`,
    [hospitalId, animalId]);
  return !!r?.rows?.length;
}

/** A visit at the desk (again): the clinic's window to the records starts from today. */
export async function recordClinicVisit(hospitalId: string, animalId: string, userId: string | null): Promise<void> {
  await database.query(
    `INSERT INTO hospital_patients (hospital_id, animal_id, source, added_by) VALUES ($1, $2, 'walk_in', $3)
     ON CONFLICT (hospital_id, animal_id) DO UPDATE SET source = 'walk_in', created_at = NOW(), added_by = EXCLUDED.added_by
       WHERE hospital_patients.source <> 'owner_refused'`, // the owner's "not me" is never undone from the desk
    [hospitalId, animalId, userId]
  );
}

export interface DeskSubject {
  animalId?: string | null; ownerId?: string | null; bookingId?: string | null; queueEntryId?: string | null; caseId?: string | null;
  /** Opening something new (check-in, case, admission, referral): refused when the owner's account is closed or paused (VPR-233).
   *  Papers and receipts for a visit already open are not new and stay possible; the hospital's past records always stay. */
  newVisit?: boolean;
}

/**
 * Everything a desk action names must belong with THIS hospital. Returns the owner the server decided on: the animal's
 * own owner (a different owner id in the request is ignored, not trusted).
 */
export async function assertHospitalSubject(hospitalId: string, s: DeskSubject): Promise<{ ownerId: string | null }> {
  const refuse = (code: string, message: string): never => { throw new CodedError(403, code, message); };
  for (const v of [s.animalId, s.ownerId, s.bookingId, s.queueEntryId, s.caseId]) {
    if (v !== undefined && v !== null && v !== '' && !isUuid(v)) refuse('HOSP_NOT_PATIENT', NOT_PATIENT_MESSAGE);
  }
  let ownerId: string | null = s.ownerId || null;
  if (s.animalId) {
    const a = await database.query(
      `SELECT a.owner_id FROM animals a WHERE a.id = $2 AND ${hospitalPatientSql('$1', 'a.id')}`, [hospitalId, s.animalId]
    );
    if (!a.rows[0]) refuse('HOSP_NOT_PATIENT', NOT_PATIENT_MESSAGE);
    ownerId = a.rows[0].owner_id;
  } else if (ownerId) {
    // An owner with no animal named: only someone who already owns one of this hospital's patients.
    const o = await database.query(
      `SELECT 1 FROM animals a WHERE a.owner_id = $2 AND ${hospitalPatientSql('$1', 'a.id')} LIMIT 1`, [hospitalId, ownerId]
    );
    if (!o.rows[0]) refuse('HOSP_NOT_PATIENT', NOT_PATIENT_MESSAGE);
  }
  if (s.bookingId) {
    const b = await database.query(
      `SELECT 1 FROM bookings b WHERE b.id = $2 AND (b.hospital_id = $1
          OR b.veterinarian_id IN (SELECT hd.doctor_id FROM hospital_doctors hd WHERE hd.hospital_id = $1 AND hd.is_active = true))`,
      [hospitalId, s.bookingId]
    );
    if (!b.rows[0]) refuse('HOSP_RECORD_NOT_HERS', NOT_YOUR_HOSPITAL_RECORD_MESSAGE);
  }
  for (const [table, id] of [['appointment_queue', s.queueEntryId], ['workflow_cases', s.caseId]] as const) {
    if (!id) continue;
    const r = await database.query(`SELECT 1 FROM ${table} WHERE id = $2 AND hospital_id = $1`, [hospitalId, id]);
    if (!r.rows[0]) refuse('HOSP_RECORD_NOT_HERS', NOT_YOUR_HOSPITAL_RECORD_MESSAGE);
  }
  if (s.newVisit && ownerId) {
    const open = await database.query(`SELECT 1 FROM users u WHERE u.id = $1 AND ${visibleUserSql('u')}`, [ownerId]);
    if (!open.rows[0]) refuse('HOSP_OWNER_CLOSED', "This owner's account is closed or paused, so no new visit, case, admission or referral can be started for their animal. The hospital's earlier records stay. Ask the owner to contact support.");
  }
  return { ownerId };
}

/** The hospitals this person works for (owner, active doctor, staff, or member of its network). Used when no hospital is chosen. */
export async function hospitalIdsOfPerson(userId: string): Promise<string[]> {
  const r = await database.query(
    `SELECT h.id FROM vet_hospitals h WHERE h.is_active IS NOT FALSE AND (h.owner_id = $1
        OR EXISTS (SELECT 1 FROM hospital_doctors d WHERE d.hospital_id = h.id AND d.doctor_id = $1 AND d.is_active = true)
        OR EXISTS (SELECT 1 FROM staff_positions s WHERE s.hospital_id = h.id AND s.user_id = $1 AND s.is_active = true))`,
    [userId]
  );
  return r.rows.map((x: any) => x.id);
}

/**
 * The animal changed owner: a clinic's own registration belonged to the previous family, so it stops counting (the row is
 * kept, nothing is deleted).
 */
export const endClinicRegistrationsSql = `UPDATE hospital_patients SET source = 'former_owner' WHERE animal_id = $1`;

/**
 * Tell the owner afterwards that a standalone clinic checked their animal in (owner decision 2026-12-16: no code at the desk,
 * a notice afterwards). Placeholder walk-in accounts cannot sign in, so they get none. Never blocks the visit.
 */
export async function notifyOwnerOfClinicVisit(hospitalId: string, animalId: string): Promise<void> {
  try {
    const r = await database.query(
      `SELECT a.owner_id, a.name, h.name AS clinic, u.phone
         FROM animals a
         JOIN users u ON u.id = a.owner_id
         JOIN vet_hospitals h ON h.id = $1
        WHERE a.id = $2 AND u.desk_unclaimed = false AND h.branch_network_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM hospital_network_hospitals j WHERE j.hospital_id = h.id AND j.is_active = true)`,
      [hospitalId, animalId]
    );
    const row = r.rows[0];
    if (!row) return;
    const params = { name: row.name, clinic: row.clinic };
    await NotificationService.createNotification(row.owner_id, 'system', `Check-in at ${row.clinic}`,
      `${row.name} was checked in at ${row.clinic}. Its doctors can see ${row.name}'s records during this visit and for ${VET_ACCESS_DAYS} days after. If you did not visit them, contact support.`,
      'in_app', { type: 'clinic_visit', animalId, hospitalId,
        i18n: { title: { code: 'NOTIF_CLINIC_VISIT_TITLE', params }, body: { code: 'NOTIF_CLINIC_VISIT_BODY', params: { ...params, days: VET_ACCESS_DAYS } } } });
    // VPR-043: the family number is told by SMS as well ("Not you?"), when the admin has SMS on; off, nothing is sent and the log says why
    if (row.phone) await SmsService.send({ to: row.phone, template: 'clinic_check_in', vars: { name: row.name, clinic: row.clinic, link: `${getFrontendUrl()}/animals` } });
  } catch (err: any) {
    logger.warn('Could not tell the owner about a clinic check-in', { hospitalId, animalId, error: err.message });
  }
}
