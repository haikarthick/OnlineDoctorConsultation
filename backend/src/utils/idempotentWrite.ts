import { Request } from 'express';
import database from './database';

/**
 * A phone that was offline sends an entry again later with the same Idempotency-Key: the answer given the first time is
 * returned and nothing is counted twice (migration 049, table farm_event_receipts). Without a key the write just runs.
 */
export async function idempotentWrite<T>(req: Request, userId: string, write: () => Promise<T>): Promise<{ data: T; replayed: boolean }> {
  const key = String(req.headers?.['idempotency-key'] || '').trim().slice(0, 80);
  if (key) {
    const seen = await database.query(`SELECT response FROM farm_event_receipts WHERE user_id = $1 AND idempotency_key = $2`, [userId, key]);
    if (seen.rows.length) return { data: seen.rows[0].response as T, replayed: true };
  }
  const data = await write();
  if (key) {
    await database.query(
      `INSERT INTO farm_event_receipts (user_id, idempotency_key, response) VALUES ($1, $2, $3::jsonb) ON CONFLICT DO NOTHING`,
      [userId, key, JSON.stringify(data)]).catch(() => { /* the entry is saved; a missing receipt only loses the replay protection */ });
  }
  return { data, replayed: false };
}
