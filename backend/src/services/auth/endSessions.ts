import database from '../../utils/database';
import { dropUserSockets } from '../../utils/socketIO';

/**
 * The ONE way to sign a person out everywhere (CPW-010): every refresh token is revoked, so no device can get a new sign-in, and
 * `sessions_revoked_at` is set, so every access token issued before now stops at the next request (middleware/auth.ts).
 * Used by Sign out all devices, the admin's "sign out everywhere", the reset link, an admin password reset and Change password.
 *
 * `dropSockets` also ends live connections at once, so a device that only listens stops getting live messages. Change password
 * drops them too: the device that changed it reconnects and signs in its connection with the new token (SocketContext.tsx).
 */
export async function endAllSessions(userId: string, opts: { dropSockets?: boolean; client?: { query: (sql: string, params?: unknown[]) => Promise<any> }; onRevokedAt?: (at: Date) => void } = {}): Promise<number> {
  const db = opts.client ?? database;
  const revoked = await db.query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);
  const cut = await db.query(`UPDATE users SET sessions_revoked_at = NOW() WHERE id = $1 RETURNING sessions_revoked_at`, [userId]);
  const at = cut?.rows?.[0]?.sessions_revoked_at;
  if (at && opts.onRevokedAt) opts.onRevokedAt(new Date(at));
  if (opts.dropSockets) dropUserSockets(userId);
  return revoked?.rowCount || 0;
}
