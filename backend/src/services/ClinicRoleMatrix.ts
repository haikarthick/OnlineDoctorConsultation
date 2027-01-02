/**
 * Who does what at a clinic outside a hospital network (VPR-035, VPR-162): ONE place, like FarmAccessService for farms. Every
 * gate that asks "is this person on the clinic's team / one of its doctors / its nurse" builds its SQL from these, so the
 * answer cannot drift between the desk, the queue and the ward. Positions come from staff_positions (owner decision
 * 2026-12-18, option A); a doctor is the owner or a working member of hospital_doctors. `h` is the vet_hospitals alias,
 * `u` the SQL holding the person's id.
 *
 * | Position                      | Desk, queue, check-in | Read clinical notes            | Write clinical notes |
 * |-------------------------------|-----------------------|--------------------------------|----------------------|
 * | owner-vet, doctor, staff vet  | yes                   | yes                            | yes                  |
 * | nurse                         | yes                   | yes (triage, ward)             | triage, vitals, ward |
 * | receptionist and other staff  | yes                   | only if the owner-vet allows   | no                   |
 */
export const CLINIC_DOCTOR_SQL = (h: string, u: string) =>
  `(${h}.owner_id = ${u} OR EXISTS (SELECT 1 FROM hospital_doctors d WHERE d.hospital_id = ${h}.id AND d.doctor_id = ${u}
      AND d.is_active = true AND (d.ends_at IS NULL OR d.ends_at > NOW())))`;

export const CLINIC_POSITION_SQL = (h: string, u: string, positions?: string[]) =>
  `EXISTS (SELECT 1 FROM staff_positions s WHERE s.hospital_id = ${h}.id AND s.user_id = ${u} AND s.is_active = true${
    positions ? ` AND s.position IN (${positions.map((p) => `'${p.replace(/[^a-z_]/g, '')}'`).join(', ')})` : ''})`;

/** A staff position that is a vet's position, held by someone whose account is a vet's. */
export const CLINIC_STAFF_VET_SQL = (h: string, u: string) =>
  `EXISTS (SELECT 1 FROM staff_positions s JOIN users su ON su.id = s.user_id WHERE s.hospital_id = ${h}.id AND s.user_id = ${u}
      AND s.is_active = true AND s.position IN ('veterinarian', 'surgeon') AND su.role = 'veterinarian')`;

export const CLINIC_TEAM_SQL = (h: string, u: string) => `(${CLINIC_DOCTOR_SQL(h, u)} OR ${CLINIC_POSITION_SQL(h, u)})`;

/** The clinic is not attached to a hospital network (the clinical rule below applies only there; networks keep their own). */
export const CLINIC_STANDALONE_SQL = (h: string) =>
  `(${h}.branch_network_id IS NULL AND NOT EXISTS (SELECT 1 FROM hospital_network_hospitals j WHERE j.hospital_id = ${h}.id AND j.is_active = true))`;
