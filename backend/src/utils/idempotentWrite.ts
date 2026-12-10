import { Request } from 'express';
import database from './database';
import { CodedError } from './errors';

/**
 * A phone that was offline sends an entry again later with the same Idempotency-Key: the answer given the first time is
 * returned and nothing is counted twice (migration 049, table farm_event_receipts). The key is CLAIMED before the write,
 * so a retry that arrives while the first attempt is still running is told to wait instead of writing a second time.
 * A claim left behind by a crashed server is dropped after two minutes. Without a key the write just runs.
 */
const PENDING = '{"__saving": true}';

export async function idempotentWrite<T>(req: Request, userId: string, write: () => Promise<T>): Promise<{ data: T; replayed: boolean }> {
  const key = String(req.headers?.['idempotency-key'] || '').trim().slice(0, 80);
  if (!key) return { data: await write(), replayed: false };
  const who = [userId, key];
  await database.query(
    `DELETE FROM farm_event_receipts WHERE user_id = $1 AND idempotency_key = $2 AND response = '${PENDING}'::jsonb AND created_at < NOW() - INTERVAL '2 minutes'`, who);
  const claim = await database.query(
    `INSERT INTO farm_event_receipts (user_id, idempotency_key, response) VALUES ($1, $2, '${PENDING}'::jsonb) ON CONFLICT DO NOTHING RETURNING user_id`, who);
  if (!claim.rows.length) {
    const seen = await database.query(`SELECT response FROM farm_event_receipts WHERE user_id = $1 AND idempotency_key = $2`, who);
    const response = seen.rows[0]?.response;
    if (!response || response.__saving) throw new CodedError(409, 'SAVE_IN_PROGRESS', 'This entry is still being saved. It will be checked again shortly.');
    return { data: response as T, replayed: true };
  }
  let data: T;
  try {
    data = await write();
  } catch (err) {
    await database.query(`DELETE FROM farm_event_receipts WHERE user_id = $1 AND idempotency_key = $2`, who).catch(() => { /* the stale-claim rule clears it */ });
    throw err;
  }
  await database.query(
    `UPDATE farm_event_receipts SET response = $3::jsonb WHERE user_id = $1 AND idempotency_key = $2`,
    [...who, JSON.stringify(data ?? null)]).catch(() => { /* the entry is saved; the claim expires and only replay protection is lost */ });
  return { data, replayed: false };
}
