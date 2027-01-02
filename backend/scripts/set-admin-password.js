#!/usr/bin/env node
/**
 * Give the platform admin a real email and a new password - run once on a new production database, after
 * docker/seeds/01_platform_required.sql (which creates the admin with a starter password that is published with the
 * software, and which the live site refuses at sign-in: AuthController isBlockedStarterPassword).
 *
 *   DATABASE_URL=... DB_SCHEMA=... ADMIN_EMAIL=you@yourdomain ADMIN_PASSWORD='a long new password' npm run admin:password
 *
 * Nothing is printed except what changed. The password is never logged.
 */
const { Client } = require('pg');
const bcrypt = require('bcryptjs');

const PLATFORM_ADMIN_ID = 'a0000000-0000-0000-0000-000000000001';
const STARTER = new Set(['Admin@123', 'Demo@123']);

function fail(msg) { console.error(`Not changed: ${msg}`); process.exit(1); }

async function main() {
  const email = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = String(process.env.ADMIN_PASSWORD || '');
  const schema = process.env.DB_SCHEMA || 'public';
  if (!process.env.DATABASE_URL) fail('set DATABASE_URL to the database to change.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('set ADMIN_EMAIL to a real email address you read (password resets go there).');
  if (password.length < 12) fail('ADMIN_PASSWORD must be at least 12 characters.');
  if (STARTER.has(password)) fail('ADMIN_PASSWORD is a published starter password; choose another.');
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(schema)) fail('DB_SCHEMA is not a plain schema name.');

  const client = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query(`SET search_path TO ${schema}, public`);
    const taken = await client.query('SELECT id FROM users WHERE lower(email) = $1 AND id <> $2', [email, PLATFORM_ADMIN_ID]);
    if (taken.rows.length) fail(`${email} already belongs to another account.`);
    const hash = await bcrypt.hash(password, 10);
    const r = await client.query(
      `UPDATE users SET email = $1, password_hash = $2, updated_at = NOW() WHERE id = $3 AND role = 'admin' RETURNING id`,
      [email, hash, PLATFORM_ADMIN_ID]);
    if (!r.rows.length) fail('the platform admin account was not found; run docker/seeds/01_platform_required.sql first.');
    // every session opened with the old password ends
    await client.query('DELETE FROM refresh_tokens WHERE user_id = $1', [PLATFORM_ADMIN_ID]).catch(() => {});
    console.log(`The platform admin now signs in as ${email} with the new password.`);
  } finally {
    await client.end();
  }
}

main().catch((err) => { console.error('Not changed: the database could not be reached or refused the change.', err.code || ''); process.exit(1); });
