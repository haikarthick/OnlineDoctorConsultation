import database from '../utils/database';
import { CodedError } from '../utils/errors';

/**
 * Two records of one animal become one (VPR-049): a walk-in registered again, an emergency registered with the minimum,
 * a farmer who added the cow twice. Only the owner merges, only two of their own animals of the same species. Every
 * record that names the animal follows it, in one transaction, or nothing changes. The folded-in record is kept
 * switched off with `merged_into`, so an old card or message still finds the animal.
 *
 * Animals in a hospital network are not merged here: their records sit under the network's consent rules, so the
 * network hospital does it (owner approval needed for any network change).
 */

interface Suggestion { first: any; second: any; why: 'tag' | 'chip' | 'name' }

const digits = (col: string) => `NULLIF(regexp_replace(COALESCE(${col}, ''), '[\\s-]', '', 'g'), '')`;

/** Schedules that both records can hold once: the folded-in copy is dropped when the kept animal already has it. */
const DUPLICATE_SCHEDULES: Record<string, string> = {
  animal_vaccine_assignments: 'protocol_id',
};

class AnimalMergeService {
  /** The owner's animals that look like the same animal: same ear tag, same microchip, or same species and name. */
  async suggestions(ownerId: string): Promise<Suggestion[]> {
    const r = await database.query(
      `WITH mine AS (
         SELECT a.id, a.name, a.species, a.breed, a.date_of_birth::text AS "dateOfBirth", a.ear_tag_id AS "earTagId", a.microchip_id AS "microchipId",
                a.unique_id AS "uniqueId", a.avatar_url AS "avatarUrl", a.created_at,
                ${digits('a.ear_tag_id')} AS tag, ${digits('a.microchip_id')} AS chip, lower(trim(a.name)) AS nm
           FROM animals a
          WHERE a.owner_id = $1 AND a.is_active = true AND a.merged_into IS NULL
            AND NOT EXISTS (SELECT 1 FROM animal_care_contexts c WHERE c.animal_id = a.id AND c.enrollment_status IN ('active', 'pending_consent'))
          LIMIT 2000)
       SELECT to_jsonb(x) - 'tag' - 'chip' - 'nm' - 'created_at' AS first, to_jsonb(y) - 'tag' - 'chip' - 'nm' - 'created_at' AS second,
              CASE WHEN x.tag IS NOT NULL AND x.tag = y.tag THEN 'tag' WHEN x.chip IS NOT NULL AND x.chip = y.chip THEN 'chip' ELSE 'name' END AS why
         FROM mine x JOIN mine y ON x.id < y.id AND lower(x.species) = lower(y.species)
          AND ((x.tag IS NOT NULL AND x.tag = y.tag) OR (x.chip IS NOT NULL AND x.chip = y.chip) OR x.nm = y.nm)
        WHERE NOT EXISTS (SELECT 1 FROM animal_merge_dismissed d WHERE d.first_id = x.id AND d.second_id = y.id)
        ORDER BY x.created_at LIMIT 20`, [ownerId]);
    return r.rows;
  }

  /** "These are two different animals": the pair is not suggested again. */
  async dismiss(ownerId: string, aId: string, bId: string): Promise<void> {
    const [first, second] = [aId, bId].sort();
    await this.pair(ownerId, first, second);
    await database.query(
      `INSERT INTO animal_merge_dismissed (owner_id, first_id, second_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [ownerId, first, second]);
  }

  private async pair(ownerId: string, keepId: string, dropId: string, client: any = database) {
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!UUID.test(keepId) || !UUID.test(dropId)) throw new CodedError(404, 'AN_MERGE_NOT_YOURS', 'Only two of your own animals can be put together. One of these is not on your account any more.');
    if (keepId === dropId) throw new CodedError(400, 'AN_MERGE_SAME', 'Choose two different animals to put together.');
    const r = await client.query(
      `SELECT a.id, a.owner_id, lower(a.species) AS species, a.is_active, a.merged_into,
              EXISTS (SELECT 1 FROM animal_care_contexts c WHERE c.animal_id = a.id AND c.enrollment_status IN ('active', 'pending_consent')) AS in_network
         FROM animals a WHERE a.id = ANY($1::uuid[]) ${client === database ? '' : 'FOR UPDATE'}`, [[keepId, dropId]]);
    const keep = r.rows.find((x: any) => x.id === keepId);
    const drop = r.rows.find((x: any) => x.id === dropId);
    if (!keep || !drop || keep.owner_id !== ownerId || drop.owner_id !== ownerId || !keep.is_active || !drop.is_active || keep.merged_into || drop.merged_into) {
      throw new CodedError(404, 'AN_MERGE_NOT_YOURS', 'Only two of your own animals can be put together. One of these is not on your account any more.');
    }
    if (keep.species !== drop.species) throw new CodedError(409, 'AN_MERGE_SPECIES', 'These two are different kinds of animal, so they cannot be the same animal.');
    if (keep.in_network || drop.in_network) {
      throw new CodedError(409, 'AN_MERGE_NETWORK', 'One of these animals is registered with a hospital network. Ask that hospital to put the two records together.');
    }
    return { keep, drop };
  }

  /** Moves everything from `dropId` to `keepId`. Returns how many records moved. */
  async merge(ownerId: string, keepId: string, dropId: string): Promise<{ moved: number; keepId: string }> {
    return database.transaction(async (client: any) => {
      await this.pair(ownerId, keepId, dropId, client);
      // every column that points at an animal, read from the database itself so a new table is never missed
      const fks = await client.query(
        `SELECT cl.relname AS t, att.attname AS c
           FROM pg_constraint k JOIN pg_class cl ON cl.oid = k.conrelid
           JOIN pg_attribute att ON att.attrelid = k.conrelid AND att.attnum = k.conkey[1]
          WHERE k.contype = 'f' AND k.confrelid = 'animals'::regclass AND array_length(k.conkey, 1) = 1
            AND NOT (cl.relname = 'animals' AND att.attname = 'merged_into')
            AND cl.relname <> 'animal_merge_dismissed'`);
      let moved = 0;
      for (const { t, c } of fks.rows) {
        const table = `"${String(t).replace(/"/g, '')}"`; const col = `"${String(c).replace(/"/g, '')}"`;
        const dup = DUPLICATE_SCHEDULES[t];
        if (dup && c === 'animal_id') {
          await client.query(`DELETE FROM ${table} d WHERE d.${col} = $2 AND EXISTS (SELECT 1 FROM ${table} k WHERE k.${col} = $1 AND k."${dup}" = d."${dup}")`, [keepId, dropId]);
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
      await client.query(
        `INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, 'animal_merge', 'animals', 'animal', $2, $3)`,
        [ownerId, keepId, JSON.stringify({ folded: dropId, moved })]);
      return { moved, keepId };
    });
  }
}

export default new AnimalMergeService();
