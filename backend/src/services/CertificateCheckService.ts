/**
 * The public certificate check (GR-14, VPR-172; migration 136). Anyone holding a certificate - a buyer, a transporter, a
 * border post - confirms it is real with the number AND the check code printed on it. The answer is factual only: valid,
 * revoked or expired, the kind of certificate, its dates, the vet and their registration, the practice that issued it (from
 * the practice record), and the animal's species and ID. Never the owner, the findings, the diagnosis or any note.
 * A wrong number, a wrong code and a draft all get the same answer, so nobody learns which numbers exist.
 */
import database from '../utils/database';
import { CodedError } from '../utils/errors';
import { visibleUserSql } from './accountVisibility';

const NUMBER = /^[A-Za-z0-9][A-Za-z0-9\-/]{2,99}$/;
const CODE = /^[0-9A-Fa-f]{10}$/;

export const notFound = () => new CodedError(404, 'PUB_CERT_NOT_FOUND',
  'No certificate matches this number and check code. Check both against the paper, or ask the vet who signed it.');

export type CheckedState = 'valid' | 'revoked' | 'expired';

class CertificateCheckService {
  async check(number: string, code: string) {
    if (!NUMBER.test(String(number || '')) || !CODE.test(String(code || ''))) throw notFound();
    const r = await database.query(
      `SELECT c.certificate_type AS type, c.status, c.issued_at AS "issuedAt", c.valid_until::text AS "validUntil",
              (c.valid_until IS NOT NULL AND c.valid_until < app_today()) AS lapsed,
              CASE WHEN ${visibleUserSql('u')} THEN concat_ws(' ', u.first_name, u.last_name) ELSE NULL END AS "vetName",
              vp.license_number AS "registration", vp.license_council AS council,
              COALESCE(h.name, vet_clinic_name(c.veterinarian_id, vp.clinic_name)) AS practice, h.city AS "practiceCity",
              a.species, a.unique_id AS "animalId"
         FROM vet_certificates c
         JOIN users u ON u.id = c.veterinarian_id
         LEFT JOIN vet_profiles vp ON vp.user_id = c.veterinarian_id
         LEFT JOIN vet_hospitals h ON h.id = c.practice_id
         LEFT JOIN animals a ON a.id = c.animal_id
        WHERE c.certificate_number = $1 AND upper(c.verify_code) = upper($2) AND c.status <> 'draft'`,
      [number, code]);
    const row = r.rows[0];
    if (!row) throw notFound();
    const state: CheckedState = row.status === 'revoked' ? 'revoked' : (row.status === 'expired' || row.lapsed) ? 'expired' : 'valid';
    return {
      number, state, type: row.type, issuedAt: row.issuedAt, validUntil: row.validUntil,
      vet: { name: row.vetName, registration: row.registration || null, council: row.council || null },
      practice: { name: row.practice || null, city: row.practiceCity || null },
      animal: { species: row.species || null, id: row.animalId || null },
    };
  }
}

export default new CertificateCheckService();
