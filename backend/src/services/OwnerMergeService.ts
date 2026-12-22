import bcrypt from 'bcryptjs';
import database from '../utils/database';
import logger from '../utils/logger';
import { CodedError } from '../utils/errors';
import { maskPhone } from './sms/phone';
import { dropUserSockets } from '../utils/socketIO';

/**
 * Two accounts of one family become one (VPR-050, admin VPR-157, migration 133). The family proves the other account by
 * signing in to it (its email or number and its password), or the admin joins them with a written reason. Every row that
 * points at the folded-in account moves to the kept one, in one transaction; a row that can exist only once per person
 * (a role, a setting) and is already on the kept account stays with the folded-in one, so nothing is ever deleted. The
 * folded-in account is then archived, its sign-in number becomes one of the family's other numbers, and both are told.
 * Only pet owner and farmer accounts are joined: a vet, clinic staff or admin account is a different person's work identity.
 */
const MERGEABLE = new Set(['pet_owner', 'farmer']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ATTEMPTS_PER_HOUR = 5;
/** History of who did what stays as it was written; sign-in tokens of the folded account are ended, not moved. */
const KEEP_AS_WRITTEN = /(audit|_log$|_logs$|^act_as_writes$|status_history$|^admin_access_sessions$)/;
const END_NOT_MOVE = new Set(['refresh_tokens', 'sessions', 'password_reset_tokens']);
const PROOF_MESSAGE = 'Those sign-in details do not open another account. Type the other account\'s email or mobile number and its password exactly, or ask the support team to join the accounts.';

class OwnerMergeService {
  /** The family joins its other account to the one it is signed in with, by signing in to that other account here. */
  async mergeBySignIn(keepId: string, identifier: string, password: string) {
    await database.query(`INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, 'account_merge_attempt', 'users', 'user', $1, '{}')`, [keepId]);
    const tries = (await database.query(
      `SELECT COUNT(*)::int AS n FROM audit_logs WHERE user_id = $1 AND action = 'account_merge_attempt' AND timestamp > NOW() - INTERVAL '1 hour'`, [keepId])).rows[0]?.n ?? 0;
    if (tries > ATTEMPTS_PER_HOUR) throw new CodedError(429, 'AU_MERGE_TOO_MANY', 'Too many tries in one hour. Wait an hour and try again, or ask the support team to join the accounts.');
    const UserService = (await import('./UserService')).default;
    const other: any = await UserService.getUserByIdentifier(String(identifier || '').trim());
    const ok = other && other.passwordHash && other.id !== keepId && await bcrypt.compare(String(password || ''), other.passwordHash);
    if (!ok) throw new CodedError(400, 'AU_MERGE_PROOF', PROOF_MESSAGE);
    return this.merge(keepId, other.id, keepId, 'Joined by the family, proven by signing in to both accounts.');
  }

  /** Support joins two accounts of one family (VPR-157): a written reason, and both people are told. */
  async mergeByAdmin(adminId: string, keepId: string, dropId: string, reason: string) {
    if (!UUID_RE.test(keepId) || !UUID_RE.test(dropId)) throw new CodedError(404, 'AU_MERGE_NOT_FOUND', 'One of these accounts was not found. Search for both people again.');
    const why = String(reason || '').trim();
    if (why.length < 10) throw new CodedError(400, 'AU_MERGE_REASON', 'Write why these two accounts are one family (at least 10 characters). Both people are told.');
    return this.merge(keepId, dropId, adminId, why);
  }

  private async merge(keepId: string, dropId: string, actorId: string, reason: string) {
    const result = await database.transaction(async (client: any) => {
      const both = (await client.query(
        `SELECT id, role, account_status, phone_e164, email, first_name FROM users WHERE id = ANY($1::uuid[]) FOR UPDATE`, [[keepId, dropId]])).rows;
      const keep = both.find((u: any) => u.id === keepId); const drop = both.find((u: any) => u.id === dropId);
      if (!keep || !drop || keepId === dropId) throw new CodedError(404, 'AU_MERGE_NOT_FOUND', 'One of these accounts was not found. Search for both people again.');
      if (!MERGEABLE.has(keep.role) || !MERGEABLE.has(drop.role)) {
        throw new CodedError(409, 'AU_MERGE_ROLE', 'Only two pet owner or farmer accounts can be joined. A vet, clinic staff or admin account stays on its own.');
      }
      if (keep.account_status === 'archived' || drop.account_status === 'archived') {
        throw new CodedError(409, 'AU_MERGE_CLOSED', 'One of these accounts is closed. Open it again first (Admin, Users), then join them.');
      }
      const fks = (await client.query(
        `SELECT cl.relname AS t, att.attname AS c
           FROM pg_constraint k JOIN pg_class cl ON cl.oid = k.conrelid
           JOIN pg_namespace ns ON ns.oid = cl.relnamespace AND ns.nspname = current_schema()
           JOIN pg_attribute att ON att.attrelid = k.conrelid AND att.attnum = k.conkey[1]
          WHERE k.contype = 'f' AND k.confrelid = 'users'::regclass AND array_length(k.conkey, 1) = 1 AND cl.relname <> 'users'`)).rows;
      let moved = 0; let kept = 0;
      for (const { t, c } of fks) {
        if (KEEP_AS_WRITTEN.test(t)) continue;
        const table = `"${String(t).replace(/"/g, '')}"`; const col = `"${String(c).replace(/"/g, '')}"`;
        if (END_NOT_MOVE.has(t)) { await client.query(`DELETE FROM ${table} WHERE ${col} = $1`, [dropId]); continue; }
        await client.query('SAVEPOINT owner_merge');
        try {
          const u = await client.query(`UPDATE ${table} SET ${col} = $1 WHERE ${col} = $2`, [keepId, dropId]);
          moved += u.rowCount || 0;
          await client.query('RELEASE SAVEPOINT owner_merge');
        } catch (err: any) {
          await client.query('ROLLBACK TO SAVEPOINT owner_merge');
          if (err?.code !== '23505' && err?.code !== '23514') throw err;
          // one row at a time: a row the kept account already has once stays where it is
          const rows = (await client.query(`SELECT ctid::text AS r FROM ${table} WHERE ${col} = $1`, [dropId])).rows;
          for (const { r } of rows) {
            await client.query('SAVEPOINT owner_merge_row');
            try {
              const u = await client.query(`UPDATE ${table} SET ${col} = $1 WHERE ctid = $2::tid`, [keepId, r]);
              moved += u.rowCount || 0;
              await client.query('RELEASE SAVEPOINT owner_merge_row');
            } catch (e: any) {
              await client.query('ROLLBACK TO SAVEPOINT owner_merge_row');
              if (e?.code !== '23505' && e?.code !== '23514') throw e;
              kept += 1;
            }
          }
        }
      }
      // the folded account is closed the one way accounts close, and points at the family's account
      await client.query(
        `UPDATE users SET account_status = 'archived', is_active = false, archived_at = NOW(), archived_by = $2, archive_reason = $3,
                archived_prev_status = account_status, sessions_revoked_at = NOW(), merged_into_user = $4, merged_at = NOW(),
                phone_e164 = NULL, updated_at = NOW()
          WHERE id = $1`, [dropId, actorId, `Joined to another account of the family. ${reason}`.slice(0, 1000), keepId]);
      await client.query(
        `INSERT INTO account_status_history (user_id, from_status, to_status, reason, changed_by) VALUES ($1, $2, 'archived', $3, $4)`,
        [dropId, drop.account_status || 'active', `Joined to another account of the family. ${reason}`.slice(0, 1000), actorId]);
      // its sign-in number keeps finding the family at a desk, as one of the family's other numbers
      if (drop.phone_e164 && drop.phone_e164 !== keep.phone_e164) {
        await client.query(
          `INSERT INTO user_contact_phones (user_id, phone_e164, label, added_by) VALUES ($1, $2, 'From the joined account', $3) ON CONFLICT (phone_e164) DO NOTHING`,
          [keepId, drop.phone_e164, actorId]);
      }
      await client.query(
        `INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, 'account_merge', 'users', 'user', $2, $3)`,
        [actorId, keepId, JSON.stringify({ folded: dropId, moved, keptWithFolded: kept, reason })]);
      return { keep, drop, moved, kept };
    });
    dropUserSockets(dropId);
    await this.tell(result.keep, result.drop);
    return { keepId, moved: result.moved };
  }

  private async tell(keep: any, drop: any): Promise<void> {
    try {
      const NotificationService = (await import('./NotificationService')).default;
      const other = drop.phone_e164 ? maskPhone(drop.phone_e164) : String(drop.email || '').replace(/^(.)[^@]*(@.*)$/, '$1***$2');
      const params = { other };
      await NotificationService.createNotification(keep.id, 'system', 'Two accounts were joined',
        `Your other account (${other}) was joined to this one. Its animals, records and payments are now here. You sign in with this account from now on.`,
        'in_app', { email: true, link: '/animals', i18n: { title: { code: 'NOTIF_ACCOUNT_MERGED_TITLE', params }, body: { code: 'NOTIF_ACCOUNT_MERGED_BODY', params } } });
    } catch (err: any) {
      logger.warn('Could not tell the family about the joined accounts', { error: err?.message });
    }
  }
}

export default new OwnerMergeService();
