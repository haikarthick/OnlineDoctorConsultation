import database from '../utils/database';
import logger from '../utils/logger';
import { NotFoundError, ValidationError, ConflictError, ForbiddenError } from '../utils/errors';
import { dropUserSockets } from '../utils/socketIO';

/**
 * ONE place that archives and restores an account and writes the status history (VPR-198, VPR-219, EN-16).
 *
 * Closing an account only ARCHIVES it: account_status becomes 'archived', is_active false, sessions end, and nothing is deleted
 * (animals, prescriptions, medical, payment and practice records all stay). Restoring puts the person back to the status they had
 * (a frozen person returns frozen) and never brings an old session back.
 */
const RESTORABLE = new Set(['active', 'pending_approval', 'frozen', 'suspended']);

class AccountStatusService {
  /** One row per status change. Best effort for the older admin actions: the history must never block a freeze. */
  async log(userId: string, from: string | null, to: string, reason: string | null, changedBy: string | null, client?: any): Promise<void> {
    const run = client ? client.query.bind(client) : database.query.bind(database);
    try {
      await run(
        `INSERT INTO account_status_history (user_id, from_status, to_status, reason, changed_by) VALUES ($1, $2, $3, $4, $5)`,
        [userId, from, to, reason, changedBy]
      );
    } catch (err: any) {
      if (client) throw err;
      logger.error('Account status history could not be written', { userId, to, error: err.message });
    }
  }

  async archive(userId: string, reason: string, byAdminId: string | null): Promise<any> {
    const why = String(reason || '').trim();
    if (!why) throw new ValidationError('A reason is required to close an account.', undefined, 'ADM_REASON');
    return database.transaction(async (client: any) => {
      const cur = await client.query(`SELECT id, role, account_status FROM users WHERE id = $1 FOR UPDATE`, [userId]);
      if (cur.rows.length === 0) throw new NotFoundError('User', userId, 'ADM_USER_NOT_FOUND');
      const from: string = cur.rows[0].account_status || 'active';
      if (from === 'archived') throw new ConflictError('That account is already closed.', undefined, 'ADM_ALREADY_ARCHIVED');
      if (cur.rows[0].role === 'admin') throw new ConflictError('An administrator account cannot be closed here.', undefined, 'ADM_CANNOT_ARCHIVE_ADMIN');
      const upd = await client.query(
        `UPDATE users SET account_status = 'archived', is_active = false, archived_at = NOW(), archived_by = $2, archive_reason = $3,
                archived_prev_status = $4, sessions_revoked_at = NOW(), updated_at = NOW()
          WHERE id = $1
          RETURNING id, email, first_name AS "firstName", last_name AS "lastName", role, account_status AS "accountStatus",
                    archived_at AS "archivedAt", archive_reason AS "archiveReason"`,
        [userId, byAdminId, why, from]
      );
      await client.query(`DELETE FROM refresh_tokens WHERE user_id = $1`, [userId]).catch(() => undefined);
      // The team's access stops with the account: a standalone clinic and the farms this person owns are paused (VPR-227, VPR-228).
      // Team rows are kept, so everything returns on restore. Network clinics are not touched here (network zone, owner approval).
      await client.query(
        `UPDATE vet_hospitals h SET is_active = false, paused_by_archive = true, updated_at = NOW()
          WHERE h.owner_id = $1 AND h.is_active = true AND NOT (h.is_network_branch IS TRUE)
            AND NOT EXISTS (SELECT 1 FROM hospital_network_hospitals j WHERE j.hospital_id = h.id AND j.is_active = true)`, [userId]);
      await client.query(`UPDATE enterprises SET is_active = false, paused_by_archive = true, updated_at = NOW() WHERE owner_id = $1 AND is_active = true`, [userId]);
      await this.log(userId, from, 'archived', why, byAdminId, client);
      logger.info('Account archived', { userId, byAdminId });
      return upd.rows[0];
    }).then((row: any) => { dropUserSockets(userId); return row; });
  }

  async restore(userId: string, reason: string, byAdminId: string): Promise<any> {
    const why = String(reason || '').trim();
    if (!why) throw new ValidationError('A reason is required to open an account again.', undefined, 'ADM_REASON');
    return database.transaction(async (client: any) => {
      const cur = await client.query(`SELECT id, account_status, archived_prev_status FROM users WHERE id = $1 FOR UPDATE`, [userId]);
      if (cur.rows.length === 0) throw new NotFoundError('User', userId, 'ADM_USER_NOT_FOUND');
      if (cur.rows[0].account_status !== 'archived') throw new ConflictError('That account is not closed.', undefined, 'ADM_NOT_ARCHIVED');
      const prev = RESTORABLE.has(cur.rows[0].archived_prev_status) ? cur.rows[0].archived_prev_status : 'active';
      const upd = await client.query(
        `UPDATE users SET account_status = $2, is_active = $3, archived_at = NULL, archived_by = NULL, archive_reason = NULL,
                archived_prev_status = NULL, updated_at = NOW()
          WHERE id = $1
          RETURNING id, email, first_name AS "firstName", last_name AS "lastName", role, account_status AS "accountStatus"`,
        [userId, prev, prev === 'active']
      );
      await client.query(`UPDATE vet_hospitals SET is_active = true, paused_by_archive = false, updated_at = NOW() WHERE owner_id = $1 AND paused_by_archive = true`, [userId]);
      await client.query(`UPDATE enterprises SET is_active = true, paused_by_archive = false, updated_at = NOW() WHERE owner_id = $1 AND paused_by_archive = true`, [userId]);
      await this.log(userId, 'archived', prev, why, byAdminId, client);
      logger.info('Account restored', { userId, byAdminId, to: prev });
      return upd.rows[0];
    });
  }

  /** No payout is approved or settled for a person whose account is closed: the admin opens the account again first (VPR-230). */
  async refuseIfClosed(table: 'withdrawal_requests' | 'wallet_withdrawal_requests', requestId: string): Promise<void> {
    const col = table === 'withdrawal_requests' ? 'doctor_id' : 'user_id';
    const r = await database.query(
      `SELECT 1 FROM ${table} w JOIN users u ON u.id = w.${col} WHERE w.id = $1 AND u.account_status = 'archived'`, [requestId]);
    if (r.rows.length > 0) {
      throw new ForbiddenError('This person\'s account is closed, so no payout can be approved or paid. Open the account again first, then continue.', 'WD_ACCOUNT_CLOSED');
    }
  }

  async history(userId: string): Promise<any[]> {
    const r = await database.query(
      `SELECT h.id, h.from_status AS "fromStatus", h.to_status AS "toStatus", h.reason, h.created_at AS "createdAt",
              NULLIF(TRIM(COALESCE(a.first_name,'') || ' ' || COALESCE(a.last_name,'')), '') AS "changedByName"
         FROM account_status_history h LEFT JOIN users a ON a.id = h.changed_by
        WHERE h.user_id = $1 ORDER BY h.created_at DESC LIMIT 100`,
      [userId]
    );
    return r.rows;
  }
}

export default new AccountStatusService();
