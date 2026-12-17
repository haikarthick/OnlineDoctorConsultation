/**
 * Layer 1 of the two-layer rule (VPR-026; owner 2026-12-16): a practice's team reads the records THAT PRACTICE wrote,
 * with no time limit. Nothing else comes through here: every query filters on `practice_id`, which the database set
 * from the record's author (migration 103). No owner details: the animal may have changed hands since.
 */
import database from '../utils/database';
import { NotFoundError } from '../utils/errors';

const PAGE = 20;

const RECORDS = `
  SELECT 'consultation' AS kind, c.id, c.animal_id, c.practice_id, c.created_at AS at, c.veterinarian_id AS by,
         c.diagnosis AS title, concat_ws(E'\n', c.symptom_description, c.prescription, c.notes) AS detail, false AS mistaken
    FROM consultations c
  UNION ALL
  SELECT 'prescription', p.id, p.animal_id, p.practice_id, p.created_at, p.veterinarian_id, p.diagnosis,
         concat_ws(E'\n', (SELECT string_agg(concat_ws(' ', m->>'name', m->>'dosage', m->>'frequency', m->>'duration'), E'\n')
                             FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p.medications::jsonb) = 'array' THEN p.medications::jsonb ELSE '[]'::jsonb END) m),
                   p.instructions), false
    FROM prescriptions p
  UNION ALL
  SELECT 'record', r.id, r.animal_id, r.practice_id, COALESCE(r.event_date::timestamp, r.created_at), COALESCE(r.veterinarian_id, r.created_by), r.title, r.content, false
    FROM medical_records r
  UNION ALL
  SELECT 'vaccination', v.id, v.animal_id, v.practice_id, v.date_administered::timestamp, v.administered_by, v.vaccine_name,
         concat_ws(E'\n', v.dosage, v.batch_number), v.entered_by_mistake_at IS NOT NULL
    FROM vaccination_records v
  UNION ALL
  SELECT 'lab', l.id, l.animal_id, l.practice_id, COALESCE(l.test_date::timestamp, l.created_at), l.ordered_by, l.test_name,
         concat_ws(E'\n', concat_ws(' ', l.result_value, l.unit), l.interpretation), false
    FROM lab_results l
  UNION ALL
  SELECT 'certificate', t.id, t.animal_id, t.practice_id, t.created_at, t.veterinarian_id, t.certificate_number,
         concat_ws(E'\n', t.diagnosis, t.treatment_summary, t.recommendations), t.status = 'revoked'
    FROM vet_certificates t`;

class PracticeRecordsService {
  async patients(practiceId: string, search: string, page: number) {
    const term = search.trim();
    const r = await database.query(
      `WITH written AS (SELECT animal_id, MAX(at) AS "lastAt" FROM (${RECORDS}) x WHERE practice_id = $1 AND animal_id IS NOT NULL GROUP BY animal_id)
       SELECT a.id, a.name, a.species, a.unique_id AS "uniqueId", a.ear_tag_id AS "earTagId", w."lastAt", COUNT(*) OVER()::int AS total
         FROM written w JOIN animals a ON a.id = w.animal_id
        WHERE $2::text = '' OR a.name ILIKE '%' || $2 || '%' OR a.unique_id ILIKE '%' || $2 || '%' OR a.ear_tag_id ILIKE '%' || $2 || '%'
        ORDER BY w."lastAt" DESC LIMIT ${PAGE} OFFSET $3`,
      [practiceId, term, Math.max(0, page - 1) * PAGE]);
    return { items: r.rows.map(({ total, ...p }: any) => p), total: r.rows[0]?.total ?? 0, pageSize: PAGE };
  }

  async records(practiceId: string, animalId: string) {
    const r = await database.query(
      `SELECT x.kind, x.id, x.at, x.title, x.detail, x.mistaken, concat_ws(' ', u.first_name, u.last_name) AS "writtenBy"
         FROM (${RECORDS}) x LEFT JOIN users u ON u.id = x.by
        WHERE x.practice_id = $1 AND x.animal_id = $2 ORDER BY x.at DESC LIMIT 500`,
      [practiceId, animalId]);
    if (!r.rows.length) {
      throw new NotFoundError('Past patient', undefined, 'DESK_NO_PAST_RECORDS');
    }
    return r.rows;
  }
}

export default new PracticeRecordsService();
