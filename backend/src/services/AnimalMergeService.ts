import database from '../utils/database';
import { CodedError } from '../utils/errors';

/**
 * Two records of one animal become one (VPR-049): a walk-in registered again, an emergency registered with the minimum,
 * a farmer who added the cow twice. Only the owner merges, only two of their own animals of the same species. Every
 * record that names the animal follows it, in one transaction, or nothing changes. The folded-in record is kept
 * switched off with `merged_into`, so an old card or message still finds the animal.
 *
 * An animal in a hospital network can be merged too (owner approval 2026-12-22): the owner is shown, by name, every
 * network that will then see the records of both under the permission they already gave, and the merge needs that
 * confirmation. When both records are in the same network, the stronger enrolment is kept and the other one's patient
 * numbers go into the audit line. Signed clinic papers follow the animal (migration 128).
 */

interface Suggestion { first: any; second: any; why: 'tag' | 'chip' | 'name' | 'clinic'; proposalId?: string; clinic?: string; reason?: string | null }

/** One side of a pair as the owner's screen shows it; the networks it is in are named before a merge. */
const SIDE = (a: string) => `jsonb_build_object('id', ${a}.id, 'name', ${a}.name, 'species', ${a}.species, 'breed', ${a}.breed,
  'dateOfBirth', ${a}.date_of_birth::text, 'earTagId', ${a}.ear_tag_id, 'microchipId', ${a}.microchip_id, 'uniqueId', ${a}.unique_id,
  'avatarUrl', ${a}.avatar_url, 'networks', COALESCE((SELECT array_agg(DISTINCT n.name ORDER BY n.name) FROM animal_care_contexts c
    JOIN hospital_networks n ON n.id = c.network_id WHERE c.animal_id = ${a}.id AND c.enrollment_status IN ('active', 'pending_consent')), '{}'))`;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Networks the animal is enrolled in or asked to enrol in: they see its records under the owner's permission. */
const NETWORKS_SQL = `SELECT DISTINCT n.name FROM animal_care_contexts c JOIN hospital_networks n ON n.id = c.network_id
   WHERE c.animal_id = ANY($1::uuid[]) AND c.enrollment_status IN ('active', 'pending_consent') ORDER BY n.name`;
const RANK = `CASE enrollment_status WHEN 'active' THEN 3 WHEN 'pending_consent' THEN 2 ELSE 1 END`;

const digits = (col: string) => `NULLIF(regexp_replace(COALESCE(${col}, ''), '[\\s-]', '', 'g'), '')`;

/**
 * Rows an animal can hold only once (per the named column, or at all when it is null): the folded-in copy is dropped
 * when the kept animal already has one - a vaccine schedule per protocol, a clinic's patient row per clinic, the one
 * grooming profile. Anything else that clashes still stops the merge with nothing changed.
 */
const DUPLICATE_SCHEDULES: Record<string, string | null> = {
  animal_vaccine_assignments: 'protocol_id',
  hospital_patients: 'hospital_id',
  grooming_pet_profile: null,
};

class AnimalMergeService {
  /** The owner's animals that look like the same animal: same ear tag, same microchip, or same species and name. */
  async suggestions(ownerId: string): Promise<Suggestion[]> {
    // what a clinic proposed comes first, with the clinic's name and reason; the same pair is not listed twice
    const asked = (await database.query(
      `SELECT p.id AS "proposalId", h.name AS clinic, p.reason, ${SIDE('x')} AS first, ${SIDE('y')} AS second
         FROM animal_merge_proposals p JOIN vet_hospitals h ON h.id = p.hospital_id
         JOIN animals x ON x.id = p.first_id JOIN animals y ON y.id = p.second_id
        WHERE p.owner_id = $1 AND p.status = 'open' AND x.owner_id = $1 AND y.owner_id = $1
          AND x.is_active AND y.is_active AND x.merged_into IS NULL AND y.merged_into IS NULL
        ORDER BY p.created_at LIMIT 20`, [ownerId])).rows.map((p: any) => ({ ...p, why: 'clinic' as const }));
    const seen = new Set(asked.map((p: any) => [p.first.id, p.second.id].sort().join()));
    const r = await database.query(
      `WITH mine AS (
         SELECT a.id, a.name, a.species, a.breed, a.date_of_birth::text AS "dateOfBirth", a.ear_tag_id AS "earTagId", a.microchip_id AS "microchipId",
                a.unique_id AS "uniqueId", a.avatar_url AS "avatarUrl", a.created_at,
                ${digits('a.ear_tag_id')} AS tag, ${digits('a.microchip_id')} AS chip, lower(trim(a.name)) AS nm,
                COALESCE((SELECT array_agg(DISTINCT n.name ORDER BY n.name) FROM animal_care_contexts c JOIN hospital_networks n ON n.id = c.network_id
                           WHERE c.animal_id = a.id AND c.enrollment_status IN ('active', 'pending_consent')), '{}') AS networks
           FROM animals a
          WHERE a.owner_id = $1 AND a.is_active = true AND a.merged_into IS NULL
          LIMIT 2000)
       SELECT to_jsonb(x) - 'tag' - 'chip' - 'nm' - 'created_at' AS first, to_jsonb(y) - 'tag' - 'chip' - 'nm' - 'created_at' AS second,
              CASE WHEN x.tag IS NOT NULL AND x.tag = y.tag THEN 'tag' WHEN x.chip IS NOT NULL AND x.chip = y.chip THEN 'chip' ELSE 'name' END AS why
         FROM mine x JOIN mine y ON x.id < y.id AND lower(x.species) = lower(y.species)
          AND ((x.tag IS NOT NULL AND x.tag = y.tag) OR (x.chip IS NOT NULL AND x.chip = y.chip) OR x.nm = y.nm)
        WHERE NOT EXISTS (SELECT 1 FROM animal_merge_dismissed d WHERE d.first_id = x.id AND d.second_id = y.id)
        ORDER BY x.created_at LIMIT 20`, [ownerId]);
    return [...asked, ...r.rows.filter((p: any) => !seen.has([p.first.id, p.second.id].sort().join()))];
  }

  /**
   * Other records the clinic holds that could be the same animal as this one: same owner, same kind, both this clinic's
   * patients. Nothing about an animal the clinic has never seen is shown.
   */
  async clinicTwins(hospitalId: string, animalId: string): Promise<any[]> {
    if (!UUID_RE.test(animalId)) return [];
    const r = await database.query(
      `SELECT ${SIDE('b')} AS side
         FROM animals a JOIN hospital_patients pa ON pa.animal_id = a.id AND pa.hospital_id = $1
         JOIN animals b ON b.owner_id = a.owner_id AND b.id <> a.id AND lower(b.species) = lower(a.species) AND b.is_active AND b.merged_into IS NULL
         JOIN hospital_patients pb ON pb.animal_id = b.id AND pb.hospital_id = $1
        WHERE a.id = $2 AND a.is_active AND a.merged_into IS NULL
        ORDER BY b.name LIMIT 50`, [hospitalId, animalId]);
    return r.rows.map((x: any) => x.side);
  }

  /** The clinic asks the owner whether two of its patients are one animal (VPR-049). Only the owner can merge. */
  async propose(hospitalId: string, userId: string, aId: string, bId: string, reason: string): Promise<{ id: string }> {
    if (!UUID_RE.test(aId) || !UUID_RE.test(bId) || aId === bId) {
      throw new CodedError(400, 'AN_PROPOSE_PICK', 'Choose the other record of this animal from the list.');
    }
    const [first, second] = [aId, bId].sort();
    const r = await database.query(
      `SELECT a.id, a.owner_id, lower(a.species) AS species, a.name, a.is_active AND a.merged_into IS NULL AS live,
              EXISTS (SELECT 1 FROM hospital_patients p WHERE p.hospital_id = $2 AND p.animal_id = a.id) AS ours
         FROM animals a WHERE a.id = ANY($1::uuid[])`, [[first, second], hospitalId]);
    const x = r.rows.find((row: any) => row.id === first); const y = r.rows.find((row: any) => row.id === second);
    if (!x || !y || !x.live || !y.live || !x.ours || !y.ours || x.owner_id !== y.owner_id) {
      throw new CodedError(409, 'AN_PROPOSE_NOT_OURS', "Only two records of one owner that are both this clinic's patients can be proposed as the same animal.");
    }
    if (x.species !== y.species) throw new CodedError(409, 'AN_MERGE_SPECIES', 'These two are different kinds of animal, so they cannot be the same animal.');
    const said = await database.query(`SELECT 1 FROM animal_merge_dismissed WHERE first_id = $1 AND second_id = $2`, [first, second]);
    if (said.rows[0]) throw new CodedError(409, 'AN_PROPOSE_OWNER_SAID_NO', 'The owner has already said these are two different animals, so they are not asked again.');
    const ins = await database.query(
      `INSERT INTO animal_merge_proposals (hospital_id, owner_id, first_id, second_id, reason, proposed_by)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (first_id, second_id) WHERE status = 'open' DO NOTHING RETURNING id`,
      [hospitalId, x.owner_id, first, second, String(reason || '').trim().slice(0, 300) || null, userId]);
    if (!ins.rows[0]) throw new CodedError(409, 'AN_PROPOSE_WAITING', 'The owner has already been asked about these two records and has not answered yet.');
    try {
      const clinic = (await database.query(`SELECT name FROM vet_hospitals WHERE id = $1`, [hospitalId])).rows[0]?.name || '';
      const NotificationService = (await import('./NotificationService')).default;
      const params = { clinic, first: x.name, second: y.name };
      await NotificationService.createNotification(x.owner_id, 'system', 'Are these the same animal?',
        `${clinic} thinks ${x.name} and ${y.name} are one animal recorded twice. Open My animals to put them together or say they are different.`, 'in_app',
        { email: true, link: '/animals', i18n: { title: { code: 'NOTIF_MERGE_PROPOSED_TITLE', params }, body: { code: 'NOTIF_MERGE_PROPOSED_BODY', params } } });
    } catch { /* the proposal stands; the owner also sees it on My animals */ }
    return { id: ins.rows[0].id };
  }

  /** "These are two different animals": the pair is not suggested again. */
  async dismiss(ownerId: string, aId: string, bId: string): Promise<void> {
    const [first, second] = [aId, bId].sort();
    await this.pair(ownerId, first, second);
    await database.query(
      `INSERT INTO animal_merge_dismissed (owner_id, first_id, second_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [ownerId, first, second]);
    // a clinic's question about this pair is answered
    await database.query(
      `UPDATE animal_merge_proposals SET status = 'declined', answered_at = NOW() WHERE first_id = $1 AND second_id = $2 AND status = 'open'`, [first, second]);
  }

  private async pair(ownerId: string, keepId: string, dropId: string, client: any = database) {
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!UUID.test(keepId) || !UUID.test(dropId)) throw new CodedError(404, 'AN_MERGE_NOT_YOURS', 'Only two of your own animals can be put together. One of these is not on your account any more.');
    if (keepId === dropId) throw new CodedError(400, 'AN_MERGE_SAME', 'Choose two different animals to put together.');
    const r = await client.query(
      `SELECT a.id, a.owner_id, lower(a.species) AS species, a.is_active, a.merged_into
         FROM animals a WHERE a.id = ANY($1::uuid[]) ${client === database ? '' : 'FOR UPDATE'}`, [[keepId, dropId]]);
    const keep = r.rows.find((x: any) => x.id === keepId);
    const drop = r.rows.find((x: any) => x.id === dropId);
    if (!keep || !drop || keep.owner_id !== ownerId || drop.owner_id !== ownerId || !keep.is_active || !drop.is_active || keep.merged_into || drop.merged_into) {
      throw new CodedError(404, 'AN_MERGE_NOT_YOURS', 'Only two of your own animals can be put together. One of these is not on your account any more.');
    }
    if (keep.species !== drop.species) throw new CodedError(409, 'AN_MERGE_SPECIES', 'These two are different kinds of animal, so they cannot be the same animal.');
    return { keep, drop };
  }

  /** Moves everything from `dropId` to `keepId`. Returns how many records moved. */
  async merge(ownerId: string, keepId: string, dropId: string, confirmNetworks = false): Promise<{ moved: number; keepId: string }> {
    return database.transaction(async (client: any) => {
      await this.pair(ownerId, keepId, dropId, client);
      const networks: string[] = (await client.query(NETWORKS_SQL, [[keepId, dropId]])).rows.map((x: any) => x.name);
      if (networks.length && !confirmNetworks) {
        throw new CodedError(409, 'AN_MERGE_NETWORK_CONFIRM', `${networks.join(', ')} will see the records of both under the permission you gave. Confirm to put them together.`, { networks: networks.join(', ') });
      }
      // both records in one network: the stronger enrolment stays (active, then waiting, then declined); the other goes
      const folded = await client.query(
        `DELETE FROM animal_care_contexts x USING animal_care_contexts y
          WHERE x.animal_id = ANY($1::uuid[]) AND y.animal_id = ANY($1::uuid[]) AND x.animal_id <> y.animal_id AND x.network_id = y.network_id
            AND (${RANK.replace(/enrollment_status/g, 'x.enrollment_status')} < ${RANK.replace(/enrollment_status/g, 'y.enrollment_status')}
                 OR (${RANK.replace(/enrollment_status/g, 'x.enrollment_status')} = ${RANK.replace(/enrollment_status/g, 'y.enrollment_status')} AND x.animal_id = $2))
          RETURNING x.network_id AS "networkId", x.platform_unique_id AS "platformId", x.corporate_patient_id AS "patientId", x.enrollment_status AS status`,
        [[keepId, dropId], dropId]);
      // signed clinic papers may move only to the animal their record was merged into (migration 128)
      await client.query(`UPDATE animals SET merged_into = $1 WHERE id = $2`, [keepId, dropId]);
      // every column that points at an animal, read from the database itself so a new table is never missed
      const fks = await client.query(
        `SELECT cl.relname AS t, att.attname AS c
           FROM pg_constraint k JOIN pg_class cl ON cl.oid = k.conrelid
           JOIN pg_attribute att ON att.attrelid = k.conrelid AND att.attnum = k.conkey[1]
          WHERE k.contype = 'f' AND k.confrelid = 'animals'::regclass AND array_length(k.conkey, 1) = 1
            AND NOT (cl.relname = 'animals' AND att.attname = 'merged_into')
            AND cl.relname NOT IN ('animal_merge_dismissed', 'animal_merge_proposals')`);
      let moved = 0;
      for (const { t, c } of fks.rows) {
        const table = `"${String(t).replace(/"/g, '')}"`; const col = `"${String(c).replace(/"/g, '')}"`;
        const dup = DUPLICATE_SCHEDULES[t];
        if (dup !== undefined && c === 'animal_id') {
          await client.query(`DELETE FROM ${table} d WHERE d.${col} = $2 AND EXISTS (SELECT 1 FROM ${table} k WHERE k.${col} = $1${dup ? ` AND k."${dup}" = d."${dup}"` : ''})`, [keepId, dropId]);
        }
        await client.query('SAVEPOINT merge_step');
        try {
          const u = await client.query(`UPDATE ${table} SET ${col} = $1 WHERE ${col} = $2`, [keepId, dropId]);
          moved += u.rowCount || 0;
          await client.query('RELEASE SAVEPOINT merge_step');
        } catch (err: any) {
          await client.query('ROLLBACK TO SAVEPOINT merge_step');
          if (err?.code === '23505' || err?.code === '23514') {
            throw new CodedError(409, 'AN_MERGE_CONFLICT', 'Both records hold an entry that can exist only once for an animal, so they were not put together. Nothing was changed. Ask support to help.');
          }
          throw err;
        }
      }
      // what only the folded-in record knew fills the kept one's empty fields; nothing the kept one has is overwritten
      await client.query(
        `UPDATE animals k SET breed = COALESCE(k.breed, d.breed), gender = COALESCE(k.gender, d.gender), date_of_birth = COALESCE(k.date_of_birth, d.date_of_birth),
                color = COALESCE(k.color, d.color), microchip_id = COALESCE(k.microchip_id, d.microchip_id), ear_tag_id = COALESCE(k.ear_tag_id, d.ear_tag_id),
                registration_number = COALESCE(k.registration_number, d.registration_number), avatar_url = COALESCE(k.avatar_url, d.avatar_url), updated_at = NOW()
           FROM animals d WHERE k.id = $1 AND d.id = $2`, [keepId, dropId]);
      await client.query(`UPDATE animals SET is_active = false, merged_into = $1, merged_at = NOW(), updated_at = NOW() WHERE id = $2`, [keepId, dropId]);
      // the clinic's question about this pair is answered; any other question naming the folded record no longer applies
      const [first, second] = [keepId, dropId].sort();
      await client.query(
        `UPDATE animal_merge_proposals SET status = CASE WHEN first_id = $1 AND second_id = $2 THEN 'merged' ELSE 'withdrawn' END, answered_at = NOW()
          WHERE status = 'open' AND ((first_id = $1 AND second_id = $2) OR first_id = $3 OR second_id = $3)`, [first, second, dropId]);
      await client.query(
        `INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, 'animal_merge', 'animals', 'animal', $2, $3)`,
        [ownerId, keepId, JSON.stringify({ folded: dropId, moved, networks, foldedEnrolments: folded.rows })]);
      return { moved, keepId };
    });
  }
}

export default new AnimalMergeService();
