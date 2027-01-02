/**
 * Layer 1 of the two-layer rule (VPR-026; owner 2026-12-16): a practice's team reads the records THAT PRACTICE wrote,
 * with no time limit. Nothing else comes through here: every query filters on `practice_id`, which the database set
 * from the record's author (migration 103). No owner details: the animal may have changed hands since.
 */
import database from '../utils/database';
import { NotFoundError } from '../utils/errors';

const PAGE = 20;

// `reader` is the parameter holding who is reading: a confidential record stays with the people on it. Deleted (archived)
// records, draft certificates, consultations that never happened and anything belonging to a network are never listed.
const records = (reader: string) => `
  SELECT 'consultation' AS kind, c.id, c.animal_id, c.practice_id, c.created_at AS at, c.veterinarian_id AS by,
         c.diagnosis AS title, concat_ws(E'\\n', c.symptom_description, c.prescription, c.notes) AS detail, false AS mistaken
    FROM consultations c WHERE c.network_id IS NULL AND c.status IN ('in_progress', 'completed')
  UNION ALL
  SELECT 'prescription', p.id, p.animal_id, p.practice_id, p.created_at, p.veterinarian_id, p.diagnosis,
         concat_ws(E'\\n', (SELECT string_agg(concat_ws(' ', m->>'name', m->>'dosage', m->>'frequency', m->>'duration'), E'\\n')
                             FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p.medications::jsonb) = 'array' THEN p.medications::jsonb ELSE '[]'::jsonb END) m),
                   p.instructions), p.is_active IS FALSE
    FROM prescriptions p WHERE p.network_id IS NULL
  UNION ALL
  SELECT 'record', r.id, r.animal_id, r.practice_id, COALESCE(r.event_date::timestamp, r.created_at), COALESCE(r.veterinarian_id, r.created_by), r.title,
         concat_ws(E'\\n', r.content, (SELECT string_agg('+ ' || concat_ws(': ', a.author_name, a.note), E'\\n' ORDER BY a.created_at)
                                        FROM medical_record_addenda a WHERE a.record_id = r.id)), false
    FROM medical_records r
   WHERE r.network_id IS NULL AND r.status <> 'archived'
     AND (r.is_confidential IS NOT TRUE OR ${reader}::uuid IN (r.veterinarian_id, r.created_by))
  UNION ALL
  SELECT 'vaccination', v.id, v.animal_id, v.practice_id, v.date_administered::timestamp, v.administered_by, v.vaccine_name,
         concat_ws(E'\\n', v.dosage, v.batch_number), v.entered_by_mistake_at IS NOT NULL
    FROM vaccination_records v WHERE v.network_id IS NULL
  UNION ALL
  SELECT 'lab', l.id, l.animal_id, l.practice_id, COALESCE(l.test_date::timestamp, l.created_at), l.ordered_by, l.test_name,
         concat_ws(E'\\n', concat_ws(' ', l.result_value, l.unit), l.interpretation), false
    FROM lab_results l WHERE l.network_id IS NULL
  UNION ALL
  SELECT 'certificate', t.id, t.animal_id, t.practice_id, t.created_at, t.veterinarian_id, t.certificate_number,
         concat_ws(E'\\n', t.diagnosis, t.treatment_summary, t.recommendations), t.status = 'revoked'
    FROM vet_certificates t WHERE t.status <> 'draft'`;

class PracticeRecordsService {
  async patients(practiceId: string, search: string, page: number, readerId: string, quietMonths = 0) {
    // quietMonths: only animals the clinic has written nothing for in that time, the longest away first (VPR-100)
    const quiet = [3, 6, 12, 24].includes(quietMonths) ? quietMonths : 0;
    const term = search.trim();
    const r = await database.query(
      `WITH written AS (SELECT animal_id, MAX(at) AS "lastAt" FROM (${records('$4')}) x WHERE practice_id = $1 AND animal_id IS NOT NULL GROUP BY animal_id)
       SELECT a.id, a.name, a.species, a.unique_id AS "uniqueId", a.ear_tag_id AS "earTagId", w."lastAt", COUNT(*) OVER()::int AS total
         FROM written w JOIN animals a ON a.id = w.animal_id
        WHERE ($2::text = '' OR a.name ILIKE '%' || $2 || '%' OR a.unique_id ILIKE '%' || $2 || '%' OR a.ear_tag_id ILIKE '%' || $2 || '%' OR (length(regexp_replace($2, '[\\s-]', '', 'g')) >= 4 AND regexp_replace(COALESCE(a.ear_tag_id, '') || ' ' || COALESCE(a.microchip_id, ''), '[\\s-]', '', 'g') LIKE '%' || regexp_replace($2, '[\\s-]', '', 'g') || '%'))
          ${quiet ? `AND w."lastAt" < NOW() - INTERVAL '${quiet} months' AND a.status = 'active'` : ''}
        ORDER BY w."lastAt" ${quiet ? 'ASC' : 'DESC'} LIMIT ${PAGE} OFFSET $3`,
      [practiceId, term, Math.max(0, page - 1) * PAGE, readerId]);
    return { items: r.rows.map(({ total, ...p }: any) => p), total: r.rows[0]?.total ?? 0, pageSize: PAGE };
  }

  /**
   * Every animal this clinic has written for, as rows for a file the clinic keeps (VPR-108): name, species, ids, owner's
   * name, first and last entry, how many entries. No phone numbers or emails: a list of contacts is not a clinical record.
   * The download is written down like a look at a record.
   */
  async exportPatients(practiceId: string, readerId: string) {
    const r = await database.query(
      `WITH written AS (SELECT animal_id, MIN(at) AS "firstAt", MAX(at) AS "lastAt", COUNT(*)::int AS entries FROM (${records('$2')}) x WHERE practice_id = $1 AND animal_id IS NOT NULL GROUP BY animal_id)
       SELECT a.name, a.species, a.unique_id AS "uniqueId", a.ear_tag_id AS "earTagId", a.microchip_id AS "microchipId",
              concat_ws(' ', o.first_name, o.last_name) AS "ownerName", app_date(w."firstAt")::text AS "firstAt", app_date(w."lastAt")::text AS "lastAt", w.entries
         FROM written w JOIN animals a ON a.id = w.animal_id LEFT JOIN users o ON o.id = a.owner_id
        ORDER BY w."lastAt" DESC LIMIT 5000`,
      [practiceId, readerId]);
    await database.query(
      `INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, 'past_patients_export', 'desk', 'vet_hospital', $2, $3)`,
      [readerId, practiceId, JSON.stringify({ rows: r.rows.length })]);
    return r.rows;
  }

  async records(practiceId: string, animalId: string, readerId: string) {
    const r = await database.query(
      `SELECT x.kind, x.id, x.at, x.title, x.detail, x.mistaken, concat_ws(' ', u.first_name, u.last_name) AS "writtenBy"
         FROM (${records('$3')}) x LEFT JOIN users u ON u.id = x.by
        WHERE x.practice_id = $1 AND x.animal_id = $2 ORDER BY x.at DESC LIMIT 500`,
      [practiceId, animalId, readerId]);
    // Who read which animal's records is written down, like every other look at a record outside a visit (VPR-031).
    await database.query(
      `INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, 'past_patient_read', 'desk', 'vet_hospital', $2, $3)`,
      [readerId, practiceId, JSON.stringify({ animalId })]);
    if (!r.rows.length) {
      throw new NotFoundError('Past patient', undefined, 'DESK_NO_PAST_RECORDS');
    }
    return r.rows;
  }
}

export default new PracticeRecordsService();
