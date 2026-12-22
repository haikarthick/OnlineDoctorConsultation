#!/usr/bin/env node
/**
 * Runtime Verification - the gate that actually RUNS things.
 * ─────────────────────────────────────────────────────────
 * Every other pre-deploy check is static: `tsc` proves types compile, vitest proves mocked
 * units behave, `vite build` proves the bundle links. None of them execute one line of SQL or
 * boot the server. That gap shipped a groomer-registration bug that no static check could
 * possibly have seen (2026-07-27): migration 030 widened a CHECK constraint, and the legacy
 * self-heal in database.ts silently reverted it on every boot.
 *
 * This script closes that gap by building a throwaway PostgreSQL exactly the way production
 * gets built, then driving the real server over real HTTP.
 *
 *   PHASE 1  fresh-install path - docker/init.sql applied as ONE transaction (production's
 *            atomic apply: any single error wipes the whole schema)
 *   PHASE 2  upgrade path - every backend/migrations/*.sql on top, in order, each in its own
 *            transaction, exactly like the real runner
 *   PHASE 3  schema snapshot taken here, BEFORE the server has ever connected
 *   PHASE 4  boot the real compiled server (backend/dist) against that database
 *   PHASE 5  DRIFT CHECK - re-snapshot and fail if the server's startup self-heal CHANGED or
 *            REMOVED anything the migrations established. This is the generic form of the
 *            2026-07-27 bug and catches the entire class, not just roles.
 *   PHASE 6  HTTP smoke - register every self-registerable role, log in, read permissions.
 *            The role list is PARSED FROM validation.ts so it cannot drift from the source
 *            of truth: add a role there and this test automatically covers it.
 *   PHASE 7  BROWSER - Playwright drives the real SPA the server is serving. PHASE 6 proves
 *            the API accepts a role; only this proves the SCREEN offers it, the form submits,
 *            and the app the user lands in renders (no raw i18n keys, no console errors).
 *
 * Run: npm run verify:runtime  (from backend/)
 *
 * Requires a local PostgreSQL. If one cannot be found this FAILS LOUDLY rather than skipping -
 * a check that silently no-ops is how this class of bug reaches production in the first place.
 * Genuine emergency override: SKIP_RUNTIME_VERIFY=1 (say so in the commit message).
 */

// The app's business date (TEC-12): India time, whatever zone this machine is in.
const bizDay = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + n * 86400000));

// UTC like Render and CI: pg writes a JS Date in the process's own zone, so a laptop in India would store times 5:30 ahead
process.env.TZ = process.env.TZ || 'UTC';
const { execFileSync, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');

const ROOT = path.resolve(__dirname, '..', '..');
const BACKEND = path.join(ROOT, 'backend');
const INIT_SQL = path.join(ROOT, 'docker', 'init.sql');
const MIGRATIONS_DIR = path.join(BACKEND, 'migrations');
const SCHEMA = 'vetcare_dev'; // deployments are schema-scoped; `public` would hide schema bugs

/**
 * --full: seed the demo dataset and run the ENTIRE e2e suite (462 tests) instead of just the
 * @critical journeys. Far too slow for a push gate, but it gives the older specs - which need a
 * seeded, already-running app and were wired to nothing - a real way to be executed on demand:
 *   cd backend && npm run verify:runtime:full
 */
const FULL = process.argv.includes('--full');

const RED = '\x1b[31m', GREEN = '\x1b[32m', CYAN = '\x1b[36m', YELLOW = '\x1b[33m';
const DIM = '\x1b[2m', RESET = '\x1b[0m';

const log = m => console.log(m);
const step = m => process.stdout.write(`  ${m} ... `);
const ok = (extra = '') => console.log(`${GREEN}✓${RESET}${extra ? ` ${DIM}${extra}${RESET}` : ''}`);
const bad = () => console.log(`${RED}✗${RESET}`);

// ── Locate PostgreSQL binaries ────────────────────────────────────────────
function findPgBin() {
  if (process.env.PGBIN && fs.existsSync(path.join(process.env.PGBIN, 'initdb.exe')) ||
      process.env.PGBIN && fs.existsSync(path.join(process.env.PGBIN, 'initdb'))) {
    return process.env.PGBIN;
  }
  const candidates = [];
  // Windows default installs, newest major first
  for (const drive of ['C:', 'D:', 'E:', 'F:']) {
    for (const major of [18, 17, 16, 15, 14, 13]) {
      candidates.push(`${drive}\\Program Files\\PostgreSQL\\${major}\\bin`);
    }
  }
  // POSIX - enumerate whatever major versions are actually installed (newest first) rather
  // than guessing, so a CI runner that ships PG 17 or 18 is found without editing this list.
  try {
    const base = '/usr/lib/postgresql';
    for (const v of fs.readdirSync(base).sort((a, b) => parseInt(b, 10) - parseInt(a, 10))) {
      candidates.push(path.join(base, v, 'bin'));
    }
  } catch { /* not a Debian-style layout */ }
  candidates.push('/usr/local/bin', '/usr/bin', '/opt/homebrew/bin');

  for (const dir of candidates) {
    const exe = process.platform === 'win32' ? 'initdb.exe' : 'initdb';
    if (fs.existsSync(path.join(dir, exe))) return dir;
  }
  return null;
}

const PGBIN = findPgBin();
const pg = name => path.join(PGBIN, process.platform === 'win32' ? `${name}.exe` : name);

// ── Pick a free TCP port ──────────────────────────────────────────────────
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── Cluster lifecycle ─────────────────────────────────────────────────────
let DATA_DIR = null;
let PG_PORT = null;
let pgProc = null;
let PG_LOG = null;
// Held open for the server's stdout/stderr. MUST be closed before the data dir is deleted:
// while this fd is open, Node itself has a handle on postgres.log, so rmSync fails on Windows
// no matter how many times it retries - which is why every run used to strand its cluster.
let PG_LOG_FD = null;
let serverProc = null;
let serverLog = ''; // module level so the crash report can print the server's last output

function pgRun(bin, args, opts = {}) {
  // maxBuffer: a full-schema snapshot is megabytes of JSON; the 1MB default throws ENOBUFS.
  // windowsHide: psql/initdb/pg_ctl are console executables, and Node's default
  // (windowsHide: false) pops a real console window for each one. This helper runs dozens of
  // times per verification, so without it the developer's screen fills with command prompts
  // they cannot type into and cannot dismiss. Nothing here is interactive - all output is
  // piped back and rendered by this script.
  return execFileSync(pg(bin), args,
    { encoding: 'utf8', stdio: 'pipe', timeout: 180000, maxBuffer: 128 * 1024 * 1024,
      windowsHide: true, ...opts });
}

function psql(db, sqlOrFile, { file = false, singleTx = false } = {}) {
  const args = ['-h', '127.0.0.1', '-p', String(PG_PORT), '-U', 'postgres', '-d', db,
    '-v', 'ON_ERROR_STOP=1', '-q', '-X'];
  if (singleTx) args.push('--single-transaction');
  if (file) args.push('-f', sqlOrFile);
  else args.push('-c', sqlOrFile);
  return pgRun('psql', args);
}

/**
 * Runs a child process WITHOUT blocking this process's event loop, and resolves/rejects with its
 * captured output. This matters: the harness server's stdout/stderr are pipes that THIS process
 * drains through event handlers. A synchronous call (execFileSync) freezes that draining, the
 * server's console pipe fills after ~64KB of request logging, the server blocks on its next log
 * line and every request hangs - which looked exactly like "the app froze" during the whole-app
 * browser sweep. Never wait synchronously for anything while the server is up.
 */
function runAsync(file, args, { cwd, env, timeout }) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    const timer = setTimeout(() => {
      killTree(child);
      reject(Object.assign(new Error(`timed out after ${timeout}ms`), { stdout, stderr }));
    }, timeout);
    child.stdout.on('data', d => { stdout += d.toString(); });
    child.stderr.on('data', d => { stderr += d.toString(); });
    child.on('error', e => { clearTimeout(timer); reject(Object.assign(e, { stdout, stderr })); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else reject(Object.assign(new Error(`exited with code ${code}`), { stdout, stderr }));
    });
  });
}

function killTree(proc) {
  if (!proc || proc.killed) return;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'],
        { stdio: 'ignore', windowsHide: true });
    } else {
      process.kill(proc.pid, 'SIGKILL');
    }
  } catch { /* already gone */ }
}

function psqlJson(db, sql) {
  // -A (unaligned) + -t (tuples only) are REQUIRED: psql's default aligned output wraps long
  // values across lines with '+' continuation markers, which shreds the JSON.
  const out = pgRun('psql', ['-h', '127.0.0.1', '-p', String(PG_PORT), '-U', 'postgres', '-d', db,
    '-v', 'ON_ERROR_STOP=1', '-X', '-A', '-t',
    '-c', `SELECT COALESCE(json_agg(t), '[]'::json)::text FROM (${sql}) t;`]);
  return JSON.parse(out.trim() || '[]');
}

async function startCluster() {
  DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcare-verify-'));
  const dataPath = path.join(DATA_DIR, 'pgdata');
  pgRun('initdb', ['-D', dataPath, '-U', 'postgres', '-A', 'trust', '-E', 'UTF8'], { stdio: 'ignore' });
  PG_PORT = await freePort();

  // Spawn `postgres` directly rather than `pg_ctl start`: on Windows pg_ctl leaves the
  // long-lived server holding the inherited stdio pipes, so execFileSync never sees EOF and
  // blocks forever. Spawning directly also gives us a pid to kill.
  // UTC like Render, Neon and CI: a laptop's own zone would shift every CURRENT_TIMESTAMP after 18:30 India time into the next day
  const args = ['-D', dataPath, '-p', String(PG_PORT), '-c', 'listen_addresses=127.0.0.1', '-c', 'timezone=UTC', '-c', 'log_timezone=UTC'];

  // Debian/Ubuntu builds are compiled with a default unix_socket_directories of
  // /var/run/postgresql, which does not exist (or is not writable) for an unprivileged CI
  // user - postgres then exits immediately at startup. Point it at our own temp directory.
  // Windows has no unix sockets, so the option is POSIX-only.
  if (process.platform !== 'win32') {
    args.push('-c', `unix_socket_directories=${dataPath}`);
  }

  // Log to a file rather than 'ignore': when the server refuses to start, this file is the
  // ONLY explanation available, and swallowing it turns a one-line fix into a guessing game.
  PG_LOG = path.join(DATA_DIR, 'postgres.log');
  PG_LOG_FD = fs.openSync(PG_LOG, 'a');
  pgProc = spawn(pg('postgres'), args,
    // detached so KEEP_DB=1 can leave a live cluster behind for inspection after we exit
    // (on Windows a detached postgres can die at once with an empty log, so detach there only when it must outlive us)
    { stdio: ['ignore', PG_LOG_FD, PG_LOG_FD], windowsHide: true, detached: process.platform !== 'win32' || process.env.KEEP_DB === '1' });
  pgProc.unref();

  for (let i = 0; i < 360; i++) { // a loaded machine can need minutes to start a fresh cluster
    try {
      pgRun('pg_isready', ['-h', '127.0.0.1', '-p', String(PG_PORT)], { stdio: 'ignore', timeout: 5000 });
      return;
    } catch { await sleep(500); }
  }

  let why = '';
  try { why = fs.readFileSync(PG_LOG, 'utf8').trim().split('\n').slice(-15).join('\n'); } catch { /* no log */ }
  throw new Error(`PostgreSQL never became ready.\nServer log:\n${why || '(empty)'}`);
}

function stopEverything() {
  // KEEP_DB=1 leaves the cluster running so a failing run can actually be inspected.
  // Without this, the only evidence of what the database looked like is gone the moment the
  // gate exits - which turns every seed/FK question into guesswork.
  if (process.env.KEEP_DB === '1' && DATA_DIR) {
    killTree(serverProc);
    console.log(`\n  ${YELLOW}KEEP_DB=1 - cluster left running for inspection${RESET}`);
    console.log(`  psql -h 127.0.0.1 -p ${PG_PORT} -U postgres -d verifydb`);
    console.log(`  data dir: ${DATA_DIR}`);
    console.log(`  stop it with: taskkill /pid ${pgProc && pgProc.pid} /T /F\n`);
    return;
  }
  killTree(serverProc);
  // Ask postgres to stop ITSELF first: the postmaster then ends its own workers (io_worker,
  // autovacuum, checkpointer...). A bare `taskkill /T` only sees the children that exist at that
  // instant, and on a busy PC it left io_worker processes alive after every run - orphaned, holding
  // memory, and the cause of stray console windows. taskkill stays as the backstop.
  if (DATA_DIR && pgProc && !pgProc.killed) {
    try {
      pgRun('pg_ctl', ['stop', '-D', path.join(DATA_DIR, 'pgdata'), '-m', 'immediate', '-w', '-t', '20'],
        { stdio: 'ignore', timeout: 30000 });
    } catch { /* already stopped, or never fully started */ }
  }
  killTree(pgProc);
  // Release our own handle on postgres.log before trying to delete the directory that holds it.
  if (PG_LOG_FD !== null) {
    try { fs.closeSync(PG_LOG_FD); } catch { /* already closed */ }
    PG_LOG_FD = null;
  }
  if (DATA_DIR) {
    // Windows holds file locks for a moment after the kill, so the retries have to WAIT.
    // They previously ran back-to-back with no delay, so all 8 attempts finished inside a
    // millisecond and every failing run stranded a ~78 MB cluster in %TEMP% forever.
    // Teardown is synchronous (it runs from a finally/exit path), hence the Atomics sleep.
    let removed = false;
    for (let i = 0; i < 8 && !removed; i++) {
      try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); removed = true; }
      catch {
        try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250); } catch { /* noop */ }
      }
    }
    if (!removed) {
      console.log(`  ${YELLOW}note:${RESET} could not delete ${DATA_DIR} - remove it manually.`);
    }
  }
}

// ── Schema snapshot (the drift detector) ──────────────────────────────────
function snapshot(db) {
  const constraints = psqlJson(db, `
    SELECT c.relname AS tbl, con.conname AS name, pg_get_constraintdef(con.oid) AS def
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = '${SCHEMA}'
    ORDER BY 1, 2, 3`);
  // data_type + is_nullable + column_default: a self-heal block that quietly changes a DEFAULT
  // (say, a status column's initial value) is the same class of silent drift as a CHECK rewrite,
  // and would otherwise slip through this gate.
  const columns = psqlJson(db, `
    SELECT table_name AS tbl, column_name AS name,
           data_type || ' | nullable=' || is_nullable ||
             ' | default=' || COALESCE(column_default, '(none)') AS def
    FROM information_schema.columns
    WHERE table_schema = '${SCHEMA}'
    ORDER BY 1, 2`);
  return { constraints, columns };
}

/**
 * Compares two snapshots. ADDITIONS are fine - the legacy self-heal legitimately creates
 * objects that init.sql predates. CHANGES and REMOVALS are not: those mean startup code
 * overwrote what a tracked migration established, which is invisible in every static check
 * and in the migration log.
 */
/**
 * Element ORDER inside `= ANY (ARRAY[...])` carries no meaning - a rebuilt CHECK listing the
 * same values in a different order is semantically identical. Sort them so the diff reports
 * only genuine changes (a value added or, far more dangerously, dropped).
 */
function normalizeDef(def) {
  return String(def).replace(/ARRAY\[([^\]]*)\]/g, (_, inner) => {
    const parts = inner.split(',').map(s => s.trim()).filter(Boolean).sort();
    return `ARRAY[${parts.join(', ')}]`;
  });
}

function diffSnapshots(before, after) {
  const problems = [];
  for (const kind of ['constraints', 'columns']) {
    const key = r => `${r.tbl}.${r.name}`;
    const afterMap = new Map(after[kind].map(r => [key(r), r.def]));
    for (const row of before[kind]) {
      const k = key(row);
      if (!afterMap.has(k)) {
        problems.push({ kind, key: k, was: row.def, now: '(REMOVED by server startup)' });
      } else if (normalizeDef(afterMap.get(k)) !== normalizeDef(row.def)) {
        problems.push({ kind, key: k, was: row.def, now: afterMap.get(k) });
      }
    }
  }
  return problems;
}

// ── Registerable roles, parsed from the Joi schema (single source of truth) ──
function registerableRoles() {
  // registerSchema lives in validation/auth.ts, not validation.ts directly, since 2026-11-13
  // (validation.ts split into validation/<module>.ts - validation.ts is now just a barrel).
  const src = fs.readFileSync(path.join(BACKEND, 'src', 'middleware', 'validation', 'auth.ts'), 'utf8');
  // The register schema's role field, e.g.
  //   role: Joi.string().valid('pet_owner', 'farmer', ..., 'groomer').default('pet_owner')
  const m = src.match(/role:\s*Joi\.string\(\)\s*\.valid\(([^)]*)\)\s*\.default\(/);
  if (!m) throw new Error('Could not parse the registration role list from validation/auth.ts - ' +
    'if the schema was refactored, update registerableRoles() so this stays in sync.');
  const roles = [...m[1].matchAll(/'([a-z_]+)'/g)].map(x => x[1]);
  if (roles.length === 0) throw new Error('Parsed an empty role list from validation.ts');
  return roles;
}

/**
 * Waits for the startup demo seed to FINISH.
 *
 * SEED_ON_STARTUP=true (set on vetcare-dev and vetcare-demo) makes fixDemoPasswords apply
 * large chunks of docker/seed-demo-data.sql through the app pool, long after /health goes
 * green. While that runs the server is effectively unavailable - navigations time out and the
 * browser phase fails for reasons that have nothing to do with the app. index.ts logs a
 * definitive marker when it is done, so wait for that rather than guessing.
 *
 * Returns { done, succeeded, failed }, counts taken from the seeder summary line.
 * "Seed complete: N succeeded, M failed" line.
 */
async function waitForSeedComplete(getLog, budgetMs = 300000) {
  const deadline = Date.now() + budgetMs;
  while (Date.now() < deadline) {
    const logText = getLog();
    if (/fixDemoPasswords completed successfully|Demo data fix failed/i.test(logText)) {
      const m = logText.match(/Seed complete: (\d+) succeeded, (\d+) failed/);
      return { done: true, succeeded: m ? Number(m[1]) : null, failed: m ? Number(m[2]) : null };
    }
    await sleep(1000);
  }
  return { done: false, succeeded: null, failed: null };
}
/**
 * Waits until the server is not just UP but IDLE.
 *
 * Health can go green long before startup work has finished. Demo seeding in particular keeps
 * running in the background, saturating the DB and the event loop - requests then queue for
 * tens of seconds and Playwright reports navigation timeouts that look like app bugs. Requiring
 * several consecutive FAST health responses waits that storm out without needing to know
 * anything about what the server is busy with.
 */
async function waitForServerQuiet(port, { needed = 3, fastMs = 1500, budgetMs = 240000 } = {}) {
  const deadline = Date.now() + budgetMs;
  let streak = 0;
  while (Date.now() < deadline) {
    const t0 = Date.now();
    let good = false;
    try {
      const ctl = AbortSignal.timeout(fastMs);
      const r = await fetch(`http://127.0.0.1:${port}/api/v1/health`, { signal: ctl });
      good = r.status === 200 && (Date.now() - t0) < fastMs;
    } catch { good = false; }
    streak = good ? streak + 1 : 0;
    if (streak >= needed) return true;
    await sleep(1000);
  }
  return false;
}

// ── HTTP helper (no external deps) ────────────────────────────────────────
async function http(method, url, body, token, extra) {
  const headers = { 'Content-Type': 'application/json', ...(extra || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  // The server closes an idle keep-alive connection after 5 s; this script can sit that long between requests (psql calls on a slow
  // machine), and the next fetch then reuses a dead socket and fails with a bare "fetch failed" before the request reaches the server.
  // Retry ONCE, and only for that socket-level failure (never for an HTTP answer), so a real outage still fails the run.
  let res;
  for (let attempt = 0; ; attempt++) {
    try {
      res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
      break;
    } catch (e) {
      const code = e && e.cause && (e.cause.code || e.cause.name);
      if (attempt >= 1 || !['ECONNRESET', 'UND_ERR_SOCKET', 'EPIPE', 'SocketError'].includes(code)) throw e;
    }
  }
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, json };
}

// ── Main ──────────────────────────────────────────────────────────────────
(async function main() {
  if (process.env.SKIP_RUNTIME_VERIFY === '1') {
    log(`${YELLOW}⚠ Runtime Verification SKIPPED via SKIP_RUNTIME_VERIFY=1.${RESET}`);
    log(`${YELLOW}  Static checks cannot see SQL or startup behaviour. Justify this in the commit message.${RESET}`);
    process.exit(0);
  }

  log(`\n${CYAN}━━━ Runtime Verification (real Postgres + real server) ━━━${RESET}\n`);

  if (!PGBIN) {
    log(`${RED}✗ No local PostgreSQL found.${RESET}`);
    log(`  This gate runs the schema and the server for real; it cannot be faked.`);
    log(`  Install PostgreSQL, or point PGBIN at its bin directory:`);
    log(`    ${DIM}PGBIN="C:\\Program Files\\PostgreSQL\\18\\bin" npm run verify:runtime${RESET}`);
    log(`  Emergency override (explain it in the commit): ${DIM}SKIP_RUNTIME_VERIFY=1${RESET}\n`);
    process.exit(1);
  }

  const distEntry = path.join(BACKEND, 'dist', 'index.js');
  if (!fs.existsSync(distEntry)) {
    log(`${RED}✗ backend/dist not built - run \`npm run build\` in backend/ first.${RESET}\n`);
    process.exit(1);
  }
  // A stale build verifies the PREVIOUS code, not the change in front of you (2026-11-18: a new search
  // clause "failed" because dist was one push old). Refuse to run against a build older than the source.
  {
    const newest = (dir) => {
      let latest = 0;
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        latest = Math.max(latest, e.isDirectory() ? newest(p) : fs.statSync(p).mtimeMs);
      }
      return latest;
    };
    const srcTime = newest(path.join(BACKEND, 'src'));
    const distTime = fs.statSync(distEntry).mtimeMs;
    if (srcTime > distTime + 1000) {
      log(`${RED}✗ backend/dist is older than backend/src - it would verify the previous code.${RESET}`);
      log(`  Run \`npm run build\` in backend/ first, then verify again.\n`);
      process.exit(1);
    }
  }

  let failed = false;
  const fail = (title, detailLines = []) => {
    failed = true;
    bad();
    log(`\n${RED}  ${title}${RESET}`);
    for (const l of detailLines) log(`    ${DIM}${l}${RESET}`);
    log('');
  };

  try {
    step(`Starting throwaway PostgreSQL ${DIM}(${PGBIN})${RESET}`);
    await startCluster();
    psql('postgres', 'CREATE DATABASE verifydb');
    psql('verifydb', `CREATE SCHEMA ${SCHEMA}`);
    ok(`port ${PG_PORT}`);

    // ── PHASE 1: fresh install, atomic like production ──
    step('PHASE 1  init.sql (single transaction, fresh install)');
    const scoped = path.join(DATA_DIR, 'init_scoped.sql');
    fs.writeFileSync(scoped,
      `SET search_path TO ${SCHEMA}, public;\n` + fs.readFileSync(INIT_SQL, 'utf8'));
    try {
      psql('verifydb', scoped, { file: true, singleTx: true });
      ok();
    } catch (e) {
      fail('init.sql failed - a fresh deploy would end up with NO schema at all (atomic apply).',
        // The real ERROR lines first: the harmless NOTICEs ("trigger ... does not exist, skipping") used to fill all 12 lines.
        (() => {
          const lines = String(e.stderr || e.message).split('\n').filter(Boolean);
          const errs = lines.filter(l => /ERROR|FATAL|LINE \d|DETAIL|HINT/.test(l));
          return (errs.length ? errs : lines).slice(0, 12);
        })());
    }

    // ── PHASE 2: upgrade path ──
    if (!failed) {
      const files = fs.readdirSync(MIGRATIONS_DIR).filter(f => f.endsWith('.sql')).sort();
      step(`PHASE 2  ${files.length} migration(s), in order`);
      const broken = [];
      for (const f of files) {
        const tmp = path.join(DATA_DIR, 'mig.sql');
        fs.writeFileSync(tmp,
          `SET search_path TO ${SCHEMA}, public;\n` + fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8'));
        try {
          psql('verifydb', tmp, { file: true, singleTx: true });
        } catch (e) {
          broken.push(`${f}: ${String(e.stderr || e.message).split('\n').filter(Boolean)[0] || 'failed'}`);
        }
      }
      if (broken.length) fail(`${broken.length} migration(s) failed on a real database.`, broken);
      else ok();
    }

    // ── PHASE 3/4/5: snapshot → boot → drift ──
    let baseline = null;
    let port = null;
    let serverHealthy = false;
    serverLog = '';
    if (!failed) {
      step('PHASE 3  Schema snapshot (before the server has ever connected)');
      baseline = snapshot('verifydb');
      ok(`${baseline.constraints.length} constraints, ${baseline.columns.length} columns`);
      // PHASE 6y (VPR-015) reads this: what a fresh install (init.sql + migrations, no seed, no server boot yet) holds.
      try { globalThis.__vprProtocolsBeforeSeed = Number(psqlJson('verifydb', `SELECT COUNT(*)::int AS n FROM ${SCHEMA}.vaccine_protocols`)[0]?.n); }
      catch (e) { globalThis.__vprProtocolsBeforeSeed = `error: ${String(e.stderr || e.message).split('\n')[0]}`; }

      step('PHASE 4  Booting the real compiled server');
      port = await freePort();
      serverProc = spawn(process.execPath, [distEntry], {
        cwd: BACKEND,
        detached: process.platform !== 'win32',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: globalThis.__serverEnv = {
          ...process.env,
          // Individual params, NOT DATABASE_URL: config forces SSL whenever DATABASE_URL is
          // set, and a local cluster rejects SSL.
          GROQ_API_KEY: '', OPENAI_API_KEY: '', // never call a real AI provider from a verification run
          DATABASE_URL: '', DB_HOST: '127.0.0.1', DB_PORT: String(PG_PORT),
          DB_USER: 'postgres', DB_PASSWORD: '', DB_NAME: 'verifydb', DB_SCHEMA: SCHEMA,
          MOCK_DB: 'false', MOCK_REDIS: 'true',
                    // Seeding is ON for every run, not just --full: SEED_ON_STARTUP=true is set on BOTH
          // live environments (vetcare-dev and vetcare-demo), so a broken demo seed breaks them
          // both - and the gate used to run with it off, which meant it could never have caught
          // that. PHASE 6b below asserts the seeded demo accounts can actually log in.
          SEED_ON_STARTUP: 'true', FORCE_RESEED: 'false',
          // Never let a verification run touch a real provider - a unit test once sent a REAL
          // email through the developer's Gmail (2026-07-10). Blanking these forces log-only.
          RESEND_API_KEY: '', SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '',
          FEATURE_EMAIL_NOTIFICATIONS: 'false',
          ENABLE_SELF_PING: 'false',
          // Pass through so the gate can be run BOTH ways:
          //   normal        → proves production behaviour (self-heal on) still works
          //   =true         → proves init.sql + migrations alone are sufficient, which is the
          //                   evidence needed before the self-heal can actually be deleted
          DISABLE_LEGACY_SELFHEAL: process.env.DISABLE_LEGACY_SELFHEAL || '',
          // The gate legitimately authenticates far more than a human would from one IP:
          // every role registers, every seeded demo account logs in, then Playwright does it
          // all again through the UI. The production default (15 per 15 min) would 429 midway
          // and surface as phantom failures. Defaults in app.ts are untouched - this is an
          // opt-in override for the verification run only.
          AUTH_RATE_LIMIT_MAX: '100000', AUTH_RATE_LIMIT_WINDOW_MS: '60000',
          // Same reason, for the whole-app sweep that opens every screen of every role.
          API_RATE_LIMIT_MAX: '1000000', SENSITIVE_RATE_LIMIT_MAX: '1000000',
          // The browser runs over plain http on 127.0.0.1; WebKit would upgrade every sub-request to https (see app.ts).
          CSP_ALLOW_HTTP: '1',
          PORT: String(port), NODE_ENV: 'development',
        },
      });
      serverProc.stdout.on('data', d => { serverLog += d.toString(); });
      serverProc.stderr.on('data', d => { serverLog += d.toString(); });
      serverProc.on('error', e => { serverLog += `\nSPAWN ERROR: ${e.message}\n`; });
      serverProc.on('exit', (code, sig) => { serverLog += `\nSERVER EXITED early (code=${code} signal=${sig})\n`; });

      let healthy = false;
      let lastHealthErr = '';
      for (let i = 0; i < 900; i++) { // a loaded machine can need many minutes to start the server
        try {
          const r = await fetch(`http://127.0.0.1:${port}/api/v1/health`);
          if (r.status === 200) { healthy = true; serverHealthy = true; break; }
          lastHealthErr = `health returned HTTP ${r.status}`;
        } catch (e) { lastHealthErr = e.message; }
        await sleep(1000);
      }
      if (!healthy) {
        const detail = serverLog.split('\n').filter(Boolean).slice(-25);
        detail.push(`last health probe: ${lastHealthErr}`);
        if (serverLog.trim() === '') detail.push('(server produced NO output at all)');
        fail('Server never became healthy against a real database.', detail);
      } else {
        ok();

        // ── PHASE 4b: the demo seed ──
        // Seeding keeps running long after /health goes green, and every later phase races it
        // unless we wait for the marker index.ts logs when it finishes.
        step('PHASE 4b Demo seed applied cleanly');
        const seed = await waitForSeedComplete(() => serverLog);
        if (!seed.done) {
          fail('Demo seed never finished within 5 minutes.',
            ['SEED_ON_STARTUP=true is set on vetcare-dev and vetcare-demo, so this runs on every',
             'boot there too. A seed that never completes leaves those environments half-populated.']);
        } else if (seed.failed) {
          const bad = serverLog.split('\n')
            .filter(l => /Seed: ⚠/.test(l))
            // Capture up to the winston metadata blob, NOT [^"]+ - Postgres messages contain quoted
            // identifiers (relation "bookings"), so that pattern cut every error at the first quote
            // and hid the constraint name that identifies the problem.
            .map(l => (l.match(/Seed: ⚠ (.+?)(?= {"service")/) || [, l])[1].trim());
          fail(`Demo seed applied with ${seed.failed} failed section(s) (${seed.succeeded} succeeded).`,
            [...new Set(bad)].slice(0, 15).concat([
              '',
              'These sections are silently skipped on vetcare-dev and vetcare-demo too, so those',
              'environments are running with incomplete demo data. Fix docker/seed-demo-data.sql.']));
        } else {
          ok(`${seed.succeeded} sections`);
        }

        // Even after the seed reports done, give the event loop a moment to drain before the
        // browser phase drives it.
        const quiet = await waitForServerQuiet(port);
        if (!quiet) {
          fail('Server never became idle after startup.',
            ['Health stayed slow for 4 minutes - something is still saturating it.',
             'Later phases would race it and fail misleadingly.',
             '--- the last server log lines (what it was busy with) ---',
             ...serverLog.split('\n').filter(l => l.trim()).slice(-25).map(l => l.replace(/\x1b\[[0-9;]*m/g, '').slice(0, 220))]);
        }

        step('PHASE 5  Schema drift after startup');
        const problems = diffSnapshots(baseline, snapshot('verifydb'));
        if (problems.length) {
          const lines = [];
          for (const p of problems.slice(0, 10)) {
            lines.push(`${p.key}`);
            lines.push(`   migrations set: ${p.was}`);
            lines.push(`   after startup:  ${p.now}`);
          }
          if (problems.length > 10) lines.push(`... and ${problems.length - 10} more`);
          lines.push('');
          lines.push('Server startup code overwrote schema that a tracked migration established.');
          lines.push('Look in backend/src/utils/database/ (ensureSchemaPublic.ts, ensurePaymentModuleSchema.ts, seed/phase*.ts):');
          lines.push('those blocks run on EVERY boot, AFTER migrations, and are not tracked.');
          fail(`${problems.length} schema object(s) CHANGED or REMOVED by server startup.`, lines);
        } else {
          ok('migrations survived startup');
        }
      }
    }

    // ── PHASE 6: HTTP smoke over the real API ──
    // Runs even if PHASE 5 failed: drift and user-facing breakage are independent diagnostics,
    // and seeing both ("the constraint was reverted" AND "so this role cannot register") makes
    // the cause-and-effect obvious instead of leaving it to be inferred.
    // Farm records and nutrition are dark-launched flags the server caches for 60 s. Switch them on BEFORE any phase calls
    // the API, so a probe in an earlier phase cannot leave "off" cached for the journeys that need the modules.
    if (serverHealthy && port) {
      try {
        psql('verifydb', `SET search_path TO ${SCHEMA}, public;
          INSERT INTO system_settings (key, value, description) VALUES ('farm.records.enabled', 'true', 'enabled by runtime-verify before PHASE 6')
          ON CONFLICT (key) DO UPDATE SET value = 'true';
          INSERT INTO system_settings (key, value, description) VALUES ('nutrition.enabled', 'true', 'enabled by runtime-verify before PHASE 6')
          ON CONFLICT (key) DO UPDATE SET value = 'true';`);
      } catch { /* each phase that needs a flag reports it itself */ }
    }

    if (serverHealthy && port) {
      const roles = registerableRoles();
      step(`PHASE 6  Registering all ${roles.length} self-registerable role(s)`);
      const problems = [];
      const base = `http://127.0.0.1:${port}/api/v1`;

      // A mobile number is a login identifier now: unique per account, and a real Indian mobile (starts 6-9).
      let mobileSeq = Math.floor(Date.now() / 1000) % 100000000;
      const uniqueMobile = () => `9${String(mobileSeq++).padStart(9, '0')}`;
      for (const role of roles) {
        // Fixtures must satisfy the real Joi rules: a resolvable-looking TLD, and names
        // letters, spaces and . ' - only (so no underscores from the role slug).
        const safeName = role.replace(/_/g, ' ');
        const email = `verify.${role.replace(/_/g, '.')}.${Date.now()}@example.com`;
        const body = {
          firstName: 'Verify', lastName: safeName, email, phone: uniqueMobile(),
          password: 'Password1', confirmPassword: 'Password1', role, acceptTerms: true,
        };
        if (role === 'veterinarian') body.licenseNumber = 'VERIFY-LIC-1';

        // A refused form names the fields to fix by key (utils/formRefusal), never the validator's technical text.
        if (role === 'pet_owner') {
          // First name is asked for; a last name is not (owner 2026-12-17). The refused form changes nothing.
          const bad = await http('POST', `${base}/auth/register`, { ...body, firstName: undefined });
          if (bad.status !== 400 || bad.json?.error?.code !== 'FORM_MISSING' || bad.json?.error?.params?.fields !== 'firstName') {
            problems.push(`a registration without a first name must answer FORM_MISSING for firstName (got ${bad.status} ${JSON.stringify(bad.json?.error)})`);
          }
        }

        const reg = await http('POST', `${base}/auth/register`, body);
        if (reg.status >= 400 || !reg.json?.success) {
          const detail = reg.json?.error?.details?.originalError || reg.json?.message || `HTTP ${reg.status}`;
          problems.push(`role '${role}' cannot register: ${detail}`);
          continue;
        }
        // Roles needing admin approval get no token - that is correct, not a failure.
        if (!reg.json?.data?.token) continue;

        const login = await http('POST', `${base}/auth/login`, { email, password: 'Password1' });
        if (login.status !== 200 || !login.json?.data?.token) {
          problems.push(`role '${role}' registered but cannot log in (HTTP ${login.status})`);
          continue;
        }
        const perms = await http('GET', `${base}/permissions/my`, null, login.json.data.token);
        if (perms.status !== 200 || !Array.isArray(perms.json?.data?.permissions)) {
          problems.push(`role '${role}' cannot read its permissions (HTTP ${perms.status})`);
        } else if (perms.json.data.permissions.length === 0) {
          problems.push(`role '${role}' resolves to ZERO permissions - it would see an empty app`);
        }
      }

      if (problems.length) {
        fail(`${problems.length} role(s) are broken end-to-end.`, problems);
      } else {
        ok(roles.join(', '));
      }
    }

    // ── PHASE 6b: the seeded demo accounts ──
    // vetcare-dev and vetcare-demo both run SEED_ON_STARTUP=true, so the demo dataset IS a
    // production code path for them. A seed that fails to apply, or password hashes that never
    // get fixed up, locks every demo account out - and no static check can see it. Credentials
    // are read from frontend/e2e/constants.ts so this stays in step with the e2e suite that
    // depends on exactly these accounts.
    if (serverHealthy && port) {
      step('PHASE 6b Seeded demo accounts can log in');
      const base = `http://127.0.0.1:${port}/api/v1`;
      let seeded = [];
      try {
        const src = fs.readFileSync(
          path.join(ROOT, 'frontend', 'e2e', 'constants.ts'), 'utf8');
        const block = src.slice(src.indexOf('export const USERS'), src.indexOf('} as const'));
        seeded = [...block.matchAll(/email:\s*'([^']+)',\s*password:\s*'([^']+)'/g)]
          .map(m => ({ email: m[1], password: m[2] }));
      } catch (e) {
        seeded = [];
      }

      if (seeded.length === 0) {
        fail('Could not read demo credentials from frontend/e2e/constants.ts.',
          ['If USERS was refactored, update PHASE 6b so seed verification keeps working.']);
      } else {
        const broken = [];
        for (const u of seeded) {
          const r = await http('POST', `${base}/auth/login`, { email: u.email, password: u.password });
          if (r.status !== 200 || !r.json?.data?.token) {
            broken.push(`${u.email}: HTTP ${r.status} ${r.json?.message || r.json?.error?.message || ''}`.trim());
          }
        }
        if (broken.length) {
          fail(`${broken.length}/${seeded.length} seeded demo account(s) cannot log in.`,
            [...broken, '', 'The demo seed is a live code path - SEED_ON_STARTUP=true on both',
              'vetcare-dev and vetcare-demo. These accounts are also what the e2e suite uses.']);
        } else {
          ok(`${seeded.length} accounts`);
        }
      }
    }

    // ── PHASE 6u: one business date (TEC-12, migration 083) - "today" does not depend on the database session's time zone ──
    if (serverHealthy && port) {
      step('PHASE 6u Business date: India time by default, whatever the session zone, and it follows the setting');
      const q = (zone, setting) => psql('verifydb', `SET search_path TO ${SCHEMA}, public; SET TIME ZONE '${zone}'; BEGIN;${setting ? ` UPDATE system_settings SET value = '${setting}' WHERE key = 'display.businessTimezone';` : ''} SELECT 'DAY=' || app_today()::text; ROLLBACK;`);
      const got = (out) => (String(out).match(/DAY=([0-9]{4}-[0-9]{2}-[0-9]{2})/) || [])[1];
      const inZone = (z) => new Intl.DateTimeFormat('en-CA', { timeZone: z, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      const bad = [];
      for (const zone of ['UTC', 'Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
        const day = got(q(zone));
        if (day !== bizDay(0)) bad.push(`session ${zone}: app_today() = ${day}, India date = ${bizDay(0)}`);
      }
      for (const z of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
        const day = got(q('UTC', z));
        if (day !== inZone(z)) bad.push(`setting ${z}: app_today() = ${day}, expected ${inZone(z)}`);
      }
      const pub = await http('GET', `http://127.0.0.1:${port}/api/v1/settings/public`);
      if (!(pub.json?.data || []).some((x) => x.key === 'display.businessTimezone')) bad.push('the public settings do not carry display.businessTimezone');
      // app_today() runs once per row in due lists and statistics, so it must stay cheap (migration 084).
      const started = Date.now();
      psql('verifydb', `SET search_path TO ${SCHEMA}, public; SELECT count(*) FROM generate_series(1, 500) g WHERE current_date + g > app_today();`);
      if (Date.now() - started > 10000) bad.push(`500 rows compared with app_today() took ${Date.now() - started} ms`);
      // A value that is not a time zone is refused where it is written.
      let accepted = true;
      try { accepted = !/Not a time zone/.test(String(q('UTC', 'Nowhere/Nothing'))); } catch { accepted = false; }
      if (accepted) bad.push('the database accepted a business time zone that does not exist');
      if (bad.length) fail('The business date is wrong.', bad); else ok();
    }

    // ── PHASE 6c: the AI assistant can read the user's own data ──
    // buildUserContext() swallowed its own SQL errors, so a wrong column name left the assistant
    // knowing NOTHING about the user's animals while every static check and every screen stayed green
    // (2026-11-17). A seeded farmer with animals asks about one; the server must build the context.
    if (serverHealthy && port) {
      step('PHASE 6c AI assistant builds a farmer\'s context');
      const apiBase = `http://127.0.0.1:${port}/api/v1`;
      const mark = serverLog.length;
      const login = await http('POST', `${apiBase}/auth/login`, { email: 'tom.wilson@example.com', password: 'Demo@123' });
      const token = login.json?.data?.token;
      if (!token) {
        fail('Could not sign in as the seeded demo farmer to test the AI assistant.', [`HTTP ${login.status}`]);
      } else {
        const sess = await http('POST', `${apiBase}/ai-copilot/sessions`, { title: 'verify' }, token);
        const sessionId = sess.json?.data?.id || sess.json?.data?.session?.id;
        const sent = sessionId
          ? await http('POST', `${apiBase}/ai-copilot/sessions/${sessionId}/messages`, { content: 'How is Bessie doing in health?' }, token)
          : sess;
        const newLog = serverLog.slice(mark);
        const ctxFail = newLog.split('\n').filter(l => /Failed to build user context for AI/.test(l)).map(l => l.replace(/\x1b\[[0-9;]*m/g, '').slice(-200));
        if (!sessionId || sent.status >= 400) {
          fail('The AI assistant did not answer a seeded farmer.', [`session: HTTP ${sess.status}`, `message: HTTP ${sent.status} ${JSON.stringify(sent.json || {}).slice(0, 200)}`]);
        } else if (ctxFail.length) {
          fail('The AI assistant could not build the user\'s context (it would answer knowing nothing about their animals).', ctxFail);
        } else {
          ok('context built from the real schema');
        }
      }
    }

    // ── PHASE 6d: the marketplace, end to end on the real schema ──
    // The marketplace builds its SQL from many optional filters (place, age, search in any script, distance)
    // and from a privacy rule (a stranger gets a ~1 km pin and a masked phone, never the exact spot or the
    // number). Unit tests mock the database, so only a real query proves the SQL is valid and the rule holds.
    if (serverHealthy && port) {
      step('PHASE 6d Marketplace filters, search, privacy and contact reveal');
      const apiBase = `http://127.0.0.1:${port}/api/v1`;
      const mark = serverLog.length;
      const problems = [];
      const seller = await http('POST', `${apiBase}/auth/login`, { email: 'tom.wilson@example.com', password: 'Demo@123' });
      const buyer = await http('POST', `${apiBase}/auth/login`, { email: 'maria.garcia@sunrisefarm.com', password: 'Demo@123' });
      const sTok = seller.json?.data?.token;
      const bTok = buyer.json?.data?.token;
      if (!sTok || !bTok) {
        problems.push(`could not sign in the two seeded farmers (seller HTTP ${seller.status}, buyer HTTP ${buyer.status})`);
      } else {
        const unique = `VerifyBreed${Date.now()}`;
        // category 'feed' goes live without the moderation queue that animal listings wait in
        const created = await http('POST', `${apiBase}/marketplace/listings`, {
          title: `${unique} test listing`, description: 'runtime verification', category: 'feed', listingType: 'fixed_price', price: 1234,
          quantity: 1, unit: 'kg', species: 'cattle', breed: unique, animalAgeMonths: 24, contactPhone: '9876543210',
          state: 'Kerala', district: 'Thrissur', pincode: '680001', latitude: 10.523456, longitude: 76.214567,
        }, sTok);
        const listingId = created.json?.data?.id || created.json?.data?.listing?.id;
        if (created.status >= 300 || !listingId) {
          problems.push(`create listing: HTTP ${created.status} ${JSON.stringify(created.json || {}).slice(0, 200)}`);
        } else {
          const q = (o) => Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
          const allFilters = { search: unique, searchAliases: `${unique}|cattle`, state: 'Kerala', district: 'Thrissur', pincode: '680001',
            minAge: '12', maxAge: '36', minPrice: '1', maxPrice: '100000', userLat: '10.5', userLng: '76.2', radiusKm: '100', sortBy: 'distance' };
          const authed = await http('GET', `${apiBase}/marketplace/listings?${q(allFilters)}`, null, bTok);
          const pub = await http('GET', `${apiBase}/public/marketplace/listings?${q(allFilters)}`);
          for (const [name, r] of [['signed-in list', authed], ['public list', pub]]) {
            if (r.status !== 200) problems.push(`${name} with every filter: HTTP ${r.status} ${JSON.stringify(r.json || {}).slice(0, 200)}`);
          }
          const found = (authed.json?.data?.items || []).find(l => l.id === listingId);
          if (!found) {
            // Say what the listing actually looks like, so a failure is diagnosable from the log alone
            const one = await http('GET', `${apiBase}/marketplace/listings/${listingId}`, null, bTok);
            const d = one.json?.data || {};
            problems.push('the new listing was not found by search + state + district + pincode + age + distance (signed-in). '
              + `It reads back as: status=${d.status} approved=${d.admin_approved} breed=${d.breed} state=${d.state} district=${d.district} pincode=${d.pincode} age=${d.animal_age_months} price=${d.price} (HTTP ${one.status}); `
              + `the list returned ${(authed.json?.data?.items || []).length} item(s), total=${authed.json?.data?.total}`);
          }
          else {
            if ('latitude' in found || 'longitude' in found) problems.push('a stranger received the seller\'s EXACT latitude/longitude');
            if (found.map_lat === undefined || found.map_lng === undefined) problems.push('no rounded map pin (map_lat/map_lng) for a listing that has coordinates');
            if (found.contact_phone) problems.push('a stranger received the seller\'s full phone number in the list');
            if (!found.contact_phone_masked) problems.push('no masked phone in the list');
            if (found.distance_km === undefined || found.distance_km === null) problems.push('no distance_km although the buyer shared a position');
          }
          const pubFound = (pub.json?.data?.items || []).find(l => l.id === listingId);
          if (!pubFound) problems.push('the new listing was not found on the public list');
          else if ('latitude' in pubFound || 'contact_phone' in pubFound) problems.push('the public list exposes exact coordinates or a phone number');
          // a search that only matches through the alias list (the typed words match nothing in the text)
          const viaAlias = await http('GET', `${apiBase}/marketplace/listings?${q({ search: 'zzzznomatchzzzz', searchAliases: unique.toLowerCase() })}`, null, bTok);
          if (!(viaAlias.json?.data?.items || []).some(l => l.id === listingId)) {
            problems.push(`a search that matches only through searchAliases did not find the listing (HTTP ${viaAlias.status}, ${(viaAlias.json?.data?.items || []).length} item(s), total=${viaAlias.json?.data?.total}, ${JSON.stringify(viaAlias.json?.error || {}).slice(0, 200)})`);
          }

          const rev = await http('POST', `${apiBase}/marketplace/listings/${listingId}/reveal-contact`, { channel: 'call' }, bTok);
          if (rev.status !== 200 || rev.json?.data?.phone !== '9876543210') problems.push(`reveal-contact: HTTP ${rev.status} ${JSON.stringify(rev.json || {}).slice(0, 160)}`);
          const views = await http('GET', `${apiBase}/marketplace/listings/${listingId}/contact-views`, null, sTok);
          if (views.status !== 200 || (views.json?.data?.items || []).length !== 1) problems.push(`the seller's who-viewed list: HTTP ${views.status} ${JSON.stringify(views.json || {}).slice(0, 160)}`);
          const strangerViews = await http('GET', `${apiBase}/marketplace/listings/${listingId}/contact-views`, null, bTok);
          if (strangerViews.status !== 403) problems.push(`a non-seller could read the who-viewed list (HTTP ${strangerViews.status})`);
          const gone = await http('POST', `${apiBase}/marketplace/listings/00000000-0000-4000-8000-000000000000/reveal-contact`, { channel: 'call' }, bTok);
          if (gone.status !== 404 || !gone.json?.error?.message) problems.push(`reveal on a missing listing should be a plain 404 message, got HTTP ${gone.status}`);
          // my listings: the seller sees their own, including the exact spot
          const mine = await http('GET', `${apiBase}/marketplace/listings?sellerId=${seller.json?.data?.user?.id || ''}&status=&limit=100`, null, sTok);
          if (mine.status !== 200) problems.push(`the seller's own listing list: HTTP ${mine.status}`);
          await http('DELETE', `${apiBase}/marketplace/listings/${listingId}`, null, sTok);
        }
      }
      // TEC-08: the English text index cannot stem Indian scripts, so part of a word must still be found
      for (const [lang, title, part] of [['Tamil', 'நாட்டுமாட்டுத்தீவனம் விற்பனைக்கு', 'மாட்டுத்'], ['Hindi', 'पशुआहार बिक्री के लिए', 'आहार']]) {
        if (!sTok || !bTok) break;
        const made = await http('POST', `${apiBase}/marketplace/listings`, { title, description: 'runtime verification', category: 'feed', listingType: 'fixed_price', price: 100, quantity: 1, unit: 'kg', species: 'cattle', contactPhone: '9876543210', state: 'Kerala', district: 'Thrissur', pincode: '680001' }, sTok);
        const id = made.json?.data?.id || made.json?.data?.listing?.id;
        if (!id) { problems.push(`[${lang}] create listing: HTTP ${made.status} ${JSON.stringify(made.json || {}).slice(0, 160)}`); continue; }
        for (const [name, url, tok] of [['signed-in', 'marketplace/listings', bTok], ['public', 'public/marketplace/listings', undefined]]) {
          const r = await http('GET', `${apiBase}/${url}?search=${encodeURIComponent(part)}`, null, tok);
          if (!(r.json?.data?.items || []).some(l => l.id === id)) problems.push(`[${lang}] the ${name} search for part of a word did not find the listing (HTTP ${r.status})`);
        }
        await http('DELETE', `${apiBase}/marketplace/listings/${id}`, null, sTok);
      }
      const sqlErrs = serverLog.slice(mark).split('\n').filter(l => /error|ERROR/.test(l) && /marketplace|syntax|column|relation|parameter/i.test(l)).map(l => l.replace(/\x1b\[[0-9;]*m/g, '').slice(-200));
      if (problems.length || sqlErrs.length) fail('The marketplace misbehaves on the real schema.', [...problems, ...sqlErrs]);
      else ok('filters, search aliases, privacy and reveal verified');
    }

    // ── PHASE 6e: animal nutrition, every write path on the real schema (docs/NUTRITION_PLAN.md, migration 056) ──
    // Unit tests mock the database; only real queries prove the SQL (partial unique indexes, ON CONFLICT on an
    // expression index, write-through to animals / weight_history) and the access rule. A fresh pet owner adds a
    // dog, answers the missing facts, weighs and scores it, builds and saves a plan, logs a meal and an unsafe
    // treat; a stranger and an unbooked vet are refused in words.
    if (serverHealthy && port) {
      step('PHASE 6e Nutrition: facts, body history, plan, feeding, safety and access');
      const apiBase = `http://127.0.0.1:${port}/api/v1`;
      const mark = serverLog.length;
      const problems = [];
      try {
        psql('verifydb', `SET search_path TO ${SCHEMA}, public;
          INSERT INTO system_settings (key, value, description) VALUES ('nutrition.enabled', 'true', 'enabled by runtime-verify PHASE 6e')
          ON CONFLICT (key) DO UPDATE SET value = 'true';`);
      } catch { problems.push('could not switch nutrition.enabled on in the verification database'); }
      let seq = (Math.floor(Date.now() / 1000) % 100000000) + 7000;
      const signUp = async (role) => {
        const email = `verify.nutri.${role}.${Date.now()}.${seq}@example.com`;
        const body = { firstName: 'Nutri', lastName: 'Verify', email, phone: `9${String(seq++).padStart(9, '0')}`,
          password: 'Password1', confirmPassword: 'Password1', role, acceptTerms: true };
        if (role === 'veterinarian') body.licenseNumber = 'VERIFY-LIC-2';
        await http('POST', `${apiBase}/auth/register`, body);
        if (role === 'veterinarian') {
          psql('verifydb', `SET search_path TO ${SCHEMA}, public; UPDATE users SET account_status = 'active', is_active = true WHERE email = '${email}';`);
        }
        const login = await http('POST', `${apiBase}/auth/login`, { email, password: 'Password1' });
        return login.json?.data?.token;
      };
      const owner = await signUp('pet_owner');
      const stranger = await signUp('pet_owner');
      const vet = await signUp('veterinarian');
      if (!owner || !stranger || !vet) {
        problems.push('could not create the owner / stranger / vet accounts for the nutrition check');
      } else {
        const created = await http('POST', `${apiBase}/animals`, { name: 'Verify Bruno', species: 'Dog', gender: 'male' }, owner);
        const animalId = created.json?.data?.id;
        if (!animalId) problems.push(`create dog: HTTP ${created.status} ${JSON.stringify(created.json || {}).slice(0, 200)}`);
        else {
          const ov1 = await http('GET', `${apiBase}/nutrition/animals/${animalId}`, null, owner);
          const missing = (ov1.json?.data?.missingFacts || []).map(m => m.key);
          if (ov1.status !== 200) problems.push(`overview: HTTP ${ov1.status} ${JSON.stringify(ov1.json || {}).slice(0, 200)}`);
          else if (!missing.includes('weight') || !missing.includes('dateOfBirth')) problems.push(`missing facts should ask for weight and date of birth, got [${missing}]`);
          if (ov1.json?.data?.model !== 'companion_energy') problems.push(`a dog should use companion_energy, got ${ov1.json?.data?.model}`);

          const facts = await http('PATCH', `${apiBase}/nutrition/animals/${animalId}/facts`, { dateOfBirth: '2021-03-01', isNeutered: true, activityLevel: 'moderate', housing: 'indoor' }, owner);
          if (facts.status !== 200) problems.push(`save facts: HTTP ${facts.status} ${JSON.stringify(facts.json || {}).slice(0, 200)}`);
          const animal = await http('GET', `${apiBase}/animals/${animalId}`, null, owner);
          const a = animal.json?.data || {};
          if (a.activityLevel !== 'moderate' || a.housing !== 'indoor') problems.push(`facts were not written through to the animal profile (activityLevel=${a.activityLevel}, housing=${a.housing})`);

          const m = await http('POST', `${apiBase}/nutrition/animals/${animalId}/measurements`, { weight: 24, unit: 'kg', bodyConditionScore: 7, bcsScale: 9 }, owner);
          if (m.status !== 201) problems.push(`add measurement: HTTP ${m.status} ${JSON.stringify(m.json || {}).slice(0, 200)}`);
          const wh = await http('GET', `${apiBase}/weight-history/animal/${animalId}`, null, owner);
          if (!(wh.json?.data || []).some(w => Number(w.weight) === 24)) problems.push('the nutrition weight is not in the medical weight history (single source of truth broken)');
          const bcsOnly = await http('POST', `${apiBase}/nutrition/animals/${animalId}/measurements`, { bodyConditionScore: 7, bcsScale: 9 }, owner);
          if (bcsOnly.status !== 201) problems.push(`a condition score without a weight: HTTP ${bcsOnly.status}`);
          const wh2 = await http('GET', `${apiBase}/weight-history/animal/${animalId}`, null, owner);
          if ((wh2.json?.data || []).some(w => w.weight === null)) problems.push('the weight history list shows a condition-only row with an empty weight');

          const foods = await http('GET', `${apiBase}/nutrition/foods?animalId=${animalId}&search=rice`, null, owner);
          const rice = (foods.json?.data?.items || []).find(f => f.code === 'home_rice_cooked');
          if (!rice) problems.push(`the seeded food library is not readable (HTTP ${foods.status})`);
          const plan = { goal: 'lose', mealsPerDay: 2, foods: [
            ...(rice ? [{ ingredientId: rice.id, sharePct: 30 }] : []),
            { label: 'Verify kibble', kcalPer100g: 350, sharePct: 70 },
          ] };
          const pre = await http('POST', `${apiBase}/nutrition/animals/${animalId}/plan/preview`, plan, owner);
          const kcal = pre.json?.data?.energy?.dailyKcal;
          // 24 kg at condition 7/9 -> ideal 20 kg; weight loss = 1.0 x 70 x 20^0.75 = 662 kcal
          if (pre.status !== 200 || kcal !== 662) problems.push(`plan preview: HTTP ${pre.status}, expected 662 kcal, got ${kcal} ${JSON.stringify(pre.json?.error || {}).slice(0, 160)}`);
          const saved = await http('POST', `${apiBase}/nutrition/animals/${animalId}/plan`, plan, owner);
          const planId = saved.json?.data?.id;
          if (saved.status !== 201 || !planId) problems.push(`save plan: HTTP ${saved.status} ${JSON.stringify(saved.json || {}).slice(0, 200)}`);
          const again = await http('POST', `${apiBase}/nutrition/animals/${animalId}/plan`, plan, owner);
          if (again.status !== 201) problems.push(`replacing the plan: HTTP ${again.status} (the old one must be superseded, not conflict)`);
          const unsafePlan = await http('POST', `${apiBase}/nutrition/animals/${animalId}/plan`, { foods: [{ label: 'Chocolate biscuits', kcalPer100g: 480, sharePct: 100 }] }, owner);
          if (unsafePlan.status !== 400 || !/unsafe/i.test(unsafePlan.json?.message || unsafePlan.json?.error?.message || '')) problems.push(`a plan with chocolate for a dog was not refused in words (HTTP ${unsafePlan.status})`);

          const ov2 = await http('GET', `${apiBase}/nutrition/animals/${animalId}`, null, owner);
          const item = ov2.json?.data?.plan?.items?.[0];
          if (!item) problems.push('the saved plan has no items in the overview');
          else {
            const fed = await http('POST', `${apiBase}/nutrition/animals/${animalId}/feeding`, { planItemId: item.id, kind: 'meal', amountG: item.gramsPerMeal }, owner);
            if (fed.status !== 201) problems.push(`log meal: HTTP ${fed.status} ${JSON.stringify(fed.json || {}).slice(0, 200)}`);
          }
          // NUT-102: a phone that was offline resends the same entry with the same key - it is saved once.
          const resend = () => http('POST', `${apiBase}/nutrition/animals/${animalId}/feeding`, { label: 'offline kibble', kind: 'meal', amountG: 50 }, owner, { 'Idempotency-Key': 'verify-offline-feed-1' });
          const first = await resend(); const second = await resend();
          if (first.status !== 201 || second.status !== 200 || first.json?.data?.id !== second.json?.data?.id) problems.push(`a resent feeding entry must be answered, not saved twice (HTTP ${first.status} / ${second.status})`);
          const treat = await http('POST', `${apiBase}/nutrition/animals/${animalId}/feeding`, { label: 'piece of dark chocolate', kind: 'treat', amountG: 10, kcal: 55 }, owner);
          if (treat.status !== 201 || !(treat.json?.data?.warnings || []).length) problems.push(`an unsafe treat was not flagged (HTTP ${treat.status})`);
          const ov3 = await http('GET', `${apiBase}/nutrition/animals/${animalId}`, null, owner);
          const types = (ov3.json?.data?.flags || []).map(f => f.type);
          for (const want of ['unsafe_food_logged', 'bcs_high']) if (!types.includes(want)) problems.push(`expected an open '${want}' alert, got [${types}]`);

          const strangerRead = await http('GET', `${apiBase}/nutrition/animals/${animalId}`, null, stranger);
          if (strangerRead.status !== 403 || !(strangerRead.json?.message || strangerRead.json?.error?.message)) problems.push(`a stranger read another owner's animal nutrition (HTTP ${strangerRead.status})`);
          const strangerWrite = await http('POST', `${apiBase}/nutrition/animals/${animalId}/measurements`, { weight: 1 }, stranger);
          if (strangerWrite.status !== 403) problems.push(`a stranger wrote a weight for another owner's animal (HTTP ${strangerWrite.status})`);
          const vetRead = await http('GET', `${apiBase}/nutrition/animals/${animalId}`, null, vet);
          if (vetRead.status !== 403) problems.push(`a vet with no appointment read the animal's nutrition (HTTP ${vetRead.status})`);
          if (planId) {
            const ownerReview = await http('POST', `${apiBase}/nutrition/plans/${planId}/review`, { note: 'x' }, owner);
            if (ownerReview.status !== 403 && ownerReview.status !== 400) problems.push(`a pet owner could review a plan as a vet (HTTP ${ownerReview.status})`);
          }
          const list = await http('GET', `${apiBase}/nutrition/animals?filter=attention`, null, owner);
          if (!(list.json?.data?.items || []).some(x => x.id === animalId)) problems.push(`the animal with open alerts is missing from the "needs attention" list (HTTP ${list.status})`);
          // Farm ration (Phase 2, migration 057): a 400 kg cow giving 10 L, balanced from the seeded feed library.
          const cow = await http('POST', `${apiBase}/animals`, { name: 'Verify Lakshmi', species: 'Cattle', gender: 'female', dateOfBirth: '2020-03-01' }, owner);
          const cowId = cow.json?.data?.id;
          if (!cowId) problems.push(`create cow: HTTP ${cow.status} ${JSON.stringify(cow.json || {}).slice(0, 160)}`);
          else {
            await http('POST', `${apiBase}/nutrition/animals/${cowId}/measurements`, { weight: 400, unit: 'kg' }, owner);
            const feedList = await http('GET', `${apiBase}/nutrition/foods?animalId=${cowId}`, null, owner);
            const byCode = Object.fromEntries((feedList.json?.data?.items || []).map(f => [f.code, f.id]));
            const wanted = ['feed_green_maize', 'feed_wheat_straw', 'feed_cattle_feed', 'feed_groundnut_cake', 'feed_mineral_mixture'];
            const missingFeeds = wanted.filter(c => !byCode[c]);
            if (missingFeeds.length) problems.push(`the seeded feed library is missing ${missingFeeds.join(', ')} for a cow`);
            else {
              const ration = { milkLitresPerDay: 10, feeds: [
                { ingredientId: byCode.feed_green_maize, pricePerKg: 2 }, { ingredientId: byCode.feed_wheat_straw, pricePerKg: 6 },
                { ingredientId: byCode.feed_cattle_feed, pricePerKg: 25 }, { ingredientId: byCode.feed_groundnut_cake, pricePerKg: 45 },
                { ingredientId: byCode.feed_mineral_mixture, pricePerKg: 80 },
              ] };
              const rp = await http('POST', `${apiBase}/nutrition/animals/${cowId}/ration/preview`, ration, owner);
              const rr = rp.json?.data?.result;
              if (rp.status !== 200 || rr?.status !== 'ok' || !(rr.costPerLitre > 0)) problems.push(`ration preview: HTTP ${rp.status} ${JSON.stringify(rp.json?.data?.result?.reasons || rp.json?.error || {}).slice(0, 200)}`);
              const rs = await http('POST', `${apiBase}/nutrition/animals/${cowId}/ration`, ration, owner);
              if (rs.status !== 201 || rs.json?.data?.model !== 'ruminant_dm' || !(rs.json?.data?.items || []).length) problems.push(`save ration: HTTP ${rs.status} ${JSON.stringify(rs.json || {}).slice(0, 200)}`);
              const cowNow = await http('GET', `${apiBase}/animals/${cowId}`, null, owner);
              if (Number(cowNow.json?.data?.avgDailyMilkLitres) !== 10) problems.push(`the milk yield typed in the ration was not saved on the animal profile (got ${cowNow.json?.data?.avgDailyMilkLitres})`);
              const strawOnly = await http('POST', `${apiBase}/nutrition/animals/${cowId}/ration/preview`, { milkLitresPerDay: 15, feeds: [{ ingredientId: byCode.feed_wheat_straw, pricePerKg: 6 }] }, owner);
              if (strawOnly.json?.data?.result?.status !== 'infeasible') problems.push('a straw-only ration for a 15 L cow was not reported as impossible');
            }
          }
          // Group feeding (migration 059): a seeded farmer's own flock/pond answers; a stranger is refused.
          const farmer = await http('POST', `${apiBase}/auth/login`, { email: 'tom.wilson@example.com', password: 'Demo@123' });
          const fTok = farmer.json?.data?.token;
          let grp = [];
          try {
            grp = psqlJson('verifydb', `SELECT g.id FROM ${SCHEMA}.animal_groups g JOIN ${SCHEMA}.enterprises e ON e.id = g.enterprise_id
                                         JOIN ${SCHEMA}.users u ON u.id = e.owner_id WHERE u.email = 'tom.wilson@example.com' LIMIT 1`);
          } catch { grp = []; }
          if (fTok && grp[0]?.id) {
            const gf = await http('GET', `${apiBase}/nutrition/groups/${grp[0].id}/feeding?pricePerKg=30`, null, fTok);
            // 'herd_ration': a cattle / buffalo / goat / sheep / horse group hands over to the herd ration (migration 060).
            if (gf.status !== 200 || !['ok', 'no_curve', 'herd_ration'].includes(gf.json?.data?.status)) problems.push(`group feeding for the farmer's own group: HTTP ${gf.status} ${JSON.stringify(gf.json || {}).slice(0, 200)}`);
            const gs = await http('GET', `${apiBase}/nutrition/groups/${grp[0].id}/feeding`, null, stranger);
            if (gs.status !== 403) problems.push(`a stranger read another farm's group feeding (HTTP ${gs.status})`);
          } else problems.push('could not find a seeded farmer group to check group feeding');
          // The admin's list (all animals) binds the same parameters as everyone else's - it once did not.
          const admin = await http('POST', `${apiBase}/auth/login`, { email: 'admin@vetcare.com', password: 'Admin@123' });
          const aTok = admin.json?.data?.token;
          if (aTok) {
            for (const f of ['', 'attention', 'no_plan']) {
              const al = await http('GET', `${apiBase}/nutrition/animals?limit=5${f ? `&filter=${f}` : ''}`, null, aTok);
              if (al.status !== 200) problems.push(`the admin's nutrition list${f ? ` (${f})` : ''}: HTTP ${al.status}`);
            }
          } else problems.push('could not sign in as the seeded admin to check the admin nutrition list');

          // ── Migrations 060-062: horse rations, herd rations, allergy override, prescribed diets, alert outcomes,
          // the AI explanation route. The AI switch is turned OFF here: verification must never call an outside service.
          try {
            psql('verifydb', `SET search_path TO ${SCHEMA}, public;
              INSERT INTO system_settings (key, value, description) VALUES ('nutrition.ai_assist.enabled', 'false', 'off in runtime-verify: no outside AI calls')
              ON CONFLICT (key) DO UPDATE SET value = 'false';`);
          } catch { problems.push('could not switch the AI explanation off for verification'); }

          // Horse (equine_dm): forage-first least-cost ration; the work level typed is saved on the profile.
          const horse = await http('POST', `${apiBase}/animals`, { name: 'Verify Chetak', species: 'Horse', gender: 'male', dateOfBirth: '2018-03-01' }, owner);
          const horseId = horse.json?.data?.id;
          if (!horseId) problems.push(`create horse: HTTP ${horse.status} ${JSON.stringify(horse.json || {}).slice(0, 160)}`);
          else {
            await http('POST', `${apiBase}/nutrition/animals/${horseId}/measurements`, { weight: 450, unit: 'kg' }, owner);
            const hf = await http('GET', `${apiBase}/nutrition/foods?animalId=${horseId}`, null, owner);
            const hc = Object.fromEntries((hf.json?.data?.items || []).map(f => [f.code, f.id]));
            const need = ['feed_grass_hay', 'feed_lucerne_hay', 'feed_oats', 'feed_mineral_mixture'];
            if (need.some(c => !hc[c])) problems.push(`the horse feed library is missing ${need.filter(c => !hc[c]).join(', ')}`);
            if (hc.feed_cattle_feed) problems.push('compound cattle feed (may carry urea / ionophores) is offered for a horse');
            if (need.every(c => hc[c])) {
              const hr = { work: 'moderate', feeds: [
                { ingredientId: hc.feed_grass_hay, pricePerKg: 8 }, { ingredientId: hc.feed_lucerne_hay, pricePerKg: 18 },
                { ingredientId: hc.feed_oats, pricePerKg: 30 }, { ingredientId: hc.feed_mineral_mixture, pricePerKg: 80 },
              ] };
              const hp = await http('POST', `${apiBase}/nutrition/animals/${horseId}/ration/preview`, hr, owner);
              const hres = hp.json?.data?.result;
              // 450 kg x 0.0333 x 1.2 (light work) = 17.98 Mcal DE
              if (hp.status !== 200 || hres?.status !== 'ok' || Math.abs((hres?.need?.deMcal || 0) - 17.98) > 0.05) {
                problems.push(`horse ration preview: HTTP ${hp.status} ${JSON.stringify(hres?.reasons || hres?.need || hp.json?.error || {}).slice(0, 200)}`);
              }
              const hs = await http('POST', `${apiBase}/nutrition/animals/${horseId}/ration`, hr, owner);
              if (hs.status !== 201 || hs.json?.data?.model !== 'equine_dm') problems.push(`save horse ration: HTTP ${hs.status} ${JSON.stringify(hs.json || {}).slice(0, 200)}`);
              const hNow = await http('GET', `${apiBase}/animals/${horseId}`, null, owner);
              if (hNow.json?.data?.activityLevel !== 'moderate') problems.push(`the work level typed in the horse ration was not saved on the profile (got ${hNow.json?.data?.activityLevel})`);
              const grainOnly = await http('POST', `${apiBase}/nutrition/animals/${horseId}/ration/preview`, { feeds: [{ ingredientId: hc.feed_oats, pricePerKg: 30 }] }, owner);
              if (!(grainOnly.json?.data?.result?.reasons || []).includes('no_forage')) problems.push('a grain-only horse ration was not refused for lack of forage');
            }
          }

          // Allergy override: a food the medical record says the animal is allergic to is refused in words.
          const allergy = await http('POST', `${apiBase}/allergies`, { animalId, allergen: 'Chicken', severity: 'moderate' }, owner);
          if (allergy.status !== 201 && allergy.status !== 200) problems.push(`add allergy: HTTP ${allergy.status} ${JSON.stringify(allergy.json || {}).slice(0, 160)}`);
          else {
            const chickenFood = (await http('GET', `${apiBase}/nutrition/foods?animalId=${animalId}&search=chicken`, null, owner)).json?.data?.items?.find(f => f.code === 'home_chicken_boiled');
            if (chickenFood) {
              const allergicPlan = await http('POST', `${apiBase}/nutrition/animals/${animalId}/plan`, { foods: [{ ingredientId: chickenFood.id, sharePct: 100 }] }, owner);
              if (allergicPlan.status !== 400 || !/allergic/i.test(allergicPlan.json?.message || allergicPlan.json?.error?.message || '')) {
                problems.push(`a plan with a food the animal is allergic to was not refused in words (HTTP ${allergicPlan.status})`);
              }
            } else problems.push('the seeded chicken food is missing from the food library');
          }

          // Review queue: the dog's plan is still "suggested", so it is in "not checked by a vet".
          const queue = await http('GET', `${apiBase}/nutrition/animals?filter=to_review`, null, owner);
          if (!(queue.json?.data?.items || []).some(x => x.id === animalId)) problems.push(`the dog with an unreviewed plan is missing from the review queue (HTTP ${queue.status})`);

          // Prescribed diet: the cow's ration becomes an ordinary prescription the owner sees; never twice.
          const cowPlan = cowId ? (await http('GET', `${apiBase}/nutrition/animals/${cowId}`, null, owner)).json?.data?.plan : null;
          if (aTok && cowPlan?.id) {
            const ownerRx = await http('POST', `${apiBase}/nutrition/plans/${cowPlan.id}/prescribe`, { durationDays: 30 }, owner);
            if (ownerRx.status !== 403) problems.push(`a pet owner could prescribe a diet (HTTP ${ownerRx.status})`);
            const rx = await http('POST', `${apiBase}/nutrition/plans/${cowPlan.id}/prescribe`, { durationDays: 30, note: 'Verify diet' }, aTok);
            const rxId = rx.json?.data?.prescriptionId;
            if (rx.status !== 201 || !rxId || rx.json?.data?.plan?.validation !== 'vet_reviewed') problems.push(`prescribe the ration: HTTP ${rx.status} ${JSON.stringify(rx.json || {}).slice(0, 200)}`);
            else {
              const ownerList = await http('GET', `${apiBase}/prescriptions/animal/${cowId}`, null, owner);
              const listed = JSON.stringify(ownerList.json?.data || {});
              if (!listed.includes(rxId)) problems.push(`the prescribed diet is not in the owner's prescriptions for the animal (HTTP ${ownerList.status})`);
              const again = await http('POST', `${apiBase}/nutrition/plans/${cowPlan.id}/prescribe`, {}, aTok);
              if (again.status !== 400) problems.push(`the same plan was prescribed twice (HTTP ${again.status})`);
            }
          } else problems.push('could not find the cow ration (or the admin) to check the prescribed diet');

          // Alert outcomes: "Not right" on an open alert is kept as a labelled outcome; the admin sees the hit rate.
          const openFlags = (await http('GET', `${apiBase}/nutrition/animals/${animalId}`, null, owner)).json?.data?.flags || [];
          const toDismiss = openFlags.find(f => f.type === 'bcs_high') || openFlags[0];
          if (toDismiss) {
            const d = await http('PATCH', `${apiBase}/nutrition/flags/${toDismiss.id}`, { status: 'dismissed' }, owner);
            if (d.status !== 200) problems.push(`dismiss an alert: HTTP ${d.status}`);
            let labelled = [];
            try { labelled = psqlJson('verifydb', `SELECT outcome FROM ${SCHEMA}.nutrition_outcomes WHERE flag_id = '${toDismiss.id}'`); } catch { labelled = []; }
            if (!labelled.some(o => o.outcome === 'false_alarm')) problems.push('a "Not right" answer was not kept as an outcome label');
            const strangerFlag = await http('PATCH', `${apiBase}/nutrition/flags/${openFlags[1]?.id || toDismiss.id}`, { status: 'reviewed' }, stranger);
            if (strangerFlag.status !== 403) problems.push(`a stranger answered another owner's alert (HTTP ${strangerFlag.status})`);
          } else problems.push('no open alert to check outcome labelling');
          if (aTok) {
            const usage = await http('GET', `${apiBase}/nutrition/admin/usage?days=30`, null, aTok);
            if (usage.status !== 200 || !Array.isArray(usage.json?.data?.alerts)) problems.push(`admin usage with alert quality: HTTP ${usage.status}`);
            const q = usage.json?.data?.quality;
            if (!q || typeof q.animals !== 'number' || typeof q.withPlan !== 'number' || q.withPlan > q.animals || typeof q.reviewedPlans !== 'number' || q.changedPlans > q.reviewedPlans) problems.push(`admin usage must carry plan coverage and override rate (NUT-004): ${JSON.stringify(q)}`);
          }

          // Explain: gated like the plan; with AI off it answers "unavailable" (the screen shows its own summary).
          if (planId) {
            const ex = await http('POST', `${apiBase}/nutrition/plans/${planId}/explain`, { language: 'hi' }, owner);
            if (ex.status !== 200 || ex.json?.data?.source !== 'unavailable') problems.push(`explain with AI off: HTTP ${ex.status} ${JSON.stringify(ex.json?.data || ex.json?.error || {}).slice(0, 160)}`);
            const exS = await http('POST', `${apiBase}/nutrition/plans/${planId}/explain`, { language: 'en' }, stranger);
            if (exS.status !== 403) problems.push(`a stranger had another owner's plan explained (HTTP ${exS.status})`);
          }

          // Herd ration: a 4-head cattle group on the seeded farmer's farm - one solve, totals x 4; a stranger is refused.
          const herdId = require('crypto').randomUUID();
          let herdOk = false;
          try {
            psql('verifydb', `SET search_path TO ${SCHEMA}, public;
              INSERT INTO animal_groups (id, enterprise_id, name, species, current_count)
              SELECT '${herdId}', e.id, 'Verify milking herd', 'Cattle', 4 FROM enterprises e JOIN users u ON u.id = e.owner_id
               WHERE u.email = 'tom.wilson@example.com' LIMIT 1;`);
            herdOk = psqlJson('verifydb', `SELECT id FROM ${SCHEMA}.animal_groups WHERE id = '${herdId}'`).length === 1;
          } catch (e) { problems.push(`could not create a cattle herd for the herd-ration check: ${String(e.message).slice(0, 160)}`); }
          if (herdOk && fTok) {
            const card = await http('GET', `${apiBase}/nutrition/groups/${herdId}/feeding`, null, fTok);
            if (card.json?.data?.status !== 'herd_ration') problems.push(`a cattle group's feed card did not hand over to the herd ration (got ${card.json?.data?.status})`);
            const ov = await http('GET', `${apiBase}/nutrition/groups/${herdId}/ration`, null, fTok);
            if (ov.status !== 200 || !ov.json?.data?.rationAvailable || ov.json?.data?.group?.headCount !== 4) problems.push(`herd ration overview: HTTP ${ov.status} ${JSON.stringify(ov.json?.data || ov.json?.error || {}).slice(0, 200)}`);
            const gfoods = await http('GET', `${apiBase}/nutrition/foods?groupId=${herdId}`, null, fTok);
            const gc = Object.fromEntries((gfoods.json?.data?.items || []).map(f => [f.code, f.id]));
            const herdRation = { milkLitresPerDay: 8, avgWeightKg: 350, feeds: [
              { ingredientId: gc.feed_green_maize, pricePerKg: 2 }, { ingredientId: gc.feed_wheat_straw, pricePerKg: 6 },
              { ingredientId: gc.feed_cattle_feed, pricePerKg: 25 }, { ingredientId: gc.feed_mineral_mixture, pricePerKg: 80 },
            ] };
            if (herdRation.feeds.some(f => !f.ingredientId)) problems.push('the herd feed library (by group) is missing a common cattle feed');
            else {
              const hp = await http('POST', `${apiBase}/nutrition/groups/${herdId}/ration/preview`, herdRation, fTok);
              const herd = hp.json?.data?.herd;
              if (hp.status !== 200 || hp.json?.data?.result?.status !== 'ok' || herd?.headCount !== 4
                  || Math.abs(herd.totalCostPerDay - hp.json.data.result.totalCostPerDay * 4) > 0.05) {
                problems.push(`herd ration preview: HTTP ${hp.status} ${JSON.stringify(hp.json?.data?.result?.reasons || hp.json?.error || herd || {}).slice(0, 200)}`);
              }
              const hs = await http('POST', `${apiBase}/nutrition/groups/${herdId}/ration`, herdRation, fTok);
              if (hs.status !== 201 || hs.json?.data?.groupId !== herdId || !hs.json?.data?.ration?.herd) problems.push(`save herd ration: HTTP ${hs.status} ${JSON.stringify(hs.json || {}).slice(0, 200)}`);
              const again = await http('POST', `${apiBase}/nutrition/groups/${herdId}/ration`, herdRation, fTok);
              if (again.status !== 201) problems.push(`replacing the herd ration: HTTP ${again.status} (the old one must be superseded)`);
              const sv = await http('POST', `${apiBase}/nutrition/groups/${herdId}/ration/preview`, herdRation, stranger);
              if (sv.status !== 403) problems.push(`a stranger worked out another farm's herd ration (HTTP ${sv.status})`);

              // WP-04: withdrawal and a running medicated feed are shown beside the herd ration; groundnut cake carries the aflatoxin caution.
              const wpDay = (n) => bizDay(n);
              const tomOwner = psqlJson('verifydb', `SELECT id FROM ${SCHEMA}.users WHERE email = 'tom.wilson@example.com'`)[0]?.id;
              if (aTok && tomOwner) {
                const feedRx = await http('POST', `${apiBase}/prescriptions`, { petOwnerId: tomOwner, groupId: herdId, diagnosis: 'Verify', medications: [{ name: 'Verify WP04 feed', dosage: '100 g/head', frequency: 'Once daily', kind: 'medicated_feed', treatmentDays: 5, withdrawalMilkDays: 2, withdrawalMeatDays: 7 }] }, aTok);
                if (feedRx.status !== 201) problems.push(`could not prescribe a medicated feed for the herd: HTTP ${feedRx.status}`);
                else {
                  const wp = await http('POST', `${apiBase}/nutrition/groups/${herdId}/ration/preview`, herdRation, fTok);
                  const w = wp.json?.data?.withdrawals || [];
                  if (!w.some(x => x.what === 'meat' && x.until === wpDay(11)) || !w.some(x => x.what === 'milk' && x.until === wpDay(6))) problems.push(`the herd ration must show the withdrawal beside it (${JSON.stringify(w)})`);
                  const mf = wp.json?.data?.medicatedFeed || [];
                  if (!mf.some(x => x.medicine === 'Verify WP04 feed' && x.daysLeft >= 1)) problems.push(`the herd ration must say a medicated feed is still running (${JSON.stringify(mf)})`);
                }
              }
              if (gc.feed_groundnut_cake) {
                const gp = await http('POST', `${apiBase}/nutrition/groups/${herdId}/ration/preview`, { ...herdRation, feeds: [...herdRation.feeds, { ingredientId: gc.feed_groundnut_cake, pricePerKg: 40 }] }, fTok);
                if (gp.status !== 200 || !(gp.json?.data?.cautions || []).some(c => c.code === 'groundnut_aflatoxin')) problems.push(`groundnut cake must carry the aflatoxin caution on the ration (HTTP ${gp.status})`);
              }
            }
          }
        }
      }
      // Only real SQL / database errors: the deliberate refusals above (400 / 403) are logged by the server too.
      const sqlErrs = serverLog.slice(mark).split('\n')
        .filter(l => /syntax error|does not exist|violates|invalid input syntax|there is no unique|could not determine|DATABASE_ERROR|statusCode":5\d\d/i.test(l))
        .map(l => l.replace(/\x1b\[[0-9;]*m/g, '').slice(-240));
      if (problems.length || sqlErrs.length) fail('Nutrition misbehaves on the real schema.', [...problems, ...sqlErrs]);
      else ok('write-through, body history, plan maths, safety alerts and access rules verified');
    }

    // ── PHASE 6f: no one reaches another person's animal (HARNESS rule H15, owner rule 2026-11-22) ──
    // The static guard (tests/unit/routeAccess.guard.test.ts) proves every route NAMES a gate; this proves the gates
    // actually refuse, on a real server: an owner's animal and its records, probed by a stranger and by a vet with no
    // appointment, through every animal endpoint - including the old trick of editing a record by its id while
    // sending one's own animal id in the body.
    if (serverHealthy && port) {
      step('PHASE 6f Cross-account: a stranger and an unbooked vet cannot reach another owner\'s animal');
      const apiBase = `http://127.0.0.1:${port}/api/v1`;
      const problems = [];
      let seq = (Math.floor(Date.now() / 1000) % 100000000) + 9000;
      const signUp = async (role) => {
        const email = `verify.h15.${role}.${Date.now()}.${seq}@example.com`;
        const body = { firstName: 'Probe', lastName: 'Verify', email, phone: `9${String(seq++).padStart(9, '0')}`,
          password: 'Password1', confirmPassword: 'Password1', role, acceptTerms: true };
        if (role === 'veterinarian') body.licenseNumber = 'VERIFY-LIC-3';
        await http('POST', `${apiBase}/auth/register`, body);
        if (role === 'veterinarian') psql('verifydb', `SET search_path TO ${SCHEMA}, public; UPDATE users SET account_status = 'active', is_active = true WHERE email = '${email}';`);
        const login = await http('POST', `${apiBase}/auth/login`, { email, password: 'Password1' });
        return { token: login.json?.data?.token, id: login.json?.data?.user?.id };
      };
      const owner = await signUp('pet_owner');
      const stranger = await signUp('pet_owner');
      const vet = await signUp('veterinarian');
      if (!owner.token || !stranger.token || !vet.token) problems.push('could not create the owner / stranger / vet accounts');
      else {
        const mk = await http('POST', `${apiBase}/animals`, { name: 'Probe Target', species: 'Dog', gender: 'female' }, owner.token);
        const own = await http('POST', `${apiBase}/animals`, { name: 'Probe Own', species: 'Dog', gender: 'male' }, stranger.token);
        const id = mk.json?.data?.id;
        const strangerAnimal = own.json?.data?.id;
        if (!id || !strangerAnimal) problems.push(`could not create the probe animals (HTTP ${mk.status}/${own.status})`);
        else {
          await http('POST', `${apiBase}/weight-history`, { animalId: id, weight: 12, unit: 'kg' }, owner.token);
          const al = await http('POST', `${apiBase}/allergies`, { animalId: id, allergen: 'Probe pollen', severity: 'mild' }, owner.token);
          const allergyId = al.json?.data?.id;
          const reads = [
            `/animals/${id}`, `/weight-history/animal/${id}`, `/allergies/animal/${id}`, `/lab-results/animal/${id}`,
            `/vaccinations/animal/${id}`, `/timeline/animal/${id}`, `/consultations/animal/${id}`, `/prescriptions/animal/${id}`,
            `/certificates/animal/${id}`, `/animals/${id}/vaccine-assignments`, `/vaccine-schedule/animal/${id}`,
            `/vaccination-passport/animal/${id}`, `/vaccine-certificate-log/animal/${id}`, `/animals/${id}/lifetime-history`,
            `/geospatial/animals/${id}/trail`, `/genetic-profiles/${id}/lineage-tree`, `/nutrition/animals/${id}`,
            `/medical-records/stats?animalId=${id}`,
            // network-hospital routes (fixed with owner approval 2026-11-22)
            `/animals/${id}/care-contexts`, `/animals/${id}/referrals`, `/animals/${id}/hospital-visits`,
            `/workflow/animals/${id}/medical-summary`,
          ];
          for (const [who, tok] of [['stranger', stranger.token], ['unbooked vet', vet.token]]) {
            for (const p of reads) {
              const r = await http('GET', `${apiBase}${p}`, null, tok);
              if (r.status < 400) problems.push(`${who} could READ ${p} (HTTP ${r.status})`);
              else if (r.status === 403 && !(r.json?.message || r.json?.error?.message || r.json?.error)) problems.push(`${who} was refused ${p} without words`);
            }
            const writes = [
              ['POST', '/weight-history', { animalId: id, weight: 99, unit: 'kg' }],
              ['POST', '/allergies', { animalId: id, allergen: 'Planted', severity: 'mild' }],
              ['POST', '/vaccinations', { animalId: id, vaccineName: 'Planted', dateAdministered: '2026-11-01' }],
              ['POST', `/animals/${id}/vaccine-assignments`, { protocolId: '00000000-0000-4000-8000-000000000000' }],
              ...(allergyId ? [['POST', `/allergies/${allergyId}/mistake`, { reason: 'Hijacked' }]] : []),
            ];
            for (const [method, p, body] of writes) {
              const r = await http(method, `${apiBase}${p}`, body, tok);
              if (r.status < 400) problems.push(`${who} could WRITE ${method} ${p} (HTTP ${r.status})`);
            }
          }
          // List and search leaks
          const byOwner = await http('GET', `${apiBase}/animals?ownerId=${owner.id}`, null, vet.token);
          if (byOwner.status < 400 && (byOwner.json?.data?.animals || []).some(a => a.id === id)) problems.push('an unbooked vet listed another owner\'s animals via ?ownerId=');
          const patients = await http('GET', `${apiBase}/animals?view=patients`, null, vet.token);
          if ((patients.json?.data?.animals || []).some(a => a.id === id)) problems.push('a vet with no patients saw other owners\' animals in "patients"');
          const detail = await http('GET', `${apiBase}/animals/${id}`, null, owner.token);
          const uid = detail.json?.data?.uniqueId;
          if (uid) {
            const s = await http('GET', `${apiBase}/animals/search/by-uid?uid=${encodeURIComponent(uid)}`, null, stranger.token);
            if (s.status < 400) problems.push('a stranger found another owner\'s animal by its ID card number');
            const sv = await http('GET', `${apiBase}/animals/search/by-uid?uid=${encodeURIComponent(uid)}`, null, vet.token);
            if (sv.json?.data?.ownerEmail) problems.push('a vet\'s ID-card lookup exposed the owner\'s email');
            if (sv.status < 400) problems.push('a vet with no booking for the animal found it by its ID card number (any vet is never enough, H15)');
          }
          // And the owner still has full access to their own animal.
          for (const p of [`/animals/${id}`, `/weight-history/animal/${id}`, `/allergies/animal/${id}`, `/timeline/animal/${id}`]) {
            const r = await http('GET', `${apiBase}${p}`, null, owner.token);
            if (r.status !== 200) problems.push(`the OWNER was refused their own ${p} (HTTP ${r.status})`);
          }
          // Vaccination plan end to end (orphan workstream W3): add a plan -> doses are scheduled -> give a dose writes ONE vaccination
          // entry and links the schedule row -> the passport counts it once. A dose can never be linked to another animal's entry.
          const protos = await http('GET', `${apiBase}/vaccine-protocols?species=Dog`, null, owner.token);
          const proto = (protos.json?.data || [])[0];
          if (!proto) console.log('   note: no Dog vaccine protocol in this database, vaccination plan journey skipped');
          else {
            const asg = await http('POST', `${apiBase}/animals/${id}/vaccine-assignments`, { protocolId: proto.id }, owner.token);
            if (asg.status !== 201) problems.push(`the owner could not add a vaccination plan (HTTP ${asg.status})`);
            const sched = await http('GET', `${apiBase}/vaccine-schedule/animal/${id}`, null, owner.token);
            const rows = sched.json?.data || [];
            if (rows.length === 0) problems.push('adding a plan produced no dose schedule');
            else {
              const dose = rows.find(r => r.status !== 'administered') || rows[0];
              const rec = await http('POST', `${apiBase}/vaccinations`, { animalId: id, vaccineName: proto.name, dateAdministered: '2026-11-01' }, owner.token);
              const recId = rec.json?.data?.id;
              const theirs = await http('POST', `${apiBase}/vaccinations`, { animalId: strangerAnimal, vaccineName: proto.name, dateAdministered: '2026-11-01' }, stranger.token);
              const theirId = theirs.json?.data?.id;
              if (!recId || !theirId) problems.push(`could not save the probe vaccination entries (HTTP ${rec.status}/${theirs.status})`);
              else {
                const cross = await http('PATCH', `${apiBase}/vaccine-schedule/${dose.id}/administer`, { vaccinationRecordId: theirId, administeredAt: '2026-11-01' }, owner.token);
                if (cross.status < 400) problems.push('a dose was linked to ANOTHER animal vaccination entry');
                const good = await http('PATCH', `${apiBase}/vaccine-schedule/${dose.id}/administer`, { vaccinationRecordId: recId, administeredAt: '2026-11-01' }, owner.token);
                if (good.status !== 200) problems.push(`giving a dose failed (HTTP ${good.status})`);
                const after = await http('GET', `${apiBase}/vaccine-schedule/animal/${id}`, null, owner.token);
                if (!(after.json?.data || []).some(r => r.id === dose.id && r.status === 'administered' && r.vaccinationRecordId === recId)) problems.push('the dose is not shown as given after saving');
                const pass = await http('GET', `${apiBase}/vaccination-passport/animal/${id}`, null, owner.token);
                if (pass.status !== 200) problems.push(`the vaccination passport did not open after a dose (HTTP ${pass.status})`);
              }
            }
          }
        }
      }
      if (problems.length) fail('Another person\'s animal data is reachable (or the owner is locked out).', problems);
      else ok('stranger and unbooked vet refused on every endpoint; owner keeps access');
    }

    // ── PHASE 6v: a saved record is never silently edited - it is corrected (owner decision 2026-11-25, ledger ORPH-049..052) ──
    // A medical record gets ADDENDA (dated notes with the author); a wrong vaccination or allergy is marked "entered by mistake"
    // (reason required, never deleted). Proves, on a real server: who may add/see a note, a stranger and a made-up id get the SAME plain
    // refusal, the old overwrite/delete routes are gone, a mistake-marked vaccination leaves the passport and reopens its dose.
    if (serverHealthy && port) {
      step('PHASE 6v Corrections: addendum on a record, "entered by mistake" on vaccinations and allergies');
      const apiBase = `http://127.0.0.1:${port}/api/v1`;
      const problems = [];
      let seq = (Math.floor(Date.now() / 1000) % 100000000) + 19000;
      const signUp = async (role, dbRole) => {
        const email = `verify.h16.${dbRole || role}.${Date.now()}.${seq}@example.com`;
        const body = { firstName: 'Probe', lastName: 'Fix', email, phone: `9${String(seq++).padStart(9, '0')}`,
          password: 'Password1', confirmPassword: 'Password1', role, acceptTerms: true };
        if (role === 'veterinarian') body.licenseNumber = 'VERIFY-LIC-6H';
        await http('POST', `${apiBase}/auth/register`, body);
        if (role === 'veterinarian') psql('verifydb', `SET search_path TO ${SCHEMA}, public; UPDATE users SET account_status = 'active', is_active = true WHERE email = '${email}';`);
        if (dbRole) psql('verifydb', `SET search_path TO ${SCHEMA}, public; UPDATE users SET role = '${dbRole}', account_status = 'active', is_active = true WHERE email = '${email}';`);
        const login = await http('POST', `${apiBase}/auth/login`, { email, password: 'Password1' });
        return { token: login.json?.data?.token, id: login.json?.data?.user?.id };
      };
      const owner = await signUp('pet_owner');
      const stranger = await signUp('pet_owner');
      const farmer = await signUp('farmer');
      const bookedVet = await signUp('veterinarian');
      const unbookedVet = await signUp('veterinarian');
      const admin = await signUp('pet_owner', 'admin');
      const staff = await signUp('pet_owner', 'hospital_staff');
      const everyone = [owner, stranger, farmer, bookedVet, unbookedVet, admin, staff];
      if (everyone.some(u => !u.token)) problems.push('could not create the probe accounts for every role');
      else {
        const mk = await http('POST', `${apiBase}/animals`, { name: 'Correction Target', species: 'Dog', gender: 'female' }, owner.token);
        const aid = mk.json?.data?.id;
        if (!aid) problems.push(`could not create the probe animal (HTTP ${mk.status})`);
        else {
          psql('verifydb', `SET search_path TO ${SCHEMA}, public; INSERT INTO bookings (pet_owner_id, veterinarian_id, animal_id, scheduled_date, time_slot_start, time_slot_end, status) VALUES ('${owner.id}', '${bookedVet.id}', '${aid}', (now() AT TIME ZONE $tz$Asia/Kolkata$tz$)::date, '07:00', '07:30', 'confirmed');`);
          const NOBODY = '00000000-0000-4000-8000-0000000000aa';
          const words = (r) => r.json?.message || r.json?.error?.message || '';

          // ── the record and its addenda ──
          const rec = await http('POST', `${apiBase}/medical-records`, { animalId: aid, recordType: 'diagnosis', title: 'Probe visit', content: 'Dose 5 ml' }, bookedVet.token);
          const rid = rec.json?.data?.id;
          if (!rid) problems.push(`the booked vet could not save a record (HTTP ${rec.status})`);
          else {
            const a1 = await http('POST', `${apiBase}/medical-records/${rid}/addenda`, { note: 'Correction: the dose was 2 ml, not 5 ml.' }, bookedVet.token);
            if (a1.status !== 201 || !a1.json?.data?.authorName) problems.push(`the booked vet could not add a correction (HTTP ${a1.status})`);
            const a2 = await http('POST', `${apiBase}/medical-records/${rid}/addenda`, { note: '' }, bookedVet.token);
            if (a2.status < 400) problems.push('an empty correction was saved');
            const own = await http('POST', `${apiBase}/medical-records/${rid}/addenda`, { note: 'Owner note: also given with food.' }, owner.token);
            if (own.status !== 201) problems.push(`the owner could not add a correction to their animal's record (HTTP ${own.status})`);
            for (const [who, u] of [['owner', owner], ['booked vet', bookedVet], ['admin', admin]]) {
              const r = await http('GET', `${apiBase}/medical-records/${rid}/addenda`, null, u.token);
              const list = r.json?.data || [];
              if (r.status !== 200 || list.length < 2 || !list.some(n => /2 ml/.test(n.note) && n.authorName)) problems.push(`${who} could not read the corrections (HTTP ${r.status}, ${list.length} notes)`);
            }
            const refusal = await http('GET', `${apiBase}/medical-records/${NOBODY}/addenda`, null, stranger.token);
            for (const [who, u] of [['stranger', stranger], ['unbooked vet', unbookedVet], ['hospital staff outside the network', staff], ['farmer outside the team', farmer]]) {
              const r = await http('GET', `${apiBase}/medical-records/${rid}/addenda`, null, u.token);
              if (r.status < 400) problems.push(`${who} could READ the corrections`);
              else if (!words(r)) problems.push(`${who} was refused without words`);
              else if (words(r) !== words(refusal)) problems.push(`${who} got a different refusal from a made-up id (it reveals which ids exist)`);
              const w = await http('POST', `${apiBase}/medical-records/${rid}/addenda`, { note: 'Planted note' }, u.token);
              if (w.status < 400) problems.push(`${who} could WRITE a correction`);
            }
            if (refusal.status !== 403 || !words(refusal)) problems.push(`a made-up record id was not refused in plain words (HTTP ${refusal.status})`);
            // The record itself is never overwritten: the old route is gone and the text is unchanged.
            const put = await http('PUT', `${apiBase}/medical-records/${rid}`, { content: 'Silently changed' }, bookedVet.token);
            if (put.status < 400) problems.push('PUT /medical-records/:id still overwrites a saved record');
            const still = psqlJson('verifydb', `SELECT content FROM ${SCHEMA}.medical_records WHERE id = '${rid}'`);
            if (still[0]?.content !== 'Dose 5 ml') problems.push('a saved record was overwritten');
          }

          // ── the old overwrite / delete routes are gone ──
          for (const [m, p] of [['PUT', `/vaccinations/${NOBODY}`], ['DELETE', `/vaccinations/${NOBODY}`], ['PUT', `/allergies/${NOBODY}`]]) {
            const r = await http(m, `${apiBase}${p}`, { vaccineName: 'x' }, admin.token);
            if (r.status !== 404) problems.push(`${m} ${p} still exists (HTTP ${r.status}); corrections go through addenda / entered-by-mistake only`);
          }

          // ── vaccinations: entered by mistake ──
          const protos = await http('GET', `${apiBase}/vaccine-protocols?species=Dog`, null, owner.token);
          const proto = (protos.json?.data || [])[0];
          if (!proto) console.log('   note: no Dog vaccine protocol in this database, the vaccination part of PHASE 6v is skipped');
          else {
            await http('POST', `${apiBase}/animals/${aid}/vaccine-assignments`, { protocolId: proto.id }, owner.token);
            const sched = await http('GET', `${apiBase}/vaccine-schedule/animal/${aid}`, null, owner.token);
            const dose = (sched.json?.data || []).find(r => r.status !== 'administered');
            const vx = await http('POST', `${apiBase}/vaccinations`, { animalId: aid, vaccineName: proto.name, protocolId: proto.id, dateAdministered: '2026-11-01' }, owner.token);
            const vid = vx.json?.data?.id;
            if (!dose || !vid) problems.push('could not set up the probe dose and vaccination');
            else {
              await http('PATCH', `${apiBase}/vaccine-schedule/${dose.id}/administer`, { vaccinationRecordId: vid, administeredAt: '2026-11-01' }, owner.token);
              const doseOf = async () => {
                const pass = await http('GET', `${apiBase}/vaccination-passport/animal/${aid}`, null, owner.token);
                const prot = (pass.json?.data?.protocols || []).find(p => p.protocolId === proto.id);
                return (prot?.doses || []).find(d => d.scheduleId === dose.id);
              };
              const before = await doseOf();
              if (before?.status !== 'administered') problems.push('the given dose is not counted on the passport before the mistake mark');
              const refusalV = await http('POST', `${apiBase}/vaccinations/${NOBODY}/mistake`, { reason: 'wrong animal' }, stranger.token);
              for (const [who, u] of [['stranger', stranger], ['unbooked vet', unbookedVet]]) {
                const r = await http('POST', `${apiBase}/vaccinations/${vid}/mistake`, { reason: 'wrong animal' }, u.token);
                if (r.status < 400) problems.push(`${who} could mark another owner's vaccination as a mistake`);
                else if (words(r) !== words(refusalV)) problems.push(`${who} got a different refusal from a made-up vaccination id`);
              }
              const notAuthor = await http('POST', `${apiBase}/vaccinations/${vid}/mistake`, { reason: 'wrong animal' }, bookedVet.token);
              if (notAuthor.status !== 403 || !/correction/i.test(words(notAuthor))) problems.push(`a booked vet who did not enter it was not told to add a correction instead (HTTP ${notAuthor.status}: ${words(notAuthor)})`);
              const noReason = await http('POST', `${apiBase}/vaccinations/${vid}/mistake`, { reason: '' }, owner.token);
              if (noReason.status < 400) problems.push('a mistake mark was accepted without a reason');
              const done = await http('POST', `${apiBase}/vaccinations/${vid}/mistake`, { reason: 'wrong date typed' }, owner.token);
              if (done.status !== 200 || done.json?.data?.reopenedDoses !== 1) problems.push(`the owner could not mark their own vaccination as a mistake (HTTP ${done.status}, reopened ${done.json?.data?.reopenedDoses})`);
              const twice = await http('POST', `${apiBase}/vaccinations/${vid}/mistake`, { reason: 'again' }, owner.token);
              if (twice.status < 400) problems.push('a vaccination was marked as a mistake twice');
              const after = await doseOf();
              if (!after || after.status === 'administered' || after.vaccinationRecordId) problems.push('the dose is still counted after its vaccination was marked as a mistake (it must reopen)');
              const list = await http('GET', `${apiBase}/vaccinations/animal/${aid}`, null, owner.token);
              const row = (list.json?.data?.records || []).find(r => r.id === vid);
              if (!row || !row.enteredByMistakeAt || !row.enteredByMistakeReason) problems.push('the mistake entry is gone from the history (it must stay, marked, with its reason)');
              const kept = psqlJson('verifydb', `SELECT is_valid, entered_by_mistake_by FROM ${SCHEMA}.vaccination_records WHERE id = '${vid}'`);
              if (kept[0]?.entered_by_mistake_by !== owner.id || kept[0]?.is_valid !== false) problems.push('who marked the mistake was not kept, or the entry still counts as valid');
              // Skipping a plan needs a reason.
              const w0 = await http('PATCH', `${apiBase}/animals/${aid}/vaccine-assignments/${proto.id}/waive`, {}, owner.token);
              if (w0.status < 400) problems.push('a plan was skipped without a reason');
              const w1 = await http('PATCH', `${apiBase}/animals/${aid}/vaccine-assignments/${proto.id}/waive`, { reason: 'vet advised against it' }, owner.token);
              if (w1.status !== 200) problems.push(`the owner could not skip a plan with a reason (HTTP ${w1.status})`);
              // The passport page's own calls work for the owner (certificate log, compliance summary).
              const lg = await http('POST', `${apiBase}/vaccine-certificate-log`, { animalId: aid, certificateType: 'passport', fileName: 'probe.pdf' }, owner.token);
              const lgs = await http('GET', `${apiBase}/vaccine-certificate-log/animal/${aid}`, null, owner.token);
              if (lg.status >= 400 || !(lgs.json?.data || []).length) problems.push(`the certificate download was not logged (HTTP ${lg.status})`);
              const cs = await http('GET', `${apiBase}/vaccination-passport/compliance-summary`, null, owner.token);
              if (cs.status !== 200) problems.push(`the compliance summary did not open (HTTP ${cs.status})`);
            }
          }

          const certs = await http('GET', `${apiBase}/certificates/animal/${aid}`, null, owner.token);
          if (certs.status !== 200) problems.push(`the animal's certificates list did not open for its owner (HTTP ${certs.status})`);

          // ── allergies: entered by mistake ──
          const al = await http('POST', `${apiBase}/allergies`, { animalId: aid, allergen: 'Probe grass', severity: 'mild' }, owner.token);
          const alId = al.json?.data?.id;
          const al2 = await http('POST', `${apiBase}/allergies`, { animalId: aid, allergen: 'Probe dust', severity: 'mild' }, owner.token);
          const al2Id = al2.json?.data?.id;
          if (!alId || !al2Id) problems.push('could not save the probe allergies');
          else {
            const notAuthor = await http('POST', `${apiBase}/allergies/${alId}/mistake`, { reason: 'wrong animal' }, bookedVet.token);
            if (notAuthor.status !== 403) problems.push(`a booked vet marked an allergy they did not enter (HTTP ${notAuthor.status})`);
            const strange = await http('POST', `${apiBase}/allergies/${alId}/mistake`, { reason: 'wrong animal' }, stranger.token);
            if (strange.status < 400 || !words(strange)) problems.push('a stranger could mark an allergy as a mistake (or was refused without words)');
            const ok1 = await http('POST', `${apiBase}/allergies/${alId}/mistake`, { reason: 'wrong animal' }, owner.token);
            const ok2 = await http('POST', `${apiBase}/allergies/${al2Id}/mistake`, { reason: 'duplicate of another entry' }, admin.token);
            if (ok1.status !== 200 || ok2.status !== 200) problems.push(`the owner or the admin could not mark an allergy as a mistake (HTTP ${ok1.status}/${ok2.status})`);
            const lst = await http('GET', `${apiBase}/allergies/animal/${aid}`, null, owner.token);
            const rows = (lst.json?.data || []).filter(r => r.id === alId || r.id === al2Id);
            if (rows.length !== 2 || rows.some(r => !r.enteredByMistakeAt || r.isActive)) problems.push('a mistake-marked allergy must stay in the history, marked, and no longer active');
          }
        }
      }
      if (problems.length) fail('Record corrections do not behave as decided (addenda / entered by mistake).', problems);
      else ok('addenda visible to owner, vet and admin; strangers refused identically to a made-up id; mistake marks hide entries, reopen doses and keep history');
    }

    // ── PHASE 6g: farm feed has ONE place to record it, and the safety fixes (migrations 063 / 064) ──
    // Owner rule 2026-11-23: no duplicate screens or double entry. Feed given is recorded only in Daily records; it takes
    // the feed out of stock and carries its cost; Feed Inventory holds stock and price; old "Log use" rows were moved.
    // Plus the domain-review SAFETY rows that need a real database: growing calves, unweaned calves, sheep copper.
    if (serverHealthy && port) {
      step('PHASE 6g Farm feed: one place to record it, stock and cost follow, and the safety rules hold');
      const apiBase = `http://127.0.0.1:${port}/api/v1`;
      const mark = serverLog.length;
      const problems = [];
      try {
        psql('verifydb', `SET search_path TO ${SCHEMA}, public;
          INSERT INTO system_settings (key, value, description) VALUES ('farm.records.enabled', 'true', 'enabled by runtime-verify PHASE 6g')
          ON CONFLICT (key) DO UPDATE SET value = 'true';
          INSERT INTO system_settings (key, value, description) VALUES ('nutrition.enabled', 'true', 'enabled by runtime-verify PHASE 6g')
          ON CONFLICT (key) DO UPDATE SET value = 'true';`);
      } catch { problems.push('could not switch farm records / nutrition on in the verification database'); }
      // The server caches each flag for 60 s, and the previous phase's probes may have cached "off": wait until it reports
      // both modules on (up to 90 s) instead of racing the cache.
      {
        const probe = await http('POST', `${apiBase}/auth/login`, { email: 'tom.wilson@example.com', password: 'Demo@123' });
        const tok = probe.json?.data?.token;
        const until = Date.now() + 90000;
        let on = false;
        while (tok && Date.now() < until) {
          const a = await http('GET', `${apiBase}/farm-records/enabled`, null, tok);
          const b = await http('GET', `${apiBase}/nutrition/enabled`, null, tok);
          if (a.json?.data?.enabled === true && b.json?.data?.enabled === true) { on = true; break; }
          await sleep(3000);
        }
        if (!on) problems.push('the server still reports farm records / nutrition off 90 s after they were switched on');
      }
      let seq = (Math.floor(Date.now() / 1000) % 100000000) + 31000;
      const signUp = async () => {
        const email = `verify.feed.${Date.now()}.${seq}@example.com`;
        await http('POST', `${apiBase}/auth/register`, { firstName: 'Feed', lastName: 'Verify', email, phone: `9${String(seq++).padStart(9, '0')}`,
          password: 'Password1', confirmPassword: 'Password1', role: 'pet_owner', acceptTerms: true });
        return (await http('POST', `${apiBase}/auth/login`, { email, password: 'Password1' })).json?.data?.token;
      };
      const msgOf = (r) => r.json?.message || r.json?.error?.message || '';
      const login = await http('POST', `${apiBase}/auth/login`, { email: 'tom.wilson@example.com', password: 'Demo@123' });
      const farmer = login.json?.data?.token;
      const stranger = await signUp();
      let ent = null; let herd = null;
      try {
        ent = psqlJson('verifydb', `SELECT e.id FROM ${SCHEMA}.enterprises e JOIN ${SCHEMA}.users u ON u.id = e.owner_id WHERE u.email = 'tom.wilson@example.com' ORDER BY e.created_at LIMIT 1`)[0]?.id;
        herd = psqlJson('verifydb', `SELECT id FROM ${SCHEMA}.animal_groups WHERE enterprise_id = '${ent}' AND species = 'Cattle' LIMIT 1`)[0]?.id;
      } catch { /* reported below */ }
      if (!farmer || !stranger || !ent || !herd) {
        problems.push('could not set up the seeded farmer, a stranger and a farm with a cattle herd for the feed journey');
      } else {
        // The old table is gone and the demo seed's feed rows live in Daily records, with their feed and cost.
        try {
          const t = psqlJson('verifydb', `SELECT to_regclass('${SCHEMA}.feed_consumption_logs')::text AS t`)[0]?.t;
          if (t) problems.push('feed_consumption_logs still exists - feed given must be recorded in one table only');
          const seeded = psqlJson('verifydb', `SELECT COUNT(*) AS n FROM ${SCHEMA}.farm_daily_records WHERE record_type = 'feed' AND feed_id IS NOT NULL AND cost IS NOT NULL`)[0]?.n;
          if (Number(seeded) < 4) problems.push(`the demo feed rows are not in Daily records with their feed and cost (found ${seeded})`);
          const unit = psqlJson('verifydb', `SELECT fields::text AS f FROM ${SCHEMA}.master_record_types WHERE code = 'sample_weight'`)[0]?.f || '';
          if (!/"unit"\s*:\s*"g"/.test(unit)) problems.push('the sample weight field does not carry its unit (g), so the entry cannot show it');
        } catch (e) { problems.push(`schema checks for the feed move failed: ${String(e.message).slice(0, 140)}`); }

        const feedPath = `${apiBase}/enterprises/${ent}/feed`;
        const stockOf = async (id) => ((await http('GET', feedPath, null, farmer)).json?.data?.items || []).find(f => f.id === id);
        // A bag needs its weight in kg, said in words.
        const noWeight = await http('POST', feedPath, { feedName: 'Verify no-weight bag', unit: 'bag', currentStock: 5, costPerUnit: 900 }, farmer);
        if (noWeight.status !== 400 || !/how many kg/i.test(msgOf(noWeight))) problems.push(`a bag with no kg weight was not refused in words (HTTP ${noWeight.status})`);
        const bag = await http('POST', feedPath, { feedName: 'Verify cattle feed bag', unit: 'bag', kgPerUnit: 50, currentStock: 10, minimumStock: 2, costPerUnit: 1200 }, farmer);
        const hay = await http('POST', feedPath, { feedName: 'Verify hay', unit: 'kg', currentStock: 500, minimumStock: 50, costPerUnit: 5 }, farmer);
        const bagId = bag.json?.data?.id; const hayId = hay.json?.data?.id;
        if (bag.status !== 201 || !bagId || hay.status !== 201 || !hayId) problems.push(`create stock items: HTTP ${bag.status} / ${hay.status} ${JSON.stringify(bag.json || {}).slice(0, 160)}`);
        else {
          const first = await stockOf(bagId);
          if (first?.stockKg !== 500) problems.push(`a bag of 50 kg x 10 should be 500 kg in store, got ${first?.stockKg}`);
          // Link the stock item to the library feed it is.
          const lib = (await http('GET', `${feedPath}/library`, null, farmer)).json?.data?.items || [];
          const maize = lib.find(x => x.code === 'feed_green_maize');
          if (!maize) problems.push('the feed library (GET .../feed/library) does not list the seeded feeds');
          else {
            const link = await http('PUT', `${apiBase}/feed/${bagId}`, { ingredientId: maize.id }, farmer);
            if (link.status !== 200 || link.json?.data?.ingredientId !== maize.id) problems.push(`linking a stock item to a library feed: HTTP ${link.status} ${msgOf(link)}`);
          }

          // Feed given: ONE place. 100 kg = 2 bags, costed at the stock price.
          const rec = (extra) => http('POST', `${apiBase}/farm-records`, { enterpriseId: ent, recordType: 'feed', ...extra }, farmer);
          const en = await http('GET', `${apiBase}/farm-records/enabled`, null, farmer);
          const r1 = await rec({ groupId: herd, quantity: 100, feedId: bagId });
          const s1 = await stockOf(bagId);
          if (r1.status >= 300 || r1.json?.data?.cost !== 2400 || s1?.currentStock !== 8) {
            problems.push(`recording 100 kg of a 50 kg bag: HTTP ${r1.status}, cost ${r1.json?.data?.cost} (want 2400), stock ${s1?.currentStock} (want 8) ${msgOf(r1)} | module enabled: ${JSON.stringify(en.json?.data)} | answer: ${JSON.stringify(r1.json).slice(0, 200)} | herd ${herd} farm ${ent}`);
          }
          // A correction moves only the difference: 150 kg = 3 bags in all, so one more bag.
          const r2 = await rec({ groupId: herd, quantity: 150, feedId: bagId });
          const s2 = await stockOf(bagId);
          if (r2.status >= 300 || s2?.currentStock !== 7 || r2.json?.data?.cost !== 3600) problems.push(`correcting the entry to 150 kg: stock ${s2?.currentStock} (want 7), cost ${r2.json?.data?.cost} (want 3600)`);
          // All my animals: no animal, no group.
          const r3 = await rec({ quantity: 50, feedId: bagId });
          const s3 = await stockOf(bagId);
          if (r3.status >= 300 || r3.json?.data?.wholeFarm !== true || s3?.currentStock !== 6) problems.push(`feed for all the farm's animals: HTTP ${r3.status}, wholeFarm ${r3.json?.data?.wholeFarm}, stock ${s3?.currentStock} (want 6) ${msgOf(r3)}`);
          const milkFarm = await http('POST', `${apiBase}/farm-records`, { enterpriseId: ent, recordType: 'milk', quantity: 5, session: 'am' }, farmer);
          if (milkFarm.status !== 400) problems.push(`milk was accepted for "all my animals" (HTTP ${milkFarm.status}) - only feed may be`);
          // Two feeds the same day for one group are two entries; home-grown touches no stock.
          const r4 = await rec({ groupId: herd, quantity: 20, feedId: hayId });
          const r5 = await rec({ groupId: herd, quantity: 30 });
          const sHay = await stockOf(hayId);
          if (r4.status >= 300 || r5.status >= 300 || sHay?.currentStock !== 480) problems.push(`a second feed and home-grown fodder the same day: HTTP ${r4.status}/${r5.status}, hay stock ${sHay?.currentStock} (want 480)`);
          const today = (await http('GET', `${apiBase}/farm-records?groupId=${herd}&recordType=feed&from=${bizDay(0)}&to=${bizDay(0)}`, null, farmer)).json?.data?.items || [];
          if (today.length < 3) problems.push(`the herd's feed entries for today should be 3 (bag, hay, home-grown), got ${today.length}`);
          // Deleting the 150 kg entry puts its 3 bags back.
          const del = await http('DELETE', `${apiBase}/farm-records/${r2.json?.data?.id}`, null, farmer);
          const s4 = await stockOf(bagId);
          if (del.status >= 300 || s4?.currentStock !== 9) problems.push(`deleting a feed entry should put its stock back: HTTP ${del.status}, stock ${s4?.currentStock} (want 9)`);

          // Reports read the one table; the removed "Log use" route is gone.
          const wholeFarmRows = (await http('GET', `${apiBase}/farm-records?enterpriseId=${ent}&recordType=feed&wholeFarm=true`, null, farmer)).json?.data?.items || [];
          if (!wholeFarmRows.some(l => l.wholeFarm === true && l.feedId === bagId)) problems.push(`the whole-farm feed entry is not listed by Daily records (got ${wholeFarmRows.length})`);
          const an = await http('GET', `${feedPath}/analytics`, null, farmer);
          if (an.status !== 200 || !(an.json?.data?.consumptionByType || []).length) problems.push(`feed analytics from Daily records: HTTP ${an.status}`);
          const old = await http('POST', `${feedPath}/consumption`, { feedId: bagId, quantity: 5 }, farmer);
          // The route was deleted whole (orphan workstream W9): it answers like any unknown address, never a stale instruction.
          if (old.status !== 404) problems.push(`the removed "Log use" route should be gone (HTTP ${old.status}: ${msgOf(old).slice(0, 80)})`);

          // A purchase with a price writes the feed expense ONCE; without a price none.
          await http('POST', `${apiBase}/feed/${bagId}/restock`, { quantity: 2, pricePerUnit: 1300 }, farmer);
          await http('POST', `${apiBase}/feed/${bagId}/restock`, { quantity: 1 }, farmer);
          const exp = psqlJson('verifydb', `SELECT COUNT(*) AS n, MAX(amount) AS a FROM ${SCHEMA}.financial_records WHERE reference_id = '${bagId}' AND category = 'feed'`)[0];
          if (Number(exp?.n) !== 1 || Number(exp?.a) !== 2600) problems.push(`a priced restock should write ONE feed expense of 2600, got ${exp?.n} / ${exp?.a}`);

          // Rations take the price from the linked stock item (no typed price).
          const gf = await http('GET', `${apiBase}/nutrition/foods?groupId=${herd}`, null, farmer);
          const codes = Object.fromEntries((gf.json?.data?.items || []).map(f => [f.code, f.id]));
          const need = ['feed_green_maize', 'feed_wheat_straw', 'feed_cattle_feed', 'feed_groundnut_cake', 'feed_mineral_mixture'];
          if (need.some(c => !codes[c])) problems.push(`the herd's feed library is missing ${need.filter(c => !codes[c]).join(', ')}`);
          else {
            const body = (maizePrice) => ({ milkLitresPerDay: 8, avgWeightKg: 400, feeds: [
              { ingredientId: codes.feed_green_maize, ...(maizePrice === undefined ? {} : { pricePerKg: maizePrice }) }, { ingredientId: codes.feed_wheat_straw, pricePerKg: 6 },
              { ingredientId: codes.feed_cattle_feed, pricePerKg: 25 }, { ingredientId: codes.feed_groundnut_cake, pricePerKg: 45 }, { ingredientId: codes.feed_mineral_mixture, pricePerKg: 80 } ] });
            const typed = await http('POST', `${apiBase}/nutrition/groups/${herd}/ration/preview`, body(2), farmer);
            const fromStock = await http('POST', `${apiBase}/nutrition/groups/${herd}/ration/preview`, body(undefined), farmer);
            const a = typed.json?.data?.result?.totalCostPerDay; const b = fromStock.json?.data?.result?.totalCostPerDay;
            if (typed.status !== 200 || fromStock.status !== 200 || !(a > 0) || a !== b) problems.push(`the maize price must come from the linked stock item (24 per kg) and a typed price must not override it: typed ${a}, from stock ${b}`);
            const lines = typed.json?.data?.result?.lines || [];
            const min = lines.find(l => l.key === codes.feed_mineral_mixture);
            if (!min || Math.abs(min.kgAsFedPerDay - 0.05) > 0.0011) problems.push(`the mineral mixture should be the fixed 50 g a day, got ${min?.kgAsFedPerDay}`);
          }
        }

        // Safety: a stranger cannot touch this farm's stock.
        const fid = (await http('GET', feedPath, null, farmer)).json?.data?.items?.[0]?.id;
        const attempts = [
          ['POST', feedPath, { feedName: 'x', unit: 'kg' }], ['GET', feedPath], ['PUT', `${apiBase}/feed/${fid}`, { feedName: 'hacked' }],
          ['POST', `${apiBase}/feed/${fid}/restock`, { quantity: 1 }], ['DELETE', `${apiBase}/feed/${fid}`],
        ];
        const noSuchFeed = await http('PUT', `${apiBase}/feed/00000000-0000-4000-8000-000000000000`, { feedName: 'x' }, stranger);
        for (const [m, url, b] of attempts) {
          const r = await http(m, url, b || null, stranger);
          // The farm's own address answers 403; a feed id answers exactly as an id that does not exist (never confirms another farm's stock).
          const byFeedId = url.includes('/feed/');
          if (r.status !== (byFeedId ? 404 : 403)) problems.push(`a stranger could ${m} ${url.replace(apiBase, '')} on another farm's feed (HTTP ${r.status})`);
          else if (!msgOf(r) || /status code|undefined|\[object/i.test(msgOf(r))) problems.push(`the stranger's refusal on ${m} ${url.replace(apiBase, '')} has no readable message`);
          else if (byFeedId && (r.status !== noSuchFeed.status || msgOf(r) !== msgOf(noSuchFeed))) problems.push(`a real feed id and a made-up one must get the same answer (${m} ${url.replace(apiBase, '')})`);
        }

        // Safety: young stock, unweaned young, and sheep copper - on the real schema.
        const owner = await signUp();
        const mk = async (body, kg) => {
          const a = await http('POST', `${apiBase}/animals`, body, owner);
          const id = a.json?.data?.id;
          if (id && kg) await http('POST', `${apiBase}/nutrition/animals/${id}/measurements`, { weight: kg, unit: 'kg' }, owner);
          return id;
        };
        const daysAgo = (n) => bizDay(-n);
        const calfId = await mk({ name: 'Verify Calf', species: 'Cattle', gender: 'female', dateOfBirth: daysAgo(150) }, 100);
        const babyId = await mk({ name: 'Verify Baby', species: 'Cattle', gender: 'female', dateOfBirth: daysAgo(30) }, 45);
        const sheepId = await mk({ name: 'Verify Sheep', species: 'Sheep', gender: 'female', dateOfBirth: '2022-03-01' }, 40);
        if (!calfId || !babyId || !sheepId) problems.push('could not create a calf, a baby calf and a sheep for the safety checks');
        else {
          const foods = async (id) => Object.fromEntries(((await http('GET', `${apiBase}/nutrition/foods?animalId=${id}`, null, owner)).json?.data?.items || []).map(f => [f.code, f.id]));
          const cf = await foods(calfId);
          const calfRation = await http('POST', `${apiBase}/nutrition/animals/${calfId}/ration/preview`, { feeds: [
            { ingredientId: cf.feed_green_maize, pricePerKg: 2 }, { ingredientId: cf.feed_groundnut_cake, pricePerKg: 45 }, { ingredientId: cf.feed_berseem, pricePerKg: 3 } ] }, owner);
          if (calfRation.status !== 200 || calfRation.json?.data?.stage?.growing !== true || calfRation.json?.data?.state !== 'growing') {
            problems.push(`a 5-month-old calf must be rationed as GROWING (HTTP ${calfRation.status}, state ${calfRation.json?.data?.state}) ${msgOf(calfRation).slice(0, 100)}`);
          }
          const bf = await foods(babyId);
          const baby = await http('POST', `${apiBase}/nutrition/animals/${babyId}/ration/preview`, { feeds: [{ ingredientId: bf.feed_green_maize, pricePerKg: 2 }] }, owner);
          if (baby.status !== 400 || !/still on milk/i.test(msgOf(baby))) problems.push(`a 30-day-old calf was given a fodder ration instead of being sent to a vet (HTTP ${baby.status}: ${msgOf(baby).slice(0, 80)})`);
          else if (baby.json?.error?.code !== 'NEEDS_VET') problems.push(`the young-calf refusal must carry the NEEDS_VET code so the screen can offer a vet (got ${baby.json?.error?.code})`);
          const sf = await foods(sheepId);
          const sheep = await http('POST', `${apiBase}/nutrition/animals/${sheepId}/ration/preview`, { feeds: [
            { ingredientId: sf.feed_green_maize, pricePerKg: 2 }, { ingredientId: sf.feed_cattle_feed, pricePerKg: 25 } ] }, owner);
          if (sheep.status !== 400 || !/not safe/i.test(msgOf(sheep))) problems.push(`cattle compound feed (copper) was accepted for a sheep (HTTP ${sheep.status}: ${msgOf(sheep).slice(0, 80)})`);
          const sheepOk = await http('POST', `${apiBase}/nutrition/animals/${sheepId}/ration/preview`, { feeds: [
            { ingredientId: sf.feed_green_maize, pricePerKg: 2 }, { ingredientId: sf.feed_groundnut_cake, pricePerKg: 45 }, { ingredientId: sf.feed_mineral_mixture_small, pricePerKg: 90 } ] }, owner);
          if (sheepOk.status !== 200) problems.push(`a sheep ration with the low-copper mineral was refused (HTTP ${sheepOk.status}: ${msgOf(sheepOk).slice(0, 100)})`);
        }
        // "Neutered?" is asked of a new pet (unanswered is NULL, not "no"), and a "no" answer is kept - the question stops.
        const rexId = await mk({ name: 'Verify Rex', species: 'Dog', gender: 'male' }, 20);
        if (!rexId) problems.push('could not create a dog for the neutered check');
        else {
          const asks = async () => ((await http('GET', `${apiBase}/nutrition/animals/${rexId}`, null, owner)).json?.data?.missingFacts || []).map(m => m.key);
          if (!(await asks()).includes('isNeutered')) problems.push('a new dog was never asked whether it is neutered (an unanswered pet is fed as if intact)');
          const ans = await http('PATCH', `${apiBase}/nutrition/animals/${rexId}/facts`, { isNeutered: false }, owner);
          if (ans.status !== 200 || (await asks()).includes('isNeutered')) problems.push(`answering "not neutered" must stop the question (HTTP ${ans.status})`);
          const dbv = psqlJson('verifydb', `SELECT is_neutered FROM ${SCHEMA}.animals WHERE id = '${rexId}'`)[0]?.is_neutered;
          if (dbv !== false) problems.push(`the "no" answer was not kept as false (got ${dbv})`);
        }
      }
      const sqlErrs = serverLog.slice(mark).split('\n')
        .filter(l => /syntax error|does not exist|violates|invalid input syntax|there is no unique|could not determine|DATABASE_ERROR|statusCode":5\d\d/i.test(l))
        .map(l => l.replace(/\x1b\[[0-9;]*m/g, '').slice(-240));
      if (problems.length || sqlErrs.length) fail('Farm feed or the nutrition safety rules misbehave on the real schema.', [...problems, ...sqlErrs]);
      else ok('one place for feed; stock, cost and reports follow; strangers refused; calves, lambs and copper handled');
    }


    // ── PHASE 6h: a recorded condition needs a vet first; alerts reach people; the herd ration shows on a member;
    //    wellness values come from records; dashboard numbers; neutral refusals; observation weight kept once ──
    if (serverHealthy && port) {
      step('PHASE 6h Nutrition connections: condition gate, alerts to people, herd ration on a member, wellness from records');
      const apiBase = `http://127.0.0.1:${port}/api/v1`;
      const mark = serverLog.length;
      const problems = [];
      let seq = (Math.floor(Date.now() / 1000) % 100000000) + 52000;
      const signUp = async (role) => {
        const email = `verify.conn.${role}.${Date.now()}.${seq}@example.com`;
        await http('POST', `${apiBase}/auth/register`, { firstName: 'Conn', lastName: 'Verify', email, phone: `9${String(seq++).padStart(9, '0')}`,
          password: 'Password1', confirmPassword: 'Password1', role: 'pet_owner', acceptTerms: true });
        if (role === 'admin') psql('verifydb', `SET search_path TO ${SCHEMA}, public; UPDATE users SET role = 'admin', account_status = 'active', is_active = true WHERE email = '${email}';`);
        if (role === 'veterinarian') psql('verifydb', `SET search_path TO ${SCHEMA}, public; UPDATE users SET role = 'veterinarian', account_status = 'active', is_active = true WHERE email = '${email}';`);
        return (await http('POST', `${apiBase}/auth/login`, { email, password: 'Password1' })).json?.data?.token;
      };
      const msgOf = (r) => r.json?.message || r.json?.error?.message || '';
      const owner = await signUp('pet_owner');
      const stranger = await signUp('pet_owner');
      const admin = await signUp('admin');
      const farmer = (await http('POST', `${apiBase}/auth/login`, { email: 'tom.wilson@example.com', password: 'Demo@123' })).json?.data?.token;
      if (!owner || !stranger || !admin || !farmer) problems.push('could not create the owner / stranger / admin accounts or sign in the seeded farmer');
      else {
        // 1. A recorded condition: the new plan waits for a vet, the plan in use does not change.
        const dog = (await http('POST', `${apiBase}/animals`, { name: 'Verify Kidney Dog', species: 'Dog', gender: 'male' }, owner)).json?.data?.id;
        if (!dog) problems.push('could not create a dog for the condition check');
        else {
          await http('PATCH', `${apiBase}/nutrition/animals/${dog}/facts`, { dateOfBirth: '2019-03-01', isNeutered: true, activityLevel: 'moderate', housing: 'indoor' }, owner);
          await http('POST', `${apiBase}/nutrition/animals/${dog}/measurements`, { weight: 30, unit: 'kg', bodyConditionScore: 8, bcsScale: 9 }, owner);
          const plan = { goal: 'lose', mealsPerDay: 2, foods: [{ label: 'Verify kibble', kcalPer100g: 350, sharePct: 100 }] };
          const first = await http('POST', `${apiBase}/nutrition/animals/${dog}/plan`, plan, owner);
          if (first.status !== 201 || first.json?.data?.status !== 'active') problems.push(`a healthy dog's plan should be active at once (HTTP ${first.status}, ${first.json?.data?.status}) ${msgOf(first).slice(0, 100)}`);
          const ownerId = psqlJson('verifydb', `SELECT owner_id FROM ${SCHEMA}.animals WHERE id = '${dog}'`)[0]?.owner_id;
          psql('verifydb', `SET search_path TO ${SCHEMA}, public; INSERT INTO medical_records (user_id, animal_id, record_type, title, content, status) VALUES ('${ownerId}', '${dog}', 'diagnosis', 'Chronic kidney disease', 'stage 2', 'active');`);
          const second = await http('POST', `${apiBase}/nutrition/animals/${dog}/plan`, { ...plan, mealsPerDay: 3 }, owner);
          let draftId = second.json?.data?.id;
          if (second.status !== 201 || second.json?.data?.status !== 'draft' || !(second.json?.data?.conditions || []).includes('kidney')) {
            problems.push(`a plan for a dog with kidney disease on record must wait for a vet (HTTP ${second.status}, status ${second.json?.data?.status}, conditions ${JSON.stringify(second.json?.data?.conditions)})`);
          }
          const ov = await http('GET', `${apiBase}/nutrition/animals/${dog}`, null, owner);
          if (ov.json?.data?.plan?.id !== first.json?.data?.id) problems.push('the plan in use changed before any vet looked at the new plan');
          if (!draftId || ov.json?.data?.pendingPlan?.id !== draftId) problems.push('the waiting plan is not shown as pending on the animal');
          const ownerReview = await http('POST', `${apiBase}/nutrition/plans/${draftId}/review`, { note: 'x' }, owner);
          if (ownerReview.status < 400) problems.push(`the owner could review a waiting plan as a vet (HTTP ${ownerReview.status})`);
          // NUT-120: the queue narrows, the owner cannot decline, a reason is needed, and a decline keeps the plan in use.
          const queue = await http('GET', `${apiBase}/nutrition/animals?filter=to_review&species=Dog&age=over_1&search=Verify%20Kidney`, null, admin);
          if (queue.status !== 200 || !(queue.json?.data?.items || []).some(x => x.id === dog) || !(queue.json?.data?.species || []).includes('Dog')) problems.push(`review queue filtered by type and age: HTTP ${queue.status} ${msgOf(queue).slice(0, 100)}`);
          const young = await http('GET', `${apiBase}/nutrition/animals?filter=to_review&age=under_1&risk=flagged&search=Verify%20Kidney`, null, admin);
          if (young.status !== 200 || (young.json?.data?.items || []).some(x => x.id === dog)) problems.push(`an adult dog is listed under "under 1 year" (HTTP ${young.status})`);
          const ownerNo = await http('POST', `${apiBase}/nutrition/plans/${draftId}/decline`, { reason: 'x' }, owner);
          if (ownerNo.status < 400) problems.push(`the owner could decline a plan as a vet (HTTP ${ownerNo.status})`);
          const noWhy = await http('POST', `${apiBase}/nutrition/plans/${draftId}/decline`, { reason: '  ' }, admin);
          if (noWhy.status !== 400) problems.push(`a decline with no reason: HTTP ${noWhy.status}`);
          const no = await http('POST', `${apiBase}/nutrition/plans/${draftId}/decline`, { reason: 'Too much protein' }, admin);
          if (no.status >= 300) problems.push(`a vet declining a waiting plan: HTTP ${no.status} ${msgOf(no).slice(0, 100)}`);
          const after = await http('GET', `${apiBase}/nutrition/animals/${dog}`, null, owner);
          if (after.json?.data?.plan?.id !== first.json?.data?.id || after.json?.data?.pendingPlan || after.json?.data?.declined?.reason !== 'Too much protein') problems.push('after a decline the plan in use must stay and the owner must see the reason');
          const told = psqlJson('verifydb', `SELECT COUNT(*) AS n FROM ${SCHEMA}.notifications WHERE user_id = '${ownerId}' AND metadata->>'type' = 'nutrition_plan_declined'`)[0]?.n;
          if (Number(told) !== 1) problems.push(`the owner must be told once about the decline (got ${told})`);
          const twice = await http('POST', `${apiBase}/nutrition/plans/${draftId}/decline`, { reason: 'again' }, admin);
          if (twice.status !== 400) problems.push(`declining the same plan twice: HTTP ${twice.status}`);
          const redo = await http('POST', `${apiBase}/nutrition/animals/${dog}/plan`, { ...plan, mealsPerDay: 3 }, owner);
          draftId = redo.json?.data?.id;
          const again = await http('GET', `${apiBase}/nutrition/animals/${dog}`, null, owner);
          if (again.json?.data?.declined || again.json?.data?.previousPlan?.id !== first.json?.data?.id) problems.push('a newer plan must clear the decline notice and be compared with the plan in use');
          const big = await http('POST', `${apiBase}/nutrition/plans/${draftId}/review`, { overrideKcal: 3000 }, admin);
          if (big.status !== 400 || !/reason/i.test(msgOf(big))) problems.push(`a number far from the calculated one with no reason must be refused in words (HTTP ${big.status}: ${msgOf(big).slice(0, 80)})`);
          const rev = await http('POST', `${apiBase}/nutrition/plans/${draftId}/review`, { note: 'Checked with the owner' }, admin);
          if (rev.status >= 300) problems.push(`a vet's review of the waiting plan: HTTP ${rev.status} ${msgOf(rev).slice(0, 100)}`);
          const ov2 = await http('GET', `${apiBase}/nutrition/animals/${dog}`, null, owner);
          if (ov2.json?.data?.plan?.id !== draftId || ov2.json?.data?.pendingPlan) problems.push('after the vet review the waiting plan must be the plan in use and nothing must be pending');

          // 2. The alert reached the owner (one note, in the ordinary notifications list).
          const nn = psqlJson('verifydb', `SELECT COUNT(*) AS n FROM ${SCHEMA}.notifications WHERE user_id = '${ownerId}' AND metadata->>'type' = 'nutrition_flag'`)[0]?.n;
          if (Number(nn) < 1) problems.push('a new feeding alert sent the owner no notification');
          else if (Number(nn) > 3) problems.push(`one alert must not notify again and again (got ${nn} notes)`);

          // 3. Dashboard numbers follow the same access as the animal list.
          const sum = await http('GET', `${apiBase}/nutrition/summary`, null, owner);
          if (sum.status !== 200 || !(sum.json?.data?.total >= 1) || !(sum.json?.data?.attention >= 1)) problems.push(`dashboard summary: HTTP ${sum.status} ${JSON.stringify(sum.json?.data || {})}`);
          const cards = await http('GET', `${apiBase}/nutrition/pet-cards`, null, owner);
          const card = (cards.json?.data?.items || []).find(x => x.id === dog);
          if (cards.status !== 200 || !card || !(card.targetKcal > 0) || card.next !== 'alerts' || card.weightKg === null) problems.push(`pet cards: HTTP ${cards.status} ${JSON.stringify(card || {}).slice(0, 160)} ${msgOf(cards).slice(0, 80)}`);
          const cardsOther = await http('GET', `${apiBase}/nutrition/pet-cards`, null, stranger);
          if ((cardsOther.json?.data?.items || []).some(x => x.id === dog)) problems.push('a stranger sees another owner\'s pet card');
          const cmp = await http('GET', `${apiBase}/nutrition/farm-comparison`, null, owner);
          if (cmp.status !== 200 || cmp.json?.data?.days !== 30 || !Array.isArray(cmp.json?.data?.farms)) problems.push(`farm comparison: HTTP ${cmp.status} ${msgOf(cmp).slice(0, 100)}`);
          const farmId = psqlJson('verifydb', `SELECT id, owner_id FROM ${SCHEMA}.enterprises LIMIT 1`)[0]?.id;
          if (farmId) {
            const sus = await http('GET', `${apiBase}/enterprises/${farmId}/sustainability/dashboard`, null, admin);
            if (sus.status !== 200 || !('feedGivenKg30d' in (sus.json?.data || sus.json || {}))) problems.push(`sustainability dashboard with feed given: HTTP ${sus.status} ${msgOf(sus).slice(0, 100)}`);
            // NUT-022: the methane estimate is on by default, always marked an estimate, never negative.
            const me = (sus.json?.data || sus.json || {}).methane;
            const hasRuminant = Number(psqlJson('verifydb', `SELECT COUNT(*) AS n FROM ${SCHEMA}.animals a JOIN ${SCHEMA}.master_species ms ON ms.code = a.species
              WHERE a.enterprise_id = '${farmId}' AND a.is_active AND ms.nutrition_model = 'ruminant_dm'`)[0]?.n) > 0;
            if (!hasRuminant && me !== null) problems.push(`a farm with no cattle, buffalo, sheep or goats must get no methane card, got ${JSON.stringify(me)}`);
            if (hasRuminant && (!me || me.estimate !== true || !(me.days > 0) || (me.methaneKg !== null && !(me.methaneKg >= 0)) || !['feed', 'milk', null].includes(me.missing))) problems.push(`methane estimate missing or malformed: ${JSON.stringify(me)}`);
            if (hasRuminant && me) {
              // Feed recorded for the whole farm (no animal, no group; allowed since 063) must not vanish: it is counted
              // (all-ruminant farm) or shown as left out (mixed farm). Without a feed type it lands in one of the two.
              const wf = require('crypto').randomUUID();
              psql('verifydb', `SET search_path TO ${SCHEMA}, public; INSERT INTO farm_daily_records (id, enterprise_id, record_type, record_date, session, quantity, unit)
                VALUES ('${wf}', '${farmId}', 'feed', app_today(), 'am', 7.5, 'kg');`);
              const sus2 = await http('GET', `${apiBase}/enterprises/${farmId}/sustainability/dashboard`, null, admin);
              psql('verifydb', `DELETE FROM ${SCHEMA}.farm_daily_records WHERE id = '${wf}';`);
              const me2 = (sus2.json?.data || sus2.json || {}).methane || {};
              const seen = (m) => (Number(m.feedWithoutTypeKg) || 0) + (Number(m.sharedFeedKg) || 0);
              if (Math.abs(seen(me2) - seen(me) - 7.5) > 0.11) problems.push(`whole-farm feed must be counted or shown as left out (before ${JSON.stringify(me)}, after ${JSON.stringify(me2)})`);
            }
          }
          // Owner 2026-12-08: every feature is on unless an admin switches it off (migration 089).
          const featureKeys = ['payment.enabled', 'sms.enabled', 'grooming.enabled', 'farm.records.enabled', 'nutrition.enabled', 'nutrition.photo_bcs.enabled', 'nutrition.vet_summary.enabled', 'farm.feed_draft.enabled', 'sustainability.methane.enabled'];
          const featureRows = psqlJson('verifydb', `SELECT key, value FROM ${SCHEMA}.system_settings WHERE key IN (${featureKeys.map(k => `'${k}'`).join(', ')})`);
          const featuresOff = featureKeys.filter(k => featureRows.find(r => r.key === k)?.value !== 'true');
          if (featuresOff.length) problems.push(`features must be on by default, off: ${featuresOff.join(', ')}`);

          // NUT-089: a recall typed by an admin reaches the owner whose pet ate it, shows on the pet, and ends when withdrawn.
          const fed = await http('POST', `${apiBase}/nutrition/animals/${dog}/feeding`, { label: 'Verify Crunch kibble', kind: 'meal', amountG: 100 }, owner);
          if (fed.status >= 300) problems.push(`log a meal for the recall check: HTTP ${fed.status} ${msgOf(fed).slice(0, 100)}`);
          const recallByStranger = await http('POST', `${apiBase}/nutrition/admin/recalls`, { product: 'Verify Crunch', reason: 'x' }, stranger);
          if (recallByStranger.status !== 403) problems.push(`a non-admin added a recall: HTTP ${recallByStranger.status}`);
          const recall = await http('POST', `${apiBase}/nutrition/admin/recalls`, { product: 'Verify Crunch', batches: 'B-17', reason: 'Too much vitamin D' }, admin);
          const recallId = recall.json?.data?.id;
          if (recall.status !== 201 || !(recall.json?.data?.told >= 1)) problems.push(`a recall must tell the owner whose pet ate it: HTTP ${recall.status} ${JSON.stringify(recall.json?.data || {}).slice(0, 160)}`);
          const recallOwner = psqlJson('verifydb', `SELECT owner_id FROM ${SCHEMA}.animals WHERE id = '${dog}'`)[0]?.owner_id;
          const toldRows = psqlJson('verifydb', `SELECT COUNT(*) AS n FROM ${SCHEMA}.notifications WHERE user_id = '${recallOwner}' AND metadata->>'type' = 'nutrition_recall'`)[0]?.n;
          if (Number(toldRows) !== 1) problems.push(`the owner must get one recall notice (got ${toldRows})`);
          const ovRecall = await http('GET', `${apiBase}/nutrition/animals/${dog}`, null, owner);
          if (!(ovRecall.json?.data?.recalls || []).some(x => x.id === recallId && x.batches === 'B-17')) problems.push('the recall does not show on the pet the owner fed it to');
          const fedAgain = await http('POST', `${apiBase}/nutrition/animals/${dog}/feeding`, { label: 'Verify Crunch kibble', kind: 'meal', amountG: 80 }, owner);
          const toldAgain = psqlJson('verifydb', `SELECT COUNT(*) AS n FROM ${SCHEMA}.notifications WHERE user_id = '${recallOwner}' AND metadata->>'type' = 'nutrition_recall'`)[0]?.n;
          if (fedAgain.status >= 300 || Number(toldAgain) !== 1) problems.push(`feeding a recalled food again must not notify twice (HTTP ${fedAgain.status}, notes ${toldAgain})`);
          const recallList = await http('GET', `${apiBase}/nutrition/admin/recalls`, null, admin);
          if (!(recallList.json?.data?.items || []).some(x => x.id === recallId && x.animals >= 1)) problems.push('the admin recall list does not count the animal fed it');
          const withdrawn = await http('DELETE', `${apiBase}/nutrition/admin/recalls/${recallId}`, null, admin);
          const ovAfter = await http('GET', `${apiBase}/nutrition/animals/${dog}`, null, owner);
          if (withdrawn.status >= 300 || (ovAfter.json?.data?.recalls || []).length) problems.push(`a withdrawn recall must leave the pet's screen (HTTP ${withdrawn.status})`);
          const later = await http('POST', `${apiBase}/nutrition/admin/recalls`, { product: 'Verify Gravy', reason: 'Mould found' }, admin);
          await http('POST', `${apiBase}/nutrition/animals/${dog}/feeding`, { label: 'Verify Gravy pouch', kind: 'treat', amountG: 20 }, owner);
          const toldLater = psqlJson('verifydb', `SELECT COUNT(*) AS n FROM ${SCHEMA}.notifications WHERE user_id = '${recallOwner}' AND metadata->>'recallId' = '${later.json?.data?.id}'`)[0]?.n;
          if (later.status !== 201 || Number(toldLater) !== 1) problems.push(`recording a recalled food later must tell the owner once (got ${toldLater})`);
          await http('DELETE', `${apiBase}/nutrition/admin/recalls/${later.json?.data?.id}`, null, admin);

          // TEC-10: a reported video is hidden from buyers until an admin keeps it, or removes it with a reason the seller is told.
          const seller = recallOwner;
          const lst = require('crypto').randomUUID(); const noVideo = require('crypto').randomUUID();
          psql('verifydb', `SET search_path TO ${SCHEMA}, public; INSERT INTO marketplace_listings (id, seller_id, title, category, listing_type, price, status, video_url, admin_approved)
            VALUES ('${lst}', '${seller}', 'Verify video cow', 'animal', 'fixed_price', 100, 'active', 'https://example.com/verify-cow.mp4', true),
                   ('${noVideo}', '${seller}', 'Verify no video', 'animal', 'fixed_price', 100, 'active', NULL, true);`);
          const pubVideo = async () => (await http('GET', `${apiBase}/public/marketplace/listings/${lst}`)).json?.data?.video_url ?? null;
          const repNone = await http('POST', `${apiBase}/marketplace/listings/${noVideo}/report`, { reason: 'video' }, stranger);
          if (repNone.status !== 400 || repNone.json?.error?.code !== 'MP_NO_VIDEO') problems.push(`reporting the video of a listing without one: HTTP ${repNone.status} ${JSON.stringify(repNone.json?.error || {})}`);
          const rep = await http('POST', `${apiBase}/marketplace/listings/${lst}/report`, { reason: 'video', details: 'shows a phone number' }, stranger);
          if (rep.status !== 201) problems.push(`report a video: HTTP ${rep.status} ${msgOf(rep).slice(0, 100)}`);
          if (await pubVideo() !== null) problems.push('a reported video is still shown to buyers before the check');
          const mine = await http('GET', `${apiBase}/marketplace/listings/${lst}`, null, owner);
          if (!mine.json?.data?.video_url || mine.json?.data?.video_checking !== true) problems.push('the seller must still see their video and that it is being checked');
          const asBuyer = await http('GET', `${apiBase}/marketplace/listings/${lst}`, null, stranger);
          if (asBuyer.json?.data?.video_url) problems.push('a signed-in buyer sees a video that is being checked');
          const reps = await http('GET', `${apiBase}/marketplace/admin/reports?status=open`, null, admin);
          const rid = (reps.json?.data?.items || []).find(x => x.listing_id === lst)?.id;
          // A buyer who saved the listing must not get the video through Favourites while it is being checked.
          await http('POST', `${apiBase}/marketplace/listings/${lst}/favorite`, null, stranger);
          const favs = await http('GET', `${apiBase}/marketplace/favorites`, null, stranger);
          const favRow = (favs.json?.data?.items || favs.json?.items || []).find(x => x.id === lst);
          if (!favRow) problems.push(`the saved listing is missing from Favourites (HTTP ${favs.status} ${msgOf(favs).slice(0, 80)})`);
          else if (favRow.video_url || 'video_checking' in favRow) problems.push('a video being checked leaked to a buyer through Favourites');
          const kept = await http('PATCH', `${apiBase}/marketplace/admin/reports/${rid}`, { status: 'dismissed' }, admin);
          if (kept.status >= 300 || await pubVideo() !== 'https://example.com/verify-cow.mp4') problems.push(`keeping a checked video must show it again (HTTP ${kept.status})`);
          const rep2 = await http('POST', `${apiBase}/marketplace/listings/${lst}/report`, { reason: 'video' }, stranger);
          const rid2 = rep2.json?.data?.id;
          const noWhyVideo = await http('PATCH', `${apiBase}/marketplace/admin/reports/${rid2}`, { status: 'actioned' }, admin);
          if (noWhyVideo.status !== 400 || noWhyVideo.json?.error?.code !== 'MP_VIDEO_REASON') problems.push(`removing a video with no reason: HTTP ${noWhyVideo.status}`);
          const removed = await http('PATCH', `${apiBase}/marketplace/admin/reports/${rid2}`, { status: 'actioned', videoReason: 'contact_details' }, admin);
          const videoRow = psqlJson('verifydb', `SELECT video_url, video_checking FROM ${SCHEMA}.marketplace_listings WHERE id = '${lst}'`)[0] || {};
          if (removed.status >= 300 || videoRow.video_url || videoRow.video_checking) problems.push(`removing a video: HTTP ${removed.status} ${JSON.stringify(videoRow)}`);
          const sellerTold = psqlJson('verifydb', `SELECT metadata->'i18n'->'body'->>'code' AS code FROM ${SCHEMA}.notifications WHERE user_id = '${seller}' AND type = 'marketplace_video_removed'`)[0]?.code;
          if (sellerTold !== 'NOTIF_MP_VIDEO_REMOVED_CONTACT_DETAILS') problems.push(`the seller must be told why the video was removed (got ${sellerTold})`);

          // NUT-096/098: measure before building caches or nightly summaries (J3.3). Median of 5 calls each, printed, and
          // a failure only if a screen's data takes more than 2 seconds on this small database.
          const timeIt = async (label, url, tok) => {
            const ms = [];
            for (let i = 0; i < 5; i++) { const t0 = Date.now(); await http('GET', url, null, tok); ms.push(Date.now() - t0); }
            ms.sort((a, b) => a - b);
            return [label, ms[2]];
          };
          const speeds = [
            await timeIt('animal panel', `${apiBase}/nutrition/animals/${dog}`, owner),
            await timeIt('animal list', `${apiBase}/nutrition/animals?limit=20`, admin),
            await timeIt('dashboard numbers', `${apiBase}/nutrition/summary`, admin),
            await timeIt('pet cards', `${apiBase}/nutrition/pet-cards`, owner),
            ...(farmId ? [await timeIt('sustainability', `${apiBase}/enterprises/${farmId}/sustainability/dashboard`, admin)] : []),
          ];
          log(`\n   6h note speed (median ms): ${speeds.map(([l, m]) => `${l} ${m}`).join(' ; ')}`);
          for (const [l, m] of speeds) if (m > 2000) problems.push(`${l} took ${m} ms (median of 5) - slow enough to need NUT-096/098`);

          // The AI helpers are on by default; an admin can switch each off, and then it is refused in words (checked below).
          psql('verifydb', `SET search_path TO ${SCHEMA}, public; UPDATE system_settings SET value = 'false' WHERE key IN ('nutrition.photo_bcs.enabled', 'nutrition.vet_summary.enabled', 'farm.feed_draft.enabled');`);
          // NUT-079: switched off by an admin - refused in words, nothing written, and the screen is told not to offer it.
          const photo = await http('POST', `${apiBase}/nutrition/animals/${dog}/photo-bcs`, { imageBase64: 'aGVsbG8=', mimeType: 'image/jpeg', consent: true }, owner);
          if (photo.status !== 403 || photo.json?.error?.code !== 'NUT_PHOTO_OFF') problems.push(`photo scoring while switched off: HTTP ${photo.status} ${msgOf(photo).slice(0, 100)}`);
          const photoOther = await http('POST', `${apiBase}/nutrition/animals/${dog}/photo-bcs`, { imageBase64: 'aGVsbG8=', mimeType: 'image/jpeg', consent: true }, stranger);
          if (photoOther.status !== 403 || photoOther.json?.error?.code === 'NUT_PHOTO_OFF') problems.push(`a stranger asking to score another animal from a photo: HTTP ${photoOther.status} ${msgOf(photoOther).slice(0, 100)}`);
          const noConsent = await http('POST', `${apiBase}/nutrition/animals/${dog}/photo-bcs`, { imageBase64: 'aGVsbG8=', mimeType: 'image/jpeg' }, owner);
          if (noConsent.status !== 400) problems.push(`photo scoring without agreement: HTTP ${noConsent.status}`);
          const ovPhoto = await http('GET', `${apiBase}/nutrition/animals/${dog}`, null, owner);
          if (ovPhoto.json?.data?.photoBcs !== false) problems.push('the screen is offered photo scoring while it is switched off');
          // NUT-081 / J6.4: pet scan switched off is refused, and refused to a stranger; the herd review list is empty for a non-vet.
          const petDraft = { kind: 'label', data: 'aGVsbG8=', mimeType: 'image/jpeg', language: 'en', consent: true };
          const pd = await http('POST', `${apiBase}/nutrition/animals/${dog}/feed-draft`, petDraft, owner);
          if (pd.status !== 403 || pd.json?.error?.code !== 'FEED_DRAFT_OFF') problems.push(`pet scan while switched off: HTTP ${pd.status} ${msgOf(pd).slice(0, 100)}`);
          const pdOther = await http('POST', `${apiBase}/nutrition/animals/${dog}/feed-draft`, petDraft, stranger);
          if (pdOther.status !== 403 || pdOther.json?.error?.code === 'FEED_DRAFT_OFF') problems.push(`a stranger asking to scan for another pet: HTTP ${pdOther.status}`);
          const hr = await http('GET', `${apiBase}/nutrition/herd-reviews`, null, owner);
          if (hr.status !== 200 || (hr.json?.data?.items || []).length !== 0) problems.push(`herd review list for a non-vet: HTTP ${hr.status}`);
          // NUT-081: scan/speak switched off says so.
          const draftOff = await http('GET', `${apiBase}/farm-records/feed-draft/available`, null, owner);
          if (draftOff.json?.data?.available !== false) problems.push(`feed scan/speak switched off is still offered: HTTP ${draftOff.status}`);
          // NUT-082: the vet summary is for a vet, and never offered while off.
          const vs = await http('POST', `${apiBase}/nutrition/animals/${dog}/vet-summary`, { language: 'en' }, owner);
          if (vs.status !== 403 || vs.json?.error?.code !== 'NUT_SUMMARY_VET_ONLY') problems.push(`an owner asking for the vet summary: HTTP ${vs.status} ${msgOf(vs).slice(0, 100)}`);
          const vsOther = await http('POST', `${apiBase}/nutrition/animals/${dog}/vet-summary`, { language: 'en' }, stranger);
          if (vsOther.status !== 403) problems.push(`a stranger asking for a feeding summary: HTTP ${vsOther.status}`);
          if (ovPhoto.json?.data?.vetSummary !== false) problems.push('the owner is offered the vet summary');
          const sumOther = await http('GET', `${apiBase}/nutrition/summary`, null, stranger);
          if (sumOther.json?.data?.total !== 0) problems.push(`a stranger's dashboard counts another owner's animals (total ${sumOther.json?.data?.total})`);

          // 4. Wellness: nutrition, activity and weight come from records; typed ones are refused; strangers are refused.
          const typed = await http('POST', `${apiBase}/wellness/scorecards`, { animalId: dog, nutritionScore: 99 }, owner);
          // The request validator drops fields it does not know, so a typed value is ignored rather than refused - it must never be kept.
          if (typed.status === 201 && Number(typed.json?.data?.nutrition_score) === 99) problems.push('a typed nutrition score was stored - it must come from the records');
          else if (typed.status !== 201 && typed.status !== 400) problems.push(`a typed nutrition score: unexpected HTTP ${typed.status}`);
          const sc = await http('POST', `${apiBase}/wellness/scorecards`, { animalId: dog, vaccinationScore: 80, dentalScore: 70 }, owner);
          const row = sc.json?.data;
          if (sc.status !== 201 || Number(row?.activity_score) !== 70 || row?.weight_status !== 'obese' || row?.nutrition_score === null || row?.nutrition_score === undefined) {
            problems.push(`the scorecard must take nutrition, activity (moderate = 70) and weight (body condition 8 = obese) from records: HTTP ${sc.status} ${JSON.stringify(row || {}).slice(0, 200)}`);
          }
          const scStranger = await http('POST', `${apiBase}/wellness/scorecards`, { animalId: dog, vaccinationScore: 80 }, stranger);
          if (scStranger.status !== 403) problems.push(`a stranger created a scorecard for another owner's animal (HTTP ${scStranger.status})`);
          // Scorecards are computed only (owner decision 2026-11-26): there is no edit or delete, and a second scorecard re-reads
          // nutrition, activity and weight from the records instead of carrying the first one's figures.
          if (row?.id) {
            const sc2 = await http('POST', `${apiBase}/wellness/scorecards`, { animalId: dog, vaccinationScore: 10, dentalScore: 10 }, owner);
            const row2 = sc2.json?.data;
            if (sc2.status !== 201 || Number(row2?.activity_score) !== Number(row.activity_score) || row2?.weight_status !== row.weight_status || String(row2?.nutrition_score) !== String(row.nutrition_score)) {
              problems.push(`a second scorecard must re-read nutrition, activity and weight from the records: HTTP ${sc2.status} ${JSON.stringify(row2 || {}).slice(0, 200)}`);
            }
            const up = await http('PUT', `${apiBase}/wellness/scorecards/${row.id}`, { dentalScore: 1 }, owner);
            const del = await http('DELETE', `${apiBase}/wellness/scorecards/${row.id}`, null, owner);
            if (![404, 405].includes(up.status) || ![404, 405].includes(del.status)) problems.push(`a scorecard must not be editable or deletable by anyone (HTTP ${up.status} / ${del.status})`);
          }
        }

        // 4b. A cow with a condition on record: the ration waits for a vet too.
        {
          const cowC = (await http('POST', `${apiBase}/animals`, { name: 'Verify Kidney Cow', species: 'Cattle', gender: 'female', dateOfBirth: '2020-03-01' }, owner)).json?.data?.id;
          if (cowC) {
            await http('POST', `${apiBase}/nutrition/animals/${cowC}/measurements`, { weight: 400, unit: 'kg' }, owner);
            const fl = Object.fromEntries(((await http('GET', `${apiBase}/nutrition/foods?animalId=${cowC}`, null, owner)).json?.data?.items || []).map(f => [f.code, f.id]));
            const need = ['feed_green_maize', 'feed_wheat_straw', 'feed_cattle_feed', 'feed_groundnut_cake', 'feed_mineral_mixture'];
            if (need.every(c => fl[c])) {
              const body = { milkLitresPerDay: 10, feeds: need.map((c, i) => ({ ingredientId: fl[c], pricePerKg: [2, 6, 25, 45, 80][i] })) };
              const own = psqlJson('verifydb', `SELECT owner_id FROM ${SCHEMA}.animals WHERE id = '${cowC}'`)[0]?.owner_id;
              const plain = await http('POST', `${apiBase}/nutrition/animals/${cowC}/ration`, body, owner);
              if (plain.status !== 201 || plain.json?.data?.status !== 'active') problems.push(`a healthy cow's ration should be active at once (HTTP ${plain.status}, ${plain.json?.data?.status})`);
              psql('verifydb', `SET search_path TO ${SCHEMA}, public; INSERT INTO medical_records (user_id, animal_id, record_type, title, content, status) VALUES ('${own}', '${cowC}', 'diagnosis', 'Liver disease', 'chronic', 'active');`);
              const waiting = await http('POST', `${apiBase}/nutrition/animals/${cowC}/ration`, body, owner);
              const ovC = await http('GET', `${apiBase}/nutrition/animals/${cowC}`, null, owner);
              if (waiting.status !== 201 || waiting.json?.data?.status !== 'draft' || ovC.json?.data?.plan?.id !== plain.json?.data?.id || ovC.json?.data?.pendingPlan?.id !== waiting.json?.data?.id) {
                problems.push(`a ration for a cow with liver disease on record must wait for a vet and leave the one in use alone (HTTP ${waiting.status}, ${waiting.json?.data?.status})`);
              }
              const listC = await http('GET', `${apiBase}/nutrition/animals?search=Verify%20Kidney%20Cow`, null, owner);
              if (!(listC.json?.data?.items || []).some(x => x.id === cowC && x.plan)) problems.push('the animal list does not show the plan of the cow');
            }
          }
        }

        // 5. A herd's ration shows on each member animal, read-only.
        let ent = null; let herd = null; let cow = null;
        try {
          ent = psqlJson('verifydb', `SELECT e.id FROM ${SCHEMA}.enterprises e JOIN ${SCHEMA}.users u ON u.id = e.owner_id WHERE u.email = 'tom.wilson@example.com' ORDER BY e.created_at LIMIT 1`)[0]?.id;
          herd = psqlJson('verifydb', `SELECT id FROM ${SCHEMA}.animal_groups WHERE enterprise_id = '${ent}' AND species = 'Cattle' LIMIT 1`)[0]?.id;
          cow = psqlJson('verifydb', `SELECT id FROM ${SCHEMA}.animals WHERE enterprise_id = '${ent}' AND species = 'Cattle' AND is_active = true LIMIT 1`)[0]?.id;
        } catch { /* reported below */ }
        if (!ent || !herd || !cow) problems.push('could not find the seeded farm, its cattle herd and a cow for the herd-ration check');
        else {
          psql('verifydb', `SET search_path TO ${SCHEMA}, public; INSERT INTO animal_group_memberships (animal_id, group_id) SELECT '${cow}', '${herd}' WHERE NOT EXISTS (SELECT 1 FROM animal_group_memberships WHERE animal_id = '${cow}' AND group_id = '${herd}' AND left_at IS NULL);`);
          const items = (await http('GET', `${apiBase}/nutrition/foods?groupId=${herd}`, null, farmer)).json?.data?.items || [];
          const code = Object.fromEntries(items.map(f => [f.code, f.id]));
          const feeds = ['feed_green_maize', 'feed_wheat_straw', 'feed_cattle_feed', 'feed_groundnut_cake', 'feed_mineral_mixture'];
          if (feeds.some(c => !code[c])) problems.push('the herd feed library is missing feeds for the herd-ration check');
          else {
            const saved = await http('POST', `${apiBase}/nutrition/groups/${herd}/ration`, { milkLitresPerDay: 8, avgWeightKg: 400,
              feeds: feeds.map((c, i) => ({ ingredientId: code[c], pricePerKg: [2, 6, 25, 45, 80][i] })) }, farmer);
            if (saved.status >= 300) problems.push(`save the herd ration: HTTP ${saved.status} ${msgOf(saved).slice(0, 100)}`);
            // J6.4: a waiting herd is listed for its farm vet and the admin, not for an unrelated vet, and not once deleted.
            const farmVet = await signUp('veterinarian'); const otherVet = await signUp('veterinarian');
            const claim = JSON.parse(Buffer.from(String(farmVet).split('.')[1], 'base64url').toString());
            psql('verifydb', `SET search_path TO ${SCHEMA}, public; INSERT INTO enterprise_members (enterprise_id, user_id, role) VALUES ('${ent}', '${claim.userId || claim.id || claim.sub}', 'farm_vet');`);
            const lists = async (tok) => ((await http('GET', `${apiBase}/nutrition/herd-reviews`, null, tok)).json?.data?.items || []).some(x => x.groupId === herd);
            if (!(await lists(farmVet))) problems.push('the farm vet does not see the herd waiting for a check');
            if (!(await lists(admin))) problems.push('the admin does not see the herd waiting for a check');
            if (await lists(otherVet)) problems.push('an unrelated vet sees another farm\'s herd');
            psql('verifydb', `SET search_path TO ${SCHEMA}, public; UPDATE animal_groups SET is_active = false WHERE id = '${herd}';`);
            if (await lists(farmVet)) problems.push('a deleted herd is still listed for a check');
            psql('verifydb', `SET search_path TO ${SCHEMA}, public; UPDATE animal_groups SET is_active = true WHERE id = '${herd}'; DELETE FROM enterprise_members WHERE enterprise_id = '${ent}' AND user_id = '${claim.userId || claim.id || claim.sub}';`);
            const member = await http('GET', `${apiBase}/nutrition/animals/${cow}`, null, farmer);
            if (!member.json?.data?.herdPlan?.id || !member.json?.data?.herdName) problems.push(`the herd's ration is not shown on a member animal (HTTP ${member.status})`);
            // NUT-179: feed recorded for the herd well below its saved ration raises the herd alert; feeding to the ration closes it
            const herdKg = Number(psqlJson('verifydb', `SELECT COALESCE(SUM((l->>'kgAsFedPerDay')::numeric), 0) AS n FROM ${SCHEMA}.nutrition_plans p, jsonb_array_elements(p.result->'herd'->'lines') l WHERE p.group_id = '${herd}' AND p.status = 'active'`)[0]?.n);
            if (!(herdKg > 0)) problems.push('[herd adherence] the saved herd ration has no herd total, so the adherence check cannot run');
            else {
              for (let d = 1; d <= 5; d++) await http('POST', `${apiBase}/farm-records`, { enterpriseId: ent, recordType: 'feed', groupId: herd, quantity: Math.round(herdKg * 0.3 * 10) / 10, recordDate: bizDay(-d) }, farmer);
              await http('GET', `${apiBase}/nutrition/groups/${herd}/feeding`, null, farmer);
              const open1 = psqlJson('verifydb', `SELECT flag_type FROM ${SCHEMA}.nutrition_risk_flags WHERE group_id = '${herd}' AND status = 'open'`).map(r => r.flag_type);
              if (!open1.includes('feed_below_need')) problems.push(`[herd adherence] 5 days at 30% of the herd ration (${herdKg} kg/day) must raise feed_below_need, open flags: ${JSON.stringify(open1)}`);
              psql('verifydb', `DELETE FROM ${SCHEMA}.farm_daily_records WHERE group_id = '${herd}' AND record_type = 'feed'`);
              for (let d = 1; d <= 5; d++) await http('POST', `${apiBase}/farm-records`, { enterpriseId: ent, recordType: 'feed', groupId: herd, quantity: herdKg, recordDate: bizDay(-d) }, farmer);
              await http('GET', `${apiBase}/nutrition/groups/${herd}/feeding`, null, farmer);
              const open2 = psqlJson('verifydb', `SELECT flag_type FROM ${SCHEMA}.nutrition_risk_flags WHERE group_id = '${herd}' AND status = 'open'`).map(r => r.flag_type);
              if (open2.includes('feed_below_need') || open2.includes('feed_above_need')) problems.push('[herd adherence] feeding the herd to its ration must close the feeding alert');
            }
          }
        }

        // 5b. Finance: feed cost is entered once (Feed Inventory restock), and finance / compliance rows belong to their farm.
        if (ent) {
          const typedFeed = await http('POST', `${apiBase}/enterprises/${ent}/financial`, { enterpriseId: ent, recordType: 'expense', category: 'feed', amount: 100, transactionDate: bizDay(0) }, farmer);
          if (typedFeed.status !== 400 || !/Feed Inventory/.test(msgOf(typedFeed))) problems.push(`a hand-typed feed expense must be refused with a pointer to Feed Inventory (HTTP ${typedFeed.status}: ${msgOf(typedFeed).slice(0, 80)})`);
          const vet = await http('POST', `${apiBase}/enterprises/${ent}/financial`, { enterpriseId: ent, recordType: 'expense', category: 'veterinary', amount: 250, transactionDate: bizDay(0) }, farmer);
          const finId = vet.json?.data?.id;
          if (vet.status !== 201 || !finId) problems.push(`a veterinary expense on the farm's own finance: HTTP ${vet.status} ${msgOf(vet).slice(0, 100)}`);
          else {
            const strangerPut = await http('PUT', `${apiBase}/financial/${finId}`, { amount: 1 }, stranger);
            const strangerDel = await http('DELETE', `${apiBase}/financial/${finId}`, null, stranger);
            const fakeDel = await http('DELETE', `${apiBase}/financial/00000000-0000-4000-8000-000000000002`, null, stranger);
            if (strangerPut.status !== 404 || strangerDel.status !== 404 || msgOf(strangerDel) !== msgOf(fakeDel)) problems.push(`a stranger could change another farm's finance entry, or got a different answer than for a made-up id (HTTP ${strangerPut.status} / ${strangerDel.status})`);
          }
          const strangerFin = await http('POST', `${apiBase}/enterprises/${ent}/financial`, { enterpriseId: ent, recordType: 'expense', category: 'veterinary', amount: 1, transactionDate: bizDay(0) }, stranger);
          if (strangerFin.status !== 403) problems.push(`a stranger added a finance entry to another farm (HTTP ${strangerFin.status})`);
        }

        // 6. Neutral refusals and the observation weight kept in one place.
        try {
          const feedId = psqlJson('verifydb', `SELECT id FROM ${SCHEMA}.feed_inventory WHERE is_active = true LIMIT 1`)[0]?.id;
          if (feedId) {
            const real = await http('PUT', `${apiBase}/feed/${feedId}`, { feedName: 'hacked' }, stranger);
            const fake = await http('PUT', `${apiBase}/feed/00000000-0000-4000-8000-000000000001`, { feedName: 'hacked' }, stranger);
            if (real.status !== fake.status || msgOf(real) !== msgOf(fake) || !msgOf(real)) problems.push(`a real feed id and a made-up one must get the same answer (HTTP ${real.status} vs ${fake.status})`);
          }
        } catch { /* no feed rows to probe */ }
        if (ent) {
          const strangerObs = await http('POST', `${apiBase}/enterprises/${ent}/health/observations`, { enterpriseId: ent, title: 'x', weight: 1 }, stranger);
          if (strangerObs.status !== 403) problems.push(`a stranger could add a health note to another farm (HTTP ${strangerObs.status})`);
          const cow2 = psqlJson('verifydb', `SELECT id FROM ${SCHEMA}.animals WHERE enterprise_id = '${ent}' AND is_active = true LIMIT 1`)[0]?.id;
          const foreignAnimal = psqlJson('verifydb', `SELECT id FROM ${SCHEMA}.animals WHERE enterprise_id IS DISTINCT FROM '${ent}' AND is_active = true LIMIT 1`)[0]?.id;
          if (foreignAnimal) {
            const cross = await http('POST', `${apiBase}/enterprises/${ent}/health/observations`, { enterpriseId: ent, animalId: foreignAnimal, title: 'x', weight: 1 }, farmer);
            // 403 from the farm gate when the farmer cannot open that animal; 400 from the handler when they can.
            const gated = cross.status === 403 && cross.json?.error?.code === 'FARM_REFERENCE_DENIED';
            if (cross.status !== 400 && !gated) problems.push(`a health note naming an animal from another farm must be refused (HTTP ${cross.status})`);
            const added = psqlJson('verifydb', `SELECT COUNT(*) AS n FROM ${SCHEMA}.health_observations WHERE enterprise_id = '${ent}' AND animal_id = '${foreignAnimal}'`)[0]?.n;
            if (Number(added) !== 0) problems.push('a refused health note about another farm\'s animal was still saved');
          }
          if (cow2) {
            const obs = await http('POST', `${apiBase}/enterprises/${ent}/health/observations`, { enterpriseId: ent, animalId: cow2, title: 'Verify weigh-in', severity: 'low', weight: 411, weightUnit: 'kg' }, farmer);
            const obsId = obs.json?.data?.id;
            if (obs.status !== 201 || !obsId) problems.push(`add a health note with a weight: HTTP ${obs.status} ${msgOf(obs).slice(0, 100)}`);
            else {
              const copy = psqlJson('verifydb', `SELECT weight FROM ${SCHEMA}.health_observations WHERE id = '${obsId}'`)[0]?.weight;
              const hist = psqlJson('verifydb', `SELECT COUNT(*) AS n FROM ${SCHEMA}.weight_history WHERE source = 'health_observation' AND source_id = '${obsId}' AND weight = 411`)[0]?.n;
              if (copy !== null) problems.push(`the observation kept its own copy of the weight (${copy}) - weight lives in the body-measurement history only`);
              if (Number(hist) !== 1) problems.push(`the observation's weight is not in the weight history (found ${hist})`);
              const listed = (await http('GET', `${apiBase}/enterprises/${ent}/health/observations?animalId=${cow2}`, null, farmer)).json?.data?.items || [];
              if (!listed.some(o => o.id === obsId && Number(o.weight) === 411)) problems.push('the health note list does not show the weight read from the weight history');
              const strangerResolve = await http('PATCH', `${apiBase}/health/observations/${obsId}/resolve`, {}, stranger);
              if (strangerResolve.status !== 404) problems.push(`a stranger resolved another farm's health note (HTTP ${strangerResolve.status})`);
            }
          }
        }
      }
      const sqlErrs = serverLog.slice(mark).split('\n')
        .filter(l => /syntax error|does not exist|violates|invalid input syntax|there is no unique|could not determine|DATABASE_ERROR|statusCode":5\d\d/i.test(l))
        .map(l => l.replace(/\x1b\[[0-9;]*m/g, '').slice(-240));
      if (problems.length || sqlErrs.length) fail('The nutrition connections misbehave on the real schema.', [...problems, ...sqlErrs]);
      else ok('conditions wait for a vet; alerts notify once; herd ration on members; wellness from records; strangers refused; weight kept once');
    }


    // ── PHASE 6i: treatment and withdrawal - one prescription feeds the whole farm (migration 067) ──
    // A vet types the label's days on the prescription; the farm's banner, due list, warnings and "my medicines" are worked out
    // from it. The platform ships no medicine list: every name below is made up for this check.
    if (serverHealthy && port) {
      step('PHASE 6i Treatment and withdrawal: label days on the prescription, one answer everywhere, warn-and-confirm');
      const apiBase = `http://127.0.0.1:${port}/api/v1`;
      const mark = serverLog.length;
      const problems = [];
      const iso = (n) => bizDay(n);
      let seq = (Math.floor(Date.now() / 1000) % 100000000) + 61000;
      const signUp = async (role) => {
        const email = `verify.wd.${role}.${Date.now()}.${seq}@example.com`;
        await http('POST', `${apiBase}/auth/register`, { firstName: 'Wd', lastName: 'Verify', email, phone: `9${String(seq++).padStart(9, '0')}`,
          password: 'Password1', confirmPassword: 'Password1', role: 'pet_owner', acceptTerms: true });
        if (role === 'admin') psql('verifydb', `SET search_path TO ${SCHEMA}, public; UPDATE users SET role = 'admin', account_status = 'active', is_active = true WHERE email = '${email}';`);
        return (await http('POST', `${apiBase}/auth/login`, { email, password: 'Password1' })).json?.data?.token;
      };
      const msgOf = (r) => r.json?.message || r.json?.error?.message || '';
      const codeOf = (r) => r.json?.error?.code || '';
      const admin = await signUp('admin');
      const stranger = await signUp('pet_owner');
      const petOwner = await signUp('pet_owner');
      const farmer = (await http('POST', `${apiBase}/auth/login`, { email: 'tom.wilson@example.com', password: 'Demo@123' })).json?.data?.token;
      let ent = null; let herd = null; let cow = null; let cow2 = null; let tomId = null;
      try {
        ent = psqlJson('verifydb', `SELECT e.id FROM ${SCHEMA}.enterprises e JOIN ${SCHEMA}.users u ON u.id = e.owner_id WHERE u.email = 'tom.wilson@example.com' ORDER BY e.created_at LIMIT 1`)[0]?.id;
        tomId = psqlJson('verifydb', `SELECT id FROM ${SCHEMA}.users WHERE email = 'tom.wilson@example.com'`)[0]?.id;
        herd = psqlJson('verifydb', `SELECT id FROM ${SCHEMA}.animal_groups WHERE enterprise_id = '${ent}' AND species = 'Cattle' LIMIT 1`)[0]?.id;
        const cows = psqlJson('verifydb', `SELECT id FROM ${SCHEMA}.animals WHERE enterprise_id = '${ent}' AND species = 'Cattle' AND is_active = true ORDER BY created_at LIMIT 2`);
        cow = cows[0]?.id; cow2 = cows[1]?.id;
      } catch { /* reported below */ }
      if (!admin || !stranger || !petOwner || !farmer || !ent || !herd || !cow || !tomId) problems.push('could not set up the accounts, the seeded farm, its cattle herd and a cow for the withdrawal journey');
      else {
        const rx = (body) => http('POST', `${apiBase}/prescriptions`, { petOwnerId: tomId, diagnosis: 'Verify', instructions: '', ...body }, admin);
        const line = (extra) => ({ name: 'Verify Product', dosage: '5 ml', frequency: 'Once daily', ...extra });

        // 1. A food-producing animal: the label days are required, in words.
        const bare = await rx({ animalId: cow, medications: [line({ treatmentDays: 2 })] });
        if (bare.status !== 400 || !/withdrawal days from the product label/.test(msgOf(bare))) problems.push(`a medicine for a cow with no label days must be refused in words (HTTP ${bare.status}: ${msgOf(bare).slice(0, 100)})`);
        const noDays = await rx({ animalId: cow, medications: [line({ withdrawalMilkDays: 3, withdrawalMeatDays: 10 })] });
        if (noDays.status !== 400 || !/how many days the treatment lasts/.test(msgOf(noDays))) problems.push(`a medicine with no treatment days must be refused in words (HTTP ${noDays.status})`);
        // A diet line is exempt.
        const diet = await rx({ animalId: cow2 || cow, medications: [{ name: 'Verify diet', dosage: '2 kg', frequency: 'Daily', kind: 'diet' }] });
        if (diet.status !== 201) problems.push(`a diet line for a cow must not ask for withdrawal days (HTTP ${diet.status}: ${msgOf(diet).slice(0, 100)})`);

        // 2. The vet's answer is stored, and the withdrawal is worked out from it.
        const good = await rx({ animalId: cow, medications: [line({ treatmentDays: 2, withdrawalMilkDays: 3, withdrawalMeatDays: 10 })] });
        const rxId = good.json?.data?.id;
        if (good.status !== 201 || !rxId) problems.push(`a cow prescription with label days: HTTP ${good.status} ${msgOf(good).slice(0, 120)}`);
        else {
          const st = await http('GET', `${apiBase}/animals/${cow}/withdrawal`, null, farmer);
          // start day = day 1: a 2-day course from today has its last dose tomorrow; milk +3, meat +10.
          if (st.status !== 200 || st.json?.data?.milkUntil !== iso(4) || st.json?.data?.meatUntil !== iso(11) || st.json?.data?.foodProducing !== true) {
            problems.push(`the cow's withdrawal should be milk ${iso(4)} / meat ${iso(11)} (HTTP ${st.status}: ${JSON.stringify(st.json?.data || {}).slice(0, 220)})`);
          }
          // 3. Warn and confirm: milk, then a sale. Not a silent block.
          const milkBody = { enterpriseId: ent, animalId: cow, recordType: 'milk', session: 'am', quantity: 6 };
          const warn = await http('POST', `${apiBase}/farm-records`, milkBody, farmer);
          if (warn.status !== 409 || codeOf(warn) !== 'WITHDRAWAL_CONFIRM' || !/withdrawal until/.test(msgOf(warn))) problems.push(`milk from a cow under withdrawal must ask first, in words (HTTP ${warn.status}, ${codeOf(warn)}: ${msgOf(warn).slice(0, 100)})`);
          const sure = await http('POST', `${apiBase}/farm-records`, { ...milkBody, confirmWithdrawal: true }, farmer);
          if (sure.status >= 300) problems.push(`milk saved after the person confirmed: HTTP ${sure.status} ${msgOf(sure).slice(0, 100)}`);
          const sale = await http('POST', `${apiBase}/farm-records/events`, { animalId: cow, eventType: 'sale' }, farmer);
          if (sale.status !== 409 || codeOf(sale) !== 'WITHDRAWAL_CONFIRM') problems.push(`selling a cow under a meat withdrawal must ask first (HTTP ${sale.status}, ${codeOf(sale)}: ${msgOf(sale).slice(0, 100)})`);

          // 4. The due list (reminders) comes from the same answer.
          const due = (await http('GET', `${apiBase}/farm-records/due?enterpriseId=${ent}`, null, farmer)).json?.data?.items || [];
          if (!due.some(d => d.kind === 'withdrawal_ending' && d.animalId === cow && d.detail === 'milk')) problems.push('the due list does not show the cow\'s milk withdrawal ending');

          // 5. "Stopped early": the farm corrects the course; a stranger cannot.
          const fixed = await http('PATCH', `${apiBase}/treatments/prescriptions/${rxId}/course`, { lastDoseOn: iso(0) }, farmer);
          if (fixed.status !== 200 || fixed.json?.data?.milkUntil !== iso(3)) problems.push(`"stopped early" should move milk to ${iso(3)} (HTTP ${fixed.status}: ${JSON.stringify(fixed.json?.data || {}).slice(0, 160)})`);
          const bad = await http('PATCH', `${apiBase}/treatments/prescriptions/${rxId}/course`, { lastDoseOn: iso(-30) }, farmer);
          if (bad.status !== 400) problems.push(`a last dose before the treatment started must be refused (HTTP ${bad.status})`);
          const strangerFix = await http('PATCH', `${apiBase}/treatments/prescriptions/${rxId}/course`, { lastDoseOn: iso(0) }, stranger);
          const strangerRead = await http('GET', `${apiBase}/animals/${cow}/withdrawal`, null, stranger);
          if (strangerFix.status !== 403 || strangerRead.status !== 403) problems.push(`a stranger could change or read another farm's withdrawal (HTTP ${strangerFix.status} / ${strangerRead.status})`);
          const back = await http('PATCH', `${apiBase}/treatments/prescriptions/${rxId}/course`, { lastDoseOn: null }, farmer);
          if (back.json?.data?.milkUntil !== iso(4)) problems.push('"back to as prescribed" did not restore the dates');
        }

        // 6. The farm's history, and the farmer's own treatment (same facts, one history).
        const selfBad = await http('POST', `${apiBase}/enterprises/${ent}/treatments`, { animalId: cow2 || cow, medicineName: 'Verify Own', treatmentDays: 1, withdrawalMeatDays: 5 }, farmer);
        if (selfBad.status !== 400) problems.push(`a treatment with a missing label figure must be refused (HTTP ${selfBad.status})`);
        const self = await http('POST', `${apiBase}/enterprises/${ent}/treatments`, { animalId: cow2 || cow, medicineName: 'Verify Own', treatmentDays: 1, withdrawalMilkDays: 0, withdrawalMeatDays: 5 }, farmer);
        if (self.status !== 201) problems.push(`the farmer's own treatment: HTTP ${self.status} ${msgOf(self).slice(0, 100)}`);
        const hist = (await http('GET', `${apiBase}/enterprises/${ent}/treatments`, null, farmer)).json?.data || {};
        if (!(hist.history || []).some(h => h.medicine === 'Verify Product' && h.source === 'prescription') || !(hist.history || []).some(h => h.medicine === 'Verify Own' && h.source === 'self')) problems.push('the treatment history must hold the vet\'s prescription and the farmer\'s own entry');
        if (!(hist.history || []).every(h => h.medicine !== 'Verify diet')) problems.push('a diet line must not appear as a medicine in the history');
        if (!(hist.underWithdrawal || []).some(u => u.what === 'meat' && u.medicine === 'Verify Own')) problems.push('the farmer\'s own treatment does not hold meat back');
        const strangerSelf = await http('POST', `${apiBase}/enterprises/${ent}/treatments`, { animalId: cow, medicineName: 'x', treatmentDays: 1, withdrawalMilkDays: 0, withdrawalMeatDays: 0 }, stranger);
        const strangerHist = await http('GET', `${apiBase}/enterprises/${ent}/treatments`, null, stranger);
        if (strangerSelf.status !== 403 || strangerHist.status !== 403) problems.push(`a stranger could add to or read another farm's treatments (HTTP ${strangerSelf.status} / ${strangerHist.status})`);

        // 7. A herd: medicated feed with its label days; the herd and its members are under withdrawal.
        const herdRx = await rx({ groupId: herd, medications: [line({ name: 'Verify Medicated Feed', kind: 'medicated_feed', dosage: '100 g/head', treatmentDays: 5, withdrawalMilkDays: 2, withdrawalMeatDays: 7 })] });
        if (herdRx.status !== 201) problems.push(`a herd prescription with a medicated-feed line: HTTP ${herdRx.status} ${msgOf(herdRx).slice(0, 120)}`);
        else {
          const hst = await http('GET', `${apiBase}/animal-groups/${herd}/withdrawal`, null, farmer);
          if (hst.json?.data?.meatActive !== true || hst.json?.data?.meatUntil !== iso(11)) problems.push(`the herd's meat withdrawal should run to ${iso(11)} (${JSON.stringify(hst.json?.data || {}).slice(0, 160)})`);
          psql('verifydb', `SET search_path TO ${SCHEMA}, public; INSERT INTO animal_group_memberships (animal_id, group_id) SELECT '${cow2 || cow}', '${herd}' WHERE NOT EXISTS (SELECT 1 FROM animal_group_memberships WHERE animal_id = '${cow2 || cow}' AND group_id = '${herd}' AND left_at IS NULL);`);
          const member = await http('GET', `${apiBase}/animals/${cow2 || cow}/withdrawal`, null, farmer);
          if (member.json?.data?.meatActive !== true) problems.push('an animal in a treated herd must carry the herd\'s withdrawal');
          const courses = await http('GET', `${apiBase}/treatments/groups/${herd}/feed-courses`, null, farmer);
          if (courses.status !== 200 || !(courses.json?.data || []).some(c => c.medicine === 'Verify Medicated Feed' && c.daysLeft >= 1)) problems.push(`the running medicated-feed course is not offered on the feed entry (HTTP ${courses.status}: ${JSON.stringify(courses.json?.data || {}).slice(0, 140)})`);
          const strangerCourses = await http('GET', `${apiBase}/treatments/groups/${herd}/feed-courses`, null, stranger);
          if (strangerCourses.status !== 403) problems.push(`a stranger read a herd's medicated-feed course (HTTP ${strangerCourses.status})`);
          const note = psqlJson('verifydb', `SELECT COUNT(*) AS n FROM ${SCHEMA}.notifications WHERE user_id = '${tomId}' AND metadata->>'type' = 'withdrawal_started'`)[0]?.n;
          if (Number(note) < 1) problems.push('the farm owner was not told that a prescription holds milk and meat back');
        }

        // 8. A pet needs no label days; the vet's own recent medicines are offered back (and only to a vet).
        const dog = (await http('POST', `${apiBase}/animals`, { name: 'Verify Wd Dog', species: 'Dog', gender: 'male' }, petOwner)).json?.data?.id;
        const dogOwner = dog ? psqlJson('verifydb', `SELECT owner_id FROM ${SCHEMA}.animals WHERE id = '${dog}'`)[0]?.owner_id : null;
        if (dog && dogOwner) {
          const pet = await http('POST', `${apiBase}/prescriptions`, { petOwnerId: dogOwner, animalId: dog, diagnosis: 'Verify', medications: [line({ name: 'Verify Pet Product' })] }, admin);
          if (pet.status !== 201) problems.push(`a pet prescription must not ask for withdrawal days (HTTP ${pet.status}: ${msgOf(pet).slice(0, 100)})`);
        }
        const recent = await http('GET', `${apiBase}/treatments/my-recent-lines`, null, admin);
        const mine = (recent.json?.data || []).find(l => l.name === 'Verify Product');
        if (recent.status !== 200 || mine?.withdrawalMilkDays !== 3 || mine?.withdrawalMeatDays !== 10 || mine?.treatmentDays !== 2) problems.push(`the vet's recent medicines must bring back the label days they typed (HTTP ${recent.status}: ${JSON.stringify(mine || {}).slice(0, 140)})`);
        const notVet = await http('GET', `${apiBase}/treatments/my-recent-lines`, null, farmer);
        if (notVet.status !== 403) problems.push(`the recent-medicines list must be for vets only (HTTP ${notVet.status})`);

        // 9. The movement interlock (slaughter / export) reads the same answer: it blocks, in words.
        const certBlocked = await http('POST', `${apiBase}/movements`, { enterpriseId: ent, animalId: cow, movementType: 'slaughter', reason: 'Verify' }, farmer);
        if (certBlocked.status !== 400 || !/withdrawal until/.test(msgOf(certBlocked))) problems.push(`a slaughter movement during a meat withdrawal must be refused in words (HTTP ${certBlocked.status}: ${msgOf(certBlocked).slice(0, 100)})`);
      }
      const sqlErrs = serverLog.slice(mark).split('\n')
        .filter(l => /syntax error|does not exist|violates|invalid input syntax|there is no unique|could not determine|DATABASE_ERROR|statusCode":5\d\d/i.test(l))
        .map(l => l.replace(/\x1b\[[0-9;]*m/g, '').slice(-240));
      if (problems.length || sqlErrs.length) fail('Treatment and withdrawal misbehave on the real schema.', [...problems, ...sqlErrs]);
      else ok('label days on the prescription; one withdrawal answer for banner, due list, herd and movement; warn-and-confirm; strangers refused');
    }

    // ── PHASE 6s: withdrawal data is always right (WP-01): cancel asks "last dose on", leaver carries the herd course,
    // sold animals leave the farm lists, the herd lists its animals' own courses ──
    if (serverHealthy && port) {
      step('PHASE 6s Withdrawal data: cancel keeps given doses, leaver carries the herd course, sold animal off the farm list, herd lists its animals');
      const apiBase = `http://127.0.0.1:${port}/api/v1`;
      const mark = serverLog.length;
      const problems = [];
      const iso = (n) => bizDay(n);
      let seq = (Math.floor(Date.now() / 1000) % 100000000) + 83000;
      const email = `verify.wds.${Date.now()}.${seq}@example.com`;
      await http('POST', `${apiBase}/auth/register`, { firstName: 'Wd', lastName: 'Cancel', email, phone: `9${String(seq++).padStart(9, '0')}`, password: 'Password1', confirmPassword: 'Password1', role: 'pet_owner', acceptTerms: true });
      psql('verifydb', `SET search_path TO ${SCHEMA}, public; UPDATE users SET role = 'admin', account_status = 'active', is_active = true WHERE email = '${email}';`);
      const admin = (await http('POST', `${apiBase}/auth/login`, { email, password: 'Password1' })).json?.data?.token;
      const farmer = (await http('POST', `${apiBase}/auth/login`, { email: 'tom.wilson@example.com', password: 'Demo@123' })).json?.data?.token;
      const codeOf = (r) => r.json?.error?.code || '';
      let ent = null; let herd = null; let tomId = null; let cow = null; let cow2 = null;
      try {
        ent = psqlJson('verifydb', `SELECT e.id FROM ${SCHEMA}.enterprises e JOIN ${SCHEMA}.users u ON u.id = e.owner_id WHERE u.email = 'tom.wilson@example.com' ORDER BY e.created_at LIMIT 1`)[0]?.id;
        tomId = psqlJson('verifydb', `SELECT id FROM ${SCHEMA}.users WHERE email = 'tom.wilson@example.com'`)[0]?.id;
        herd = psqlJson('verifydb', `SELECT id FROM ${SCHEMA}.animal_groups WHERE enterprise_id = '${ent}' AND species = 'Cattle' LIMIT 1`)[0]?.id;
        const cows = psqlJson('verifydb', `SELECT id FROM ${SCHEMA}.animals WHERE enterprise_id = '${ent}' AND species = 'Cattle' AND is_active = true ORDER BY created_at LIMIT 2`);
        cow = cows[0]?.id; cow2 = cows[1]?.id;
      } catch { /* reported below */ }
      if (!admin || !farmer || !ent || !herd || !cow || !cow2 || !tomId) problems.push('could not set up the admin, the seeded farm, its herd and two cows for the withdrawal-data journey');
      else {
        const rx = (body) => http('POST', `${apiBase}/prescriptions`, { petOwnerId: tomId, diagnosis: 'Verify', instructions: '', ...body }, admin);
        const line = (extra) => ({ name: 'Verify WP01', dosage: '5 ml', frequency: 'Once daily', treatmentDays: 1, withdrawalMilkDays: 3, withdrawalMeatDays: 0, ...extra });
        const itemOf = async (animal, id) => ((await http('GET', `${apiBase}/animals/${animal}/withdrawal`, null, farmer)).json?.data?.items || []).find(i => i.sourceId === id);

        // 1. WDR-019: a cancel asks for the last dose first; a date keeps the withdrawal running, "no dose" ends it.
        const a = (await rx({ animalId: cow, medications: [line()] })).json?.data?.id;
        const b = (await rx({ animalId: cow, medications: [line({ name: 'Verify WP01 b' })] })).json?.data?.id;
        if (!a || !b) problems.push('could not create the two prescriptions to cancel');
        else {
          const ask = await http('PUT', `${apiBase}/prescriptions/${a}/deactivate`, {}, admin);
          if (ask.status !== 409 || codeOf(ask) !== 'WD_CANCEL_ASK_LAST_DOSE') problems.push(`cancelling a course that holds milk back must ask for the last dose (HTTP ${ask.status}, ${codeOf(ask)})`);
          const stillThere = psqlJson('verifydb', `SELECT is_active FROM ${SCHEMA}.prescriptions WHERE id = '${a}'`)[0]?.is_active;
          if (stillThere !== true && stillThere !== 't') problems.push('a refused cancel must leave the prescription active');
          const kept = await http('PUT', `${apiBase}/prescriptions/${a}/deactivate`, { lastDoseOn: iso(0) }, admin);
          if (kept.status !== 200) problems.push(`cancel with a last dose: HTTP ${kept.status}`);
          const afterKept = await itemOf(cow, a);
          if (!afterKept || afterKept.milkUntil !== iso(3)) problems.push(`doses already given must keep milk held back to ${iso(3)} after the cancel (${JSON.stringify(afterKept || null)})`);
          const none = await http('PUT', `${apiBase}/prescriptions/${b}/deactivate`, { noDoseGiven: true }, admin);
          if (none.status !== 200) problems.push(`cancel with no dose given: HTTP ${none.status}`);
          if (await itemOf(cow, b)) problems.push('a course cancelled with no dose given must hold nothing back');
          const badDate = await rx({ animalId: cow, medications: [line({ name: 'Verify WP01 c' })] });
          const c = badDate.json?.data?.id;
          if (c) {
            const early = await http('PUT', `${apiBase}/prescriptions/${c}/deactivate`, { lastDoseOn: iso(-40) }, admin);
            if (early.status !== 400) problems.push(`a last dose before the course began must be refused (HTTP ${early.status})`);
          }
        }

        // WP-02: every reader of a prescription gets the days and dates from the one sum; the admin sees counts only
        if (a) {
          const one = await http('GET', `${apiBase}/prescriptions/${a}`, null, admin);
          const wl = one.json?.data?.withdrawalLines?.[0];
          if (one.status !== 200 || !wl || wl.applies !== true || wl.milkUntil !== iso(3) || wl.meatUntil !== null) problems.push(`a prescription must carry its withdrawal dates from the one sum (${one.status}: ${JSON.stringify(wl || null)})`);
        }
        const counts = await http('GET', `${apiBase}/admin/withdrawal/summary`, null, admin);
        if (counts.status !== 200 || typeof counts.json?.data?.foodLines !== 'number' || typeof counts.json?.data?.warningsConfirmed !== 'number') problems.push(`the admin withdrawal counts must be numbers only (${counts.status}: ${JSON.stringify(counts.json?.data || null).slice(0, 160)})`);
        else if (Object.keys(counts.json.data).some(k => /name|medicine|vet|farm/i.test(k))) problems.push('the admin withdrawal counts must not carry names or the vet figures');
        const countsDenied = await http('GET', `${apiBase}/admin/withdrawal/summary`, null, farmer);
        if (countsDenied.status !== 403) problems.push(`a farmer must not read the admin withdrawal counts (HTTP ${countsDenied.status})`);

        // 2. WDR-022: a joiner inherits the herd's course; a leaver carries it only if they left on or after it began.
        const leaverRx = (await rx({ groupId: herd, medications: [line({ name: 'Verify WP01 herd', withdrawalMilkDays: 2 })] })).json?.data?.id;
        if (!leaverRx) problems.push('could not create the herd prescription');
        else {
          psql('verifydb', `SET search_path TO ${SCHEMA}, public; DELETE FROM animal_group_memberships WHERE animal_id = '${cow}' AND group_id = '${herd}'; INSERT INTO animal_group_memberships (animal_id, group_id, joined_at, left_at, exit_reason) VALUES ('${cow}', '${herd}', '${iso(-30)}', '${iso(0)}', 'transferred');`);
          if (!(await itemOf(cow, leaverRx))) problems.push('an animal that left the herd today must still carry the herd course that began today');
          psql('verifydb', `SET search_path TO ${SCHEMA}, public; UPDATE animal_group_memberships SET left_at = '${iso(-3)}' WHERE animal_id = '${cow}' AND group_id = '${herd}';`);
          if (await itemOf(cow, leaverRx)) problems.push('an animal that left the herd before the course began must NOT carry it');
          psql('verifydb', `SET search_path TO ${SCHEMA}, public; DELETE FROM animal_group_memberships WHERE animal_id = '${cow}' AND group_id = '${herd}';`);

          // 3. WDR-024: the herd answer lists the members that have a course of their own.
          const self = await http('POST', `${apiBase}/enterprises/${ent}/treatments`, { animalId: cow2, medicineName: 'Verify WP01 own', treatmentDays: 1, withdrawalMilkDays: 0, withdrawalMeatDays: 5 }, farmer);
          if (self.status !== 201) problems.push(`the farmer's own treatment: HTTP ${self.status}`);
          psql('verifydb', `SET search_path TO ${SCHEMA}, public; INSERT INTO animal_group_memberships (animal_id, group_id) SELECT '${cow2}', '${herd}' WHERE NOT EXISTS (SELECT 1 FROM animal_group_memberships WHERE animal_id = '${cow2}' AND group_id = '${herd}' AND left_at IS NULL);`);
          const hst = await http('GET', `${apiBase}/animal-groups/${herd}/withdrawal`, null, farmer);
          const members = hst.json?.data?.members || [];
          if (!members.some(m => m.animalId === cow2 && m.meatUntil === iso(5))) problems.push(`the herd answer must list the animal with its own course (${JSON.stringify(members).slice(0, 200)})`);

          // TEC-13 / TRC-001..005: a product batch from a herd with a treated member warns, names it, and logs a confirmation.
          const batchOf = (extra) => http('POST', `${apiBase}/enterprises/${ent}/supply-chain/batches`, { enterpriseId: ent, batchNumber: `WD-${Date.now()}-${Math.random()}`.slice(0, 40), productType: 'meat', sourceGroupId: herd, ...extra }, farmer);
          const held = await batchOf({});
          if (held.status !== 409 || codeOf(held) !== 'WITHDRAWAL_CONFIRM') problems.push(`a meat batch from a herd with a treated animal must ask first (HTTP ${held.status}, ${codeOf(held)})`);
          const anyway = await batchOf({ confirmWithdrawal: true });
          if (anyway.status !== 201) problems.push(`a confirmed batch must be saved (HTTP ${anyway.status}: ${JSON.stringify(anyway.json || {}).slice(0, 160)})`);
          if (!psqlJson('verifydb', `SELECT 1 AS n FROM ${SCHEMA}.withdrawal_overrides WHERE action = 'product_batch' AND enterprise_id = '${ent}'`).length) problems.push('the confirmed batch must leave a record of who confirmed it');
          const noSource = await batchOf({ sourceGroupId: undefined });
          if (noSource.status !== 400 || codeOf(noSource) !== 'SC_SOURCE_REQUIRED') problems.push(`a meat batch must name its source (HTTP ${noSource.status}, ${codeOf(noSource)})`);
          const future = await batchOf({ productionDate: iso(3) });
          if (future.status !== 400 || codeOf(future) !== 'SC_DATE_FUTURE') problems.push(`a batch dated in the future must be refused (HTTP ${future.status}, ${codeOf(future)})`);
          const before = await batchOf({ productionDate: iso(-20) });
          if (before.status !== 201) problems.push(`produce collected before the treatment began must not warn (HTTP ${before.status}, ${codeOf(before)})`);
          const everyone = await batchOf({ productType: 'milk', sourceGroupId: undefined, sourceAll: true });
          if (everyone.status !== 201 && everyone.status !== 409) problems.push(`an all-milking-animals batch must save or warn (HTTP ${everyone.status}: ${JSON.stringify(everyone.json || {}).slice(0, 160)})`);

          // EN-01 (TRC-006..018): share a clean batch; a held batch cannot be shared; the public page is an allow list.
          const share = (b, body) => http('POST', `${apiBase}/supply-chain/batches/${b}/share`, body, farmer);
          const cleanId = before.json?.data?.id; const heldId = anyway.json?.data?.id;
          if (!/^B-[0-9]{6}-[0-9A-F]{6}$/.test(before.json?.data?.batch_number || '')) problems.push(`the batch number must be made by the system (${before.json?.data?.batch_number})`);
          const heldNo = await share(heldId, { stateCode: 33, districtCode: 573 });
          if (heldNo.status !== 409 || codeOf(heldNo) !== 'TRC_WITHDRAWAL') problems.push(`a batch collected in a withdrawal must not be shared, even though it was saved (HTTP ${heldNo.status}, ${codeOf(heldNo)})`);
          const peek = await http('GET', `${apiBase}/supply-chain/batches/${cleanId}/share`, null, farmer);
          if (peek.status !== 200 || peek.json?.data?.published || peek.json?.data?.needsDistrict !== true || peek.json?.data?.blocked) problems.push(`before publishing: ${peek.status} ${JSON.stringify(peek.json?.data || {}).slice(0, 200)}`);
          const noDistrict = await share(cleanId, {});
          if (noDistrict.status !== 400 || codeOf(noDistrict) !== 'TRC_DISTRICT_NEEDED') problems.push(`publishing needs the farm's district (HTTP ${noDistrict.status}, ${codeOf(noDistrict)})`);
          for (const ev of [{ eventType: 'chilled', title: 'Secret title', location: 'Secret shed' }, { eventType: 'treatment', title: 'Secret treatment' }]) {
            const r = await http('POST', `${apiBase}/enterprises/${ent}/supply-chain/events`, { enterpriseId: ent, batchId: cleanId, ...ev }, farmer);
            if (r.status !== 201) problems.push(`recording a step: HTTP ${r.status}`);
          }
          const pub = await share(cleanId, { stateCode: 33, districtCode: 573 });
          const code = pub.json?.data?.code;
          if (pub.status !== 200 || !code) problems.push(`publishing a clean batch: HTTP ${pub.status} ${JSON.stringify(pub.json || {}).slice(0, 200)}`);
          const open = await http('GET', `${apiBase}/public/batches/${code}`);
          const seen = open.json?.data || {};
          const allowed = ['batchNumber', 'district', 'farmName', 'product', 'productionDate', 'recalled', 'state', 'steps', 'useByDate'];
          if (open.status !== 200 || Object.keys(seen).sort().join() !== allowed.join() || seen.district !== 'Erode') problems.push(`the public page must answer without sign-in with only the allowed fields (HTTP ${open.status} ${Object.keys(seen)})`);
          if (/secret|treatment|quantity/i.test(JSON.stringify(seen)) || (seen.steps || []).length !== 1 || seen.steps[0]?.type !== 'chilled') problems.push(`the public page leaked or lost a step: ${JSON.stringify(seen).slice(0, 200)}`);
          await http('DELETE', `${apiBase}/supply-chain/batches/${cleanId}/share`, null, farmer);
          const gone = await http('GET', `${apiBase}/public/batches/${code}`);
          if (gone.status !== 410 || codeOf(gone) !== 'TRC_STOPPED') problems.push(`a stopped share: HTTP ${gone.status} ${codeOf(gone)}`);
          const back = await share(cleanId, {});
          if (back.json?.data?.code !== code) problems.push('sharing again must keep the same link');
          const bad = await http('GET', `${apiBase}/public/batches/${'0'.repeat(24)}`);
          if (bad.status !== 404 || codeOf(bad) !== 'TRC_UNKNOWN') problems.push(`an unknown code: HTTP ${bad.status} ${codeOf(bad)}`);

          // 4. WDR-023: a sold animal leaves the farm's lists but keeps its history.
          psql('verifydb', `SET search_path TO ${SCHEMA}, public; UPDATE animals SET status = 'sold' WHERE id = '${cow2}';`);
          const sold = (await http('GET', `${apiBase}/enterprises/${ent}/treatments`, null, farmer)).json?.data || {};
          if ((sold.underWithdrawal || []).some(u => u.animalId === cow2)) problems.push('a sold animal must not show on the farm\'s "under withdrawal" list');
          if (!(sold.history || []).some(h => h.medicine === 'Verify WP01 own')) problems.push('a sold animal\'s treatment must stay in the history');
          if ((sold.history || []).some(h => typeof h.labelDaysMissing !== 'boolean')) problems.push('every history row must say whether its label days were recorded');
          psql('verifydb', `SET search_path TO ${SCHEMA}, public; UPDATE animals SET status = 'active' WHERE id = '${cow2}';`);
        }
      }
      const sqlErrs = serverLog.slice(mark).split('\n')
        .filter(l => /syntax error|does not exist|violates|invalid input syntax|there is no unique|could not determine|DATABASE_ERROR|statusCode":5\d\d/i.test(l))
        .map(l => l.replace(/\x1b\[[0-9;]*m/g, '').slice(-240));
      if (problems.length || sqlErrs.length) fail('Withdrawal data misbehaves on the real schema.', [...problems, ...sqlErrs]);
      else ok('cancel asks the last dose and keeps it; leaver carries the herd course; sold animals leave the farm list; herd lists its animals');
    }

    // ── PHASE 6t: the age a flock was placed at reaches the feeding amount (WP-04, NUT-193 / NUT-217) ──
    if (serverHealthy && port) {
      step('PHASE 6t Placement age: the entry sheet field is stored on the cycle and counted in the flock age');
      const apiBase = `http://127.0.0.1:${port}/api/v1`;
      const mark = serverLog.length;
      const problems = [];
      const farmer = (await http('POST', `${apiBase}/auth/login`, { email: 'tom.wilson@example.com', password: 'Demo@123' })).json?.data?.token;
      let ent = null;
      try { ent = psqlJson('verifydb', `SELECT e.id FROM ${SCHEMA}.enterprises e JOIN ${SCHEMA}.users u ON u.id = e.owner_id WHERE u.email = 'tom.wilson@example.com' ORDER BY e.created_at LIMIT 1`)[0]?.id; } catch { /* reported below */ }
      if (!farmer || !ent) problems.push('could not log in the seeded farmer or find the farm');
      else {
        const flock = require('crypto').randomUUID();
        psql('verifydb', `SET search_path TO ${SCHEMA}, public; INSERT INTO animal_groups (id, enterprise_id, name, group_type, species, management_mode, current_count) VALUES ('${flock}', '${ent}', 'Verify WP04 weaners', NULL, 'Pig', 'batch', 0);`);
        const placed = await http('POST', `${apiBase}/farm-records/events`, { groupId: flock, eventType: 'placement', quantity: 40, detail: { ageAtPlacementDays: 126 } }, farmer);
        if (placed.status >= 300) problems.push(`placing a flock with its age at placement: HTTP ${placed.status} ${(placed.json?.message || '').slice(0, 120)}`);
        else {
          const stored = psqlJson('verifydb', `SELECT age_at_placement_days FROM ${SCHEMA}.group_cycles WHERE group_id = '${flock}' ORDER BY created_at DESC LIMIT 1`)[0]?.age_at_placement_days;
          if (Number(stored) !== 126) problems.push(`the age at placement must be stored on the cycle (got ${stored})`);
          const card = await http('GET', `${apiBase}/nutrition/groups/${flock}/feeding`, null, farmer);
          const age = card.json?.data?.inputs?.ageDays;
          if (card.status !== 200 || age === undefined || age === null || Number(age) < 126) problems.push(`the flock's age must count from hatch, not from placement (HTTP ${card.status}, card status ${card.json?.data?.status}, ageDays ${age})`);
          // NUT-143: cost per kg gained comes from the cost stored on the SAME feed entries the FCR counts
          const dd = (n) => bizDay(-n);
          psql('verifydb', `SET search_path TO ${SCHEMA}, public; UPDATE group_cycles SET started_at = (now() AT TIME ZONE $tz$Asia/Kolkata$tz$)::date - 12 WHERE group_id = '${flock}'`);
          psql('verifydb', `SET search_path TO ${SCHEMA}, public; INSERT INTO farm_daily_records (enterprise_id, group_id, record_type, record_date, detail) VALUES ('${ent}', '${flock}', 'sample_weight', '${dd(10)}', '{"averageWeight":20000}'), ('${ent}', '${flock}', 'sample_weight', '${dd(1)}', '{"averageWeight":25000}')`);
          for (let d = 10; d >= 1; d--) psql('verifydb', `SET search_path TO ${SCHEMA}, public; INSERT INTO farm_daily_records (enterprise_id, group_id, record_type, record_date, quantity, unit, cost) VALUES ('${ent}', '${flock}', 'feed', '${dd(d)}', 5, 'kg', 100)`);
          const card2 = (await http('GET', `${apiBase}/nutrition/groups/${flock}/feeding`, null, farmer)).json?.data;
          if (!card2 || Number(card2.cycle?.feedCost) !== 1000 || Number(card2.cycle?.costPerKg) !== 5) problems.push(`[143 cost per kg gained] 50 kg of feed costing 1000 for 200 kg gained must show feedCost 1000 and costPerKg 5, got ${JSON.stringify(card2?.cycle)}`);
        }
      }
      const sqlErrs = serverLog.slice(mark).split('\n')
        .filter(l => /syntax error|does not exist|violates|invalid input syntax|there is no unique|could not determine|DATABASE_ERROR|statusCode\":5\d\d/i.test(l))
        .map(l => l.replace(/\x1b\[[0-9;]*m/g, '').slice(-240));
      if (problems.length || sqlErrs.length) fail('Placement age does not reach the feeding amount.', [...problems, ...sqlErrs]);
      else ok('age at placement is stored on the cycle and counted in the batch age on the feeding card');
    }

    // ── PHASE 6j: withdrawal follow-ups (migration 068): course start day, "record anyway" log, own-treatment idempotency,
    // farm treatments on the animal's timeline, "bought on", and the pharmacy's product kind / label days / line matches ──
    if (serverHealthy && port) {
      step('PHASE 6j Withdrawal follow-ups: course start, override log, idempotent own treatment, timeline, bought-on, pharmacy line matches');
      const apiBase = `http://127.0.0.1:${port}/api/v1`;
      const mark = serverLog.length;
      const problems = [];
      const iso = (n) => bizDay(n);
      let seq = (Math.floor(Date.now() / 1000) % 100000000) + 71000;
      const msgOf = (r) => r.json?.message || r.json?.error?.message || '';
      const codeOf = (r) => r.json?.error?.code || '';
      // A refusal must say what happened in words: no HTTP code, no stack, no raw error text.
      const plain = (r) => { const m = msgOf(r); return m.length >= 12 && !/status code|\bHTTP\b|\b[45]\d\d\b|\bat .+\(|undefined|\[object|Error:|violates|syntax/i.test(m); };
      const sql = (q) => psql('verifydb', `SET search_path TO ${SCHEMA}, public; ${q}`);
      const rows = (q) => psqlJson('verifydb', q);
      const S = SCHEMA;
      const uuid = () => require('crypto').randomUUID();
      const signUp = async (role, dbRole) => {
        const email = `verify.wf.${role}.${Date.now()}.${seq}@example.com`;
        const body = { firstName: 'Wf', lastName: 'Verify', email, phone: `9${String(seq++).padStart(9, '0')}`, password: 'Password1', confirmPassword: 'Password1', role, acceptTerms: true };
        if (role === 'veterinarian') body.licenseNumber = 'VERIFY-LIC-6J';
        await http('POST', `${apiBase}/auth/register`, body);
        if (dbRole || role === 'veterinarian') sql(`UPDATE users SET ${dbRole ? `role = '${dbRole}', ` : ''}account_status = 'active', is_active = true WHERE email = '${email}';`);
        const login = await http('POST', `${apiBase}/auth/login`, { email, password: 'Password1' });
        return { token: login.json?.data?.token, id: login.json?.data?.user?.id };
      };
      const admin = await signUp('pet_owner', 'admin');
      const stranger = await signUp('pet_owner');
      const worker = await signUp('pet_owner');
      const viewer = await signUp('pet_owner');
      const unbookedVet = await signUp('veterinarian');
      const bookedVet = await signUp('veterinarian');
      const pharmacist = await signUp('pet_owner', 'pharmacist');
      const otherPharmacist = await signUp('pet_owner', 'pharmacist'); // a pharmacist of ANOTHER network
      const farmerLogin = await http('POST', `${apiBase}/auth/login`, { email: 'tom.wilson@example.com', password: 'Demo@123' });
      const farmer = farmerLogin.json?.data?.token;
      const tomId = farmerLogin.json?.data?.user?.id;
      let ent = null;
      try { ent = rows(`SELECT e.id FROM ${S}.enterprises e JOIN ${S}.users u ON u.id = e.owner_id WHERE u.email = 'tom.wilson@example.com' ORDER BY e.created_at LIMIT 1`)[0]?.id; } catch { /* reported below */ }
      const everyone = [admin, stranger, worker, viewer, unbookedVet, bookedVet, pharmacist, otherPharmacist];
      if (everyone.some(u => !u.token || !u.id) || !farmer || !tomId || !ent) problems.push('could not set up the accounts and the seeded farm for the withdrawal follow-ups');
      else {
        const rx = (body, tok = admin.token) => http('POST', `${apiBase}/prescriptions`, { petOwnerId: tomId, diagnosis: 'Verify', instructions: '', ...body }, tok);
        const line = (extra) => ({ name: 'Verify Wf Product', dosage: '5 ml', frequency: 'Once daily', treatmentDays: 2, withdrawalMilkDays: 3, withdrawalMeatDays: 10, ...extra });
        const newCow = async (name) => (await http('POST', `${apiBase}/animals`, { name, species: 'Cattle', gender: 'female', enterpriseId: ent }, farmer)).json?.data?.id;
        const wd = (id, tok) => http('GET', `${apiBase}/animals/${id}/withdrawal`, null, tok);
        sql(`INSERT INTO enterprise_members (enterprise_id, user_id, role) VALUES ('${ent}', '${worker.id}', 'worker'), ('${ent}', '${viewer.id}', 'viewer') ON CONFLICT DO NOTHING;`);

        // ── 1. Migration 068 / init.sql ──
        const cols = rows(`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = '${S}' AND table_name IN ('prescriptions','medical_records','pharmacy_medications')`);
        const has = (t, c) => cols.some(x => x.table_name === t && x.column_name === c);
        const tbl = rows(`SELECT table_name FROM information_schema.tables WHERE table_schema = '${S}' AND table_name = 'withdrawal_overrides'`);
        if (!has('prescriptions', 'course_start_on')) problems.push('prescriptions.course_start_on is missing after boot');
        if (!tbl.length) problems.push('table withdrawal_overrides is missing after boot');
        for (const [t, c] of [['medical_records', 'withdrawal_until_milk'], ['medical_records', 'withdrawal_until_meat'], ['pharmacy_medications', 'withdrawal_days_milk'], ['pharmacy_medications', 'withdrawal_days_meat'], ['pharmacy_medications', 'withdrawal_period_days']]) {
          if (has(t, c)) problems.push(`${t}.${c} should have been dropped but still exists`);
        }
        for (const c of ['withdrawal_milk_days', 'withdrawal_meat_days', 'product_kind']) if (!has('pharmacy_medications', c)) problems.push(`pharmacy_medications.${c} is missing`);

        // ── 2. The vet picks the course start ──
        const cowToday = await newCow('Verify Wf Today');
        const cowTomorrow = await newCow('Verify Wf Tomorrow');
        if (!cowToday || !cowTomorrow) problems.push('could not add the cows for the course-start check');
        else {
          sql(`INSERT INTO bookings (pet_owner_id, veterinarian_id, animal_id, enterprise_id, scheduled_date, time_slot_start, time_slot_end, status) VALUES ('${tomId}', '${bookedVet.id}', '${cowToday}', '${ent}', (now() AT TIME ZONE $tz$Asia/Kolkata$tz$)::date, '10:00', '10:30', 'confirmed');`);
          const same = await rx({ animalId: cowToday, medications: [line()] });
          const later = await rx({ animalId: cowTomorrow, courseStartOn: iso(1), medications: [line()] });
          if (same.status !== 201) problems.push(`a same-day cow prescription: HTTP ${same.status} ${msgOf(same).slice(0, 100)}`);
          if (later.status !== 201) problems.push(`a cow prescription starting tomorrow: HTTP ${later.status} ${msgOf(later).slice(0, 100)}`);
          const a = (await wd(cowToday, farmer)).json?.data; const b = (await wd(cowTomorrow, farmer)).json?.data;
          if (a?.milkUntil !== iso(4) || b?.milkUntil !== iso(5) || a?.meatUntil !== iso(11) || b?.meatUntil !== iso(12)) {
            problems.push(`starting tomorrow must move the withdrawal one day later: same-day milk ${a?.milkUntil} meat ${a?.meatUntil}, tomorrow milk ${b?.milkUntil} meat ${b?.meatUntil} (expected ${iso(4)}/${iso(11)} and ${iso(5)}/${iso(12)})`);
          }
          const old = await rx({ animalId: cowToday, courseStartOn: iso(-60), medications: [line()] });
          const far = await rx({ animalId: cowToday, courseStartOn: iso(30), medications: [line()] });
          const junk = await rx({ animalId: cowToday, courseStartOn: '2026-13-45', medications: [line()] });
          for (const [what, r] of [['60 days ago', old], ['30 days ahead', far], ['not a real date', junk]]) {
            if (r.status !== 400 || !plain(r)) problems.push(`a course start of ${what} must be refused in plain words (HTTP ${r.status}: ${msgOf(r).slice(0, 120)})`);
          }
          const after = (await wd(cowToday, farmer)).json?.data;
          if (after?.milkUntil !== iso(4)) problems.push('a refused prescription changed the animal\'s withdrawal');
          // a pet: harmless
          const dog = (await http('POST', `${apiBase}/animals`, { name: 'Verify Wf Dog', species: 'Dog', gender: 'male' }, stranger.token)).json?.data?.id;
          if (dog) {
            const pet = await http('POST', `${apiBase}/prescriptions`, { petOwnerId: stranger.id, animalId: dog, diagnosis: 'Verify', courseStartOn: iso(1), medications: [{ name: 'Verify Pet Product', dosage: '1', frequency: 'Daily' }] }, admin.token);
            if (pet.status !== 201) problems.push(`a pet prescription with a course start day: HTTP ${pet.status} ${msgOf(pet).slice(0, 100)}`);
          } else problems.push('could not add the pet for the course-start check');
          // every persona sees the same answer; a stranger and the unbooked vet are refused in words
          for (const [who, tok] of [['farm owner', farmer], ['farm worker', worker.token], ['farm viewer', viewer.token], ['admin', admin.token], ['booked vet', bookedVet.token]]) {
            const r = await wd(cowToday, tok);
            if (r.status !== 200 || r.json?.data?.milkUntil !== iso(4)) problems.push(`${who} reading the withdrawal: HTTP ${r.status} milk ${r.json?.data?.milkUntil} (expected ${iso(4)})`);
          }
          for (const [who, tok] of [['stranger', stranger.token], ['unbooked vet', unbookedVet.token]]) {
            const r = await wd(cowToday, tok);
            if (r.status !== 403 || !plain(r)) problems.push(`${who} reading another farm's withdrawal must be refused in words (HTTP ${r.status}: ${msgOf(r).slice(0, 100)})`);
          }
        }

        // ── 3. Warn-and-confirm: translatable params + one override row per confirmation ──
        const overrides = (animal) => rows(`SELECT * FROM ${S}.withdrawal_overrides WHERE animal_id = '${animal}'`);
        const cowMilk = await newCow('Verify Wf Milk'); const cowSale = await newCow('Verify Wf Sale');
        const cowList = await newCow('Verify Wf Listing'); const cowFree = await newCow('Verify Wf Free');
        if (![cowMilk, cowSale, cowList, cowFree].every(Boolean)) problems.push('could not add the cows for the warn-and-confirm check');
        else {
          for (const c of [cowMilk, cowSale, cowList]) {
            const r = await rx({ animalId: c, medications: [line({ name: 'Verify Wf Override Drug' })] });
            if (r.status !== 201) problems.push(`prescription for the confirm check: HTTP ${r.status} ${msgOf(r).slice(0, 100)}`);
          }
          const checkParams = (r, action, what, label) => {
            const p = r.json?.error?.params;
            if (r.status !== 409 || codeOf(r) !== 'WITHDRAWAL_CONFIRM') { problems.push(`${label} under withdrawal must ask first (HTTP ${r.status}, code ${codeOf(r)}: ${msgOf(r).slice(0, 100)})`); return; }
            if (!plain(r)) problems.push(`${label}: the warning is not plain words: ${msgOf(r).slice(0, 100)}`);
            const keys = ['what', 'name', 'group', 'until', 'medicine', 'action'];
            if (!p || keys.some(k => !(k in p))) problems.push(`${label}: error.params must carry ${keys.join(', ')} but is ${JSON.stringify(p)}`);
            else if (p.what !== what || p.action !== action || p.medicine !== 'Verify Wf Override Drug' || p.group !== false || !/^\d{4}-\d{2}-\d{2}$/.test(p.until) || !p.name) problems.push(`${label}: params wrong: ${JSON.stringify(p)}`);
          };
          const checkRow = (animal, action, what, label) => {
            const o = overrides(animal);
            const untilExpect = what === 'milk' ? iso(4) : iso(11);
            if (o.length !== 1) problems.push(`${label}: confirming must write exactly one withdrawal_overrides row, found ${o.length}`);
            else {
              const x = o[0];
              if (x.user_id !== tomId || x.enterprise_id !== ent || x.action !== action || x.withheld !== what || String(x.until_date).slice(0, 10) !== untilExpect || x.medicine !== 'Verify Wf Override Drug') {
                problems.push(`${label}: override row wrong: ${JSON.stringify({ user: x.user_id === tomId, farm: x.enterprise_id === ent, action: x.action, withheld: x.withheld, until: x.until_date, medicine: x.medicine })} (expected ${action}/${what}/${untilExpect})`);
              }
            }
          };
          const milk = { enterpriseId: ent, animalId: cowMilk, recordType: 'milk', session: 'am', quantity: 6 };
          checkParams(await http('POST', `${apiBase}/farm-records`, milk, farmer), 'milk_entry', 'milk', 'milk entry');
          if (overrides(cowMilk).length) problems.push('asking (without confirming) wrote an override row');
          const m2 = await http('POST', `${apiBase}/farm-records`, { ...milk, confirmWithdrawal: true }, farmer);
          if (m2.status >= 300) problems.push(`milk saved after confirming: HTTP ${m2.status} ${msgOf(m2).slice(0, 100)}`); else checkRow(cowMilk, 'milk_entry', 'milk', 'milk entry');
          checkParams(await http('POST', `${apiBase}/farm-records/events`, { animalId: cowSale, eventType: 'sale' }, farmer), 'animal_sale', 'meat', 'animal sale');
          const s2 = await http('POST', `${apiBase}/farm-records/events`, { animalId: cowSale, eventType: 'sale', confirmWithdrawal: true }, farmer);
          if (s2.status >= 300) problems.push(`sale saved after confirming: HTTP ${s2.status} ${msgOf(s2).slice(0, 100)}`); else checkRow(cowSale, 'animal_sale', 'meat', 'animal sale');
          const listing = { title: 'Verify Wf cow for sale', description: 'runtime verification', category: 'animal', listingType: 'fixed_price', price: 5000, quantity: 1, unit: 'head', species: 'cattle', contactPhone: '9876543210', state: 'Kerala', district: 'Thrissur', pincode: '680001', linkedAnimalId: cowList };
          const l1 = await http('POST', `${apiBase}/marketplace/listings`, listing, farmer);
          if (l1.status === 409 && codeOf(l1) === 'WITHDRAWAL_CONFIRM') {
            if (!plain(l1) || l1.json?.error?.params?.action !== 'listing' || l1.json?.error?.params?.what !== 'meat') problems.push(`listing warning params wrong: ${JSON.stringify(l1.json?.error?.params)}`);
            const l2 = await http('POST', `${apiBase}/marketplace/listings`, { ...listing, confirmWithdrawal: true }, farmer);
            if (l2.status >= 300) problems.push(`listing after confirming: HTTP ${l2.status} ${msgOf(l2).slice(0, 120)}`); else checkRow(cowList, 'listing', 'meat', 'marketplace listing');
          } else problems.push(`listing an animal under a meat withdrawal must ask first (HTTP ${l1.status}, code ${codeOf(l1)}: ${msgOf(l1).slice(0, 120)})`);
          const free = await http('POST', `${apiBase}/farm-records`, { enterpriseId: ent, animalId: cowFree, recordType: 'milk', session: 'am', quantity: 4, confirmWithdrawal: true }, farmer);
          if (free.status >= 300) problems.push(`milk from an animal with no withdrawal: HTTP ${free.status} ${msgOf(free).slice(0, 100)}`);
          if (overrides(cowFree).length) problems.push('confirming when nothing is held back wrote an override row');
        }

        // ── 4. Own treatment is idempotent; who may add one ──
        const cowSelf = await newCow('Verify Wf Self');
        const tid = uuid();
        const own = { id: tid, animalId: cowSelf, medicineName: 'Verify Wf Own', treatmentDays: 2, withdrawalMilkDays: 1, withdrawalMeatDays: 4 };
        const t1 = await http('POST', `${apiBase}/enterprises/${ent}/treatments`, own, farmer);
        const t2 = await http('POST', `${apiBase}/enterprises/${ent}/treatments`, own, farmer);
        const nRows = Number(rows(`SELECT COUNT(*) AS n FROM ${S}.self_treatments WHERE id = '${tid}'`)[0]?.n);
        if (t1.status !== 201 || t2.status !== 201) problems.push(`sending the same own treatment twice: HTTP ${t1.status} then ${t2.status} ${msgOf(t2).slice(0, 100)}`);
        if (nRows !== 1) problems.push(`the same client id sent twice must leave ONE self_treatments row, found ${nRows}`);
        if (t2.json?.data?.id !== tid) problems.push(`the repeat should answer with the first row's id, got ${t2.json?.data?.id}`);
        const dupHist = ((await http('GET', `${apiBase}/enterprises/${ent}/treatments`, null, farmer)).json?.data?.history || []).filter(h => h.medicine === 'Verify Wf Own');
        if (dupHist.length !== 1) problems.push(`the farm history shows the own treatment ${dupHist.length} times, expected once`);
        const w1 = await http('POST', `${apiBase}/enterprises/${ent}/treatments`, { animalId: cowSelf, medicineName: 'Verify Wf Worker', treatmentDays: 1, withdrawalMilkDays: 0, withdrawalMeatDays: 0 }, worker.token);
        if (w1.status !== 201) problems.push(`a farm worker entering a treatment: HTTP ${w1.status} ${msgOf(w1).slice(0, 100)}`);
        for (const [who, tok] of [['farm viewer (no record right)', viewer.token], ['stranger', stranger.token], ['unbooked vet', unbookedVet.token]]) {
          const r = await http('POST', `${apiBase}/enterprises/${ent}/treatments`, { animalId: cowSelf, medicineName: 'Verify Wf Nope', treatmentDays: 1, withdrawalMilkDays: 0, withdrawalMeatDays: 0 }, tok);
          if (r.status !== 403 || !plain(r)) problems.push(`${who} adding a treatment must be refused in words (HTTP ${r.status}: ${msgOf(r).slice(0, 100)})`);
          if (!who.startsWith('farm viewer')) {
            const h = await http('GET', `${apiBase}/enterprises/${ent}/treatments`, null, tok);
            if (h.status !== 403 || !plain(h)) problems.push(`${who} reading the farm's treatments must be refused in words (HTTP ${h.status}: ${msgOf(h).slice(0, 100)})`);
          }
        }
        if (Number(rows(`SELECT COUNT(*) AS n FROM ${S}.self_treatments WHERE medicine_name = 'Verify Wf Nope'`)[0]?.n) !== 0) problems.push('a refused person still created a treatment row');

        // ── 5. The animal's timeline carries the farm's own treatment ──
        sql(`INSERT INTO bookings (pet_owner_id, veterinarian_id, animal_id, enterprise_id, scheduled_date, time_slot_start, time_slot_end, status) VALUES ('${tomId}', '${bookedVet.id}', '${cowSelf}', '${ent}', (now() AT TIME ZONE $tz$Asia/Kolkata$tz$)::date, '11:00', '11:30', 'confirmed');`);
        await rx({ animalId: cowSelf, medications: [line({ name: 'Verify Wf Timeline Rx' })] });
        for (const [who, tok] of [['farm owner', farmer], ['farm worker', worker.token], ['admin', admin.token], ['booked vet', bookedVet.token]]) {
          const all = await http('GET', `${apiBase}/timeline/animal/${cowSelf}`, null, tok);
          const hit = (all.json?.data || []).find(i => i.type === 'self_treatment');
          if (all.status !== 200 || !hit || !/^Treated by the farm: Verify Wf Own/.test(hit.title || '')) problems.push(`${who}: the timeline should list "Treated by the farm: Verify Wf Own" (HTTP ${all.status}, types ${JSON.stringify((all.json?.data || []).map(i => i.type))})`);
          const onlyRx = await http('GET', `${apiBase}/timeline/animal/${cowSelf}?types=prescription`, null, tok);
          const types = (onlyRx.json?.data || []).map(i => i.type);
          if (!types.includes('self_treatment') || !types.includes('prescription')) problems.push(`${who}: types=prescription must return prescriptions AND the farm's own treatment, got ${JSON.stringify(types)}`);
        }
        const onlyWeight = await http('GET', `${apiBase}/timeline/animal/${cowSelf}?types=weight`, null, farmer);
        if ((onlyWeight.json?.data || []).some(i => i.type === 'self_treatment')) problems.push('types=weight must not return the farm\'s own treatment');
        for (const [who, tok] of [['stranger', stranger.token], ['unbooked vet', unbookedVet.token]]) {
          const r = await http('GET', `${apiBase}/timeline/animal/${cowSelf}`, null, tok);
          if (r.status !== 403 || !plain(r)) problems.push(`${who} reading another farm's timeline must be refused in words (HTTP ${r.status}: ${msgOf(r).slice(0, 100)})`);
        }

        // ── pharmacy fixtures: two networks, two pharmacies in the first, a pharmacist for each network ──
        const net1 = uuid(); const net2 = uuid(); const phA = uuid(); const phB = uuid(); const phC = uuid();
        sql(`INSERT INTO hospital_networks (id, name) VALUES ('${net1}', 'Verify Wf Network One'), ('${net2}', 'Verify Wf Network Two');
             INSERT INTO hospital_pharmacies (id, network_id, pharmacy_name) VALUES ('${phA}', '${net1}', 'Verify Wf Pharmacy A'), ('${phB}', '${net1}', 'Verify Wf Pharmacy B'), ('${phC}', '${net2}', 'Verify Wf Pharmacy C');
             INSERT INTO hospital_network_members (network_id, user_id, network_role) VALUES ('${net1}', '${pharmacist.id}', 'hospital_staff'), ('${net2}', '${otherPharmacist.id}', 'hospital_staff');`);

        // ── 6. Farmer history: "bought on" once the pharmacy has handed the medicine over ──
        const cowBuy = await newCow('Verify Wf Bought');
        const buyRx = await rx({ animalId: cowBuy, medications: [line({ name: 'Verify Wf Bought Drug' })] });
        const buyId = buyRx.json?.data?.id;
        const boughtOf = async (tok) => ((await http('GET', `${apiBase}/enterprises/${ent}/treatments`, null, tok)).json?.data?.history || []).find(h => h.medicine === 'Verify Wf Bought Drug');
        if (!buyId) problems.push(`prescription for the bought-on check: HTTP ${buyRx.status} ${msgOf(buyRx).slice(0, 100)}`);
        else {
          const before = await boughtOf(farmer);
          if (!before || before.boughtOn !== null) problems.push(`before any dispensing the history row must carry boughtOn: null, got ${JSON.stringify(before?.boughtOn)}`);
          sql(`INSERT INTO dispensing_records (prescription_id, pharmacy_id, pharmacist_id, dispensing_status) VALUES ('${buyId}', '${phA}', '${pharmacist.id}', 'prepared');`);
          const prepared = await boughtOf(farmer);
          if (prepared?.boughtOn) problems.push(`a prepared (not handed over) dispensing must not set boughtOn, got ${prepared.boughtOn}`);
          sql(`INSERT INTO dispensing_records (prescription_id, pharmacy_id, pharmacist_id, dispensing_status, handed_over_at) VALUES ('${buyId}', '${phA}', '${pharmacist.id}', 'handed_over', NOW());`);
          for (const [who, tok] of [['farm owner', farmer], ['farm worker', worker.token], ['farm viewer', viewer.token], ['admin', admin.token]]) {
            const h = await boughtOf(tok);
            const ok1 = h && [iso(-1), iso(0), iso(1)].includes(h.boughtOn);
            if (!ok1) problems.push(`${who}: after hand-over the history row must carry boughtOn = today, got ${JSON.stringify(h?.boughtOn)}`);
            else if (h.milkUntil !== iso(3) && h.milkUntil !== iso(4)) problems.push(`${who}: buying the medicine must not change the withdrawal, milkUntil is ${h.milkUntil}`);
          }
        }

        // ── 7. Pharmacy: product kind, label days, matches (network zone fixtures built above) ──
        const med = await http('POST', `${apiBase}/networks/${net1}/medications`, { name: 'Verify Wf Stock Item', product_kind: 'diet', withdrawal_milk_days: 3, withdrawal_meat_days: 7 }, pharmacist.token);
        const medId = med.json?.id;
        if (med.status !== 201 || !medId || med.json?.product_kind !== 'diet' || med.json?.withdrawal_milk_days !== 3 || med.json?.withdrawal_meat_days !== 7) problems.push(`adding a diet product with label days: HTTP ${med.status} ${JSON.stringify(med.json || {}).slice(0, 200)}`);
        const badKind = await http('POST', `${apiBase}/networks/${net1}/medications`, { name: 'Verify Wf Bad Kind', product_kind: 'potion' }, pharmacist.token);
        if (badKind.status !== 400 || !plain(badKind)) problems.push(`an unknown product kind must be refused in words (HTTP ${badKind.status}: ${msgOf(badKind).slice(0, 100)})`);
        for (const bad of [-1, 400, 2.5, 'abc']) {
          const r = await http('POST', `${apiBase}/networks/${net1}/medications`, { name: 'Verify Wf Bad Days', withdrawal_meat_days: bad }, pharmacist.token);
          if (r.status !== 400 || !plain(r)) problems.push(`withdrawal days of ${JSON.stringify(bad)} must be refused in words (HTTP ${r.status}: ${msgOf(r).slice(0, 100)})`);
        }
        if (Number(rows(`SELECT COUNT(*) AS n FROM ${S}.pharmacy_medications WHERE name LIKE 'Verify Wf Bad%'`)[0]?.n) !== 0) problems.push('a refused product was still saved');
        const notMember = await http('POST', `${apiBase}/networks/${net1}/medications`, { name: 'Verify Wf Intruder' }, otherPharmacist.token);
        if (notMember.status !== 403 || !plain(notMember)) problems.push(`a pharmacist of another network adding a product must be refused in words (HTTP ${notMember.status}: ${msgOf(notMember).slice(0, 100)})`);
        const noClear = await http('PATCH', `${apiBase}/networks/${net1}/medications/${medId}`, { unit_cost: 5 }, pharmacist.token);
        if (noClear.json?.withdrawal_milk_days !== 3 || noClear.json?.withdrawal_meat_days !== 7 || noClear.json?.product_kind !== 'diet') problems.push(`an edit that leaves the label days out must keep them: ${JSON.stringify({ k: noClear.json?.product_kind, m: noClear.json?.withdrawal_milk_days, e: noClear.json?.withdrawal_meat_days })} (HTTP ${noClear.status})`);
        const clear = await http('PATCH', `${apiBase}/networks/${net1}/medications/${medId}`, { withdrawal_milk_days: null }, pharmacist.token);
        if (clear.status !== 200 || clear.json?.withdrawal_milk_days !== null || clear.json?.withdrawal_meat_days !== 7) problems.push(`withdrawal_milk_days:null must clear milk and keep meat: HTTP ${clear.status} ${JSON.stringify({ m: clear.json?.withdrawal_milk_days, e: clear.json?.withdrawal_meat_days })}`);
        const badPatch = await http('PATCH', `${apiBase}/networks/${net1}/medications/${medId}`, { product_kind: 'potion' }, pharmacist.token);
        if (badPatch.status !== 400 || !plain(badPatch)) problems.push(`an edit with an unknown kind must be refused in words (HTTP ${badPatch.status})`);
        // a second, switched-off item must not be offered; one product of the other network must not be reachable
        const off = await http('POST', `${apiBase}/networks/${net1}/medications`, { name: 'Verify Wf Switched Off' }, pharmacist.token);
        if (off.json?.id) await http('PATCH', `${apiBase}/networks/${net1}/medications/${off.json.id}`, { is_active: false }, pharmacist.token);
        const foreign = await http('POST', `${apiBase}/networks/${net2}/medications`, { name: 'Verify Wf Foreign Item', product_kind: 'medicine' }, otherPharmacist.token);
        const foreignId = foreign.json?.id;
        if (!foreignId) problems.push(`the other network's pharmacist adding a product: HTTP ${foreign.status} ${JSON.stringify(foreign.json || {}).slice(0, 120)}`);

        for (const [who, tok] of [['pharmacist', pharmacist.token], ['admin', admin.token]]) {
          const r = await http('GET', `${apiBase}/pharmacies/${phA}/medications`, null, tok);
          const names = (Array.isArray(r.json) ? r.json : []).map(x => x.name);
          if (r.status !== 200 || !names.includes('Verify Wf Stock Item') || names.includes('Verify Wf Switched Off') || names.includes('Verify Wf Foreign Item')) problems.push(`${who}: the pharmacy's product list must hold the active items of its own network only: HTTP ${r.status} ${JSON.stringify(names)}`);
        }
        for (const [who, tok] of [['pharmacist of another network', otherPharmacist.token], ['stranger', stranger.token], ['unbooked vet', unbookedVet.token], ['farmer', farmer]]) {
          const r = await http('GET', `${apiBase}/pharmacies/${phA}/medications`, null, tok);
          if (r.status !== 403 || !plain(r)) problems.push(`${who} reading a pharmacy's product list must be refused in words (HTTP ${r.status}: ${msgOf(r).slice(0, 100)})`);
        }

        // the prescription the pharmacy sees
        const cowPh = await newCow('Verify Wf Pharmacy Cow');
        const phRx = await rx({ animalId: cowPh, medications: [line({ name: 'Verify Wf Match Me', withdrawalMilkDays: 3, withdrawalMeatDays: 10 })] });
        const phRxId = phRx.json?.data?.id;
        if (!phRxId) problems.push(`prescription for the pharmacy check: HTTP ${phRx.status} ${msgOf(phRx).slice(0, 100)}`);
        else sql(`UPDATE prescriptions SET network_id = '${net1}', review_status = 'pending_review' WHERE id = '${phRxId}';`);
        const lineOf = async (pharmacy, tok) => {
          const r = await http('GET', `${apiBase}/pharmacies/${pharmacy}/pending-prescriptions`, null, tok);
          const p = (Array.isArray(r.json) ? r.json : []).find(x => x.id === phRxId);
          return { r, line: (p?.medications || []).find(l => l.name === 'Verify Wf Match Me') };
        };
        const before = await lineOf(phA, pharmacist.token);
        if (before.r.status !== 200 || !before.line) problems.push(`the pharmacy queue must show the prescription (HTTP ${before.r.status})`);
        else if (before.line.stockMatch) problems.push('a line with no saved match must carry no stockMatch');

        const put = (pharmacy, body, tok) => http('PUT', `${apiBase}/pharmacies/${pharmacy}/line-matches`, body, tok);
        const m1 = await put(phA, { lineName: '  Verify Wf MATCH me ', medId }, pharmacist.token);
        if (m1.status !== 200) problems.push(`a pharmacist saving a match: HTTP ${m1.status} ${msgOf(m1).slice(0, 100)}`);
        const noRole = await put(phA, { lineName: 'Verify Wf Match Me', medId }, farmer);
        if (noRole.status !== 403 || !plain(noRole)) problems.push(`a farmer saving a pharmacy match must be refused in words (HTTP ${noRole.status}: ${msgOf(noRole).slice(0, 100)})`);
        const otherNet = await put(phA, { lineName: 'Verify Wf Match Me', medId }, otherPharmacist.token);
        if (otherNet.status !== 403 || !plain(otherNet)) problems.push(`a pharmacist of another network saving a match must be refused in words (HTTP ${otherNet.status}: ${msgOf(otherNet).slice(0, 100)})`);
        const foreignMed = await put(phA, { lineName: 'Verify Wf Match Me', medId: foreignId || uuid() }, pharmacist.token);
        if (foreignMed.status !== 404 || !plain(foreignMed)) problems.push(`a product of another network must be refused with 404 in words (HTTP ${foreignMed.status}: ${msgOf(foreignMed).slice(0, 120)})`);
        const notUuid = await put(phA, { lineName: 'Verify Wf Match Me', medId: 'not-a-uuid' }, pharmacist.token);
        if (notUuid.status !== 400 || !plain(notUuid)) problems.push(`a medId that is not an id must be refused with 400 in words (HTTP ${notUuid.status}: ${msgOf(notUuid).slice(0, 100)})`);
        const noName = await put(phA, { medId }, pharmacist.token);
        if (noName.status !== 400 || !plain(noName)) problems.push(`a match with no line name must be refused in words (HTTP ${noName.status})`);
        const nMatch = Number(rows(`SELECT COUNT(*) AS n FROM ${S}.pharmacy_line_matches WHERE pharmacy_id = '${phA}'`)[0]?.n);
        if (nMatch !== 1) problems.push(`exactly one saved match expected after the refusals, found ${nMatch}`);

        const after = await lineOf(phA, pharmacist.token);
        const sm = after.line?.stockMatch;
        if (!sm || sm.medId !== medId || sm.name !== 'Verify Wf Stock Item') problems.push(`the queue line must carry the saved match: ${JSON.stringify(sm)}`);
        else if (sm.differs !== true) problems.push(`label days differ (meat 7 vs the vet's 10) so differs must be true: ${JSON.stringify(sm)}`);
        const adminSees = await lineOf(phA, admin.token);
        if (!adminSees.line?.stockMatch) problems.push('admin does not see the same saved match');
        const sameLine = await lineOf(phB, pharmacist.token);
        if (sameLine.r.status !== 200 || sameLine.line?.stockMatch) problems.push(`another pharmacy of the same network must not see pharmacy A's match: HTTP ${sameLine.r.status} ${JSON.stringify(sameLine.line?.stockMatch)}`);
        const outsiderQueue = await http('GET', `${apiBase}/pharmacies/${phA}/pending-prescriptions`, null, otherPharmacist.token);
        if (outsiderQueue.status !== 403 || !plain(outsiderQueue)) problems.push(`a pharmacist of another network reading the queue must be refused in words (HTTP ${outsiderQueue.status})`);
        // same days -> differs false
        await http('PATCH', `${apiBase}/networks/${net1}/medications/${medId}`, { withdrawal_meat_days: 10 }, pharmacist.token);
        const same = (await lineOf(phA, pharmacist.token)).line?.stockMatch;
        if (!same || same.differs !== false) problems.push(`with the same label days differs must be false: ${JSON.stringify(same)}`);
        // forget the match
        const del = await put(phA, { lineName: 'Verify Wf Match Me', medId: null }, pharmacist.token);
        if (del.status !== 200 || (await lineOf(phA, pharmacist.token)).line?.stockMatch) problems.push(`forgetting a match: HTTP ${del.status}, the line still carries it`);
      }

      const sqlErrs = serverLog.slice(mark).split('\n')
        .filter(l => /syntax error|does not exist|violates|invalid input syntax|there is no unique|could not determine|DATABASE_ERROR|statusCode":5\d\d/i.test(l))
        .map(l => l.replace(/\x1b\[[0-9;]*m/g, '').slice(-240));
      if (problems.length || sqlErrs.length) fail('The withdrawal follow-ups misbehave on the real schema.', [...problems, ...sqlErrs]);
      else ok('068 schema; course start day; one override row per confirmation; idempotent own treatment; timeline; bought-on; pharmacy kind, label days and line matches');
    }

    // ── PHASE 6k: herd prescriptions reach the pharmacy; every refusal carries its code and plain words (withdrawal ledger) ──
    if (serverHealthy && port) {
      step('PHASE 6k Herd prescription to the pharmacy and back to the farm; coded refusals');
      const apiBase = `http://127.0.0.1:${port}/api/v1`;
      const mark = serverLog.length;
      const problems = [];
      const iso = (n) => bizDay(n);
      let seq = (Math.floor(Date.now() / 1000) % 100000000) + 81000;
      const msgOf = (r) => r.json?.message || r.json?.error?.message || '';
      const codeOf = (r) => r.json?.error?.code || '';
      const plain = (r) => { const m = msgOf(r); return m.length >= 12 && !/status code|\bHTTP\b|\b[45]\d\d\b|\bat .+\(|undefined|\[object|Error:|violates|syntax/i.test(m); };
      const sql = (q) => psql('verifydb', `SET search_path TO ${SCHEMA}, public; ${q}`);
      const rows = (q) => psqlJson('verifydb', q);
      const S = SCHEMA;
      const uuid = () => require('crypto').randomUUID();
      const signUp = async (role, dbRole) => {
        const email = `verify.hd.${role}.${Date.now()}.${seq}@example.com`;
        const body = { firstName: 'Hd', lastName: 'Verify', email, phone: `9${String(seq++).padStart(9, '0')}`, password: 'Password1', confirmPassword: 'Password1', role, acceptTerms: true };
        if (role === 'veterinarian') body.licenseNumber = 'VERIFY-LIC-6K';
        await http('POST', `${apiBase}/auth/register`, body);
        if (dbRole || role === 'veterinarian') sql(`UPDATE users SET ${dbRole ? `role = '${dbRole}', ` : ''}account_status = 'active', is_active = true WHERE email = '${email}';`);
        const login = await http('POST', `${apiBase}/auth/login`, { email, password: 'Password1' });
        return { token: login.json?.data?.token, id: login.json?.data?.user?.id };
      };
      // One refusal: the HTTP status, the stable code, the words (no codes in them) and, where asked, the params.
      const coded = (label, r, status, code, params) => {
        if (r.status !== status || codeOf(r) !== code) { problems.push(`${label}: expected HTTP ${status} with code ${code}, got HTTP ${r.status} with code '${codeOf(r)}' (${msgOf(r).slice(0, 110)})`); return; }
        if (!plain(r)) problems.push(`${label}: code ${code} came back without plain words: '${msgOf(r).slice(0, 110)}'`);
        for (const [k, v] of Object.entries(params || {})) if (r.json?.error?.params?.[k] !== v) problems.push(`${label}: error.params.${k} should be '${v}', got ${JSON.stringify(r.json?.error?.params)}`);
      };
      const admin = await signUp('pet_owner', 'admin');
      const stranger = await signUp('pet_owner');
      const worker = await signUp('pet_owner');
      const viewer = await signUp('pet_owner');
      const unbookedVet = await signUp('veterinarian');
      const bookedVet = await signUp('veterinarian');
      const pharmacist = await signUp('pet_owner', 'pharmacist');
      const otherPharmacist = await signUp('pet_owner', 'pharmacist');
      const farmerLogin = await http('POST', `${apiBase}/auth/login`, { email: 'tom.wilson@example.com', password: 'Demo@123' });
      const farmer = farmerLogin.json?.data?.token;
      const tomId = farmerLogin.json?.data?.user?.id;
      let ent = null;
      try { ent = rows(`SELECT e.id FROM ${S}.enterprises e JOIN ${S}.users u ON u.id = e.owner_id WHERE u.email = 'tom.wilson@example.com' ORDER BY e.created_at LIMIT 1`)[0]?.id; } catch { /* reported below */ }
      if ([admin, stranger, worker, viewer, unbookedVet, bookedVet, pharmacist, otherPharmacist].some(u => !u.token || !u.id) || !farmer || !tomId || !ent) problems.push('could not set up the accounts and the seeded farm for the herd-to-pharmacy journey');
      else {
        const rx = (body, tok = admin.token) => http('POST', `${apiBase}/prescriptions`, { petOwnerId: tomId, diagnosis: 'Verify', instructions: '', ...body }, tok);
        const line = (extra) => ({ name: 'Verify Hd Product', dosage: '5 ml', frequency: 'Once daily', treatmentDays: 2, withdrawalMilkDays: 3, withdrawalMeatDays: 10, ...extra });
        const newCow = async (name) => (await http('POST', `${apiBase}/animals`, { name, species: 'Cattle', gender: 'female', enterpriseId: ent }, farmer)).json?.data?.id;
        let slotN = 0; // a vet has one booking per start time
        const book = (who, subjectCol, subjectId) => { const m = 8 * 60 + 5 * slotN++; const t = String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); sql(`INSERT INTO bookings (pet_owner_id, veterinarian_id, ${subjectCol}, enterprise_id, scheduled_date, time_slot_start, time_slot_end, status) VALUES ('${tomId}', '${who}', '${subjectId}', '${ent}', (now() AT TIME ZONE $tz$Asia/Kolkata$tz$)::date, '${t}', '23:59', 'confirmed');`); };
        sql(`INSERT INTO enterprise_members (enterprise_id, user_id, role) VALUES ('${ent}', '${worker.id}', 'worker'), ('${ent}', '${viewer.id}', 'viewer') ON CONFLICT DO NOTHING;`);

        // fixtures: a herd (batch mode), a network with a primary pharmacy and a pharmacist, another network with its own pharmacist
        const herdName = `Verify Hd Herd ${Date.now()}`;
        const g = await http('POST', `${apiBase}/animal-groups`, { enterpriseId: ent, name: herdName, groupType: 'herd', species: 'Cattle', managementMode: 'batch', targetCount: 40 }, farmer);
        let herd = g.json?.data?.id || g.json?.data?.group?.id || null;
        if (!herd) herd = rows(`SELECT id FROM ${S}.animal_groups WHERE name = '${herdName}'`)[0]?.id || null;
        if (!herd) problems.push(`could not create the herd for the journey: HTTP ${g.status} ${msgOf(g).slice(0, 120)}`);
        const net1 = uuid(); const net2 = uuid(); const phA = uuid(); const phC = uuid();
        sql(`INSERT INTO hospital_networks (id, name) VALUES ('${net1}', 'Verify Hd Network One'), ('${net2}', 'Verify Hd Network Two');
             INSERT INTO hospital_pharmacies (id, network_id, pharmacy_name, is_primary_pharmacy) VALUES ('${phA}', '${net1}', 'Verify Hd Pharmacy A', true), ('${phC}', '${net2}', 'Verify Hd Pharmacy C', true);
             INSERT INTO hospital_network_members (network_id, user_id, network_role) VALUES ('${net1}', '${pharmacist.id}', 'hospital_staff'), ('${net2}', '${otherPharmacist.id}', 'hospital_staff');`);

        // ── 1. Herd prescription -> the pharmacy ──
        if (herd) {
          sql(`UPDATE animal_groups SET current_count = 40 WHERE id = '${herd}';`);
          const unbookedRx = await rx({ groupId: herd, networkId: net1, medications: [line({ name: 'Verify Hd Nope' })] }, unbookedVet.token);
          coded('an unbooked vet prescribing for the herd', unbookedRx, 403, 'RX_GROUP_NOT_BOOKED');
          book(bookedVet.id, 'group_id', herd);
          const rxCount = () => Number(rows(`SELECT COUNT(*) AS n FROM ${S}.prescriptions WHERE group_id = '${herd}'`)[0]?.n);
          const rxBefore = rxCount();
          coded('a booked vet who is not a member of the network sending a herd prescription to its pharmacy', await rx({ groupId: herd, networkId: net1, medications: [line({ name: 'Verify Hd Outsider' })] }, bookedVet.token), 403, 'RX_NETWORK_NOT_MEMBER');
          if (rxCount() !== rxBefore) problems.push('a refused non-member vet still created a prescription row');
          sql(`INSERT INTO hospital_network_members (network_id, user_id, network_role) VALUES ('${net1}', '${bookedVet.id}', 'hospital_staff');`);
          const herdLine = 'Verify Hd Herd Feed';
          const herdRx = await rx({ groupId: herd, networkId: net1, medications: [line({ name: herdLine, kind: 'medicated_feed', dosage: '100 g/head', treatmentDays: 5, withdrawalMilkDays: 2, withdrawalMeatDays: 7 })] }, bookedVet.token);
          const herdRxId = herdRx.json?.data?.id;
          if (herdRx.status !== 201 || !herdRxId) problems.push(`the booked vet's herd prescription for a network: HTTP ${herdRx.status} ${msgOf(herdRx).slice(0, 140)}`);
          else {
            let row = rows(`SELECT network_id, is_network_coordinated, target_pharmacy_id, review_status FROM ${S}.prescriptions WHERE id = '${herdRxId}'`)[0] || {};
            if (row.network_id !== net1 || row.is_network_coordinated !== true || row.target_pharmacy_id !== phA || row.review_status !== 'pending_review') {
              problems.push(`a herd prescription sent with networkId must be network-coordinated to the primary pharmacy, but the row is ${JSON.stringify(row)} `);
            }
            // a cow prescription in the same queue (regression)
            const cow = await newCow('Verify Hd Queue Cow');
            const cowRx = await rx({ animalId: cow, networkId: net1, medications: [line({ name: 'Verify Hd Cow Drug' })] });
            const cowRxId = cowRx.json?.data?.id;
            if (!cowRxId) problems.push(`the cow prescription for the queue: HTTP ${cowRx.status} ${msgOf(cowRx).slice(0, 120)}`);
            else {
              row = rows(`SELECT network_id, review_status FROM ${S}.prescriptions WHERE id = '${cowRxId}'`)[0] || {};
              if (row.network_id !== net1 || row.review_status !== 'pending_review') {
                problems.push(`an animal prescription sent with networkId must reach the pharmacy queue, but the row is ${JSON.stringify(row)}`);
              }
            }
            const queueOf = async (pharmacy, tok, path = 'pending-prescriptions') => http('GET', `${apiBase}/pharmacies/${pharmacy}/${path}`, null, tok);
            const find = (r, id) => (Array.isArray(r.json) ? r.json : []).find(x => x.id === id);
            const herdRow = (r) => {
              const p = find(r, herdRxId);
              if (!p) return 'the herd prescription is not in the list';
              if (p.pet_name !== herdName) return `pet_name is '${p.pet_name}', expected the herd's name '${herdName}'`;
              if (p.is_group !== true) return `is_group is ${p.is_group}, expected true`;
              if (Number(p.head_count_treated) !== 40) return `head_count_treated is ${p.head_count_treated}, expected 40`;
              if (p.animal_species !== 'Cattle') return `animal_species is '${p.animal_species}', expected the herd's species Cattle`;
              return '';
            };
            for (const [who, tok] of [['pharmacist', pharmacist.token], ['admin', admin.token]]) {
              const r = await queueOf(phA, tok);
              const bad = r.status !== 200 ? `HTTP ${r.status}` : herdRow(r);
              if (bad) problems.push(`${who} reading the pharmacy queue: ${bad}`);
              const c = find(r, cowRxId);
              if (cowRxId && (!c || c.is_group !== false || c.pet_name !== 'Verify Hd Queue Cow' || c.animal_species !== 'Cattle')) problems.push(`${who}: the animal prescription must still list as before (is_group false, its own name and species): ${JSON.stringify(c && { n: c.pet_name, g: c.is_group, s: c.animal_species })}`);
            }
            for (const [who, tok] of [['pharmacist of another network', otherPharmacist.token], ['stranger', stranger.token], ['farm owner', farmer], ['unbooked vet', unbookedVet.token]]) {
              for (const path of ['pending-prescriptions', 'ready-for-dispensing', 'dispensing-history', 'medications']) {
                const r = await queueOf(phA, tok, path);
                if (r.status !== 403 || !plain(r)) problems.push(`${who} reading the pharmacy's ${path} must be refused in words (HTTP ${r.status}: ${msgOf(r).slice(0, 100)})`);
                if (r.status === 200 && JSON.stringify(r.json).includes(herdName)) problems.push(`${who} was shown the herd's name in the pharmacy's ${path}`);
              }
            }
            // The prescribing vet is now an active MEMBER of the network, so the existing membership rule lets them read its pharmacy
            // queue (unchanged by this work): a vet who is not a member (the unbooked vet above) is refused.
            const memberVetQueue = await queueOf(phA, bookedVet.token);
            if (memberVetQueue.status !== 200) problems.push(`a vet who is a member of the network reads its pharmacy queue as before (HTTP ${memberVetQueue.status})`);
            const ownQueue = await queueOf(phC, otherPharmacist.token);
            if (ownQueue.status !== 200 || find(ownQueue, herdRxId)) problems.push(`the other network's own queue must not hold the herd prescription (HTTP ${ownQueue.status})`);

            // a match, saved by the pharmacist, shows on the herd line
            const med = await http('POST', `${apiBase}/networks/${net1}/medications`, { name: 'Verify Hd Stock Feed', product_kind: 'medicine', withdrawal_milk_days: 2, withdrawal_meat_days: 7 }, pharmacist.token);
            const medId = med.json?.id;
            if (!medId) problems.push(`adding the stock item: HTTP ${med.status} ${JSON.stringify(med.json || {}).slice(0, 120)}`);
            else {
              const m = await http('PUT', `${apiBase}/pharmacies/${phA}/line-matches`, { lineName: herdLine, medId }, pharmacist.token);
              if (m.status !== 200) problems.push(`saving a match for the herd's line: HTTP ${m.status} ${msgOf(m).slice(0, 100)}`);
              const sm = find(await queueOf(phA, pharmacist.token), herdRxId)?.medications?.find(l => l.name === herdLine)?.stockMatch;
              if (!sm || sm.medId !== medId || sm.differs !== false) problems.push(`the herd's line must carry stockMatch (same label days so differs false): ${JSON.stringify(sm)}`);
            }

            // review -> ready for dispensing -> dispense -> history -> the farm's "bought on"
            for (const [who, tok] of [['farm owner', farmer], ['stranger', stranger.token], ['pharmacist of another network', otherPharmacist.token]]) {
              const r = await http('POST', `${apiBase}/prescriptions/${herdRxId}/review`, { review_status: 'approved' }, tok);
              if (r.status !== 403) problems.push(`${who} approving the herd prescription must be refused (HTTP ${r.status}: ${msgOf(r).slice(0, 100)})`);
            }
            const rev = await http('POST', `${apiBase}/prescriptions/${herdRxId}/review`, { review_status: 'approved' }, pharmacist.token);
            if (rev.status !== 200 || rev.json?.review_status !== 'approved_for_dispensing') problems.push(`approving the herd prescription: HTTP ${rev.status} ${JSON.stringify(rev.json || {}).slice(0, 120)}`);
            if (cowRxId) await http('POST', `${apiBase}/prescriptions/${cowRxId}/review`, { review_status: 'approved' }, pharmacist.token);
            const stillPending = find(await queueOf(phA, pharmacist.token), herdRxId);
            if (stillPending) problems.push('an approved herd prescription is still in the pending queue');
            const ready = await queueOf(phA, pharmacist.token, 'ready-for-dispensing');
            const rp = find(ready, herdRxId);
            if (ready.status !== 200 || !rp || rp.pet_name !== herdName || rp.is_group !== true || Number(rp.head_count_treated) !== 40) problems.push(`the ready-for-dispensing list must show the herd (name, is_group true, 40 head): HTTP ${ready.status} ${JSON.stringify(rp && { n: rp.pet_name, g: rp.is_group, h: rp.head_count_treated })}`);
            const rc = find(ready, cowRxId);
            if (cowRxId && (!rc || rc.is_group !== false || rc.pet_name !== 'Verify Hd Queue Cow')) problems.push('the cow prescription must still list as an animal in ready-for-dispensing');

            const histOf = async (tok) => ((await http('GET', `${apiBase}/enterprises/${ent}/treatments`, null, tok)).json?.data?.history || []).find(h => h.medicine === herdLine && h.source === 'prescription');
            const beforeBuy = await histOf(farmer);
            if (!beforeBuy || beforeBuy.groupId !== herd || beforeBuy.boughtOn !== null) problems.push(`before dispensing the farm's history row for the herd must carry groupId and boughtOn null: ${JSON.stringify(beforeBuy && { g: beforeBuy.groupId, b: beforeBuy.boughtOn })}`);
            const disp = await http('POST', `${apiBase}/dispensing`, { prescription_id: herdRxId, pharmacy_id: phA, dispensing_method: 'walk_in_pickup', line_items: [] }, pharmacist.token);
            const dispId = disp.json?.id;
            if (disp.status !== 201 || !dispId) problems.push(`dispensing the herd prescription: HTTP ${disp.status} ${JSON.stringify(disp.json || {}).slice(0, 140)}`);
            else {
              const strangerDisp = await http('POST', `${apiBase}/dispensing`, { prescription_id: herdRxId, pharmacy_id: phA }, otherPharmacist.token);
              if (strangerDisp.status !== 403 || !plain(strangerDisp)) problems.push(`a pharmacist of another network dispensing in pharmacy A must be refused in words (HTTP ${strangerDisp.status})`);
              if (rows(`SELECT review_status FROM ${S}.prescriptions WHERE id = '${herdRxId}'`)[0]?.review_status !== 'dispensed') problems.push('dispensing did not mark the herd prescription dispensed');
              const prepared = await histOf(farmer);
              if (prepared?.boughtOn) problems.push(`a dispensing that is not handed over must not set boughtOn (got ${prepared.boughtOn})`);
              const handed = await http('PATCH', `${apiBase}/dispensing/${dispId}`, { dispensing_status: 'handed_over', received_by: 'Verify Hd Farmer' }, pharmacist.token);
              if (handed.status !== 200) problems.push(`marking the herd's medicine handed over: HTTP ${handed.status}`);
              const hist = await http('GET', `${apiBase}/pharmacies/${phA}/dispensing-history`, null, pharmacist.token);
              const h = (Array.isArray(hist.json) ? hist.json : []).find(x => x.id === dispId);
              if (hist.status !== 200 || !h || h.animal_name !== herdName || h.is_group !== true) problems.push(`dispensing-history must show the herd's name with is_group true: HTTP ${hist.status} ${JSON.stringify(h && { n: h.animal_name, g: h.is_group })}`);
              for (const [who, tok] of [['farm owner', farmer], ['farm worker', worker.token], ['farm viewer', viewer.token], ['admin', admin.token]]) {
                const b = await histOf(tok);
                if (!b || ![iso(-1), iso(0), iso(1)].includes(b.boughtOn)) problems.push(`${who}: after hand-over the farm's history row must carry boughtOn = today, got ${JSON.stringify(b?.boughtOn)}`);
                else if (b.groupId !== herd || b.name !== herdName) problems.push(`${who}: the history row must name the herd (${herdName}), got '${b.name}'`);
              }
              const hs = (await http('GET', `${apiBase}/animal-groups/${herd}/withdrawal`, null, farmer)).json?.data;
              if (hs?.meatUntil !== iso(11)) problems.push(`the herd's meat withdrawal must still run to ${iso(11)} after buying the medicine (got ${hs?.meatUntil})`);
              for (const [who, tok] of [['stranger', stranger.token], ['unbooked vet', unbookedVet.token]]) {
                const r = await http('GET', `${apiBase}/enterprises/${ent}/treatments`, null, tok);
                if (r.status !== 403 || !plain(r)) problems.push(`${who} reading the farm's treatments must be refused in words (HTTP ${r.status})`);
              }
            }
            // the cow still dispenses as before
            if (cowRxId) {
              const cd = await http('POST', `${apiBase}/dispensing`, { prescription_id: cowRxId, pharmacy_id: phA, dispensing_method: 'walk_in_pickup', line_items: [] }, pharmacist.token);
              const ch = (await http('GET', `${apiBase}/pharmacies/${phA}/dispensing-history`, null, pharmacist.token)).json;
              const chRow = (Array.isArray(ch) ? ch : []).find(x => x.id === cd.json?.id);
              if (cd.status !== 201 || !chRow || chRow.animal_name !== 'Verify Hd Queue Cow' || chRow.is_group !== false) problems.push(`the cow's dispensing must still read as an animal: HTTP ${cd.status} ${JSON.stringify(chRow && { n: chRow.animal_name, g: chRow.is_group })}`);
            }
          }
        }

        // ── 2. Coded refusals ──
        const cowA = await newCow('Verify Hd Refusal Cow');
        const dog = (await http('POST', `${apiBase}/animals`, { name: 'Verify Hd Dog', species: 'Dog', gender: 'male' }, stranger.token)).json?.data?.id;
        if (!cowA || !dog) problems.push('could not add the cow and the other farm\'s pet for the refusal checks');
        else {
          book(bookedVet.id, 'animal_id', cowA);
          coded('a cow medicine with no label days', await rx({ animalId: cowA, medications: [line({ name: 'Verify Hd Label', withdrawalMilkDays: undefined, withdrawalMeatDays: undefined })] }), 400, 'RX_LABEL_DAYS_REQUIRED', { label: 'Verify Hd Label' });
          coded('a cow medicine with no treatment days', await rx({ animalId: cowA, medications: [line({ name: 'Verify Hd Days', treatmentDays: undefined })] }), 400, 'RX_TREATMENT_DAYS_REQUIRED', { label: 'Verify Hd Days' });
          coded('a prescription for an animal and a herd at once', await rx({ animalId: cowA, groupId: herd || uuid(), medications: [line()] }), 400, 'RX_ONE_SUBJECT');
          coded('a course that started 60 days ago', await rx({ animalId: cowA, courseStartOn: iso(-60), medications: [line()] }), 400, 'RX_START_RANGE');

          const own = (extra) => http('POST', `${apiBase}/enterprises/${ent}/treatments`, { animalId: cowA, medicineName: 'Verify Hd Own', treatmentDays: 1, withdrawalMilkDays: 0, withdrawalMeatDays: 0, ...extra }, farmer);
          coded('the farmer\'s treatment with no label days', await own({ withdrawalMilkDays: undefined, withdrawalMeatDays: undefined }), 400, 'WD_LABEL_DAYS_REQUIRED');
          coded('the farmer\'s treatment with an empty medicine name', await own({ medicineName: '   ' }), 400, 'WD_NAME_REQUIRED');
          coded('the farmer treatment with no treatment days', await own({ treatmentDays: undefined }), 400, 'WD_DAYS_REQUIRED');
          coded('the farmer treatment with label days left empty', await own({ withdrawalMilkDays: null, withdrawalMeatDays: '' }), 400, 'WD_LABEL_DAYS_REQUIRED');
          coded('the farmer\'s treatment for another farm\'s animal', await own({ animalId: dog }), 400, 'WD_SUBJECT_NOT_ON_FARM');
          coded('the farmer\'s treatment starting in the future', await own({ startedOn: iso(5) }), 400, 'WD_START_IN_FUTURE');
          if (Number(rows(`SELECT COUNT(*) AS n FROM ${S}.self_treatments WHERE medicine_name = 'Verify Hd Own'`)[0]?.n) !== 0) problems.push('a refused treatment still created a row');

          const tid = uuid();
          const saved = await own({ id: tid, startedOn: iso(-2) });
          if (saved.status !== 201) problems.push(`the farmer's own treatment for the course checks: HTTP ${saved.status} ${msgOf(saved).slice(0, 100)}`);
          else coded('a last dose before the treatment started', await http('PATCH', `${apiBase}/treatments/self/${tid}/course`, { lastDoseOn: iso(-10) }, farmer), 400, 'WD_LAST_DOSE_BEFORE_START');
          // a missing id gets the SAME refusal as someone else's record, so ids cannot be probed (see recordAccess.ts)
          coded('correcting a treatment that does not exist', await http('PATCH', `${apiBase}/treatments/self/${uuid()}/course`, { lastDoseOn: iso(0) }, farmer), 403, 'RECORD_ACCESS_DENIED');

          const courseRx = await rx({ animalId: cowA, medications: [line({ name: 'Verify Hd Course' })] });
          if (!courseRx.json?.data?.id) problems.push(`the prescription for the booked-vet check: HTTP ${courseRx.status} ${msgOf(courseRx).slice(0, 100)}`);
          else {
            const vetFix = await http('PATCH', `${apiBase}/treatments/prescriptions/${courseRx.json.data.id}/course`, { lastDoseOn: iso(0) }, bookedVet.token);
            coded('a booked vet correcting the farm course', vetFix, 403, 'WD_FARM_TEAM_ONLY');
            const wdAfter = (await http('GET', `${apiBase}/animals/${cowA}/withdrawal`, null, farmer)).json?.data;
            if (wdAfter?.milkUntil !== iso(4)) problems.push(`the refused vet changed the withdrawal (milk until ${wdAfter?.milkUntil}, expected ${iso(4)})`);
          }

          // the pharmacy's own refusals
          const farmerMatch = await http('PUT', `${apiBase}/pharmacies/${phA}/line-matches`, { lineName: 'Verify Hd Label', medId: uuid() }, farmer);
          coded('a farmer saving a pharmacy match', farmerMatch, 403, 'FORBIDDEN_ROLE');
          coded('a product with an unknown kind', await http('POST', `${apiBase}/networks/${net1}/medications`, { name: 'Verify Hd Bad Kind', product_kind: 'bad' }, pharmacist.token), 400, 'PH_KIND_INVALID');
          coded('a product with -1 withdrawal days', await http('POST', `${apiBase}/networks/${net1}/medications`, { name: 'Verify Hd Bad Days', withdrawal_meat_days: -1 }, pharmacist.token), 400, 'PH_DAYS_INVALID');
          coded('a match with no line name', await http('PUT', `${apiBase}/pharmacies/${phA}/line-matches`, { lineName: '', medId: uuid() }, pharmacist.token), 400, 'PH_LINE_REQUIRED');
          coded('a match with a product that is not an id', await http('PUT', `${apiBase}/pharmacies/${phA}/line-matches`, { lineName: 'Verify Hd Label', medId: 'x' }, pharmacist.token), 400, 'PH_PRODUCT_INVALID');
          const other = await http('POST', `${apiBase}/networks/${net2}/medications`, { name: 'Verify Hd Foreign Item' }, otherPharmacist.token);
          coded('a match with another network\'s product', await http('PUT', `${apiBase}/pharmacies/${phA}/line-matches`, { lineName: 'Verify Hd Label', medId: other.json?.id || uuid() }, pharmacist.token), 404, 'PH_PRODUCT_MISSING');
          if (Number(rows(`SELECT COUNT(*) AS n FROM ${S}.pharmacy_medications WHERE name LIKE 'Verify Hd Bad%'`)[0]?.n) !== 0) problems.push('a refused product was still saved');

          // the 409 "record anyway" answer keeps its params
          const milkRx = await rx({ animalId: cowA, medications: [line({ name: 'Verify Hd Milk Drug' })] });
          if (milkRx.status !== 201) problems.push(`the prescription for the confirm check: HTTP ${milkRx.status}`);
          const ask = await http('POST', `${apiBase}/farm-records`, { enterpriseId: ent, animalId: cowA, recordType: 'milk', session: 'am', quantity: 5 }, farmer);
          coded('milk from an animal under withdrawal', ask, 409, 'WITHDRAWAL_CONFIRM', { what: 'milk', action: 'milk_entry', group: false });
          const pr = ask.json?.error?.params;
          if (!pr || !pr.name || !/^\d{4}-\d{2}-\d{2}$/.test(pr.until || '')) problems.push(`the 409 answer must carry name and until in error.params: ${JSON.stringify(pr)}`);
        }
      }
      const sqlErrs = serverLog.slice(mark).split('\n')
        .filter(l => /syntax error|does not exist|violates|invalid input syntax|there is no unique|could not determine|DATABASE_ERROR|statusCode":5\d\d/i.test(l))
        .map(l => l.replace(/\x1b\[[0-9;]*m/g, '').slice(-240));
      if (problems.length || sqlErrs.length) fail('The herd-to-pharmacy journey or a coded refusal misbehaves.', [...problems, ...sqlErrs]);
      else ok('herd prescription reaches the pharmacy queue, review, dispensing, history and the farm\'s bought-on; every refusal carries its code and plain words');
    }

    // ── PHASE 6l: hospital-network follow-ups - walk-in invite acceptance, patient transfers, pharmacist review shown to the vet,
    //    seat limit + removed routes, my plan and plan removal (owner-approved network zone, 2026-11-25) ──
    if (serverHealthy && port) {
      step('PHASE 6l Hospital network: walk-in invite, patient transfer, pharmacist review, seat limit, my plan');
      const apiBase = `http://127.0.0.1:${port}/api/v1`;
      const mark = serverLog.length;
      const problems = [];
      let seq = (Math.floor(Date.now() / 1000) % 100000000) + 82000;
      const msgOf = (r) => r.json?.message || r.json?.error?.message || (typeof r.json?.error === 'string' ? r.json.error : '') || '';
      const codeOf = (r) => r.json?.error?.code || '';
      const plain = (r) => { const m = msgOf(r); return m.length >= 12 && !/status code|\bHTTP\b|\b[45]\d\d\b|\bat .+\(|undefined|\[object|Error:|violates|syntax/i.test(m); };
      const sql = (q) => psql('verifydb', `SET search_path TO ${SCHEMA}, public; ${q}`);
      const rows = (q) => psqlJson('verifydb', q);
      const S = SCHEMA;
      const uuid = () => require('crypto').randomUUID();
      const n = (q) => Number(rows(q)[0]?.n);
      const notes = [];
      const signUp = async (role, dbRole) => {
        const email = `verify.hn.${role}.${Date.now()}.${seq}@example.com`;
        const body = { firstName: 'Hn', lastName: 'Verify', email, phone: `9${String(seq++).padStart(9, '0')}`, password: 'Password1', confirmPassword: 'Password1', role, acceptTerms: true };
        if (role === 'veterinarian') body.licenseNumber = 'VERIFY-LIC-6L';
        await http('POST', `${apiBase}/auth/register`, body);
        if (dbRole || role === 'veterinarian') sql(`UPDATE users SET ${dbRole ? `role = '${dbRole}', ` : ''}account_status = 'active', is_active = true WHERE email = '${email}';`);
        const login = await http('POST', `${apiBase}/auth/login`, { email, password: 'Password1' });
        return { token: login.json?.data?.token, id: login.json?.data?.user?.id, email };
      };
      // one refusal: HTTP status, stable code, plain words, optional params
      const coded = (label, r, status, code, params) => {
        if (r.status !== status || codeOf(r) !== code) { problems.push(`${label}: expected HTTP ${status} with code ${code}, got HTTP ${r.status} with code '${codeOf(r)}' (${msgOf(r).slice(0, 110)})`); return; }
        if (!plain(r)) problems.push(`${label}: code ${code} came back without plain words: '${msgOf(r).slice(0, 110)}'`);
        for (const [k, v] of Object.entries(params || {})) if (r.json?.error?.params?.[k] !== v) problems.push(`${label}: error.params.${k} should be '${v}', got ${JSON.stringify(r.json?.error?.params)}`);
      };
      // a refusal in words with only the status asserted (older routes with no code)
      const refused = (label, r, statuses) => {
        if (!statuses.includes(r.status)) { problems.push(`${label}: expected HTTP ${statuses.join(' or ')}, got HTTP ${r.status} (${msgOf(r).slice(0, 110)})`); return; }
        if (!plain(r)) problems.push(`${label}: refused (HTTP ${r.status}) without plain words: '${msgOf(r).slice(0, 110)}'`);
        else if (msgOf(r).length < 25) notes.push(`${label}: wording is very short ('${msgOf(r)}')`);
      };
      const notifOf = (userId, type, extra = '') => rows(`SELECT id FROM ${S}.notifications WHERE user_id = '${userId}' AND (type = '${type}' OR metadata->>'type' = '${type}') ${extra}`);

      const admin = await signUp('pet_owner', 'admin');
      const corp = await signUp('pet_owner', 'corporate_admin');
      const corp2 = await signUp('pet_owner', 'corporate_admin');
      const director = await signUp('pet_owner', 'hospital_staff');
      const auditor = await signUp('pet_owner', 'hospital_staff');
      const pharmacist = await signUp('pet_owner', 'pharmacist');
      const ownerP = await signUp('pet_owner');
      const stranger = await signUp('pet_owner');
      const rxVet = await signUp('veterinarian');
      const otherVet = await signUp('veterinarian');
      const who = { admin, corp, corp2, director, auditor, pharmacist, ownerP, stranger, rxVet, otherVet };
      if (Object.values(who).some(u => !u.token || !u.id)) problems.push(`could not set up the accounts for the hospital-network journeys (missing: ${Object.entries(who).filter(([, u]) => !u.token || !u.id).map(([k]) => k).join(', ')})`);
      else {
        // fixtures: two networks, hospitals A and B (net1), D (net2), X (in no network); members; a plan and a subscription
        const net1 = uuid(); const net2 = uuid(); const hA = uuid(); const hB = uuid(); const hD = uuid(); const hX = uuid();
        const planUsed = uuid(); const planFree = uuid();
        const planUsedName = `Verify Hn Plan In Use ${Date.now()}`; const planFreeName = `Verify Hn Plan Unused ${Date.now()}`;
        sql(`INSERT INTO hospital_networks (id, name) VALUES ('${net1}', 'Verify Hn Network One'), ('${net2}', 'Verify Hn Network Two');
             INSERT INTO vet_hospitals (id, name, owner_id) VALUES ('${hA}', 'Verify Hn Hospital A', '${admin.id}'), ('${hB}', 'Verify Hn Hospital B', '${admin.id}'),
                 ('${hD}', 'Verify Hn Hospital D', '${admin.id}'), ('${hX}', 'Verify Hn Hospital X', '${admin.id}');
             INSERT INTO hospital_network_hospitals (network_id, hospital_id) VALUES ('${net1}', '${hA}'), ('${net1}', '${hB}'), ('${net2}', '${hD}');
             INSERT INTO hospital_network_members (network_id, user_id, network_role, hospital_id) VALUES
                 ('${net1}', '${corp.id}', 'corporate_admin', NULL), ('${net1}', '${director.id}', 'hospital_director', '${hA}'),
                 ('${net1}', '${auditor.id}', 'auditor', NULL), ('${net1}', '${pharmacist.id}', 'hospital_staff', '${hA}'),
                 ('${net1}', '${rxVet.id}', 'hospital_staff', '${hA}'), ('${net2}', '${corp2.id}', 'corporate_admin', NULL);
             INSERT INTO network_subscription_plans (id, name, max_seats, price_monthly, price_annually, is_published, is_active) VALUES
                 ('${planUsed}', '${planUsedName}', 20, 99.00, 990.00, true, true), ('${planFree}', '${planFreeName}', 10, 49.00, 490.00, true, true);
             INSERT INTO network_subscriptions (network_id, plan_id, seat_limit, status) VALUES ('${net1}', '${planUsed}', 50, 'active');`);
        const memberCount = () => n(`SELECT COUNT(*) AS n FROM ${S}.hospital_network_members WHERE network_id = '${net1}' AND is_active = true AND (valid_until IS NULL OR valid_until > NOW())`);

        // ── 1. Walk-in invite ──
        const ctxBefore = n(`SELECT COUNT(*) AS n FROM ${S}.animal_care_contexts`);
        const consentBefore = n(`SELECT COUNT(*) AS n FROM ${S}.patient_data_consent`);
        const invite = async (extra = {}, tok = corp.token) => http('POST', `${apiBase}/hospital-networks/${net1}/invite-walkin`,
          { patientName: 'Hn Verify', patientEmail: ownerP.email, animalName: 'Verify Hn Walkin Dog', animalSpecies: 'Dog', hospitalId: hA, ...extra }, tok);
        const inv = await invite();
        const tok1 = inv.json?.data?.inviteToken;
        if (inv.status !== 200 || !tok1) problems.push(`a network member creating a walk-in invitation: HTTP ${inv.status} ${msgOf(inv).slice(0, 120)}`);
        else {
          if (!String(inv.json.data.inviteUrl || '').endsWith(`/accept-walkin-invite?token=${tok1}`)) problems.push(`the invitation link must end in /accept-walkin-invite?token=<token>, got '${inv.json.data.inviteUrl}'`);
          refused('a network auditor (no walk-in registration right) creating an invitation', await invite({}, auditor.token), [403]);
          refused('a stranger creating an invitation for a network they are not in', await invite({}, stranger.token), [403, 404]);
          const mine = await http('GET', `${apiBase}/hospital-networks/walkin-invites/mine`, null, ownerP.token);
          const mi = (mine.json?.data?.items || []).find(i => i.token === tok1);
          if (mine.status !== 200 || !mi) problems.push(`the invited pet owner's own list must hold the invitation: HTTP ${mine.status} ${JSON.stringify(mine.json || {}).slice(0, 120)}`);
          else {
            if (mi.networkName !== 'Verify Hn Network One') problems.push(`the invitation must name the network, got '${mi.networkName}'`);
            if (mi.animalName !== 'Verify Hn Walkin Dog') problems.push(`the invitation must name the pet, got '${mi.animalName}'`);
            if (mi.inviterName !== 'Hn Verify') problems.push(`the invitation must name who invited, got '${mi.inviterName}'`);
          }
          const other = await http('GET', `${apiBase}/hospital-networks/walkin-invites/mine`, null, stranger.token);
          if (other.status !== 200 || (other.json?.data?.items || []).length !== 0) problems.push(`a different signed-in user must see no invitations, got HTTP ${other.status} ${JSON.stringify(other.json || {}).slice(0, 120)}`);
          const prev = await http('GET', `${apiBase}/hospital-networks/walkin-invites/by-token/${tok1}`, null, stranger.token);
          if (prev.status !== 200 || prev.json?.data?.networkName !== 'Verify Hn Network One') problems.push(`the invitation behind its link must open for any signed-in user: HTTP ${prev.status}`);
          coded('opening an invitation link with an unknown token', await http('GET', `${apiBase}/hospital-networks/walkin-invites/by-token/${'0'.repeat(40)}`, null, ownerP.token), 404, 'WI_NOT_FOUND');
          coded('accepting with an unknown token', await http('POST', `${apiBase}/hospital-networks/walkin-invites/accept`, { token: '1'.repeat(40) }, ownerP.token), 404, 'WI_NOT_FOUND');
          const acc = await http('POST', `${apiBase}/hospital-networks/walkin-invites/accept`, { token: tok1 }, ownerP.token);
          if (acc.status !== 200) problems.push(`accepting a walk-in invitation: HTTP ${acc.status} ${msgOf(acc).slice(0, 120)}`);
          const row = rows(`SELECT status, accepted_by FROM ${S}.hospital_patient_invites WHERE invite_token = '${tok1}'`)[0] || {};
          if (row.status !== 'accepted' || row.accepted_by !== ownerP.id) problems.push(`after accepting, the invitation row must be accepted by the pet owner, got ${JSON.stringify(row)}`);
          if (n(`SELECT COUNT(*) AS n FROM ${S}.animal_care_contexts`) !== ctxBefore) problems.push('accepting a walk-in invitation created an enrolment (animal_care_contexts row); acceptance must share nothing');
          if (n(`SELECT COUNT(*) AS n FROM ${S}.patient_data_consent`) !== consentBefore) problems.push('accepting a walk-in invitation created a consent record; consent must be asked separately');
          if (notifOf(corp.id, 'walkin_invite_accepted').length < 1) problems.push('the inviter got no notification of type walkin_invite_accepted (checked the type column and metadata.type)');
          else if (rows(`SELECT type FROM ${S}.notifications WHERE user_id = '${corp.id}' AND metadata->>'type' = 'walkin_invite_accepted' LIMIT 1`)[0]?.type !== 'walkin_invite_accepted') notes.push("walkin_invite_accepted is stored in notifications.metadata.type; the notifications.type column holds 'system'");
          coded('accepting the same invitation again', await http('POST', `${apiBase}/hospital-networks/walkin-invites/accept`, { token: tok1 }, ownerP.token), 409, 'WI_USED');
          coded('opening an already accepted invitation', await http('GET', `${apiBase}/hospital-networks/walkin-invites/by-token/${tok1}`, null, ownerP.token), 409, 'WI_USED');
          const mineAfter = await http('GET', `${apiBase}/hospital-networks/walkin-invites/mine`, null, ownerP.token);
          if ((mineAfter.json?.data?.items || []).some(i => i.token === tok1)) problems.push('an accepted invitation still shows in the invited person\'s waiting list');
        }
        // expired
        const invE = await invite({ animalName: 'Verify Hn Expired Dog' });
        const tokE = invE.json?.data?.inviteToken;
        if (!tokE) problems.push(`creating the invitation to expire: HTTP ${invE.status}`);
        else {
          sql(`UPDATE hospital_patient_invites SET expires_at = NOW() - INTERVAL '1 hour' WHERE invite_token = '${tokE}';`);
          coded('opening an expired invitation', await http('GET', `${apiBase}/hospital-networks/walkin-invites/by-token/${tokE}`, null, ownerP.token), 410, 'WI_EXPIRED');
          coded('accepting an expired invitation', await http('POST', `${apiBase}/hospital-networks/walkin-invites/accept`, { token: tokE }, ownerP.token), 410, 'WI_EXPIRED');
          if (rows(`SELECT status FROM ${S}.hospital_patient_invites WHERE invite_token = '${tokE}'`)[0]?.status !== 'pending') problems.push('a refused expired acceptance changed the invitation status');
          if (((await http('GET', `${apiBase}/hospital-networks/walkin-invites/mine`, null, ownerP.token)).json?.data?.items || []).some(i => i.token === tokE)) problems.push('an expired invitation still shows in the waiting list');
        }
        // two taps at once: exactly one winner
        const invP = await invite({ animalName: 'Verify Hn Parallel Dog' });
        const tokP = invP.json?.data?.inviteToken;
        if (!tokP) problems.push(`creating the invitation for the parallel accept: HTTP ${invP.status}`);
        else {
          const both = await Promise.all([ownerP.token, stranger.token].map(t => http('POST', `${apiBase}/hospital-networks/walkin-invites/accept`, { token: tokP }, t)));
          const wins = both.filter(r => r.status === 200).length;
          if (wins !== 1) problems.push(`two parallel accepts of one invitation must give exactly one success, got statuses ${both.map(r => r.status).join(' and ')}`);
          const loser = both.find(r => r.status !== 200);
          if (loser && (loser.status !== 409 || codeOf(loser) !== 'WI_USED')) problems.push(`the losing parallel accept must be 409 WI_USED, got HTTP ${loser.status} '${codeOf(loser)}'`);
        }

        // ── 2. Patient transfer ──
        const dogA = (await http('POST', `${apiBase}/animals`, { name: 'Verify Hn Patient A', species: 'Dog', gender: 'male' }, ownerP.token)).json?.data?.id;
        const dogN2 = (await http('POST', `${apiBase}/animals`, { name: 'Verify Hn Other Net Dog', species: 'Dog', gender: 'male' }, ownerP.token)).json?.data?.id;
        const dogNone = (await http('POST', `${apiBase}/animals`, { name: 'Verify Hn Unenrolled Dog', species: 'Dog', gender: 'male' }, ownerP.token)).json?.data?.id;
        if (!dogA || !dogN2 || !dogNone) problems.push('could not add the three animals for the transfer journey');
        else {
          const ctx = (animal, net, hosp) => sql(`INSERT INTO animal_care_contexts (animal_id, network_id, hospital_id, is_active, enrollment_status, visibility) VALUES ('${animal}', '${net}', '${hosp}', true, 'active', 'network_only');`);
          ctx(dogA, net1, hA); ctx(dogN2, net2, hD);
          const post = (b, tok = director.token) => http('POST', `${apiBase}/hospital-networks/${net1}/patient-transfers`, { fromHospitalId: hA, toHospitalId: hB, animalId: dogA, reason: 'Verify Hn needs surgery at B', ...b }, tok);
          const refCount = () => n(`SELECT COUNT(*) AS n FROM ${S}.network_referrals WHERE network_id = '${net1}' AND referral_type = 'transfer'`);
          const r0 = refCount();
          coded('a network auditor (no transfer right) starting a transfer', await post({}, auditor.token), 403, 'HN_TRANSFER_FORBIDDEN');
          refused('a stranger starting a transfer in a network they are not in', await post({}, stranger.token), [403, 404]);
          coded('a transfer to the same hospital', await post({ toHospitalId: hA }), 400, 'HN_SAME_HOSPITAL');
          coded('a transfer to a hospital outside the network', await post({ toHospitalId: hX }), 400, 'HN_HOSPITAL_NOT_IN_NETWORK');
          coded('a transfer of an animal enrolled only in another network', await post({ animalId: dogN2 }), 400, 'HN_ANIMAL_NOT_PATIENT');
          coded('a transfer of an animal with no enrolment', await post({ animalId: dogNone }), 400, 'HN_ANIMAL_NOT_PATIENT');
          coded('a transfer from a hospital the patient is not at', await post({ fromHospitalId: hB, toHospitalId: hA }), 400, 'HN_NOT_AT_HOSPITAL');
          coded('a transfer with no reason', await post({ reason: '' }), 400, 'HN_TRANSFER_FIELDS');
          if (refCount() !== r0) problems.push('a refused transfer still created a network_referrals row');
          const listBad = await http('GET', `${apiBase}/hospital-networks/${net1}/patient-transfers`, null, director.token);
          const txt = JSON.stringify(listBad.json || {});
          if (txt.includes('Verify Hn Other Net Dog') || txt.includes('Verify Hn Unenrolled Dog')) problems.push('the transfer list showed the name of an animal that is not a patient of this network');
          refused('a non-member reading the transfer list', await http('GET', `${apiBase}/hospital-networks/${net1}/patient-transfers`, null, stranger.token), [403, 404]);

          const ok1 = await post({});
          const tid = ok1.json?.data?.id;
          if (ok1.status !== 200 || !tid) problems.push(`a member with the transfer right starting a transfer: HTTP ${ok1.status} ${msgOf(ok1).slice(0, 120)}`);
          else {
            const tr = rows(`SELECT referral_type, status, animal_id, from_hospital_id, to_hospital_id, network_id FROM ${S}.network_referrals WHERE id = '${tid}'`)[0] || {};
            if (tr.referral_type !== 'transfer' || tr.status !== 'pending' || tr.animal_id !== dogA || tr.from_hospital_id !== hA || tr.to_hospital_id !== hB || tr.network_id !== net1) problems.push(`the transfer row is wrong: ${JSON.stringify(tr)}`);
            for (const [who2, tok] of [['director', director.token], ['network admin', corp.token], ['auditor (member, read only)', auditor.token], ['platform admin', admin.token]]) {
              const l = await http('GET', `${apiBase}/hospital-networks/${net1}/patient-transfers`, null, tok);
              const t = (l.json?.data || []).find(x => x.id === tid);
              if (l.status !== 200 || !t || t.animalName !== 'Verify Hn Patient A' || t.fromHospitalName !== 'Verify Hn Hospital A' || t.toHospitalName !== 'Verify Hn Hospital B') problems.push(`${who2}: the transfer list must name the patient and both hospitals: HTTP ${l.status} ${JSON.stringify(t && { a: t.animalName, f: t.fromHospitalName, t: t.toHospitalName })}`);
            }
            coded('a second open transfer for the same patient', await post({}), 409, 'HN_TRANSFER_OPEN');
            coded('a member of another network completing the transfer', await http('POST', `${apiBase}/hospital-networks/${net1}/patient-transfers/${tid}/complete`, null, corp2.token), 403, 'HN_TRANSFER_FORBIDDEN');
            coded('a network auditor completing the transfer', await http('POST', `${apiBase}/hospital-networks/${net1}/patient-transfers/${tid}/complete`, null, auditor.token), 403, 'HN_TRANSFER_FORBIDDEN');
            const still = rows(`SELECT r.status, c.hospital_id FROM ${S}.network_referrals r JOIN ${S}.animal_care_contexts c ON c.animal_id = r.animal_id AND c.network_id = r.network_id WHERE r.id = '${tid}'`)[0] || {};
            if (still.status !== 'pending' || still.hospital_id !== hA) problems.push(`a refused completion changed things: ${JSON.stringify(still)}`);
            coded('completing a transfer that does not exist', await http('POST', `${apiBase}/hospital-networks/${net1}/patient-transfers/${uuid()}/complete`, null, director.token), 404, 'HN_TRANSFER_NOT_FOUND');
            const done = await http('POST', `${apiBase}/hospital-networks/${net1}/patient-transfers/${tid}/complete`, null, director.token);
            if (done.status !== 200) problems.push(`the right member completing the transfer: HTTP ${done.status} ${msgOf(done).slice(0, 120)}`);
            const after = rows(`SELECT r.status, c.hospital_id FROM ${S}.network_referrals r JOIN ${S}.animal_care_contexts c ON c.animal_id = r.animal_id AND c.network_id = r.network_id WHERE r.id = '${tid}'`)[0] || {};
            if (after.status !== 'completed' || after.hospital_id !== hB) problems.push(`after completing, the transfer must be completed and the care context at hospital B, got ${JSON.stringify(after)}`);
            const ownerNote = notifOf(ownerP.id, 'patient_transferred', `AND metadata->>'transferId' = '${tid}'`);
            if (ownerNote.length !== 1) problems.push(`the animal's owner must get exactly one patient_transferred notification, got ${ownerNote.length}`);
            if (notifOf(stranger.id, 'patient_transferred').length) problems.push('a person who does not own the animal was told about the transfer');
            coded('completing the same transfer again', await http('POST', `${apiBase}/hospital-networks/${net1}/patient-transfers/${tid}/complete`, null, director.token), 409, 'HN_TRANSFER_CLOSED');
            if (ownerNote.length && notifOf(ownerP.id, 'patient_transferred').length !== 1) problems.push('completing a second time sent the owner another notification');
          }
        }

        // ── 3. Pharmacist review shown to the prescribing vet ──
        if (dogA) {
          sql(`INSERT INTO bookings (pet_owner_id, veterinarian_id, animal_id, scheduled_date, time_slot_start, time_slot_end, status) VALUES ('${ownerP.id}', '${rxVet.id}', '${dogA}', (now() AT TIME ZONE $tz$Asia/Kolkata$tz$)::date, '08:05', '23:59', 'confirmed');`);
          const rx = await http('POST', `${apiBase}/prescriptions`, { petOwnerId: ownerP.id, animalId: dogA, networkId: net1, diagnosis: 'Verify', instructions: '',
            medications: [{ name: 'Verify Hn Drug', dosage: '5 ml', frequency: 'Once daily', treatmentDays: 2, withdrawalMilkDays: 0, withdrawalMeatDays: 0 }] }, rxVet.token);
          const rid = rx.json?.data?.id;
          if (!rid) problems.push(`the vet's network prescription for the review journey: HTTP ${rx.status} ${msgOf(rx).slice(0, 140)}`);
          else {
            const rej = await http('POST', `${apiBase}/prescriptions/${rid}/review`, { review_status: 'rejected', rejection_reason: 'Verify Hn dose too high for this dog' }, pharmacist.token);
            const clar = await http('POST', `${apiBase}/prescriptions/${rid}/review`, { review_status: 'needs_clarification', suggested_modifications: 'Verify Hn halve the dose' }, pharmacist.token);
            if (rej.status !== 200 || clar.status !== 200) problems.push(`the pharmacist's two reviews: HTTP ${rej.status} and ${clar.status}`);
            for (const [who2, tok] of [['prescribing vet', rxVet.token], ['pet owner', ownerP.token], ['platform admin', admin.token]]) {
              const r = await http('GET', `${apiBase}/prescriptions/${rid}/reviews`, null, tok);
              const list = Array.isArray(r.json) ? r.json : [];
              const a = list.find(x => x.review_status === 'rejected'); const b = list.find(x => x.review_status === 'needs_clarification');
              if (r.status !== 200 || list.length !== 2 || !a || !b) problems.push(`${who2} reading the pharmacist's reviews: HTTP ${r.status}, ${list.length} found, expected the rejection and the clarification`);
              else {
                if (a.rejection_reason !== 'Verify Hn dose too high for this dog') problems.push(`${who2}: the rejection reason is '${a.rejection_reason}'`);
                if (b.suggested_modifications !== 'Verify Hn halve the dose') problems.push(`${who2}: the requested change is '${b.suggested_modifications}'`);
                if (a.pharmacist_name !== 'Hn Verify' || b.pharmacist_name !== 'Hn Verify') problems.push(`${who2}: pharmacist_name must be the pharmacist's name, got '${a.pharmacist_name}'`);
              }
            }
            refused('a vet unrelated to the prescription reading its reviews', await http('GET', `${apiBase}/prescriptions/${rid}/reviews`, null, otherVet.token), [403]);
            refused('a stranger reading the prescription reviews', await http('GET', `${apiBase}/prescriptions/${rid}/reviews`, null, stranger.token), [403]);
            if (notifOf(rxVet.id, 'prescription').length < 2) problems.push('the prescribing vet was not notified of both the rejection and the clarification request');
          }
        }

        // ── 4. Staff invite seat limit, suspension, removed routes ──
        const si = (email, tok = corp.token) => http('POST', `${apiBase}/hospital-networks/${net1}/staff-invites`, { inviteeEmail: email, inviteeName: 'Verify Hn Nurse', staffPosition: 'nurse', hospitalId: hA }, tok);
        sql(`UPDATE network_subscriptions SET seat_limit = ${memberCount() + 5}, status = 'active' WHERE network_id = '${net1}';`);
        const roomEmail = `verify.hn.room.${Date.now()}@example.com`;
        const room = await si(roomEmail);
        if (![200, 201].includes(room.status)) problems.push(`inviting staff with seats to spare: HTTP ${room.status} ${msgOf(room).slice(0, 120)}`);
        else if (n(`SELECT COUNT(*) AS n FROM ${S}.hospital_staff_invites WHERE network_id = '${net1}' AND invitee_email = '${roomEmail}'`) !== 1) problems.push('the staff invite with room did not create exactly one invite row');
        sql(`UPDATE network_subscriptions SET seat_limit = ${memberCount()} WHERE network_id = '${net1}';`);
        const used = memberCount();
        const invBefore = n(`SELECT COUNT(*) AS n FROM ${S}.hospital_staff_invites WHERE network_id = '${net1}'`);
        coded('inviting staff when the seat limit is reached (network admin)', await si(`verify.hn.full.${Date.now()}@example.com`), 403, 'HN_SEAT_LIMIT', { used, limit: used });
        coded('inviting staff when the seat limit is reached (director)', await si(`verify.hn.full2.${Date.now()}@example.com`, director.token), 403, 'HN_SEAT_LIMIT');
        sql(`UPDATE network_subscriptions SET status = 'suspended', seat_limit = 500 WHERE network_id = '${net1}';`);
        coded('inviting staff into a suspended network', await si(`verify.hn.susp.${Date.now()}@example.com`), 403, 'HN_NETWORK_SUSPENDED');
        if (n(`SELECT COUNT(*) AS n FROM ${S}.hospital_staff_invites WHERE network_id = '${net1}'`) !== invBefore) problems.push('a refused staff invite (seat limit / suspended) still created an invite row');
        sql(`UPDATE network_subscriptions SET status = 'active' WHERE network_id = '${net1}';`);
        const gone1 = await http('POST', `${apiBase}/hospital-networks/${net1}/invite-staff`, { invitee_email: `verify.hn.old.${Date.now()}@example.com`, staff_position: 'nurse' }, corp.token);
        const gone2 = await http('GET', `${apiBase}/hospital-networks/${net1}/patients`, null, corp.token);
        for (const [label, r] of [['the removed invite-staff route', gone1], ['the removed list-patients route', gone2]]) {
          if (r.status !== 404) problems.push(`${label} must answer 404, got HTTP ${r.status} ${msgOf(r).slice(0, 100)}`);
          else notes.push(`${label} answers 404 with '${msgOf(r).slice(0, 60)}'`);
        }

        // ── 5. Plans ──
        const priorVis = rows(`SELECT value FROM ${S}.system_settings WHERE key = 'pricing.visibility.corp_dashboard'`)[0]?.value;
        const setVis = (v) => sql(`INSERT INTO system_settings (key, value) VALUES ('pricing.visibility.corp_dashboard', '${v}') ON CONFLICT (key) DO UPDATE SET value = '${v}';`);
        setVis('false');
        const mp = await http('GET', `${apiBase}/my-network-subscription`, null, corp.token);
        const d = mp.json?.data || {};
        if (mp.status !== 200 || d.planName !== planUsedName) problems.push(`the corporate admin's plan must name the plan '${planUsedName}': HTTP ${mp.status} ${JSON.stringify(d).slice(0, 140)}`);
        if (Number(d.seatsUsed) !== memberCount()) problems.push(`seatsUsed must equal the real member count ${memberCount()}, got ${d.seatsUsed}`);
        if (Number(d.seat_limit) !== 500) problems.push(`seat_limit must be the subscription's seat limit (500), got ${d.seat_limit}`);
        if (d.priceMonthly !== undefined || d.priceAnnually !== undefined) problems.push(`the price must be hidden while pricing.visibility.corp_dashboard is false, got ${d.priceMonthly}/${d.priceAnnually}`);
        setVis('true');
        const mp2 = (await http('GET', `${apiBase}/my-network-subscription`, null, corp.token)).json?.data || {};
        if (Number(mp2.priceMonthly) !== 99) problems.push(`the price must show when pricing.visibility.corp_dashboard is true, got ${mp2.priceMonthly}`);
        if (priorVis === undefined) sql(`DELETE FROM system_settings WHERE key = 'pricing.visibility.corp_dashboard';`); else setVis(priorVis);
        const mpOther = (await http('GET', `${apiBase}/my-network-subscription`, null, corp2.token)).json?.data || {};
        if (mpOther.planName === planUsedName) problems.push("another network's corporate admin was shown this network's plan");
        refused('a pet owner reading my-network-subscription', await http('GET', `${apiBase}/my-network-subscription`, null, stranger.token), [403]);

        // The plan list is the published, active plans (the unused GET /network-subscription-plans route was deleted 2026-11-26: no screen read it, admin screens list plans through pricing settings).
        const listFor = async (_tok) => rows(`SELECT name FROM ${S}.network_subscription_plans WHERE is_published = true AND is_active = true`).map(r => r.name);
        if (!(await listFor(corp.token)).includes(planFreeName)) problems.push('the unused published plan must list for a corporate admin before it is removed');
        refused('a corporate admin removing a plan', await http('DELETE', `${apiBase}/admin/network-subscription-plans/${planFree}`, null, corp.token), [403]);
        coded('removing a plan that a network uses', await http('DELETE', `${apiBase}/admin/network-subscription-plans/${planUsed}`, null, admin.token), 409, 'HN_PLAN_IN_USE');
        if (rows(`SELECT is_active FROM ${S}.network_subscription_plans WHERE id = '${planUsed}'`)[0]?.is_active !== true) problems.push('a plan in use was deactivated by a refused removal');
        const delOk = await http('DELETE', `${apiBase}/admin/network-subscription-plans/${planFree}`, null, admin.token);
        if (delOk.status !== 200) problems.push(`removing an unused plan: HTTP ${delOk.status} ${msgOf(delOk).slice(0, 100)}`);
        const names = await listFor(corp.token);
        if (names.includes(planFreeName)) problems.push('a removed plan still lists for a corporate admin');
        if (!names.includes(planUsedName)) problems.push('the plan in use disappeared from the corporate admin\'s plan list');

        // ── Attach an existing hospital (orphan workstream W11): only one you own, never one in another network ──
        const hOwn = uuid();
        sql(`INSERT INTO vet_hospitals (id, name, owner_id) VALUES ('${hOwn}', 'Verify Hn Hospital Own', '${corp.id}');`);
        const attach = (id, tok = corp.token) => http('POST', `${apiBase}/hospital-networks/${net1}/hospitals/${id}`, {}, tok);
        coded('attaching a hospital owned by someone else', await attach(hX), 403, 'HN_HOSPITAL_NOT_ATTACHABLE');
        coded('attaching a hospital that is already in another network', await attach(hD), 403, 'HN_HOSPITAL_NOT_ATTACHABLE');
        coded('attaching a hospital id that does not exist (same answer as someone else)', await attach(uuid()), 403, 'HN_HOSPITAL_NOT_ATTACHABLE');
        const att = await attach(hOwn);
        if (att.status !== 201) problems.push(`attaching the corporate admin's own hospital: HTTP ${att.status} ${msgOf(att).slice(0, 100)}`);
        else if (rows(`SELECT branch_network_id FROM ${S}.vet_hospitals WHERE id = '${hOwn}'`)[0]?.branch_network_id !== net1) problems.push('the attached hospital is not part of the network afterwards');

        // ── Public network profile: approved networks only, public-safe fields only ──
        sql(`UPDATE hospital_networks SET is_approved = true, is_active = true WHERE id = '${net1}'; UPDATE hospital_networks SET is_approved = false WHERE id = '${net2}';`);
        const pub = await http('GET', `${apiBase}/hospital-networks/${net1}/public`, null);
        const pd = pub.json?.data || {};
        if (pub.status !== 200 || pd.name !== 'Verify Hn Network One') problems.push(`the public network page should open without signing in: HTTP ${pub.status}`);
        if (['members', 'patients', 'subscription', 'seatLimit', 'ownerId', 'contactPhone'].some(k => k in pd)) problems.push(`the public network page leaks a private field: ${Object.keys(pd).join(', ')}`);
        const pub2 = await http('GET', `${apiBase}/hospital-networks/${net2}/public`, null);
        if (pub2.status !== 404) problems.push(`an unapproved network must not have a public page (HTTP ${pub2.status})`);
      }
      const sqlErrs = serverLog.slice(mark).split('\n')
        .filter(l => /syntax error|does not exist|violates|invalid input syntax|there is no unique|could not determine|DATABASE_ERROR|statusCode":5\d\d/i.test(l))
        .map(l => l.replace(/\x1b\[[0-9;]*m/g, '').slice(-240));
      if (notes.length) log(`   PHASE 6l notes: ${notes.join(' | ')}`);
      if (problems.length || sqlErrs.length) fail('A hospital-network follow-up journey (walk-in invite, transfer, pharmacist review, seat limit, plans) misbehaves.', [...problems, ...sqlErrs]);
      else ok('walk-in invite accept/refuse paths, patient transfer start/complete/refusals, pharmacist review for the vet, seat limit, removed routes and plans all behave');
    }

    // ── PHASE 6m: animal nutrition end to end (QA 2026-11-25) - one weight, no adult ration without an age, home-only pet diet,
    //    breeder caution, metabolic-illness vet gate, safe-food gaps, whole-module access (H15), connections to feed / stock /
    //    withdrawal / notifications / sale, and the milk-yield source ──
    if (serverHealthy && port) {
      step('PHASE 6m Nutrition end to end: one weight, age gate, home diet, breeder caution, metabolic gate, safe foods, access, connections');
      const apiBase = `http://127.0.0.1:${port}/api/v1`;
      const mark = serverLog.length;
      const problems = [];
      const notes = [];
      const S = SCHEMA;
      const sql = (q) => psql('verifydb', `SET search_path TO ${S}, public; ${q}`);
      const rows = (q) => psqlJson('verifydb', q);
      const uuid = () => require('crypto').randomUUID();
      const iso = (d) => bizDay(d);
      const msgOf = (r) => r.json?.message || r.json?.error?.message || (typeof r.json?.error === 'string' ? r.json.error : '') || '';
      const codeOf = (r) => r.json?.error?.code || '';
      const plain = (r) => { const m = msgOf(r); return m.length >= 12 && !/status code|\bHTTP\b|\b[45]\d\d\b|\bat .+\(|undefined|\[object|Error:|violates|syntax/i.test(m); };
      let seq = (Math.floor(Date.now() / 1000) % 100000000) + 92000;
      let slotN = 0;
      try {
        sql(`INSERT INTO system_settings (key, value, description) VALUES ('nutrition.enabled', 'true', 'runtime-verify 6m') ON CONFLICT (key) DO UPDATE SET value = 'true';
             INSERT INTO system_settings (key, value, description) VALUES ('farm.records.enabled', 'true', 'runtime-verify 6m') ON CONFLICT (key) DO UPDATE SET value = 'true';
             INSERT INTO system_settings (key, value, description) VALUES ('nutrition.ai_assist.enabled', 'false', 'off in runtime-verify: no outside AI calls') ON CONFLICT (key) DO UPDATE SET value = 'false';`);
      } catch { problems.push('could not switch nutrition / farm records on (and the AI explanation off) in the verification database'); }
      const signUp = async (role, dbRole) => {
        const email = `verify.m6.${role}.${Date.now()}.${seq}@example.com`;
        const body = { firstName: 'Nm', lastName: 'Verify', email, phone: `9${String(seq++).padStart(9, '0')}`, password: 'Password1', confirmPassword: 'Password1', role, acceptTerms: true };
        if (role === 'veterinarian') body.licenseNumber = 'VERIFY-LIC-6M';
        await http('POST', `${apiBase}/auth/register`, body);
        if (dbRole || role === 'veterinarian') sql(`UPDATE users SET ${dbRole ? `role = '${dbRole}', ` : ''}account_status = 'active', is_active = true WHERE email = '${email}';`);
        const login = await http('POST', `${apiBase}/auth/login`, { email, password: 'Password1' });
        return { token: login.json?.data?.token, id: login.json?.data?.user?.id, email };
      };
      // The server caches each module switch for 60 s: wait until it reports both on.
      {
        const probe = (await http('POST', `${apiBase}/auth/login`, { email: 'tom.wilson@example.com', password: 'Demo@123' })).json?.data?.token;
        const until = Date.now() + 90000;
        let on = false;
        while (probe && Date.now() < until) {
          const a = await http('GET', `${apiBase}/farm-records/enabled`, null, probe);
          const b = await http('GET', `${apiBase}/nutrition/enabled`, null, probe);
          if (a.json?.data?.enabled === true && b.json?.data?.enabled === true) { on = true; break; }
          await sleep(3000);
        }
        if (!on) problems.push('the server still reports farm records / nutrition off 90 s after they were switched on');
      }
      const admin = await signUp('pet_owner', 'admin');
      const ownerP = await signUp('pet_owner');
      const stranger = await signUp('pet_owner');
      const vetB = await signUp('veterinarian');   // booked
      const vetU = await signUp('veterinarian');   // never booked
      const worker = await signUp('pet_owner');
      const viewer = await signUp('pet_owner');
      const mgr = await signUp('pet_owner');
      const hs = await signUp('pet_owner', 'hospital_staff');
      const pharm = await signUp('pet_owner', 'pharmacist');
      const tomLogin = await http('POST', `${apiBase}/auth/login`, { email: 'tom.wilson@example.com', password: 'Demo@123' });
      const tom = { token: tomLogin.json?.data?.token, id: tomLogin.json?.data?.user?.id };
      let ent = null; let herd = null;
      try {
        ent = rows(`SELECT e.id FROM ${S}.enterprises e JOIN ${S}.users u ON u.id = e.owner_id WHERE u.email = 'tom.wilson@example.com' ORDER BY e.created_at LIMIT 1`)[0]?.id;
        herd = rows(`SELECT id FROM ${S}.animal_groups WHERE enterprise_id = '${ent}' AND species = 'Cattle' LIMIT 1`)[0]?.id;
      } catch { /* reported below */ }
      const people = { admin, ownerP, stranger, vetB, vetU, worker, viewer, mgr, hs, pharm };
      const missing = Object.entries(people).filter(([, u]) => !u.token || !u.id).map(([k]) => k);
      if (missing.length || !tom.token || !ent || !herd) problems.push(`could not set up the accounts / seeded farm for the nutrition journeys (missing: ${missing.join(', ')}${!tom.token ? ', tom' : ''}${!ent ? ', farm' : ''}${!herd ? ', herd' : ''})`);
      else {
        // Handed to the browser spec (frontend/e2e/nutrition-devices.spec.ts) through NUTRI_FIXTURES in PHASE 7.
        const fx = (globalThis.__nutriFixtures = { accounts: {
          farmer: { email: 'tom.wilson@example.com', password: 'Demo@123' }, pet_owner: { email: ownerP.email, password: 'Password1' },
          veterinarian: { email: vetB.email, password: 'Password1' }, admin: { email: admin.email, password: 'Password1' } } });
        // fixtures: farm team, hospital network the animals were NOT given to
        const net = uuid(); const hosp = uuid();
        sql(`INSERT INTO enterprise_members (enterprise_id, user_id, role) VALUES ('${ent}', '${worker.id}', 'worker'), ('${ent}', '${viewer.id}', 'viewer'), ('${ent}', '${mgr.id}', 'manager') ON CONFLICT DO NOTHING;
             INSERT INTO hospital_networks (id, name) VALUES ('${net}', 'Verify 6m Network');
             INSERT INTO vet_hospitals (id, name, owner_id) VALUES ('${hosp}', 'Verify 6m Hospital', '${admin.id}');
             INSERT INTO hospital_network_hospitals (network_id, hospital_id) VALUES ('${net}', '${hosp}');
             INSERT INTO hospital_network_members (network_id, user_id, network_role, hospital_id) VALUES ('${net}', '${hs.id}', 'hospital_staff', '${hosp}'), ('${net}', '${pharm.id}', 'hospital_staff', '${hosp}');`);
        const book = (vetId, ownerId, col, id, withEnt) => {
          const m = 8 * 60 + 5 * slotN++;
          const t = String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
          sql(`INSERT INTO bookings (pet_owner_id, veterinarian_id, ${col}, ${withEnt ? 'enterprise_id, ' : ''}scheduled_date, time_slot_start, time_slot_end, status) VALUES ('${ownerId}', '${vetId}', '${id}', ${withEnt ? `'${ent}', ` : ''}(now() AT TIME ZONE $tz$Asia/Kolkata$tz$)::date, '${t}', '23:59', 'confirmed');`);
        };
        const mk = async (tok, body, kg) => {
          const a = await http('POST', `${apiBase}/animals`, body, tok);
          const id = a.json?.data?.id;
          if (!id) problems.push(`could not create ${body.name}: HTTP ${a.status} ${msgOf(a).slice(0, 120)}`);
          else if (kg) await http('POST', `${apiBase}/nutrition/animals/${id}/measurements`, { weight: kg, unit: 'kg' }, tok);
          return id;
        };
        const foodMap = async (q, tok) => Object.fromEntries(((await http('GET', `${apiBase}/nutrition/foods?${q}`, null, tok)).json?.data?.items || []).map(f => [f.code || f.label, f.id]));
        const COW_FEEDS = ['feed_green_maize', 'feed_wheat_straw', 'feed_cattle_feed', 'feed_groundnut_cake', 'feed_mineral_mixture'];
        const COW_PRICE = [2, 6, 25, 45, 80];
        const cowBody = (fm, milk = 10) => ({ milkLitresPerDay: milk, feeds: COW_FEEDS.map((c, i) => ({ ingredientId: fm[c], pricePerKg: COW_PRICE[i] })) });
        const refusal = (label, r) => {
          if (![403, 404].includes(r.status)) problems.push(`${label}: expected a refusal (403/404), got HTTP ${r.status} ${msgOf(r).slice(0, 80)}`);
          else if (!plain(r)) problems.push(`${label}: refused (HTTP ${r.status}) without plain words: '${msgOf(r).slice(0, 110)}'`);
        };
        const notifs = (userId, type, extra = '') => rows(`SELECT id, metadata->>'planId' AS plan_id, metadata->>'dedupeKey' AS dk FROM ${S}.notifications WHERE user_id = '${userId}' AND metadata->>'type' = '${type}' ${extra}`);

        // ═══ 1. ONE WEIGHT ═══
        {
          const dog = await mk(ownerP.token, { name: 'Verify M1 Dog', species: 'Dog', gender: 'male', weight: 12, dateOfBirth: iso(-1800) });
          if (dog) {
            book(vetB.id, ownerP.id, 'animal_id', dog, false);
            const whRows = () => rows(`SELECT weight, source, recorded_at FROM ${S}.weight_history WHERE animal_id = '${dog}' AND weight IS NOT NULL ORDER BY recorded_at, created_at`);
            const aw = () => rows(`SELECT weight, current_weight, last_weighed_at FROM ${S}.animals WHERE id = '${dog}'`)[0] || {};
            const w0 = whRows(); const a0 = aw();
            if (w0.length !== 1 || Number(w0[0]?.weight) !== 12) problems.push(`[1 one weight] creating an animal with weight 12 should leave exactly ONE weight_history row of 12, found ${w0.length} (${w0.map(w => w.weight)})`);
            if (Number(a0.weight) !== 12 || Number(a0.current_weight) !== 12) problems.push(`[1 one weight] after create animals.weight=${a0.weight} current_weight=${a0.current_weight}, both must be 12`);
            await sleep(1100);
            const p1 = await http('PUT', `${apiBase}/animals/${dog}`, { weight: 14 }, ownerP.token);
            const w1 = whRows(); const a1 = aw();
            if (p1.status !== 200) problems.push(`[1 one weight] PUT /animals/:id {weight:14}: HTTP ${p1.status} ${msgOf(p1).slice(0, 100)} (the brief said PATCH; the route is PUT, there is no PATCH /animals/:id)`);
            if (w1.length !== 2 || Number(w1[w1.length - 1]?.weight) !== 14 || w1[w1.length - 1]?.source !== 'medical_record') problems.push(`[1 one weight] a typed weight of 14 must add ONE history row (source medical_record); rows ${w1.length}, newest ${w1[w1.length - 1]?.weight}/${w1[w1.length - 1]?.source}`);
            if (Number(a1.weight) !== 14 || Number(a1.current_weight) !== 14) problems.push(`[1 one weight] after PUT weight=${a1.weight} current_weight=${a1.current_weight}, both must be 14`);
            if (!(new Date(a1.last_weighed_at) > new Date(a0.last_weighed_at))) problems.push(`[1 one weight] last_weighed_at did not move forward (${a0.last_weighed_at} -> ${a1.last_weighed_at})`);
            await http('PUT', `${apiBase}/animals/${dog}`, { weight: 14 }, ownerP.token);
            if (whRows().length !== 2) problems.push(`[1 one weight] saving the SAME weight again stacked a row (${whRows().length} rows, want 2)`);
            const back = await http('POST', `${apiBase}/nutrition/animals/${dog}/measurements`, { weight: 9, unit: 'kg', recordedAt: `${iso(-3)}T10:00:00Z` }, ownerP.token);
            if (back.status !== 201) problems.push(`[1 one weight] a back-dated weighing: HTTP ${back.status} ${msgOf(back).slice(0, 100)}`);
            const a2 = aw();
            if (Number(a2.weight) !== 14 || Number(a2.current_weight) !== 14) problems.push(`[1 one weight] a lower BACK-DATED weighing overwrote the newer current weight (weight=${a2.weight}, current_weight=${a2.current_weight}, want 14). (POST /weight-history takes no date, so the back-dated entry was sent through POST /nutrition/animals/:id/measurements)`);
            const ov = await http('GET', `${apiBase}/nutrition/animals/${dog}`, null, ownerP.token);
            if (ov.json?.data?.facts?.weightKg !== 14) problems.push(`[1 one weight] the nutrition overview shows weight ${ov.json?.data?.facts?.weightKg}, the animal has 14`);
            for (const [who, tok] of [['owner', ownerP.token], ['booked vet', vetB.token]]) {
              const wh = await http('GET', `${apiBase}/weight-history/animal/${dog}`, null, tok);
              const list = (wh.json?.data || []).filter(w => w.weight !== null);
              const latest = [...list].sort((x, y) => new Date(y.recordedAt) - new Date(x.recordedAt))[0];
              if (wh.status !== 200 || Number(latest?.weight) !== 14) problems.push(`[1 one weight] the weight chart read by the ${who} ends at ${latest?.weight} (HTTP ${wh.status}), the animal has 14`);
            }
            const ovV = await http('GET', `${apiBase}/nutrition/animals/${dog}`, null, vetB.token);
            if (ovV.json?.data?.facts?.weightKg !== 14) problems.push(`[1 one weight] the booked vet's nutrition view shows weight ${ovV.json?.data?.facts?.weightKg}, want 14`);
            const before = whRows().length;
            for (const bad of [-5, 'abc']) {
              const r = await http('PUT', `${apiBase}/animals/${dog}`, { weight: bad }, ownerP.token);
              if (r.status !== 400 || !plain(r)) problems.push(`[1 one weight] PUT weight ${JSON.stringify(bad)} should be 400 in words, got HTTP ${r.status} '${msgOf(r).slice(0, 90)}'`);
            }
            const neg = await http('POST', `${apiBase}/weight-history`, { animalId: dog, weight: -5, unit: 'kg' }, ownerP.token);
            if (neg.status !== 400 || !plain(neg)) problems.push(`[1 one weight] POST /weight-history -5 should be 400 in words, got HTTP ${neg.status} '${msgOf(neg).slice(0, 90)}'`);
            if (whRows().length !== before || Number(aw().weight) !== 14) problems.push('[1 one weight] a refused weight still wrote a row or changed the animal');
            const strangerPut = await http('PUT', `${apiBase}/animals/${dog}`, { weight: 99 }, stranger.token);
            refusal('[1 one weight] a stranger editing the weight of another owner\'s animal', strangerPut);
          }
        }

        // ═══ 2. NO ADULT RATION WITHOUT AGE ═══
        {
          const cow = await mk(ownerP.token, { name: 'Verify M2 Cow', species: 'Cattle', gender: 'female' }, 400);
          const horse = await mk(ownerP.token, { name: 'Verify M2 Horse', species: 'Horse', gender: 'male' }, 450);
          const calf = await mk(ownerP.token, { name: 'Verify M2 Calf', species: 'Cattle', gender: 'female', dateOfBirth: iso(-30) }, 45);
          if (cow && horse && calf) {
            const cf = await foodMap(`animalId=${cow}`, ownerP.token);
            const hf = await foodMap(`animalId=${horse}`, ownerP.token);
            const need = (f, list) => list.filter(c => !f[c]);
            const horseBody = { work: 'moderate', feeds: [['feed_grass_hay', 8], ['feed_lucerne_hay', 18], ['feed_oats', 30], ['feed_mineral_mixture', 80]].map(([c, p]) => ({ ingredientId: hf[c], pricePerKg: p })) };
            if (need(cf, COW_FEEDS).length || need(hf, ['feed_grass_hay', 'feed_lucerne_hay', 'feed_oats', 'feed_mineral_mixture']).length) problems.push('[2 age] the seeded cattle / horse feeds are missing');
            else {
              for (const [what, id, body] of [['cow', cow, cowBody(cf)], ['horse', horse, horseBody]]) {
                const pv = await http('POST', `${apiBase}/nutrition/animals/${id}/ration/preview`, body, ownerP.token);
                coded2(`[2 age] ${what} with no date of birth - preview`, pv);
                const sv = await http('POST', `${apiBase}/nutrition/animals/${id}/ration`, body, ownerP.token);
                coded2(`[2 age] ${what} with no date of birth - save`, sv);
                const planRows = Number(rows(`SELECT COUNT(*) AS n FROM ${S}.nutrition_plans WHERE animal_id = '${id}'`)[0]?.n);
                if (planRows !== 0) problems.push(`[2 age] a ${what} with no date of birth still got ${planRows} plan row(s) saved`);
                await http('PUT', `${apiBase}/animals/${id}`, { dateOfBirth: iso(-365 * 6) }, ownerP.token);
                const ok2 = await http('POST', `${apiBase}/nutrition/animals/${id}/ration`, body, ownerP.token);
                if (ok2.status !== 201 || ok2.json?.data?.status !== 'active') problems.push(`[2 age] after adding a date of birth the ${what} ration should save as active, got HTTP ${ok2.status} ${msgOf(ok2).slice(0, 100)}`);
              }
              const calfFoods = await foodMap(`animalId=${calf}`, ownerP.token);
              const cr = await http('POST', `${apiBase}/nutrition/animals/${calf}/ration/preview`, { feeds: [{ ingredientId: calfFoods.feed_green_maize, pricePerKg: 2 }] }, ownerP.token);
              if (cr.status !== 400 || codeOf(cr) !== 'NEEDS_VET' || !cr.json?.error?.params?.reason || !plain(cr)) problems.push(`[2 age] a 30-day-old calf should still be sent to a vet (NEEDS_VET), got HTTP ${cr.status} code '${codeOf(cr)}' '${msgOf(cr).slice(0, 80)}'`);
              const gf = await foodMap(`groupId=${herd}`, tom.token);
              const gp = await http('POST', `${apiBase}/nutrition/groups/${herd}/ration/preview`, { milkLitresPerDay: 8, avgWeightKg: 400, feeds: COW_FEEDS.map((c, i) => ({ ingredientId: gf[c], pricePerKg: COW_PRICE[i] })) }, tom.token);
              if (gp.status !== 200 || gp.json?.data?.result?.status !== 'ok') problems.push(`[2 age] a herd of mixed ages (members have no date of birth) must still compute: HTTP ${gp.status} ${codeOf(gp)} ${msgOf(gp).slice(0, 100)}`);
            }
          }
        }
        function coded2(label, r) {
          if (r.status !== 400 || codeOf(r) !== 'NUT_AGE_REQUIRED') problems.push(`${label}: expected HTTP 400 code NUT_AGE_REQUIRED, got HTTP ${r.status} code '${codeOf(r)}' '${msgOf(r).slice(0, 90)}'`);
          else if (!plain(r)) problems.push(`${label}: NUT_AGE_REQUIRED came back without plain words: '${msgOf(r).slice(0, 110)}'`);
        }

        // ═══ 3. HOME-ONLY PET PLAN ═══
        {
          const petFacts = { isNeutered: true, activityLevel: 'moderate', housing: 'indoor' };
          const dogA = await mk(ownerP.token, { name: 'Verify M3 Adult Dog', species: 'Dog', gender: 'male', dateOfBirth: iso(-1800) }, 20);
          const puppy = await mk(ownerP.token, { name: 'Verify M3 Puppy', species: 'Dog', gender: 'male', dateOfBirth: iso(-120) }, 5);
          const kitten = await mk(ownerP.token, { name: 'Verify M3 Kitten', species: 'Cat', gender: 'female', dateOfBirth: iso(-100) }, 2);
          const catA = await mk(ownerP.token, { name: 'Verify M3 Adult Cat', species: 'Cat', gender: 'female', dateOfBirth: iso(-1500) }, 4);
          for (const id of [dogA, puppy, kitten, catA]) if (id) await http('PATCH', `${apiBase}/nutrition/animals/${id}/facts`, petFacts, ownerP.token);
          if (dogA && puppy && kitten && catA) {
            const mkFood = async (animalId, label, kind, kcal) => (await http('POST', `${apiBase}/nutrition/foods`, { animalId, label, kcalPer100g: kcal, kind }, ownerP.token)).json?.data?.id;
            const dFoods = await foodMap(`animalId=${dogA}`, ownerP.token);
            const rice = dFoods.home_rice_cooked;
            const kibble = await mkFood(dogA, 'Verify kibble complete', 'commercial_food', 360);
            const treatId = await mkFood(dogA, 'Verify biscuit treat', 'treat', 400);
            if (!rice || !kibble || !treatId) problems.push(`[3 home diet] could not set up a home food (${!!rice}), a commercial food (${!!kibble}) and a treat (${!!treatId})`);
            else {
              const homeOnly = { goal: 'maintain', mealsPerDay: 2, foods: [{ ingredientId: rice, sharePct: 100 }] };
              const pre = await http('POST', `${apiBase}/nutrition/animals/${dogA}/plan/preview`, homeOnly, ownerP.token);
              if (pre.status !== 200) problems.push(`[3 home diet] preview of a home-only plan: HTTP ${pre.status} ${msgOf(pre).slice(0, 100)}`);
              else if (pre.json?.data?.incompleteDiet !== true) problems.push(`[3 home diet] the PREVIEW of a home-only plan does not carry incompleteDiet (got ${JSON.stringify(pre.json?.data?.incompleteDiet)}). The plan sheet reads preview.incompleteDiet to show its warning (PlanBuilderSheet.tsx:195), but the preview route (nutrition.routes.ts) returns only energy/portions/unsafe/mealsPerDay`);
              const saved = await http('POST', `${apiBase}/nutrition/animals/${dogA}/plan`, homeOnly, ownerP.token);
              if (saved.status !== 201 || saved.json?.data?.incompleteDiet !== true) problems.push(`[3 home diet] the SAVED home-only plan should carry incompleteDiet true: HTTP ${saved.status} incompleteDiet=${saved.json?.data?.incompleteDiet}`);
              const ov = await http('GET', `${apiBase}/nutrition/animals/${dogA}`, null, ownerP.token);
              if (ov.json?.data?.plan?.incompleteDiet !== true) problems.push(`[3 home diet] overview plan.incompleteDiet should be true, got ${ov.json?.data?.plan?.incompleteDiet}`);
              for (const [what, foods] of [['custom-typed food', [{ label: 'Verify home mix', kcalPer100g: 150, sharePct: 100 }]], ['treat only', [{ ingredientId: treatId, sharePct: 100 }]]]) {
                const r = await http('POST', `${apiBase}/nutrition/animals/${dogA}/plan`, { goal: 'maintain', mealsPerDay: 2, foods }, ownerP.token);
                if (r.status !== 201 || r.json?.data?.incompleteDiet !== true) problems.push(`[3 home diet] a ${what} plan should be incompleteDiet true: HTTP ${r.status} ${r.json?.data?.incompleteDiet} ${msgOf(r).slice(0, 80)}`);
              }
              const full = await http('POST', `${apiBase}/nutrition/animals/${dogA}/plan`, { goal: 'maintain', mealsPerDay: 2, foods: [{ ingredientId: kibble, sharePct: 70 }, { ingredientId: rice, sharePct: 30 }] }, ownerP.token);
              if (full.status !== 201 || full.json?.data?.incompleteDiet !== false) problems.push(`[3 home diet] with one commercial food added incompleteDiet should be false: HTTP ${full.status} ${full.json?.data?.incompleteDiet}`);
              const ov2 = await http('GET', `${apiBase}/nutrition/animals/${dogA}`, null, ownerP.token);
              if (ov2.json?.data?.plan?.incompleteDiet !== false) problems.push(`[3 home diet] overview plan.incompleteDiet should now be false, got ${ov2.json?.data?.plan?.incompleteDiet}`);

              for (const [what, id] of [['puppy', puppy], ['kitten', kitten]]) {
                const food = await mkFood(id, `Verify home ${what} food`, 'home_food', 130);
                const home = { goal: 'maintain', mealsPerDay: 3, foods: [{ ingredientId: food, sharePct: 100 }] };
                for (const route of ['plan', 'plan/preview']) {
                  const r = await http('POST', `${apiBase}/nutrition/animals/${id}/${route}`, home, ownerP.token);
                  if (r.status !== 400 || codeOf(r) !== 'NUT_HOME_DIET_YOUNG' || !plain(r)) problems.push(`[3 home diet] a home-only ${route} for a ${what} under 12 months should be 400 NUT_HOME_DIET_YOUNG in words, got HTTP ${r.status} code '${codeOf(r)}' '${msgOf(r).slice(0, 80)}'`);
                }
                const n = Number(rows(`SELECT COUNT(*) AS n FROM ${S}.nutrition_plans WHERE animal_id = '${id}'`)[0]?.n);
                if (n !== 0) problems.push(`[3 home diet] the refused ${what} plan still left ${n} plan row(s)`);
              }
              const kfood = await mkFood(puppy, 'Verify puppy complete food', 'commercial_food', 380);
              const pOk = await http('POST', `${apiBase}/nutrition/animals/${puppy}/plan`, { goal: 'maintain', mealsPerDay: 3, foods: [{ ingredientId: kfood, sharePct: 100 }] }, ownerP.token);
              if (pOk.status !== 201) problems.push(`[3 home diet] a puppy on a complete food must be allowed: HTTP ${pOk.status} ${msgOf(pOk).slice(0, 100)}`);
              const catFood = await mkFood(catA, 'Verify home cat food', 'home_food', 140);
              const cOk = await http('POST', `${apiBase}/nutrition/animals/${catA}/plan`, { goal: 'maintain', mealsPerDay: 2, foods: [{ ingredientId: catFood, sharePct: 100 }] }, ownerP.token);
              if (cOk.status !== 201 || cOk.json?.data?.incompleteDiet !== true) problems.push(`[3 home diet] an adult cat on a home-only plan is allowed with the warning: HTTP ${cOk.status} incompleteDiet=${cOk.json?.data?.incompleteDiet} ${msgOf(cOk).slice(0, 80)}`);
            }
          }
        }

        // ═══ 4. BAND CAUTION ═══
        {
          const cols = rows(`SELECT column_name FROM information_schema.columns WHERE table_schema = '${S}' AND table_name = 'nutrition_feeding_curves' AND column_name = 'caution_key'`);
          if (!cols.length) problems.push('[4 caution] nutrition_feeding_curves.caution_key is missing (migration 069)');
          else {
            const flagged = rows(`SELECT curve_key, feed_type FROM ${S}.nutrition_feeding_curves WHERE caution_key = 'breeders_need_vet'`);
            if (flagged.length !== 1 || flagged[0].curve_key !== 'pig_general' || flagged[0].feed_type !== 'adult / sow') problems.push(`[4 caution] only the pig adult/sow band should carry breeders_need_vet, found ${JSON.stringify(flagged)}`);
          }
          const group = (name, species, type, startedDaysAgo, placementAge) => {
            const g = uuid();
            sql(`INSERT INTO animal_groups (id, enterprise_id, name, species, group_type, current_count) VALUES ('${g}', '${ent}', '${name}', '${species}', ${type ? `'${type}'` : 'NULL'}, 10);
                 INSERT INTO group_cycles (group_id, cycle_number, species, placed_count, current_count, started_at, status${placementAge ? ', age_at_placement_days' : ''}) VALUES ('${g}', 1, '${species}', 10, 10, (now() AT TIME ZONE $tz$Asia/Kolkata$tz$)::date - ${startedDaysAgo}, 'active'${placementAge ? `, ${placementAge}` : ''});`);
            return g;
          };
          try {
            const old = group('Verify M4 Old Pigs', 'Pig', null, 300, 0);
            fx.pigGroupId = old; fx.pigGroupName = 'Verify M4 Old Pigs';
            const placed = group('Verify M4 Placed Pigs', 'Pig', null, 100, 150);
            const young = group('Verify M4 Young Pigs', 'Pig', null, 50, 0);
            const hens = group('Verify M4 Hens', 'Chicken', 'layers', 300, 0);
            for (const [what, id, want] of [['a pig group over 221 days', old, 'breeders_need_vet'], ['a pig group placed at 150 days, 100 days ago', placed, 'breeders_need_vet'], ['a young pig group', young, null], ['a poultry group', hens, null]]) {
              const r = await http('GET', `${apiBase}/nutrition/groups/${id}/feeding`, null, tom.token);
              const got = r.json?.data?.today?.cautionKey;
              if (r.status !== 200 || r.json?.data?.status !== 'ok') problems.push(`[4 caution] feeding card for ${what}: HTTP ${r.status}, status ${r.json?.data?.status}`);
              else if ((got ?? null) !== want) problems.push(`[4 caution] ${what}: today.cautionKey should be ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
            }
          } catch (e) { problems.push(`[4 caution] could not create the pig / poultry groups: ${String(e.message).slice(0, 150)}`); }
        }

        // ═══ 5. METABOLIC GATE ═══
        {
          const plant = async (label, animalOwner, extraSetup) => {
            const id = await mk(animalOwner.token, { name: label, species: 'Cattle', gender: 'female', dateOfBirth: iso(-365 * 5) }, 400);
            if (extraSetup) await extraSetup(id);
            return id;
          };
          const cowK = await plant('Verify M5 Ketosis Cow', ownerP, async (id) => book(vetB.id, ownerP.id, 'animal_id', id, false));
          if (cowK) {
            const fm = await foodMap(`animalId=${cowK}`, ownerP.token);
            const first = await http('POST', `${apiBase}/nutrition/animals/${cowK}/ration`, cowBody(fm, 10), ownerP.token);
            if (first.status !== 201 || first.json?.data?.status !== 'active') problems.push(`[5 metabolic] a cow without a condition should get an ACTIVE ration at once: HTTP ${first.status} ${first.json?.data?.status}`);
            sql(`INSERT INTO medical_records (user_id, animal_id, record_type, title, content, status) VALUES ('${ownerP.id}', '${cowK}', 'diagnosis', 'Ketosis', 'subclinical', 'active');`);
            const second = await http('POST', `${apiBase}/nutrition/animals/${cowK}/ration`, cowBody(fm, 12), ownerP.token);
            const draftId = second.json?.data?.id;
            if (second.status !== 201 || second.json?.data?.status !== 'draft' || !(second.json?.data?.conditions || []).includes('metabolic')) problems.push(`[5 metabolic] a ration for a cow with ketosis on record must wait as a draft (conditions metabolic): HTTP ${second.status} status ${second.json?.data?.status} conditions ${JSON.stringify(second.json?.data?.conditions)}`);
            const ov = await http('GET', `${apiBase}/nutrition/animals/${cowK}`, null, ownerP.token);
            if (ov.json?.data?.plan?.id !== first.json?.data?.id) problems.push('[5 metabolic] the ration in use changed before a vet looked at the draft');
            if (!draftId || ov.json?.data?.pendingPlan?.id !== draftId) problems.push('[5 metabolic] the waiting ration is not shown as pending on the animal');
            const vNotes = draftId ? notifs(vetB.id, 'nutrition_plan_review', `AND metadata->>'planId' = '${draftId}'`) : [];
            if (vNotes.length !== 1) problems.push(`[5 metabolic] the connected vet should be told ONCE about the waiting ration, got ${vNotes.length} notification(s)`);
            for (const [who, u] of [['unbooked vet', vetU], ['stranger', stranger]]) {
              if (notifs(u.id, 'nutrition_plan_review').length) problems.push(`[5 metabolic] the ${who} was notified about another person's waiting ration`);
            }
            const ownerNotes = notifs(ownerP.id, 'nutrition_plan_waiting', `AND metadata->>'planId' = '${draftId}'`).length;
            if (ownerNotes !== 1) problems.push(`[5 metabolic] the owner should be told ONCE that the new ration is waiting for a vet, got ${ownerNotes}`);
            if (notifs(stranger.id, 'nutrition_plan_waiting').length || notifs(vetU.id, 'nutrition_plan_waiting').length) problems.push('[5 metabolic] a stranger or unbooked vet was told about another person waiting ration');
            const ownerActivate = await http('POST', `${apiBase}/nutrition/plans/${draftId}/review`, { note: 'x' }, ownerP.token);
            refusal('[5 metabolic] the owner activating the waiting ration', ownerActivate);
            const strangerActivate = await http('POST', `${apiBase}/nutrition/plans/${draftId}/review`, { note: 'x' }, vetU.token);
            refusal('[5 metabolic] an unbooked vet activating the waiting ration', strangerActivate);
            const rev = await http('POST', `${apiBase}/nutrition/plans/${draftId}/review`, { note: 'Checked: ketosis managed' }, vetB.token);
            if (rev.status >= 300) problems.push(`[5 metabolic] the booked vet activating the draft: HTTP ${rev.status} ${msgOf(rev).slice(0, 100)}`);
            const ov2 = await http('GET', `${apiBase}/nutrition/animals/${cowK}`, null, ownerP.token);
            if (ov2.json?.data?.plan?.id !== draftId || ov2.json?.data?.plan?.validation !== 'vet_reviewed' || ov2.json?.data?.pendingPlan) problems.push(`[5 metabolic] after the vet's review the draft must be the plan in use and reviewed, nothing pending (plan ${ov2.json?.data?.plan?.id === draftId}, validation ${ov2.json?.data?.plan?.validation}, pending ${!!ov2.json?.data?.pendingPlan})`);
          }
          fx.ownerCowId = cowK;
          // a ration left waiting for a vet (the vet's pending card in the browser spec)
          const cowP = await plant('Verify UI Pending Cow', ownerP, async (id) => book(vetB.id, ownerP.id, 'animal_id', id, false));
          if (cowP) {
            const fmP = await foodMap(`animalId=${cowP}`, ownerP.token);
            await http('POST', `${apiBase}/nutrition/animals/${cowP}/ration`, cowBody(fmP, 10), ownerP.token);
            sql(`INSERT INTO medical_records (user_id, animal_id, record_type, title, content, status) VALUES ('${ownerP.id}', '${cowP}', 'diagnosis', 'Ketosis', 'ui fixture', 'active');`);
            const waitingP = await http('POST', `${apiBase}/nutrition/animals/${cowP}/ration`, cowBody(fmP, 12), ownerP.token);
            if (waitingP.json?.data?.status === 'draft') fx.pendingCowId = cowP;
          }
          // an abnormal BHB lab result gates the same way
          const cowL = await plant('Verify M5 Lab Cow', ownerP);
          if (cowL) {
            const fm = await foodMap(`animalId=${cowL}`, ownerP.token);
            const first = await http('POST', `${apiBase}/nutrition/animals/${cowL}/ration`, cowBody(fm, 10), ownerP.token);
            sql(`INSERT INTO lab_results (animal_id, test_name, test_date, result_value, normal_range, unit, is_abnormal, status) VALUES ('${cowL}', 'BHB (beta-hydroxybutyrate)', (now() AT TIME ZONE $tz$Asia/Kolkata$tz$)::date, '3.4', '< 1.2', 'mmol/L', true, 'completed');`);
            const second = await http('POST', `${apiBase}/nutrition/animals/${cowL}/ration`, cowBody(fm, 12), ownerP.token);
            if (first.status !== 201 || second.json?.data?.status !== 'draft' || !(second.json?.data?.conditions || []).includes('metabolic')) problems.push(`[5 metabolic] an abnormal BHB lab result should send the new ration to a vet (draft, metabolic), got status ${second.json?.data?.status} conditions ${JSON.stringify(second.json?.data?.conditions)} (HTTP ${second.status} ${msgOf(second).slice(0, 80)})`);
          }
          // a farm cow: the team member who saves it, and who is told
          const cowF = await plant('Verify M5 Farm Cow', tom, async (id) => { await http('PUT', `${apiBase}/animals/${id}`, { enterpriseId: ent }, tom.token); book(vetB.id, tom.id, 'animal_id', id, true); });
          if (cowF) {
            const fm = await foodMap(`animalId=${cowF}`, tom.token);
            await http('POST', `${apiBase}/nutrition/animals/${cowF}/ration`, cowBody(fm, 10), tom.token);
            sql(`INSERT INTO medical_records (user_id, animal_id, record_type, title, content, status) VALUES ('${tom.id}', '${cowF}', 'diagnosis', 'Milk fever', 'hypocalcaemia', 'active');`);
            const byWorker = await http('POST', `${apiBase}/nutrition/animals/${cowF}/ration`, cowBody(fm, 12), worker.token);
            if (byWorker.status !== 201 || byWorker.json?.data?.status !== 'draft') problems.push(`[5 metabolic] a farm worker saving a ration for a cow with milk fever must create a draft: HTTP ${byWorker.status} ${byWorker.json?.data?.status} ${msgOf(byWorker).slice(0, 90)}`);
            const byViewer = await http('POST', `${apiBase}/nutrition/animals/${cowF}/ration`, cowBody(fm, 12), viewer.token);
            refusal('[5 metabolic] a farm viewer saving a ration', byViewer);
            const draft = byWorker.json?.data?.id;
            const tomN = notifs(tom.id, 'nutrition_plan_review', `AND metadata->>'planId' = '${draft}'`).length;
            const mgrN = notifs(mgr.id, 'nutrition_plan_review', `AND metadata->>'planId' = '${draft}'`).length;
            const vetN = notifs(vetB.id, 'nutrition_plan_review', `AND metadata->>'planId' = '${draft}'`).length;
            if (vetN !== 1) problems.push(`[5 metabolic] the connected vet of a farm cow's waiting ration should be told once, got ${vetN}`);
            const tomW = notifs(tom.id, 'nutrition_plan_waiting', `AND metadata->>'planId' = '${draft}'`).length;
            const mgrW = notifs(mgr.id, 'nutrition_plan_waiting', `AND metadata->>'planId' = '${draft}'`).length;
            if (tomW !== 1 || mgrW !== 1) problems.push(`[5 metabolic] a farm cow's waiting ration should tell the farm owner once and the manager once, got owner ${tomW}x, manager ${mgrW}x`);
          }
        }

        // ═══ 6. SAFE-FOOD GAPS ═══
        {
          const species = [['Pig', 'Pig', ['urea_nonruminant']], ['Horse', 'Horse', ['oleander', 'lawn_clippings']], ['Chicken', 'Chicken', ['chocolate_bird']], ['Dog', 'Dog', ['dough_raw', 'mushrooms_wild']]];
          const made = {};
          for (const [label, sp, codes] of species) {
            const id = await mk(ownerP.token, { name: `Verify M6 ${label}`, species: sp, gender: 'male', dateOfBirth: iso(-900) }, sp === 'Horse' ? 450 : sp === 'Pig' ? 90 : sp === 'Chicken' ? 2 : 20);
            made[sp] = id;
            if (!id) continue;
            const ov = await http('GET', `${apiBase}/nutrition/animals/${id}`, null, ownerP.token);
            const list = ov.json?.data?.unsafeFoods || [];
            for (const c of codes) {
              const row = list.find(u => u.code === c);
              if (!row) problems.push(`[6 safe foods] the ${sp} safe-food list is missing '${c}' (has ${list.map(u => u.code).join(', ')})`);
              else if (row.status !== 'owner_approved') problems.push(`[6 safe foods] '${c}' for ${sp} should be 'owner_approved' (owner decision 2026-11-25: seed data goes live, vet sign-off comes later from Admin), got '${row.status}'`);
            }
          }
          const dbRows = rows(`SELECT code, species_code, status FROM ${S}.nutrition_unsafe_foods WHERE code IN ('urea_nonruminant','oleander','lawn_clippings','chocolate_bird','dough_raw','mushrooms_wild','onion_bird','cottonseed_cake','mustard_cake')`);
          const notUnvalidated = dbRows.filter(r => r.status !== 'owner_approved');
          if (notUnvalidated.length) problems.push(`[6 safe foods] migration-070 rows that are not 'owner_approved': ${notUnvalidated.map(r => `${r.code}/${r.species_code}=${r.status}`).join(', ')}`);
          // Migration 071: sows and boars have their own curve (NRC figures), and no seed row is left 'unvalidated'.
          const curves = rows(`SELECT curve_key, group_types::text AS gt, grams_per_head_day, status, caution_key FROM ${S}.nutrition_feeding_curves WHERE curve_key IN ('pig_sow','pig_boar')`);
          const sowC = curves.find(r => r.curve_key === 'pig_sow'), boarC = curves.find(r => r.curve_key === 'pig_boar');
          if (!sowC || Number(sowC.grams_per_head_day) !== 2300 || sowC.caution_key !== 'sow_nursing_more') problems.push('[6 breeding pigs] the sow curve is missing or wrong: ' + JSON.stringify(sowC));
          if (!boarC || Number(boarC.grams_per_head_day) !== 2700) problems.push('[6 breeding pigs] the boar curve is missing or wrong: ' + JSON.stringify(boarC));
          const stillUnvalidated = rows(`SELECT count(*) AS n FROM ${S}.nutrition_unsafe_foods WHERE status = 'unvalidated'`)[0];
          if (Number(stillUnvalidated.n) !== 0) problems.push(`[6 seed status] ${stillUnvalidated.n} unsafe-food rows are still 'unvalidated'`);
          // Farm species (pig, chicken, horse) cannot take a pet plan (no calculator) or a nutrition-route meal (feed is recorded in Daily records):
          // the danger match is therefore checked on the data - the term a farmer would type must be in the row's match_terms.
          for (const [code, sp, term] of [['urea_nonruminant', 'Pig', 'urea'], ['chocolate_bird', 'Chicken', 'chocolate'], ['oleander', 'Horse', 'oleander'], ['lawn_clippings', 'Horse', 'lawn clippings']]) {
            const r = rows(`SELECT array_to_string(match_terms, ',') AS terms, severity FROM ${S}.nutrition_unsafe_foods WHERE code = '${code}' AND species_code = '${sp}'`)[0];
            if (!r || !String(r.terms ?? '').toLowerCase().includes(term)) problems.push(`[6 safe foods] '${code}' for ${sp} has no match term '${term}' (${JSON.stringify(r)})`);
          }
          notes.push('NOT TESTABLE over HTTP: urea for a pig, chocolate for a chicken, oleander for a horse - an individual pig/chicken/horse has no pet plan (400 calculator not available) and no nutrition-route meal log (400 NUT_FEED_FOR_FARM_ANIMALS_IS); ration builders take library feeds only. Only the dog dangers are exercised end to end.');
          if (made.Dog) {
            for (const food of ['raw dough', 'wild mushrooms']) {
              const f = await http('POST', `${apiBase}/nutrition/animals/${made.Dog}/feeding`, { label: food, kind: 'treat', amountG: 20 }, ownerP.token);
              if (f.status !== 201 || !(f.json?.data?.warnings || []).some(w => w.severity === 'danger')) problems.push(`[6 safe foods] '${food}' logged for a dog was not flagged as a danger (HTTP ${f.status})`);
            }
          }
        }

        // ═══ 7. WHOLE-MODULE ACCESS (H15) ═══
        {
          const dogAcc = await mk(ownerP.token, { name: 'Verify M7 Dog', species: 'Dog', gender: 'male', dateOfBirth: iso(-1800) }, 20);
          const cowAcc = await mk(tom.token, { name: 'Verify M7 Farm Cow', species: 'Cattle', gender: 'female', dateOfBirth: iso(-365 * 5), enterpriseId: ent }, 400);
          if (dogAcc && cowAcc) {
            book(vetB.id, ownerP.id, 'animal_id', dogAcc, false);
            book(vetB.id, tom.id, 'animal_id', cowAcc, true);
            await http('PATCH', `${apiBase}/nutrition/animals/${dogAcc}/facts`, { isNeutered: true, activityLevel: 'moderate', housing: 'indoor' }, ownerP.token);
            const dPlan = { goal: 'maintain', mealsPerDay: 2, foods: [{ label: 'Verify access kibble', kcalPer100g: 350, sharePct: 100 }] };
            fx.dogId = dogAcc; fx.cowId = cowAcc;
            const dp = await http('POST', `${apiBase}/nutrition/animals/${dogAcc}/plan`, dPlan, ownerP.token);
            const dogPlanId = dp.json?.data?.id;
            await http('POST', `${apiBase}/nutrition/animals/${dogAcc}/measurements`, { weight: 30, unit: 'kg', bodyConditionScore: 9, bcsScale: 9 }, ownerP.token);
            const dogFlag = (await http('GET', `${apiBase}/nutrition/animals/${dogAcc}`, null, ownerP.token)).json?.data?.flags?.[0]?.id;
            const meal1 = (await http('POST', `${apiBase}/nutrition/animals/${dogAcc}/feeding`, { label: 'kibble', kind: 'meal', amountG: 100 }, ownerP.token)).json?.data?.id;
            const fm = await foodMap(`animalId=${cowAcc}`, tom.token);
            const cp = await http('POST', `${apiBase}/nutrition/animals/${cowAcc}/ration`, cowBody(fm, 10), tom.token);
            const cowPlanId = cp.json?.data?.id;
            if (!dogPlanId || !dogFlag || !meal1 || !cowPlanId) problems.push(`[7 access] fixtures not ready: dog plan ${!!dogPlanId}, flag ${!!dogFlag}, meal ${!!meal1}, cow ration ${!!cowPlanId} (${msgOf(cp).slice(0, 80)})`);
            else {
              const P = { owner: ownerP, tom, worker, viewer, vetB, vetU, stranger, hs, pharm, admin };
              const run = async (label, method, path, body, allow, subjectNote) => {
                for (const [name, u] of Object.entries(P)) {
                  const r = await http(method, `${apiBase}${path}`, body, u.token);
                  if (allow.includes(name)) {
                    if (r.status >= 300) problems.push(`[7 access] ${label}: ${name} should be allowed but got HTTP ${r.status} ${codeOf(r)} '${msgOf(r).slice(0, 90)}'`);
                  } else {
                    refusal(`[7 access] ${label}: ${name} must be refused`, r);
                    if (path.startsWith('/nutrition') && !path.startsWith('/nutrition/admin') && [403, 404].includes(r.status) && !/^(NUT_|ANIMAL_NO_ACCESS|FARM_|FACT_)/.test(codeOf(r))) problems.push(`[7 access] ${label}: ${name} was refused (HTTP ${r.status}) with error.code '${codeOf(r)}', expected a NUT_* / ANIMAL_NO_ACCESS code`);
                  }
                }
              };
              // pet dog: owner + booked vet + admin may read and write; reviewing is a vet's job
              const petRW = ['owner', 'vetB', 'admin'];
              await run('GET dog overview', 'GET', `/nutrition/animals/${dogAcc}`, null, petRW);
              await run('GET dog feeding', 'GET', `/nutrition/animals/${dogAcc}/feeding`, null, petRW);
              await run('GET dog foods', 'GET', `/nutrition/foods?animalId=${dogAcc}`, null, petRW);
              await run('POST dog plan preview', 'POST', `/nutrition/animals/${dogAcc}/plan/preview`, dPlan, petRW);
              await run('POST explain dog plan', 'POST', `/nutrition/plans/${dogPlanId}/explain`, { language: 'en' }, petRW);
              await run('POST review dog plan', 'POST', `/nutrition/plans/${dogPlanId}/review`, { note: 'ok' }, ['vetB', 'admin']);
              for (const name of ['owner', 'vetU', 'stranger', 'hs', 'pharm']) {
                refusal(`[7 access] prescribe the dog plan as ${name}`, await http('POST', `${apiBase}/nutrition/plans/${dogPlanId}/prescribe`, { durationDays: 10 }, P[name].token));
              }
              await run('PATCH dog flag', 'PATCH', `/nutrition/flags/${dogFlag}`, { status: 'reviewed' }, petRW);
              await run('PATCH dog facts', 'PATCH', `/nutrition/animals/${dogAcc}/facts`, { activityLevel: 'moderate' }, petRW);
              await run('POST dog measurement', 'POST', `/nutrition/animals/${dogAcc}/measurements`, { weight: 20.5, unit: 'kg' }, petRW);
              await run('POST dog feeding', 'POST', `/nutrition/animals/${dogAcc}/feeding`, { label: 'kibble', kind: 'meal', amountG: 80 }, petRW);
              await run('POST dog food', 'POST', '/nutrition/foods', { animalId: dogAcc, label: 'Verify access treat', kcalPer100g: 300, kind: 'treat' }, petRW);
              for (const name of ['viewer', 'stranger', 'vetU', 'hs', 'pharm']) {
                refusal(`[7 access] delete another person's dog meal as ${name}`, await http('DELETE', `${apiBase}/nutrition/feeding/${meal1}`, null, P[name].token));
              }
              if ((await http('DELETE', `${apiBase}/nutrition/feeding/${meal1}`, null, ownerP.token)).status >= 300) problems.push('[7 access] the owner could not delete their own meal entry');
              await run('POST dog plan', 'POST', `/nutrition/animals/${dogAcc}/plan`, dPlan, petRW);

              // farm cow: owner, worker, manager-less here; viewer read-only; booked vet read+write; admin all
              const farmRead = ['tom', 'worker', 'viewer', 'vetB', 'admin'];
              const farmWrite = ['tom', 'worker', 'vetB', 'admin'];
              await run('GET cow overview', 'GET', `/nutrition/animals/${cowAcc}`, null, farmRead);
              await run('GET cow feeding', 'GET', `/nutrition/animals/${cowAcc}/feeding`, null, farmRead);
              await run('GET cow foods', 'GET', `/nutrition/foods?animalId=${cowAcc}`, null, farmRead);
              await run('POST cow ration preview', 'POST', `/nutrition/animals/${cowAcc}/ration/preview`, cowBody(fm, 10), farmRead);
              await run('POST explain cow ration', 'POST', `/nutrition/plans/${cowPlanId}/explain`, { language: 'en' }, farmRead);
              await run('POST review cow ration', 'POST', `/nutrition/plans/${cowPlanId}/review`, { note: 'ok' }, ['vetB', 'admin']);
              await run('POST cow measurement', 'POST', `/nutrition/animals/${cowAcc}/measurements`, { weight: 401, unit: 'kg' }, farmWrite);
              await run('PATCH cow facts', 'PATCH', `/nutrition/animals/${cowAcc}/facts`, { activityLevel: 'moderate' }, farmWrite);
              {
                const cf = await http('POST', `${apiBase}/nutrition/animals/${cowAcc}/feeding`, { label: 'green maize', kind: 'meal', amountG: 5000 }, tom.token);
                if (cf.status !== 400 || !/^NUT_FEED_FOR_FARM/.test(codeOf(cf)) || !plain(cf)) problems.push(`[7 access] logging a meal for a farm cow in the nutrition route should point to Daily records (400 NUT_FEED_FOR_FARM_ANIMALS_IS...), got HTTP ${cf.status} code '${codeOf(cf)}'`);
              }
              await run('POST cow ration', 'POST', `/nutrition/animals/${cowAcc}/ration`, cowBody(fm, 10), farmWrite);
              // herd
              const gf = await foodMap(`groupId=${herd}`, tom.token);
              const herdBody = { milkLitresPerDay: 8, avgWeightKg: 400, feeds: COW_FEEDS.map((c, i) => ({ ingredientId: gf[c], pricePerKg: COW_PRICE[i] })) };
              const herdRead = ['tom', 'worker', 'viewer', 'admin'];
              await run('GET herd ration', 'GET', `/nutrition/groups/${herd}/ration`, null, herdRead);
              await run('GET herd feeding card', 'GET', `/nutrition/groups/${herd}/feeding`, null, herdRead);
              await run('GET herd foods', 'GET', `/nutrition/foods?groupId=${herd}`, null, herdRead);
              await run('POST herd ration preview', 'POST', `/nutrition/groups/${herd}/ration/preview`, herdBody, herdRead);
              await run('POST herd ration', 'POST', `/nutrition/groups/${herd}/ration`, herdBody, ['tom', 'worker', 'admin']);
              // admin master data: admin only
              for (const p of ['species', 'energy-factors', 'foods', 'unsafe-foods', 'requirement-sets', 'curves', 'usage?days=30']) {
                await run(`GET /nutrition/admin/${p}`, 'GET', `/nutrition/admin/${p}`, null, ['admin']);
              }
              for (const name of ['owner', 'tom', 'worker', 'vetB', 'vetU', 'hs', 'pharm', 'stranger']) {
                refusal(`[7 access] approve-pending master data as ${name}`, await http('POST', `${apiBase}/nutrition/admin/approve-pending`, null, P[name].token));
                refusal(`[7 access] change a species model as ${name}`, await http('PUT', `${apiBase}/nutrition/admin/species/Dog`, { nutritionModel: 'guidance_only' }, P[name].token));
              }
              // lists and the dashboard follow the same rule
              for (const [name, u] of Object.entries({ stranger, vetU, hs, pharm })) {
                const l = await http('GET', `${apiBase}/nutrition/animals?limit=100`, null, u.token);
                const ids = (l.json?.data?.items || []).map(x => x.id);
                if (ids.includes(dogAcc) || ids.includes(cowAcc)) problems.push(`[7 access] ${name} sees another person's animal in the Nutrition list`);
                const sm = await http('GET', `${apiBase}/nutrition/summary`, null, u.token);
                if (sm.json?.data?.total !== 0) problems.push(`[7 access] ${name}'s dashboard counts ${sm.json?.data?.total} animal(s) that are not theirs`);
              }
              for (const [name, u] of Object.entries({ worker, viewer, vetB })) {
                const l = await http('GET', `${apiBase}/nutrition/animals?limit=100`, null, u.token);
                if (!(l.json?.data?.items || []).some(x => x.id === cowAcc)) problems.push(`[7 access] ${name} cannot find the farm cow they may open in the Nutrition list`);
              }
              // a stranger with a made-up id vs a real one: same words?
              const real = await http('GET', `${apiBase}/nutrition/groups/${herd}/feeding`, null, stranger.token);
              const fake = await http('GET', `${apiBase}/nutrition/groups/${uuid()}/feeding`, null, stranger.token);
              if (real.status !== fake.status || msgOf(real) !== msgOf(fake)) problems.push(`[7 access] a stranger gets HTTP ${real.status} for a real farm's group but HTTP ${fake.status} for an unknown id (or different words): ids can be probed`);
              const realA = await http('GET', `${apiBase}/nutrition/animals/${dogAcc}`, null, stranger.token);
              const fakeA = await http('GET', `${apiBase}/nutrition/animals/${uuid()}`, null, stranger.token);
              if (realA.status !== fakeA.status || msgOf(realA) !== msgOf(fakeA)) problems.push(`[7 access] animal ids: a stranger gets HTTP ${realA.status} for a real animal but HTTP ${fakeA.status} for an unknown id (or different words): ids can be probed`);
            }
          }
        }

        // ═══ 8. CONNECTIONS ═══
        {
          // 8a feed recorded in Daily records lowers stock and shows in cost
          const feedPath = `${apiBase}/enterprises/${ent}/feed`;
          const item = await http('POST', feedPath, { feedName: 'Verify M8 feed', unit: 'kg', currentStock: 300, minimumStock: 10, costPerUnit: 10 }, tom.token);
          const itemId = item.json?.data?.id;
          const pigs = uuid();
          sql(`INSERT INTO animal_groups (id, enterprise_id, name, species, current_count) VALUES ('${pigs}', '${ent}', 'Verify M8 Pigs', 'Pig', 10);
               INSERT INTO group_cycles (group_id, cycle_number, species, placed_count, current_count, started_at, status) VALUES ('${pigs}', 1, 'Pig', 10, 10, (now() AT TIME ZONE $tz$Asia/Kolkata$tz$)::date - 90, 'active');`);
          if (!itemId) problems.push(`[8 connections] could not create a stock item: HTTP ${item.status} ${msgOf(item).slice(0, 100)}`);
          else {
            const before = Number((await http('GET', `${apiBase}/nutrition/summary`, null, tom.token)).json?.data?.feedCostToday || 0);
            const rec = await http('POST', `${apiBase}/farm-records`, { enterpriseId: ent, recordType: 'feed', groupId: pigs, quantity: 25, feedId: itemId }, tom.token);
            const stock = ((await http('GET', feedPath, null, tom.token)).json?.data?.items || []).find(f => f.id === itemId);
            if (rec.status >= 300 || stock?.currentStock !== 275 || rec.json?.data?.cost !== 250) problems.push(`[8 connections] recording 25 kg of a 10-per-kg stock item: HTTP ${rec.status}, stock ${stock?.currentStock} (want 275), cost ${rec.json?.data?.cost} (want 250)`);
            const after = Number((await http('GET', `${apiBase}/nutrition/summary`, null, tom.token)).json?.data?.feedCostToday || 0);
            if (Math.abs(after - before - 250) > 0.01) problems.push(`[8 connections] the dashboard's feed cost today went ${before} -> ${after}, expected +250 from the recorded feed`);
            const card = await http('GET', `${apiBase}/nutrition/groups/${pigs}/feeding`, null, tom.token);
            const t = card.json?.data?.today;
            if (card.status !== 200 || t?.status !== 'ok' || !(t?.costPerDay > 0) || Math.abs(t.costPerDay - t.kgPerDay * 10) > 0.2) problems.push(`[8 connections] the pig group's feed card should price today's feed at the recorded stock price (10 per kg): HTTP ${card.status}, kg ${t?.kgPerDay}, cost ${t?.costPerDay}`);
            for (const [who, tok] of [['worker', worker.token], ['viewer', viewer.token], ['admin', admin.token]]) {
              const c2 = await http('GET', `${apiBase}/nutrition/groups/${pigs}/feeding`, null, tok);
              if (c2.json?.data?.today?.costPerDay !== t?.costPerDay) problems.push(`[8 connections] the pig card shows ${c2.json?.data?.today?.costPerDay} to the ${who} but ${t?.costPerDay} to the farmer`);
            }
            const sFarmer = await http('GET', `${apiBase}/nutrition/summary`, null, tom.token);
            const sWorker = await http('GET', `${apiBase}/nutrition/summary`, null, worker.token);
            if (sWorker.json?.data?.feedCostToday !== sFarmer.json?.data?.feedCostToday) problems.push(`[8 connections] the farm's feed cost today differs: farmer ${sFarmer.json?.data?.feedCostToday}, worker ${sWorker.json?.data?.feedCostToday}`);
            const strangerCost = (await http('GET', `${apiBase}/nutrition/summary`, null, stranger.token)).json?.data?.feedCostToday;
            if (strangerCost !== null && strangerCost !== undefined) problems.push(`[8 connections] a stranger's dashboard shows a feed cost today (${strangerCost})`);
          }
          // 8b medicated-feed prescription: the ration carries the one withdrawal answer
          const wCow = await mk(tom.token, { name: 'Verify M8 Withdrawal Cow', species: 'Cattle', gender: 'female', dateOfBirth: iso(-365 * 5), enterpriseId: ent }, 400);
          if (wCow) {
            const rx = await http('POST', `${apiBase}/prescriptions`, { petOwnerId: tom.id, animalId: wCow, diagnosis: 'Verify', instructions: '', medications: [{ name: 'Verify medicated feed', dosage: '5 ml', frequency: 'Once daily', treatmentDays: 2, withdrawalMilkDays: 3, withdrawalMeatDays: 10 }] }, admin.token);
            const fm = await foodMap(`animalId=${wCow}`, tom.token);
            const pv = await http('POST', `${apiBase}/nutrition/animals/${wCow}/ration/preview`, cowBody(fm, 10), tom.token);
            const wd = (await http('GET', `${apiBase}/animals/${wCow}/withdrawal`, null, tom.token)).json?.data;
            const got = pv.json?.data?.withdrawals;
            if (rx.status !== 201) problems.push(`[8 connections] medicated prescription for the cow: HTTP ${rx.status} ${msgOf(rx).slice(0, 100)}`);
            else if (!Array.isArray(got) || got.find(w => w.what === 'milk')?.until !== wd?.milkUntil || got.find(w => w.what === 'meat')?.until !== wd?.meatUntil || !wd?.milkUntil) problems.push(`[8 connections] the ration's withdrawals ${JSON.stringify(got)} must equal the withdrawal service's answer (milk ${wd?.milkUntil}, meat ${wd?.meatUntil})`);
            const none = await http('POST', `${apiBase}/nutrition/animals/${wCow}/ration/preview`, cowBody(fm, 10), vetB.token);
            if (none.status < 400) problems.push('[8 connections] an unbooked vet previewed a farm cow\'s ration (and its withdrawals)');
          }
          // 8c sold animal (recorded as a sale in Daily records, the real path): plan archived at once
          const sold = await mk(tom.token, { name: 'Verify M8 Sold Cow', species: 'Cattle', gender: 'female', dateOfBirth: iso(-365 * 5), enterpriseId: ent }, 400);
          if (sold) {
            const fm = await foodMap(`animalId=${sold}`, tom.token);
            const rs = await http('POST', `${apiBase}/nutrition/animals/${sold}/ration`, cowBody(fm, 10), tom.token);
            const planState = () => rows(`SELECT status FROM ${S}.nutrition_plans WHERE animal_id = '${sold}' ORDER BY created_at DESC LIMIT 1`)[0]?.status;
            if (rs.status !== 201 || planState() !== 'active') problems.push(`[8 connections] could not set up the sold-animal plan (HTTP ${rs.status}, state ${planState()})`);
            const sale = await http('POST', `${apiBase}/farm-records/events`, { animalId: sold, eventType: 'sale', eventDate: iso(0), detail: { amount: 40000 } }, tom.token);
            if (sale.status >= 300) problems.push(`[8 connections] recording the sale of the cow: HTTP ${sale.status} ${codeOf(sale)} ${msgOf(sale).slice(0, 120)}`);
            else if (planState() !== 'archived') problems.push(`[8 connections] after the sale the cow's plan should be archived, it is '${planState()}'`);
            const ovSold = await http('GET', `${apiBase}/nutrition/animals/${sold}`, null, tom.token);
            if (ovSold.json?.data?.plan) problems.push('[8 connections] a sold animal still shows a plan in its Nutrition panel');
            const lst = await http('GET', `${apiBase}/nutrition/animals?limit=100`, null, tom.token);
            const row = (lst.json?.data?.items || []).find(x => x.id === sold);
            if (row?.plan) problems.push('[8 connections] a sold animal still shows a plan in the Nutrition list');
          }
          // 8d notifications of a feeding alert: owner, farm managers and connected vets; not a stranger
          const farmDog = await mk(tom.token, { name: 'Verify M8 Farm Dog', species: 'Dog', gender: 'male', dateOfBirth: iso(-1800), enterpriseId: ent }, 30);
          if (farmDog) {
            book(vetB.id, tom.id, 'animal_id', farmDog, true);
            await http('PATCH', `${apiBase}/nutrition/animals/${farmDog}/facts`, { isNeutered: true, activityLevel: 'moderate', housing: 'indoor' }, tom.token);
            await http('POST', `${apiBase}/nutrition/animals/${farmDog}/measurements`, { weight: 30, unit: 'kg', bodyConditionScore: 9, bcsScale: 9 }, tom.token);
            const flags = (await http('GET', `${apiBase}/nutrition/animals/${farmDog}`, null, tom.token)).json?.data?.flags || [];
            if (!flags.length) problems.push('[8 connections] a body condition of 9/9 raised no alert');
            const mine = (u) => rows(`SELECT metadata->>'dedupeKey' AS dk FROM ${S}.notifications WHERE user_id = '${u.id}' AND metadata->>'type' = 'nutrition_flag' AND metadata->>'animalId' = '${farmDog}'`);
            for (const [who, u] of [['farm owner', tom], ['farm manager', mgr], ['connected vet', vetB]]) {
              const m = mine(u);
              if (m.length === 0) problems.push(`[8 connections] the ${who} got no notification for the feeding alert`);
              else if (new Set(m.map(x => x.dk)).size !== m.length) problems.push(`[8 connections] the ${who} was told about the same alert more than once (${m.length} notes, ${new Set(m.map(x => x.dk)).size} distinct)`);
            }
            for (const [who, u] of [['stranger', stranger], ['unbooked vet', vetU], ['hospital staff', hs], ['pharmacist', pharm]]) {
              if (mine(u).length) problems.push(`[8 connections] the ${who} was notified about another person's animal`);
            }
            notes.push(`feeding-alert notifications: farm worker ${mine(worker).length}, farm viewer ${mine(viewer).length} (by design only owner / manager / supervisor and connected vets are told)`);
          }
          // 8e the assistant builds its context on the real schema (the AI itself is not called)
          const dogCtx = await mk(ownerP.token, { name: 'Verify M8 Context Dog', species: 'Dog', gender: 'male', dateOfBirth: iso(-1800) }, 20);
          if (dogCtx) {
            await http('PATCH', `${apiBase}/nutrition/animals/${dogCtx}/facts`, { isNeutered: true, activityLevel: 'moderate', housing: 'indoor' }, ownerP.token);
            await http('POST', `${apiBase}/nutrition/animals/${dogCtx}/plan`, { goal: 'maintain', mealsPerDay: 2, foods: [{ label: 'Verify ctx kibble', kcalPer100g: 350, sharePct: 100 }] }, ownerP.token);
            const logMark = serverLog.length;
            const sess = await http('POST', `${apiBase}/ai-copilot/sessions`, { title: 'verify 6m' }, ownerP.token);
            const sid = sess.json?.data?.id || sess.json?.data?.session?.id;
            const sent = sid ? await http('POST', `${apiBase}/ai-copilot/sessions/${sid}/messages`, { content: 'What should Verify M8 Context Dog eat?' }, ownerP.token) : sess;
            const ctxFail = serverLog.slice(logMark).split('\n').filter(l => /Failed to build user context for AI/.test(l));
            if (!sid || sent.status >= 400) problems.push(`[8 connections] the assistant did not answer the owner: session HTTP ${sess.status}, message HTTP ${sent.status}`);
            else if (ctxFail.length) problems.push('[8 connections] the assistant could not build the owner\'s context with a nutrition plan on the animal');
            else notes.push('assistant context builds without error with a plan on the animal; whether the plan text reaches the model is not observable over HTTP (the context string is internal; AI calls are off here)');
          }
        }

        // ═══ 8f. HERD TOTALS COUNT ONLY THE ANIMALS IN MILK ═══
        {
          const mkHerd = async (name, count) => {
            const g = uuid();
            sql(`INSERT INTO animal_groups (id, enterprise_id, name, species, current_count) VALUES ('${g}', '${ent}', '${name}', 'Cattle', ${count});`);
            const ids = [];
            for (let i = 0; i < count; i++) {
              const id = await mk(tom.token, { name: `${name} ${i}`, species: 'Cattle', gender: 'female', dateOfBirth: iso(-365 * 5), enterpriseId: ent, groupId: g }, 400);
              if (id) ids.push(id);
            }
            return { g, ids };
          };
          const herdBodyFor = async (g, milk) => {
            const gf = await foodMap(`groupId=${g}`, tom.token);
            return { milkLitresPerDay: milk, avgWeightKg: 400, feeds: COW_FEEDS.map((c, i) => ({ ingredientId: gf[c], pricePerKg: COW_PRICE[i] })) };
          };
          const checkTotals = (label, status, data, wantCount, wantNot) => {
            const h = data?.herd; const res = data?.result;
            if (status !== 200 || res?.status !== 'ok') { problems.push(`[8f herd milk] ${label}: HTTP ${status} ${JSON.stringify(res?.reasons || '')}`); return; }
            if (h?.headCount !== wantCount || h?.notCounted !== wantNot) problems.push(`[8f herd milk] ${label}: herd.headCount ${h?.headCount} / notCounted ${h?.notCounted}, expected ${wantCount} / ${wantNot}`);
            if (Math.abs((h?.totalCostPerDay || 0) - res.totalCostPerDay * wantCount) > 0.05) problems.push(`[8f herd milk] ${label}: total cost ${h?.totalCostPerDay} is not per-animal ${res.totalCostPerDay} x ${wantCount}`);
            const line = (res.lines || [])[0]; const hl = (h?.lines || [])[0];
            if (line && hl && Math.abs(hl.kgAsFedPerDay - line.kgAsFedPerDay * wantCount) > 0.15) problems.push(`[8f herd milk] ${label}: first feed line ${hl.kgAsFedPerDay} kg is not per-animal ${line.kgAsFedPerDay} x ${wantCount}`);
          };
          const preview = (g, body) => http('POST', `${apiBase}/nutrition/groups/${g}/ration/preview`, body, tom.token);
          // 10 cows, 4 with a typed daily yield
          const H = await mkHerd('Verify M8f Milking Herd', 10);
          if (H.ids.length !== 10) problems.push(`[8f herd milk] could create only ${H.ids.length} of 10 cows for the herd`);
          else {
            for (const id of H.ids.slice(0, 4)) await http('PUT', `${apiBase}/animals/${id}`, { avgDailyMilkLitres: 8 }, tom.token);
            const body = await herdBodyFor(H.g, 8);
            const pv = await preview(H.g, body);
            checkTotals('10 cows, 4 in milk (preview)', pv.status, pv.json?.data, 4, 6);
            const sv = await http('POST', `${apiBase}/nutrition/groups/${H.g}/ration`, body, tom.token);
            if (sv.status !== 201) problems.push(`[8f herd milk] saving the herd ration: HTTP ${sv.status} ${codeOf(sv)} ${msgOf(sv).slice(0, 90)}`);
            const ovw = await http('GET', `${apiBase}/nutrition/groups/${H.g}/ration`, null, tom.token);
            const rh = ovw.json?.data?.plan?.ration?.herd;
            if (rh?.headCount !== 4 || rh?.notCounted !== 6) problems.push(`[8f herd milk] the saved herd plan reads back headCount ${rh?.headCount} / notCounted ${rh?.notCounted}, expected 4 / 6`);
            const dry = await preview(H.g, { ...body, milkLitresPerDay: 0 });
            if (dry.status !== 200 || dry.json?.data?.herd?.notCounted !== 0 || dry.json?.data?.herd?.headCount !== 10) problems.push(`[8f herd milk] a non-lactating herd ration (milk 0) must count all 10 animals (notCounted 0), got HTTP ${dry.status} headCount ${dry.json?.data?.herd?.headCount} notCounted ${dry.json?.data?.herd?.notCounted} state ${dry.json?.data?.state}`);
          }
          // a herd with nobody in milk counts everyone
          const D = await mkHerd('Verify M8f Dry Herd', 5);
          if (D.ids.length === 5) {
            const b = await herdBodyFor(D.g, 8);
            const a1 = await preview(D.g, b);
            checkTotals('5 cows, nobody in milk', a1.status, a1.json?.data, 5, 0);
            const a2 = await preview(D.g, { ...b, milkLitresPerDay: 0 });
            checkTotals('5 cows, nobody in milk, milk 0', a2.status, a2.json?.data, 5, 0);
          } else problems.push('[8f herd milk] could not create the dry herd');
          // recorded milk marks cows as in milk, and the herd ration prefers it over the typed average
          const R = await mkHerd('Verify M8f Recorded Herd', 4);
          if (R.ids.length === 4) {
            for (const id of R.ids.slice(0, 2)) for (let d = 1; d <= 3; d++) await http('POST', `${apiBase}/farm-records`, { enterpriseId: ent, recordType: 'milk', animalId: id, quantity: 9, session: 'am', recordDate: iso(-d) }, tom.token);
            const b = await herdBodyFor(R.g, undefined);
            delete b.milkLitresPerDay;
            const pv = await preview(R.g, b);
            if (pv.status !== 200 || pv.json?.data?.milkSource !== 'recorded' || Math.abs((pv.json?.data?.milkLitresPerDay || 0) - 9) > 0.1) problems.push(`[8f herd milk] a herd whose cows have 9 L/day recorded in the last 7 days must use the recorded milk: milkSource ${pv.json?.data?.milkSource}, milkLitresPerDay ${pv.json?.data?.milkLitresPerDay} (HTTP ${pv.status} ${msgOf(pv).slice(0, 80)})`);
            checkTotals('4 cows, 2 with recorded milk', pv.status, pv.json?.data, 2, 2);
          } else problems.push('[8f herd milk] could not create the recorded-milk herd');
        }

        // ═══ 9. MILK YIELD ONE-PLACE CHECK (report only) ═══
        {
          const mc = await mk(tom.token, { name: 'Verify M9 Milk Cow', species: 'Cattle', gender: 'female', dateOfBirth: iso(-365 * 5), enterpriseId: ent, avgDailyMilkLitres: 5 }, 450);
          if (mc) {
            const fm = await foodMap(`animalId=${mc}`, tom.token);
            const noMilkBody = { feeds: COW_FEEDS.map((c, i) => ({ ingredientId: fm[c], pricePerKg: COW_PRICE[i] })) };
            const typed = (await http('POST', `${apiBase}/nutrition/animals/${mc}/ration/preview`, noMilkBody, tom.token)).json?.data;
            for (let d = 1; d <= 3; d++) await http('POST', `${apiBase}/farm-records`, { enterpriseId: ent, recordType: 'milk', animalId: mc, quantity: 9, session: 'am', recordDate: iso(-d) }, tom.token);
            const recMilk = Number(rows(`SELECT COALESCE(SUM(quantity), 0) AS n FROM ${S}.farm_daily_records WHERE animal_id = '${mc}' AND record_type = 'milk'`)[0]?.n);
            const afterRec = (await http('POST', `${apiBase}/nutrition/animals/${mc}/ration/preview`, noMilkBody, tom.token)).json?.data;
            const typedOver = (await http('POST', `${apiBase}/nutrition/animals/${mc}/ration/preview`, { ...noMilkBody, milkLitresPerDay: 20 }, tom.token)).json?.data;
            const profileNow = Number(rows(`SELECT avg_daily_milk_litres AS v FROM ${S}.animals WHERE id = '${mc}'`)[0]?.v);
            await http('POST', `${apiBase}/nutrition/animals/${mc}/ration`, { ...noMilkBody, milkLitresPerDay: 20 }, tom.token);
            const profileAfterSave = Number(rows(`SELECT avg_daily_milk_litres AS v FROM ${S}.animals WHERE id = '${mc}'`)[0]?.v);
            if (typed?.milkSource === 'recorded') problems.push(`[9 milk] before any milk is recorded the source must be the profile, got ${typed?.milkSource}`);
            if (afterRec?.milkSource !== 'recorded' || Math.abs((afterRec?.milkLitresPerDay || 0) - 9) > 0.1) problems.push(`[9 milk] with 9 L/day recorded in the last 7 days the ration must use the RECORDED milk over the typed 5 L: milkSource ${afterRec?.milkSource}, milkLitresPerDay ${afterRec?.milkLitresPerDay}`);
            if (Math.abs((typedOver?.milkLitresPerDay || 0) - 20) > 0.1) problems.push(`[9 milk] a yield typed in the ration form (20 L) should be used for that calculation, got ${typedOver?.milkLitresPerDay}`);
            notes.push(`MILK YIELD: profile avg typed 5 L; ration preview with no recorded milk used ${typed?.milkLitresPerDay} L (source ${typed?.milkSource}); after ${recMilk} L of milk recorded in Daily records over 3 days (9 L/day) the preview used ${afterRec?.milkLitresPerDay} L (source ${afterRec?.milkSource}); a typed 20 L in the ration form was used as ${typedOver?.milkLitresPerDay} L; the profile avg_daily_milk_litres stayed ${profileNow} until the ration was SAVED with 20 L, then became ${profileAfterSave} (the typed value is written back to the profile, so the profile can drift from the recorded 9 L/day)`);
            // NUT-200: a cow dried off yesterday is no longer fed for milk, even with milk recorded in the last 7 days
            psql('verifydb', `UPDATE ${S}.animals SET dry_off_date = (now() AT TIME ZONE $tz$Asia/Kolkata$tz$)::date - 1 WHERE id = '${mc}'`);
            const dried = (await http('POST', `${apiBase}/nutrition/animals/${mc}/ration/preview`, noMilkBody, tom.token)).json?.data;
            if (Number(dried?.milkLitresPerDay || 0) !== 0) problems.push(`[9 milk] a cow dried off yesterday must be fed as dry (0 L), got ${dried?.milkLitresPerDay} L (source ${dried?.milkSource})`);
            // NUT-179: feed recorded well below the saved ration over 5 days raises the alert on the animal, and closes it when fed to the ration
            const planKg = Number(rows(`SELECT COALESCE(SUM(i.amount_per_day), 0) AS n FROM ${S}.nutrition_plan_items i JOIN ${S}.nutrition_plans p ON p.id = i.plan_id WHERE p.animal_id = '${mc}' AND p.status = 'active'`)[0]?.n);
            if (!(planKg > 0)) problems.push('[9 adherence] the saved ration for the milk cow is not active, so the adherence check cannot run');
            else {
              for (let d = 1; d <= 5; d++) await http('POST', `${apiBase}/farm-records`, { enterpriseId: ent, recordType: 'feed', animalId: mc, quantity: Math.round(planKg * 0.3 * 10) / 10, recordDate: iso(-d) }, tom.token);
              const low = (await http('GET', `${apiBase}/nutrition/animals/${mc}`, null, tom.token)).json?.data;
              if (!(low?.flags || []).some(f => f.type === 'feed_below_need')) problems.push(`[9 adherence] 5 days at 30% of the ration (${planKg} kg/day) must raise feed_below_need; flags: ${JSON.stringify((low?.flags || []).map(f => f.type))}`);
              psql('verifydb', `DELETE FROM ${S}.farm_daily_records WHERE animal_id = '${mc}' AND record_type = 'feed'`);
              for (let d = 1; d <= 5; d++) await http('POST', `${apiBase}/farm-records`, { enterpriseId: ent, recordType: 'feed', animalId: mc, quantity: planKg, recordDate: iso(-d) }, tom.token);
              const ok2 = (await http('GET', `${apiBase}/nutrition/animals/${mc}`, null, tom.token)).json?.data;
              if ((ok2?.flags || []).some(f => f.type === 'feed_below_need' || f.type === 'feed_above_need')) problems.push('[9 adherence] fed exactly to the ration for 5 days must close the feeding alert');
            }
            // NUT-127: two people saving a ration for the same animal - the newest is the only active one, the older one is kept as history with its author
            const again = await http('POST', `${apiBase}/nutrition/animals/${mc}/ration`, { ...noMilkBody, milkLitresPerDay: 12 }, tom.token);
            const plans = rows(`SELECT status, created_by FROM ${S}.nutrition_plans WHERE animal_id = '${mc}' ORDER BY created_at`);
            const activeNow = plans.filter(x => x.status === 'active').length;
            if (again.status >= 300 || activeNow !== 1 || plans.length < 2 || plans[plans.length - 1].status !== 'active' || !plans.slice(0, -1).every(x => x.status === 'superseded' && x.created_by)) problems.push(`[9 two savers] the newest ration must be the only active one and older ones kept as superseded with their author: HTTP ${again.status}, plans ${JSON.stringify(plans.map(x => x.status))}`);
          }
        }
      }
      const sqlErrs = serverLog.slice(mark).split('\n')
        .filter(l => /syntax error|does not exist|violates|invalid input syntax|there is no unique|could not determine|DATABASE_ERROR|statusCode":5\d\d/i.test(l))
        .map(l => l.replace(/\x1b\[[0-9;]*m/g, '').slice(-240));
      if (notes.length) log(`   PHASE 6m notes:\n     - ${notes.join('\n     - ')}`);
      if (problems.length || sqlErrs.length) fail('Animal nutrition misbehaves end to end (weight, age gate, home diet, caution, metabolic gate, safe foods, access, connections).', [...problems, ...sqlErrs]);
      else ok('one weight; no adult ration without an age; home-only diet; breeder caution; metabolic gate; safe-food gaps; whole-module access; feed/withdrawal/sale/notification connections');
    }

    // ── PHASE 6n: self-service screens (orphan workstream W5/W6/W10): own files, review reply / helpful / report, neutral ID-card lookup,
    // a wrong farm entry, batch gates, "sign out everywhere". Each is a route that had no screen; this proves the gates behind the new screens.
    if (serverHealthy && port) {
      step('PHASE 6n Self-service: own files, reviews, neutral ID-card lookup, farm entry delete, batch gates, sign out everywhere');
      const apiBase = `http://127.0.0.1:${port}/api/v1`;
      const problems = [];
      let seq = (Math.floor(Date.now() / 1000) % 100000000) + 52000;
      const codeOf = (r) => r.json?.error?.code || '';
      const msgOf = (r) => r.json?.message || r.json?.error?.message || '';
      const signUp = async (role) => {
        const email = `verify.self.${role}.${Date.now()}.${seq}@example.com`;
        const body = { firstName: 'Self', lastName: 'Verify', email, phone: `9${String(seq++).padStart(9, '0')}`,
          password: 'Password1', confirmPassword: 'Password1', role, acceptTerms: true };
        if (role === 'veterinarian') body.licenseNumber = 'VERIFY-LIC-6N';
        await http('POST', `${apiBase}/auth/register`, body);
        if (role === 'veterinarian') psql('verifydb', `SET search_path TO ${SCHEMA}, public; UPDATE users SET account_status = 'active', is_active = true WHERE email = '${email}';`);
        const login = await http('POST', `${apiBase}/auth/login`, { email, password: 'Password1' });
        return { token: login.json?.data?.token, id: login.json?.data?.user?.id, email };
      };
      try {
        const a = await signUp('pet_owner');
        const b = await signUp('pet_owner');
        const c = await signUp('pet_owner');
        const d = await signUp('pet_owner');
        const v = await signUp('veterinarian');
        if (![a, b, c, d, v].every(x => x.token && x.id)) problems.push('could not create the owner / three strangers / vet accounts');
        else {
          // 1. A person may delete their OWN upload; nobody else may (and a made-up key gets the same refusal).
          const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
          const form = new FormData();
          form.append('file', new Blob([png], { type: 'image/png' }), 'probe.png');
          const up = await fetch(`${apiBase}/files/upload-image`, { method: 'POST', headers: { Authorization: `Bearer ${a.token}` }, body: form });
          const upJson = await up.json().catch(() => null);
          const key = upJson?.key;
          if (up.status !== 201 || !key) problems.push(`[files] the owner could not upload a photo (HTTP ${up.status})`);
          else {
            const other = await http('DELETE', `${apiBase}/files/${key}`, null, b.token);
            const madeUp = await http('DELETE', `${apiBase}/files/verify/does-not-exist-${Date.now()}.png`, null, b.token);
            if (other.status < 400) problems.push('[files] a stranger deleted another person\'s uploaded file');
            if (other.status !== madeUp.status || codeOf(other) !== codeOf(madeUp)) problems.push(`[files] a real file and a made-up key get different refusals (${other.status}/${codeOf(other)} vs ${madeUp.status}/${codeOf(madeUp)}) - file keys can be probed`);
            const own = await http('DELETE', `${apiBase}/files/${key}`, null, a.token);
            if (own.status !== 200) problems.push(`[files] the uploader could not delete their own file (HTTP ${own.status})`);
          }

          // 2. Reviews: only the reviewed vet replies (and may change the reply); one helpful per person (a toggle); one report per person with a
          //    reason; three different reporters flag it for the admin; the reviewer cannot mark or report their own.
          psql('verifydb', `SET search_path TO ${SCHEMA}, public; INSERT INTO reviews (reviewer_id, veterinarian_id, rating, comment) VALUES ('${a.id}', '${v.id}', 5, 'Verify review');`);
          const reviewId = psqlJson('verifydb', `SELECT id FROM ${SCHEMA}.reviews WHERE reviewer_id = '${a.id}' AND veterinarian_id = '${v.id}' LIMIT 1`)[0]?.id;
          if (!reviewId) problems.push('[reviews] could not create the probe review');
          else {
            const rv = `${apiBase}/reviews/${reviewId}`;
            const notMine = await http('PUT', `${rv}/vet-response`, { response: 'Hijack' }, b.token);
            if (notMine.status < 400 || codeOf(notMine) !== 'RV_NOT_YOUR_REVIEW') problems.push(`[reviews] a person who is not the reviewed vet could reply (HTTP ${notMine.status} ${codeOf(notMine)})`);
            const ownerReply = await http('PUT', `${rv}/vet-response`, { response: 'Hijack' }, a.token);
            if (ownerReply.status < 400) problems.push('[reviews] the reviewer could reply to their own review as if they were the vet');
            const r1 = await http('PUT', `${rv}/vet-response`, { response: 'Thank you' }, v.token);
            const r2 = await http('PUT', `${rv}/vet-response`, { response: 'Thank you, see you again' }, v.token);
            const stored = psqlJson('verifydb', `SELECT response_from_vet AS r FROM ${SCHEMA}.reviews WHERE id = '${reviewId}'`)[0]?.r;
            if (r1.status !== 200 || r2.status !== 200 || stored !== 'Thank you, see you again') problems.push(`[reviews] the vet could not reply and then change the reply (HTTP ${r1.status}/${r2.status}, stored "${stored}")`);
            const empty = await http('PUT', `${rv}/vet-response`, { response: '   ' }, v.token);
            if (empty.status !== 400) problems.push(`[reviews] an empty reply was accepted (HTTP ${empty.status})`);

            const ownHelp = await http('POST', `${rv}/helpful`, {}, a.token);
            if (ownHelp.status < 400 || codeOf(ownHelp) !== 'RV_OWN_REVIEW') problems.push(`[reviews] the reviewer marked their own review helpful (HTTP ${ownHelp.status})`);
            const h1 = await http('POST', `${rv}/helpful`, {}, b.token);
            const listed = await http('GET', `${apiBase}/reviews/vet/${v.id}`, null, b.token);
            const mine = (listed.json?.data?.reviews || []).find(x => x.id === reviewId);
            const h2 = await http('POST', `${rv}/helpful`, {}, b.token);
            if (h1.json?.data?.marked !== true || h1.json?.data?.helpfulCount !== 1) problems.push(`[reviews] first "helpful" should count 1, got ${JSON.stringify(h1.json?.data)}`);
            if (mine?.markedHelpful !== true) problems.push('[reviews] the list does not tell the reader they already marked it helpful');
            if (h2.json?.data?.marked !== false || h2.json?.data?.helpfulCount !== 0) problems.push(`[reviews] pressing "helpful" again should take it back (0), got ${JSON.stringify(h2.json?.data)}`);

            const noReason = await http('POST', `${rv}/report`, {}, b.token);
            if (noReason.status !== 400) problems.push(`[reviews] a report with no reason was accepted (HTTP ${noReason.status})`);
            const rp1 = await http('POST', `${rv}/report`, { reason: 'spam' }, b.token);
            await http('POST', `${rv}/report`, { reason: 'spam' }, b.token);
            await http('POST', `${rv}/report`, { reason: 'spam' }, b.token);
            const afterOne = psqlJson('verifydb', `SELECT report_count AS n, status FROM ${SCHEMA}.reviews WHERE id = '${reviewId}'`)[0];
            if (rp1.status !== 200 || Number(afterOne?.n) !== 1 || afterOne?.status !== 'active') problems.push(`[reviews] one person pressing Report three times must count once and not flag it: ${JSON.stringify(afterOne)}`);
            await http('POST', `${rv}/report`, { reason: 'fake' }, c.token);
            await http('POST', `${rv}/report`, { reason: 'inappropriate' }, d.token);
            const afterThree = psqlJson('verifydb', `SELECT report_count AS n, status FROM ${SCHEMA}.reviews WHERE id = '${reviewId}'`)[0];
            if (Number(afterThree?.n) !== 3 || afterThree?.status !== 'flagged') problems.push(`[reviews] three different reporters should flag the review for the admin: ${JSON.stringify(afterThree)}`);
            const adminLogin = await http('POST', `${apiBase}/auth/login`, { email: 'admin@vetcare.com', password: 'Admin@123' });
            const adminTok = adminLogin.json?.data?.token;
            if (adminTok) {
              const q = await http('GET', `${apiBase}/admin/reviews?status=flagged&limit=100`, null, adminTok);
              const row = (q.json?.data?.items || []).find(x => x.id === reviewId);
              if (!row || !(row.reportReasons || []).includes('spam')) problems.push('[reviews] the admin moderation list does not show the reported review with its reasons');
            }
          }

          // 3. ID-card lookup: a vet with no booking gets ONE neutral refusal - the same for a real card and a made-up one.
          const animal = await http('POST', `${apiBase}/animals`, { name: 'Self Probe', species: 'Dog', gender: 'female' }, a.token);
          const animalId = animal.json?.data?.id;
          const uid = (await http('GET', `${apiBase}/animals/${animalId}`, null, a.token)).json?.data?.uniqueId;
          if (!animalId || !uid) problems.push('[lookup] could not create the probe animal');
          else {
            const real = await http('GET', `${apiBase}/animals/search/by-uid?uid=${encodeURIComponent(uid)}`, null, v.token);
            const fake = await http('GET', `${apiBase}/animals/search/by-uid?uid=VC-DOG-00-999999`, null, v.token);
            if (real.status !== 404 || fake.status !== 404 || codeOf(real) !== 'AL_NOT_SHARED' || codeOf(fake) !== 'AL_NOT_SHARED' || msgOf(real) !== msgOf(fake)) {
              problems.push(`[lookup] an unbooked vet must get the SAME neutral refusal for a real and a made-up card: ${real.status}/${codeOf(real)}/"${msgOf(real)}" vs ${fake.status}/${codeOf(fake)}/"${msgOf(fake)}"`);
            }
            const ac = await http('GET', `${apiBase}/animals/${animalId}/access-check`, null, v.token);
            const acOwner = await http('GET', `${apiBase}/animals/${animalId}/access-check`, null, a.token);
            if (ac.json?.data?.allowed !== false || ac.json?.data?.canChange !== false || Object.keys(ac.json?.data || {}).some(k => !['allowed', 'canChange'].includes(k))) problems.push(`[lookup] access-check must answer only yes/no for an unbooked vet: ${JSON.stringify(ac.json?.data)}`);
            if (acOwner.json?.data?.allowed !== true || acOwner.json?.data?.canChange !== true) problems.push(`[lookup] the owner's own access-check should be yes/yes: ${JSON.stringify(acOwner.json?.data)}`);
          }

          // 4. My own booking history: a person with no bookings gets an empty list, never someone else's.
          const logs = await http('GET', `${apiBase}/action-logs/my`, null, b.token);
          if (logs.status !== 200 || !Array.isArray(logs.json?.data) || logs.json.data.length !== 0) problems.push(`[history] a person with no bookings must get an empty history (HTTP ${logs.status}, ${JSON.stringify(logs.json?.data)?.slice(0, 80)})`);

          // 5. Farm: a wrong entry is deleted by who wrote it or the farm manager; a stranger gets the same refusal as for an id that does not exist.
          const tom = (await http('POST', `${apiBase}/auth/login`, { email: 'tom.wilson@example.com', password: 'Demo@123' })).json?.data?.token;
          const ent = psqlJson('verifydb', `SELECT e.id FROM ${SCHEMA}.enterprises e JOIN ${SCHEMA}.users u ON u.id = e.owner_id WHERE u.email = 'tom.wilson@example.com' ORDER BY e.created_at LIMIT 1`)[0]?.id;
          const herd = ent ? psqlJson('verifydb', `SELECT id FROM ${SCHEMA}.animal_groups WHERE enterprise_id = '${ent}' AND species = 'Cattle' LIMIT 1`)[0]?.id : null;
          if (!tom || !ent || !herd) problems.push('[farm] could not set up the seeded farmer and a cattle herd');
          else {
            const rec = await http('POST', `${apiBase}/farm-records`, { enterpriseId: ent, recordType: 'feed', groupId: herd, quantity: 7, recordDate: '2026-01-05' }, tom);
            const recId = rec.json?.data?.id;
            if (!recId) problems.push(`[farm] could not write a probe entry (HTTP ${rec.status} ${msgOf(rec)})`);
            else {
              const sDel = await http('DELETE', `${apiBase}/farm-records/${recId}`, null, b.token);
              const sMissing = await http('DELETE', `${apiBase}/farm-records/00000000-0000-4000-8000-0000000000aa`, null, b.token);
              if (sDel.status < 400) problems.push('[farm] a stranger deleted another farm\'s entry');
              if (sDel.status !== sMissing.status || msgOf(sDel) !== msgOf(sMissing)) problems.push(`[farm] a real entry and a missing id get different refusals for a stranger (${sDel.status} vs ${sMissing.status}) - entry ids can be probed`);
              const sSum = await http('GET', `${apiBase}/farm-records/summary?enterpriseId=${ent}&days=30`, null, b.token);
              if (sSum.status < 400) problems.push('[farm] a stranger read another farm\'s 30-day totals');
              const sum = await http('GET', `${apiBase}/farm-records/summary?enterpriseId=${ent}&days=3650`, null, tom);
              if (sum.status !== 200 || !Array.isArray(sum.json?.data?.items)) problems.push(`[farm] the farmer could not read the totals (HTTP ${sum.status})`);
              const del = await http('DELETE', `${apiBase}/farm-records/${recId}`, null, tom);
              const gone = psqlJson('verifydb', `SELECT COUNT(*) AS n FROM ${SCHEMA}.farm_daily_records WHERE id = '${recId}'`)[0]?.n;
              if (del.status !== 200 || Number(gone) !== 0) problems.push(`[farm] the farmer could not delete their own entry (HTTP ${del.status})`);
            }

            // 6. Batch: a correction needs a reason and its batch must be this group's own; a stranger changes nothing; another farm's animal cannot be kept.
            const evt = `${apiBase}/animal-groups/${herd}/population-events`;
            const before = Number(psqlJson('verifydb', `SELECT current_count AS n FROM ${SCHEMA}.animal_groups WHERE id = '${herd}'`)[0]?.n);
            const strangerEvt = await http('POST', evt, { eventType: 'adjustment', quantity: 1, reason: 'Hijack' }, b.token);
            const noReason = await http('POST', evt, { eventType: 'adjustment', quantity: 1 }, tom);
            const foreignCycle = await http('POST', evt, { eventType: 'adjustment', quantity: 1, reason: 'Probe', cycleId: '00000000-0000-4000-8000-0000000000bb' }, tom);
            const badType = await http('POST', evt, { eventType: 'teleport', quantity: 1, reason: 'Probe' }, tom);
            const after = Number(psqlJson('verifydb', `SELECT current_count AS n FROM ${SCHEMA}.animal_groups WHERE id = '${herd}'`)[0]?.n);
            if (strangerEvt.status < 400) problems.push('[batch] a stranger changed another farm\'s head count');
            if (noReason.status !== 400) problems.push(`[batch] a count correction without a reason was accepted (HTTP ${noReason.status})`);
            if (foreignCycle.status !== 400) problems.push(`[batch] a batch that is not this group's own was accepted (HTTP ${foreignCycle.status})`);
            if (badType.status !== 400) problems.push(`[batch] an unknown kind of head-count change was accepted (HTTP ${badType.status})`);
            if (after !== before) problems.push(`[batch] refused corrections still changed the head count (${before} -> ${after})`);
            const promoteForeign = await http('POST', `${apiBase}/animal-groups/${herd}/promote`, { animalId }, tom);
            if (promoteForeign.status < 400) problems.push('[batch] a farmer promoted ANOTHER person\'s animal out of their herd');
          }

          // 7. Sign out everywhere: every sign-in issued before now stops working; signing in again works at once.
          const x = await signUp('pet_owner');
          const adminLogin2 = await http('POST', `${apiBase}/auth/login`, { email: 'admin@vetcare.com', password: 'Admin@123' });
          const adminTok2 = adminLogin2.json?.data?.token;
          if (!x.token || !adminTok2) problems.push('[sign-out] could not set up the person and the admin');
          else {
            const alive = await http('GET', `${apiBase}/auth/profile`, null, x.token);
            await sleep(1100);
            const notAdmin = await http('POST', `${apiBase}/admin/compliance/revoke-sessions/${x.id}`, {}, b.token);
            const noWhy = await http('POST', `${apiBase}/admin/compliance/revoke-sessions/${x.id}`, {}, adminTok2);
            if (noWhy.status !== 400) problems.push(`signing someone out without saying why must be refused (HTTP ${noWhy.status})`);
            const rev = await http('POST', `${apiBase}/admin/compliance/revoke-sessions/${x.id}`, { reason: 'Verify: lost phone' }, adminTok2);
            const dead = await http('GET', `${apiBase}/auth/profile`, null, x.token);
            const again = await http('POST', `${apiBase}/auth/login`, { email: x.email, password: 'Password1' });
            const back = await http('GET', `${apiBase}/auth/profile`, null, again.json?.data?.token);
            if (alive.status !== 200) problems.push(`[sign-out] the new sign-in did not work before the test (HTTP ${alive.status})`);
            if (notAdmin.status < 400) problems.push('[sign-out] a non-admin signed another person out everywhere');
            if (rev.status !== 200 || dead.status !== 401) problems.push(`[sign-out] after "sign out everywhere" the old sign-in must stop working (revoke HTTP ${rev.status}, old token HTTP ${dead.status})`);
            if (back.status !== 200) problems.push(`[sign-out] signing in again after being signed out must work at once (HTTP ${back.status})`);
          }
        }
      } catch (e) { problems.push(`PHASE 6n threw: ${String(e.message).slice(0, 200)}`); }
      if (problems.length) fail('The self-service screens\' routes misbehave (own files, reviews, ID-card lookup, farm entries, batch, sign out everywhere).', problems);
      else ok('own files only; review reply/helpful/report one per person; neutral ID-card refusal; farm entry delete + totals gated; batch corrections gated; sign out everywhere really signs out');
    }

    // ── PHASE 6p: farm "create" routes belong to the farm's own people, and an owner sees what the vet wrote about their animal ──
    if (serverHealthy && port) {
      step('PHASE 6p Farm create routes are closed to strangers; an owner sees the record their vet wrote');
      const apiBase = `http://127.0.0.1:${port}/api/v1`;
      const problems = [];
      let seq = (Math.floor(Date.now() / 1000) % 100000000) + 96000;
      const msgOf = (r) => r.json?.message || r.json?.error?.message || (typeof r.json?.error === 'string' ? r.json.error : '') || '';
      const signUp = async (role) => {
        const email = `verify.p.${role}.${Date.now()}.${seq}@example.com`;
        const body = { firstName: 'Gate', lastName: 'Verify', email, phone: `9${String(seq++).padStart(9, '0')}`, password: 'Password1', confirmPassword: 'Password1', role, acceptTerms: true };
        if (role === 'veterinarian') body.licenseNumber = 'VERIFY-LIC-6P';
        await http('POST', `${apiBase}/auth/register`, body);
        if (role === 'veterinarian') psql('verifydb', `SET search_path TO ${SCHEMA}, public; UPDATE users SET account_status = 'active', is_active = true WHERE email = '${email}';`);
        const login = await http('POST', `${apiBase}/auth/login`, { email, password: 'Password1' });
        return { token: login.json?.data?.token, id: login.json?.data?.user?.id };
      };
      try {
        const farmer = await signUp('farmer');
        const stranger = await signUp('farmer');
        const owner = await signUp('pet_owner');
        const vet = await signUp('veterinarian');
        if (!farmer.token || !stranger.token || !owner.token || !vet.token) problems.push('could not create the PHASE 6p accounts');
        else {
          const ent = require('crypto').randomUUID();
          psql('verifydb', `SET search_path TO ${SCHEMA}, public; INSERT INTO enterprises (id, name, enterprise_type, owner_id) VALUES ('${ent}', 'Verify Gate Farm', 'dairy', '${farmer.id}');`);
          const posts = ['alerts/rules', 'disease-predictions', 'outbreak-zones', 'genetic-profiles', 'lineage-pairs', 'iot/sensors', 'iot/readings',
            'supply-chain/batches', 'supply-chain/events', 'workforce/tasks', 'workforce/shifts', 'reports/templates',
            'reports/generate', 'digital-twins', 'simulations', 'sustainability/metrics', 'sustainability/goals', 'geospatial/zones', 'geospatial/events'];
          for (const p of posts) {
            const r = await http('POST', `${apiBase}/enterprises/${ent}/${p}`, { name: 'Planted', title: 'Planted' }, stranger.token);
            if (r.status !== 403) problems.push(`a stranger POSTing to another farm's ${p} was not refused (HTTP ${r.status}: ${msgOf(r).slice(0, 80)})`);
            else if (msgOf(r).length < 25) problems.push(`the refusal for ${p} has no plain words`);
          }
          for (const p of ['medical-records', 'medical-records/stats', 'vaccinations']) {
            const r = await http('GET', `${apiBase}/enterprises/${ent}/${p}`, null, stranger.token);
            if (r.status !== 403) problems.push(`a stranger READ another farm's ${p} (HTTP ${r.status})`);
            const mine = await http('GET', `${apiBase}/enterprises/${ent}/${p}`, null, farmer.token);
            if (mine.status !== 200) problems.push(`the farm owner was refused their own ${p} (HTTP ${mine.status})`);
          }

          // The owner sees what the vet wrote about their animal; a stranger and an unbooked vet do not.
          const an = await http('POST', `${apiBase}/animals`, { name: 'Gate Dog', species: 'Dog', gender: 'female', dateOfBirth: '2022-01-01' }, owner.token);
          const animalId = an.json?.data?.id;
          if (!animalId) problems.push(`could not create the PHASE 6p animal (HTTP ${an.status})`);
          else {
            const recId = require('crypto').randomUUID();
            psql('verifydb', `SET search_path TO ${SCHEMA}, public;
              INSERT INTO bookings (veterinarian_id, pet_owner_id, animal_id, scheduled_date, time_slot_start, time_slot_end, status)
                VALUES ('${vet.id}', '${owner.id}', '${animalId}', (now() AT TIME ZONE $tz$Asia/Kolkata$tz$)::date, '10:00', '10:30', 'confirmed');`);
            const made = await http('POST', `${apiBase}/medical-records`, { animalId, recordType: 'diagnosis', title: 'Vet wrote this', content: 'Skin check' }, vet.token);
            const madeId = made.json?.data?.id;
            if (!madeId) problems.push(`the booked vet could not write a record (HTTP ${made.status}: ${msgOf(made).slice(0, 100)})`);
            else {
              for (const [who, u] of [['the animal owner', owner], ['the vet', vet]]) {
                const list = await http('GET', `${apiBase}/medical-records?animalId=${animalId}`, null, u.token);
                if (!(list.json?.data?.records || []).some(r => r.id === madeId)) problems.push(`${who} does not see the vet's record in the animal's list (HTTP ${list.status})`);
                const one = await http('GET', `${apiBase}/medical-records/${madeId}`, null, u.token);
                if (one.status !== 200) problems.push(`${who} could not open the vet's record (HTTP ${one.status}: ${msgOf(one).slice(0, 80)})`);
              }
              const all = await http('GET', `${apiBase}/medical-records`, null, owner.token);
              if (!(all.json?.data?.records || []).some(r => r.id === madeId)) problems.push('the owner\'s own records page does not show the vet\'s record');
              const peek = await http('GET', `${apiBase}/medical-records?animalId=${animalId}`, null, stranger.token);
              if ((peek.json?.data?.records || []).some(r => r.id === madeId)) problems.push('a stranger listed another owner\'s medical record');
              const open = await http('GET', `${apiBase}/medical-records/${madeId}`, null, stranger.token);
              if (open.status < 400) problems.push('a stranger opened another owner\'s medical record');
              psql('verifydb', `SET search_path TO ${SCHEMA}, public; UPDATE medical_records SET is_confidential = true WHERE id = '${madeId}';`);
              const hidden = await http('GET', `${apiBase}/medical-records?animalId=${animalId}`, null, owner.token);
              if ((hidden.json?.data?.records || []).some(r => r.id === madeId)) problems.push('a confidential record is listed for someone who is not on it');
            }
          }
        }
        // Gates found by the independent audit: a reminder on someone else's animal, another farm's sensor readings, and a hospital
        // outside any network whose cases and admissions only its own people may change.
        {
          const u = () => require('crypto').randomUUID();
          const a2 = await signUp('pet_owner');
          const other = await signUp('pet_owner');
          const an2 = await http('POST', `${apiBase}/animals`, { name: 'Gate Cat', species: 'Cat', gender: 'male', dateOfBirth: '2023-01-01' }, a2.token);
          const rem = await http('POST', `${apiBase}/wellness/reminders`, { animalId: an2.json?.data?.id, reminderType: 'checkup', title: 'Planted', dueDate: '2027-01-01' }, other.token);
          if (rem.status < 400) problems.push('a stranger attached a wellness reminder to another person\'s animal');
          const farm2 = u(); const sensor = u(); const hosp = u(); const kase = u(); const adm = u();
          psql('verifydb', `SET search_path TO ${SCHEMA}, public;
            INSERT INTO enterprises (id, name, enterprise_type, owner_id) VALUES ('${farm2}', 'Verify Gate Farm 2', 'dairy', '${a2.id}');
            INSERT INTO iot_sensors (id, enterprise_id, sensor_name, sensor_type) VALUES ('${sensor}', '${farm2}', 'Gate probe', 'temperature');
            INSERT INTO vet_hospitals (id, name, owner_id) VALUES ('${hosp}', 'Verify Standalone Hospital', '${a2.id}');
            INSERT INTO workflow_cases (id, hospital_id) VALUES ('${kase}', '${hosp}');
            INSERT INTO inpatient_admissions (id, hospital_id, animal_id, owner_id, admitted_by) VALUES ('${adm}', '${hosp}', '${an2.json?.data?.id}', '${a2.id}', '${a2.id}');`);
          const readings = await http('GET', `${apiBase}/iot/sensors/${sensor}/readings`, null, other.token);
          if (readings.status !== 403) problems.push(`a stranger read another farm's sensor readings (HTTP ${readings.status})`);
          for (const [label, method, url, body] of [['change a case', 'PUT', `/workflow/cases/${kase}`, { diagnosis: 'Planted' }], ['read a case', 'GET', `/workflow/cases/${kase}`, null],
            ['change an admission', 'PUT', `/inpatient/${adm}`, { careInstructions: 'Planted' }]]) {
            const r = await http(method, `${apiBase}${url}`, body, other.token);
            if (r.status !== 403) problems.push(`a stranger could ${label} of a hospital they do not work for (HTTP ${r.status})`);
          }
          const own = await http('PUT', `${apiBase}/inpatient/${adm}`, { careInstructions: 'Owner of the hospital' }, a2.token);
          if (own.status >= 400) problems.push(`the hospital's own owner was refused (HTTP ${own.status}: ${msgOf(own).slice(0, 80)})`);
        }
      } catch (e) { problems.push(`PHASE 6p threw: ${String(e.message).slice(0, 200)}`); }
      if (problems.length) fail('Farm create routes or record visibility misbehave on the real server.', problems);
      else ok('strangers refused on every farm create route and farm health list; the owner and the booked vet see the vet\'s record; confidential stays with its authors');
    }


    // ── PHASE 6q: ids carried in the request data stay on their farm; a vet reaches only the herds they treat; people delete only
    // their own unused files; a pharmacist reads the review history (HARNESS H15). Every refusal: plain words AND nothing changed. ──
    if (serverHealthy && port) {
      step('PHASE 6q Data-borne ids, vet herd access, uploaded files, pharmacist review history');
      const apiBase = `http://127.0.0.1:${port}/api/v1`;
      const problems = [];
      // 6q checks who may reach what, not money: it runs with payments off (the referral journey below switches them on
      // for itself). Payments are ON by default since 089, so they are switched back on when 6q ends.
      psql('verifydb', `SET search_path TO ${SCHEMA}, public; UPDATE system_settings SET value = 'false' WHERE key = 'payment.enabled';`);
      await new Promise(r => setTimeout(r, 62000)); // the payment settings cache lives 60 seconds
      const journeys = new Map(); // journey -> { checks, failed }
      let current = 'setup';
      const journey = (name) => { current = name; if (!journeys.has(name)) journeys.set(name, { checks: 0, failed: 0 }); };
      journey('setup');
      const check = (cond, text) => { const j = journeys.get(current); j.checks++; if (!cond) { j.failed++; problems.push(`[${current}] ${text}`); } return !!cond; };
      const S = SCHEMA;
      const sql = (q) => psql('verifydb', `SET search_path TO ${SCHEMA}, public; ${q}`);
      const rows = (q) => psqlJson('verifydb', `SELECT * FROM (${q}) jt_q`);
      const uuid = () => require('crypto').randomUUID();
      const msgOf = (r) => r.json?.message || r.json?.error?.message || (typeof r.json?.error === 'string' ? r.json.error : '') || '';
      const brief = (r) => `HTTP ${r.status} ${JSON.stringify(r.json || {}).slice(0, 220)}`;
      const plain = (r) => { const m = msgOf(r); return m.length >= 25 && m.includes(' ') && !/status code|\bHTTP\b|\b[45]\d\d\b|\bat .+\(|undefined|\[object|Error:|violates|syntax|invalid input|constraint|column|relation/i.test(m); };
      const idOf = (r) => r.json?.data?.id || r.json?.id || null;
      const count = (t) => Number(rows(`SELECT COUNT(*)::int AS n FROM ${S}.${t}`)[0].n);
      const rowOf = (t, id) => JSON.stringify(rows(`SELECT * FROM ${S}.${t} WHERE id = '${id}'`)[0] || null);
      const call = (method, url, tok, body) => http(method, `${apiBase}${url}`, body, tok);
      // A refused create: refused with the expected status, in plain words, and not one row more.
      const refuseCreate = async (label, table, url, tok, body, statuses = [403]) => {
        const before = count(table);
        const r = await call('POST', url, tok, body);
        check(statuses.includes(r.status), `${label}: expected a refusal (${statuses.join('/')}), got ${brief(r)}  [POST ${url} ${JSON.stringify(body).slice(0, 220)}]`);
        if (statuses.includes(r.status)) check(plain(r), `${label}: the refusal is not a plain sentence: '${msgOf(r).slice(0, 160)}'`);
        const after = count(table);
        check(after === before, `${label}: ${table} changed (${before} -> ${after})  [POST ${url} ${JSON.stringify(body).slice(0, 220)}]`);
        return r;
      };
      const refuseUpdate = async (label, table, id, url, tok, body, statuses = [403], method = 'PUT') => {
        const before = rowOf(table, id);
        const r = await call(method, url, tok, body);
        check(statuses.includes(r.status), `${label}: expected a refusal (${statuses.join('/')}), got ${brief(r)}  [${method} ${url} ${JSON.stringify(body)}]`);
        if (statuses.includes(r.status)) check(plain(r), `${label}: the refusal is not a plain sentence: '${msgOf(r).slice(0, 160)}'`);
        check(rowOf(table, id) === before, `${label}: the ${table} row CHANGED after ${method} ${url} ${JSON.stringify(body)}`);
        return r;
      };
      const works = async (label, method, url, tok, body) => {
        const r = await call(method, url, tok, body);
        check(r.status >= 200 && r.status < 300, `${label}: the legitimate request failed: ${brief(r)}  [${method} ${url} ${JSON.stringify(body || {}).slice(0, 220)}]`);
        return r;
      };
      let seq = (Math.floor(Date.now() / 1000) % 100000000) + 130000;
      const signUp = async (role, dbRole) => {
        const email = `verify.q.${role}.${Date.now()}.${seq}@example.com`;
        const body = { firstName: 'Queue', lastName: 'Verify', email, phone: `9${String(seq++).padStart(9, '0')}`, password: 'Password1', confirmPassword: 'Password1', role, acceptTerms: true };
        if (role === 'veterinarian') body.licenseNumber = 'VERIFY-LIC-6Q';
        await http('POST', `${apiBase}/auth/register`, body);
        if (dbRole || role === 'veterinarian') sql(`UPDATE users SET ${dbRole ? `role = '${dbRole}', ` : ''}account_status = 'active', is_active = true WHERE email = '${email}';`);
        const login = await http('POST', `${apiBase}/auth/login`, { email, password: 'Password1' });
        return { token: login.json?.data?.token, id: login.json?.data?.user?.id, email };
      };
      let slotN = 0;
      const slot = () => { const m = 6 * 60 + 5 * slotN++; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
      const bookRow = (owner, vet, col, subject, ent) => {
        const id = uuid();
        sql(`INSERT INTO bookings (id, pet_owner_id, veterinarian_id, ${col}, enterprise_id, scheduled_date, time_slot_start, time_slot_end, status) VALUES ('${id}', '${owner}', '${vet}', '${subject}', ${ent ? `'${ent}'` : 'NULL'}, (now() AT TIME ZONE $tz$Asia/Kolkata$tz$)::date, '${slot()}', '23:59', 'confirmed');`);
        return id;
      };
      let secondProc = null;
      const madeFiles = [];
      try {
        const fa = await signUp('farmer');
        const fb = await signUp('farmer');
        const farmVet = await signUp('veterinarian');
        const bookVet = await signUp('veterinarian');
        const lonelyVet = await signUp('veterinarian');
        const victim = await signUp('pet_owner');
        const stranger = await signUp('pet_owner');
        const viewer = await signUp('pet_owner');
        const admin = await signUp('pet_owner', 'admin');
        const everyone = [fa, fb, farmVet, bookVet, lonelyVet, victim, stranger, viewer, admin];
        if (everyone.some(u => !u.token || !u.id)) throw new Error('could not create the PHASE 6q accounts');
        const A = uuid(); const B = uuid();
        sql(`INSERT INTO enterprises (id, name, enterprise_type, owner_id) VALUES ('${A}', 'Verify Q Farm A', 'dairy', '${fa.id}'), ('${B}', 'Verify Q Farm B', 'dairy', '${fb.id}');
             INSERT INTO enterprise_members (enterprise_id, user_id, role) VALUES ('${A}', '${farmVet.id}', 'farm_vet'), ('${A}', '${viewer.id}', 'viewer');`);

        // ── fixtures through the same API the screens use; each one is also the "own farm works" check ──
        journey('A0 fixtures on both farms (own ids succeed)');
        const fixtures = async (E, owner, tag) => {
          const f = { E };
          f.loc = idOf(await works(`${tag} location`, 'POST', '/locations', owner.token, { enterpriseId: E, name: `${tag} Barn`, locationType: 'barn' }));
          for (const [key, name] of [['g1', 'Herd One'], ['g2', 'Herd Two']]) {
            const r = await works(`${tag} ${name}`, 'POST', '/animal-groups', owner.token, { enterpriseId: E, name: `${tag} ${name}`, groupType: 'herd', species: 'Cattle', managementMode: 'batch', targetCount: 40 });
            f[key] = idOf(r) || rows(`SELECT id FROM ${S}.animal_groups WHERE name = '${tag} ${name}'`)[0]?.id;
          }
          sql(`UPDATE animal_groups SET current_count = 40 WHERE id IN ('${f.g1}', '${f.g2}');`);
          for (const [key, gender] of [['cow', 'female'], ['bull', 'male'], ['calf', 'female']]) {
            f[key] = idOf(await works(`${tag} animal ${key}`, 'POST', '/animals', owner.token, { name: `${tag} ${key}`, species: 'Cattle', gender, enterpriseId: E }));
          }
          f.sensor = idOf(await works(`${tag} sensor`, 'POST', `/enterprises/${E}/iot/sensors`, owner.token, { enterpriseId: E, sensorName: `${tag} probe`, sensorType: 'temperature', locationId: f.loc, animalId: f.cow }));
          f.batch = idOf(await works(`${tag} supply batch`, 'POST', `/enterprises/${E}/supply-chain/batches`, owner.token, { enterpriseId: E, batchNumber: `${tag}-1`, productType: 'milk', sourceGroupId: f.g1, sourceAnimalIds: [f.cow] }));
          f.template = idOf(await works(`${tag} report template`, 'POST', `/enterprises/${E}/reports/templates`, owner.token, { enterpriseId: E, name: `${tag} template`, reportType: 'health' }));
          f.twin = idOf(await works(`${tag} digital twin`, 'POST', `/enterprises/${E}/digital-twins`, owner.token, { name: `${tag} twin` }));
          f.zone = idOf(await works(`${tag} geofence zone`, 'POST', `/enterprises/${E}/geospatial/zones`, owner.token, { name: `${tag} zone`, centerLat: 10, centerLng: 76, radiusMeters: 100 }));
          f.campaign = idOf(await works(`${tag} campaign`, 'POST', '/campaigns', owner.token, { enterpriseId: E, campaignType: 'vaccination', name: `${tag} campaign`, groupId: f.g1 }));
          f.movement = idOf(await works(`${tag} movement`, 'POST', '/movements', owner.token, { enterpriseId: E, movementType: 'transfer', animalId: f.cow, toLocationId: f.loc }));
          return f;
        };
        const a = await fixtures(A, fa, 'QA');
        const b = await fixtures(B, fb, 'QB');
        const missing = Object.entries({ ...a }).concat(Object.entries(b)).filter(([, v]) => !v).map(([k]) => k);
        check(missing.length === 0, `fixtures without an id: ${missing.join(', ')}`);

        // EN-01: another farm's people can neither see nor change the sharing of this farm's batch.
        for (const [method, body] of [['GET', null], ['POST', { stateCode: 33, districtCode: 573 }], ['DELETE', null]]) {
          const other = await http(method, `${apiBase}/supply-chain/batches/${a.batch}/share`, body, fb.token);
          check(other.status === 403 || other.status === 404, `another farm ${method} on a batch share: HTTP ${other.status}`);
        }
        const nobody = await http('GET', `${apiBase}/supply-chain/batches/${a.batch}/share`);
        check(nobody.status === 401, `reading a share without sign-in: HTTP ${nobody.status}`);
        const viewerPublish = await http('POST', `${apiBase}/supply-chain/batches/${a.batch}/share`, { stateCode: 33, districtCode: 573 }, viewer.token);
        check(viewerPublish.status === 403, `a viewer publishing a batch: HTTP ${viewerPublish.status}`);
        const vetPublish = await http('POST', `${apiBase}/supply-chain/batches/${a.batch}/share`, { stateCode: 33, districtCode: 573 }, farmVet.token);
        check(vetPublish.status === 403, `a farm vet publishing a batch: HTTP ${vetPublish.status}`);

        const E = `/enterprises/${A}`;
        const day = '2026-11-20';
        // [label, table, url, valid body with OWN ids, who else may (farm vet), foreign-id variants]
        const creates = [
          ['genetic profile', 'genetic_profiles', `${E}/genetic-profiles`, { enterpriseId: A, animalId: a.cow, sireId: a.bull, damId: a.calf }, true,
            { animalId: b.cow, sireId: b.bull, damId: b.cow }],
          ['supply-chain batch', 'product_batches', `${E}/supply-chain/batches`, { enterpriseId: A, batchNumber: 'QA-2', productType: 'milk', sourceGroupId: a.g1, sourceAnimalIds: [a.cow] }, 'looks',
            { sourceGroupId: b.g1, sourceAnimalIds: [a.cow, b.cow] }],
          ['traceability event', 'traceability_events', `${E}/supply-chain/events`, { enterpriseId: A, eventType: 'harvest', title: 'Milked', batchId: a.batch, animalId: a.cow }, 'looks',
            { batchId: b.batch, animalId: b.cow }],
          ['workforce task', 'workforce_tasks', `${E}/workforce/tasks`, { enterpriseId: A, title: 'Clean shed', locationId: a.loc, animalId: a.cow, groupId: a.g1, assignedTo: farmVet.id }, true,
            { locationId: b.loc, animalId: b.cow, groupId: b.g1, assignedTo: stranger.id }],
          ['shift', 'shift_schedules', `${E}/workforce/shifts`, { enterpriseId: A, userId: fa.id, shiftDate: day, startTime: '08:00', endTime: '12:00', locationId: a.loc }, false,
            { userId: stranger.id, locationId: b.loc }],
          ['IoT sensor', 'iot_sensors', `${E}/iot/sensors`, { enterpriseId: A, sensorName: 'Second', sensorType: 'temperature', locationId: a.loc, animalId: a.cow }, 'looks', // devices: owner or manager only (NUT-240)
            { locationId: b.loc, animalId: b.cow }],
          ['sensor reading', 'sensor_readings', `${E}/iot/readings`, { enterpriseId: A, sensorId: a.sensor, value: 38 }, true,
            { sensorId: b.sensor }],
          ['report generation', 'generated_reports', `${E}/reports/generate`, { enterpriseId: A, reportType: 'health', templateId: a.template, name: 'Q report' }, true,
            { templateId: b.template }],
          ['simulation', 'simulation_runs', `${E}/simulations`, { twinId: a.twin, name: 'What if', scenarioType: 'disease_spread' }, true,
            { twinId: b.twin }],
          ['geospatial event', 'geospatial_events', `${E}/geospatial/events`, { latitude: 10, longitude: 76, sensorId: a.sensor, zoneId: a.zone, animalId: a.cow }, true,
            { sensorId: b.sensor, zoneId: b.zone, animalId: b.cow }],
          ['lineage pair', 'lineage_pairs', `${E}/lineage-pairs`, { enterpriseId: A, sireId: a.bull, damId: a.cow }, true,
            { sireId: b.bull, damId: b.cow }],
          ['health observation', 'health_observations', `${E}/health/observations`, { enterpriseId: A, title: 'Limping', animalId: a.cow }, true,
            { animalId: b.cow, groupId: b.g1 }],
          ['breeding record', 'breeding_records', `${E}/breeding`, { enterpriseId: A, damId: a.cow, sireId: a.bull, breedingDate: day }, true,
            { damId: b.cow, sireId: b.bull, technicianId: stranger.id }],
          ['feed item', 'feed_inventory', `${E}/feed`, { feedName: 'Q hay', locationId: a.loc }, true,
            { locationId: b.loc }],
          ['compliance document', 'compliance_documents', `${E}/compliance`, { enterpriseId: A, documentType: 'permit', title: 'Q permit', relatedCampaignId: a.campaign, relatedMovementId: a.movement, animalIds: [a.cow], groupIds: [a.g1] }, true,
            { relatedCampaignId: b.campaign, relatedMovementId: b.movement, animalIds: [a.cow, b.cow], groupIds: [a.g1, b.g1] }],
          ['financial record', 'financial_records', `${E}/financial`, { enterpriseId: A, recordType: 'expense', category: 'labor', amount: 10, animalId: a.cow, groupId: a.g1 }, true,
            { animalId: b.cow, groupId: b.g1 }],
        ];
        const ownIds = {};
        let n = 0;
        for (const [label, table, url, body, vetMay, foreign] of creates) {
          journey(`A1 body.enterpriseId = another farm: ${label}`);
          await refuseCreate(`${label} with body.enterpriseId = farm B`, table, url, fa.token, { ...body, enterpriseId: B });
          journey(`A2 another farm's id in the data (POST): ${label}`);
          for (const [field, value] of Object.entries(foreign)) {
            await refuseCreate(`${label} with a foreign ${field}`, table, url, fa.token, { ...body, [field]: value });
            const one = Array.isArray(value) ? null : value;
            if (one) {
              await refuseCreate(`${label} with a foreign ${field} written without hyphens`, table, url, fa.token, { ...body, [field]: one.replace(/-/g, '') });
              await refuseCreate(`${label} with a foreign ${field} written in braces`, table, url, fa.token, { ...body, [field]: `{${one}}` }, [403, 400]);
            }
          }
          journey(`A2 own ids still work (owner, farm vet): ${label}`);
          const mine = await works(`owner: ${label}`, 'POST', url, fa.token, label === 'supply-chain batch' ? { ...body, batchNumber: `QA-own-${n++}` } : body);
          ownIds[label] = idOf(mine);
          if (vetMay === 'looks') {
            await refuseCreate(`${label} by the farm vet (view only)`, table, url, farmVet.token, label === 'supply-chain batch' ? { ...body, batchNumber: `QA-vet-${n++}` } : body);
          } else if (vetMay) {
            const vetBody = label === 'supply-chain batch' ? { ...body, batchNumber: `QA-vet-${n++}` } : body;
            await works(`farm vet: ${label}`, 'POST', url, farmVet.token, vetBody);
          }
        }

        journey('A2 farm vet looks at the supply chain but cannot change it');
        const seen = await http('GET', `${apiBase}${E}/supply-chain/batches`, null, farmVet.token);
        check(seen.status === 200, `farm vet cannot list batches: ${seen.status}`);
        const edited = await http('PUT', `${apiBase}/supply-chain/batches/${ownIds['supply-chain batch']}`, { productType: 'meat' }, farmVet.token);
        check(edited.status === 403, `farm vet edited a batch: ${edited.status}`);
        const verified = await http('PATCH', `${apiBase}/supply-chain/events/${ownIds['traceability event']}/verify`, {}, farmVet.token);
        check(verified.status === 403, `farm vet verified a trace step: ${verified.status}`);

        // PUT of a farm record
        const shiftId = ownIds.shift; const taskId = ownIds['workforce task']; const geneId = ownIds['genetic profile']; const feedId = ownIds['feed item'];
        journey('A2 another farm\'s id in the data (PUT)');
        const puts = [
          ['genetic profile sire', 'genetic_profiles', geneId, `/genetic-profiles/${geneId}`, { sireId: b.bull }],
          ['genetic profile dam (no hyphens)', 'genetic_profiles', geneId, `/genetic-profiles/${geneId}`, { damId: b.cow.replace(/-/g, '') }],
          ['task assigned to a non-member', 'workforce_tasks', taskId, `/workforce/tasks/${taskId}`, { assignedTo: stranger.id }],
          ['task assigned to a non-member (no hyphens)', 'workforce_tasks', taskId, `/workforce/tasks/${taskId}`, { assignedTo: stranger.id.replace(/-/g, '') }],
          ['sensor location', 'iot_sensors', a.sensor, `/iot/sensors/${a.sensor}`, { locationId: b.loc }],
          ['sensor animal', 'iot_sensors', a.sensor, `/iot/sensors/${a.sensor}`, { animalId: b.cow }],
          ['sensor location (no hyphens)', 'iot_sensors', a.sensor, `/iot/sensors/${a.sensor}`, { locationId: b.loc.replace(/-/g, '') }],
          ['shift location', 'shift_schedules', shiftId, `/workforce/shifts/${shiftId}`, { locationId: b.loc }],
        ];
        for (const [label, table, id, url, body] of puts) {
          if (!check(!!id, `${label}: no own record to update`)) continue;
          await refuseUpdate(label, table, id, url, fa.token, body);
        }
        journey('A2 PUT that the older services check themselves (location parent, campaign group, feed location)');
        await refuseUpdate('location parent on another farm', 'locations', a.loc, `/locations/${a.loc}`, fa.token, { parentLocationId: b.loc }, [400, 403, 404]);
        await refuseUpdate('campaign moved to another farm\'s group', 'treatment_campaigns', a.campaign, `/campaigns/${a.campaign}`, fa.token, { groupId: b.g1 }, [400, 403, 404]);
        if (feedId) {
          const before = rows(`SELECT location_id, enterprise_id FROM ${S}.feed_inventory WHERE id = '${feedId}'`)[0];
          await call('PUT', `/feed/${feedId}`, fa.token, { locationId: b.loc, feedName: 'Q hay renamed' });
          const after = rows(`SELECT location_id, enterprise_id FROM ${S}.feed_inventory WHERE id = '${feedId}'`)[0];
          check(JSON.stringify(before) === JSON.stringify(after), `PUT /feed saved another farm's location: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
        }
        journey('A2 PUT with own ids still works');
        await works('owner: genetic profile PUT own sire', 'PUT', `/genetic-profiles/${geneId}`, fa.token, { sireId: a.bull });
        await works('farm vet: genetic profile PUT', 'PUT', `/genetic-profiles/${geneId}`, farmVet.token, { sireId: a.bull, notes: 'vet checked' });
        await works('owner: task PUT assigned to a member', 'PUT', `/workforce/tasks/${taskId}`, fa.token, { assignedTo: farmVet.id });
        await works('owner: sensor PUT own location and animal', 'PUT', `/iot/sensors/${a.sensor}`, fa.token, { locationId: a.loc, animalId: a.cow });
        await works('owner: shift PUT own location', 'PUT', `/workforce/shifts/${shiftId}`, fa.token, { locationId: a.loc });
        await works('owner: campaign PUT own group', 'PUT', `/campaigns/${a.campaign}`, fa.token, { groupId: a.g2 });

        // ── A3 routes whose farm is named only in the data ──
        const dataFarm = [
          ['movement', 'movement_records', '/movements', { movementType: 'transfer', animalId: a.cow, toLocationId: a.loc }, { animalId: b.cow, groupId: b.g1, toLocationId: b.loc, fromLocationId: b.loc }],
          ['campaign', 'treatment_campaigns', '/campaigns', { campaignType: 'vaccination', name: 'Q own', groupId: a.g1 }, { groupId: b.g1 }],
          ['location', 'locations', '/locations', { name: 'Q pen', locationType: 'pen', parentLocationId: a.loc }, { parentLocationId: b.loc }],
          ['animal group', 'animal_groups', '/animal-groups', { name: 'Q third herd', groupType: 'herd', species: 'Cattle' }, {}],
          ['marketplace listing', 'marketplace_listings', '/marketplace/listings', { title: 'Q hay for sale', category: 'feed', listingType: 'fixed_price', price: 10 }, {}],
          ['AI chat session', 'ai_chat_sessions', '/ai-copilot/sessions', { title: 'Q chat', animalId: a.cow }, { animalId: b.cow }],
          ['wellness scorecard', 'wellness_scorecards', '/wellness/scorecards', { animalId: a.cow }, { animalId: b.cow }],
        ];
        for (const [label, table, url, body, foreign] of dataFarm) {
          journey(`A3 farm named only in the data: ${label}`);
          await refuseCreate(`${label} naming farm B`, table, url, fa.token, { ...body, enterpriseId: B, ...(foreign.animalId ? {} : {}) });
          await refuseCreate(`${label} naming farm B without hyphens`, table, url, fa.token, { ...body, enterpriseId: B.replace(/-/g, '') }, [403, 400]);
          await refuseCreate(`a stranger's ${label} naming farm A`, table, url, stranger.token, { ...body, enterpriseId: A });
          for (const [field, value] of Object.entries(foreign)) {
            await refuseCreate(`${label} on own farm with a foreign ${field}`, table, url, fa.token, { ...body, enterpriseId: A, [field]: value });
          }
          await works(`own farm: ${label}`, 'POST', url, fa.token, { ...body, enterpriseId: A });
        }
        journey('A3 farm vet on the data-named routes where the role allows');
        await works('farm vet creates a campaign on farm A', 'POST', '/campaigns', farmVet.token, { enterpriseId: A, campaignType: 'deworming', name: 'Q vet campaign', groupId: a.g1 });
        await refuseCreate('farm vet (not allowed by role) creating a location', 'locations', '/locations', farmVet.token, { enterpriseId: A, name: 'Q vet pen', locationType: 'pen' });
        journey('A3 a farm VIEWER (look only) writes nothing on the farm through the data-named routes');
        await refuseCreate('viewer: campaign', 'treatment_campaigns', '/campaigns', viewer.token, { enterpriseId: A, campaignType: 'deworming', name: 'viewer campaign' });
        await refuseCreate('viewer: marketplace listing in the farm\'s name', 'marketplace_listings', '/marketplace/listings', viewer.token, { enterpriseId: A, title: 'viewer sells farm hay', category: 'feed', listingType: 'fixed_price', price: 5 });
        await refuseCreate('viewer: AI chat filed under the farm', 'ai_chat_sessions', '/ai-copilot/sessions', viewer.token, { enterpriseId: A, title: 'viewer chat' });
        journey('A3 old routes: PUT /animal-groups cannot move a group to another farm');
        await call('PUT', `/animal-groups/${a.g2}`, fa.token, { enterpriseId: B, name: 'QA Herd Two' });
        check(rows(`SELECT enterprise_id FROM ${S}.animal_groups WHERE id = '${a.g2}'`)[0].enterprise_id === A, 'PUT /animal-groups moved the group to farm B');

        // ── A4 another person's animal / booking ──
        const dog = idOf(await works('victim registers a dog', 'POST', '/animals', victim.token, { name: 'Q Victim Dog', species: 'Dog', gender: 'female' }));
        const dog2 = idOf(await works('victim registers a second dog', 'POST', '/animals', victim.token, { name: 'Q Victim Dog Two', species: 'Dog', gender: 'male' }));
        const strangerDog = idOf(await works('stranger registers a dog', 'POST', '/animals', stranger.token, { name: 'Q Stranger Dog', species: 'Dog', gender: 'male' }));
        const tomorrow = bizDay(3);
        const bookingBody = (vet, animalId, start) => ({ veterinarianId: vet, animalId, scheduledDate: tomorrow, timeSlotStart: start, timeSlotEnd: '23:59', bookingType: 'video_call', reasonForVisit: 'Routine check' });
        const rec = (animalId) => ({ animalId, recordType: 'diagnosis', title: 'Q record', content: 'Checked' });
        journey('A4 a stranger cannot create anything on another person\'s animal');
        for (const [tag, id] of [['', dog], [' (id without hyphens)', dog.replace(/-/g, '')]]) {
          await refuseCreate(`stranger farmer: medical record${tag}`, 'medical_records', '/medical-records', fb.token, rec(id), [403, 400]);
          await refuseCreate(`unconnected vet: medical record${tag}`, 'medical_records', '/medical-records', lonelyVet.token, rec(id), [403, 400]);
          await refuseCreate(`stranger: booking${tag}`, 'bookings', '/bookings', stranger.token, bookingBody(bookVet.id, id, '09:00'), [403, 400]);
          await refuseCreate(`stranger: AI chat${tag}`, 'ai_chat_sessions', '/ai-copilot/sessions', stranger.token, { title: 'x', animalId: id }, [403, 400]);
          await refuseCreate(`stranger: new animal with a stranger's sire${tag}`, 'animals', '/animals', stranger.token, { name: 'Q Pup', species: 'Dog', gender: 'male', sireId: id }, [403, 400]);
          await refuseCreate(`stranger: new animal with a stranger's dam${tag}`, 'animals', '/animals', stranger.token, { name: 'Q Pup', species: 'Dog', gender: 'male', damId: id }, [403, 400]);
          await refuseCreate(`stranger: consultation on the animal${tag}`, 'consultations', '/consultations', stranger.token, { veterinarianId: bookVet.id, animalType: 'Dog', symptomDescription: 'Coughing for two days', animalId: id }, [403, 400]);
        }
        await refuseCreate('stranger: farm B animal as sire while naming farm B as the new animal\'s farm', 'animals', '/animals', stranger.token, { name: 'Q Calf', species: 'Cattle', gender: 'male', enterpriseId: B, sireId: b.bull }, [403]);
        journey('A4 legitimate: owner books own animal, booked vet writes a record and opens the consultation');
        await works('owner: new animal with own sire', 'POST', '/animals', victim.token, { name: 'Q Pup Own', species: 'Dog', gender: 'male', sireId: dog2, damId: dog });
        const booked = await works('owner books own dog', 'POST', '/bookings', victim.token, bookingBody(bookVet.id, dog, '10:00'));
        const bookingId = idOf(booked);
        await works('owner starts an AI chat on own dog', 'POST', '/ai-copilot/sessions', victim.token, { title: 'mine', animalId: dog });
        if (bookingId) {
          await works('vet confirms the booking', 'PUT', `/bookings/${bookingId}/confirm`, bookVet.token, {});
          sql(`UPDATE bookings SET status = 'confirmed' WHERE id = '${bookingId}';`);
        }
        journey('A4 a stranger cannot open a consultation from another person\'s booking');
        if (bookingId) {
          await refuseCreate('stranger: consultation with the victim\'s bookingId', 'consultations', '/consultations', stranger.token, { veterinarianId: bookVet.id, animalType: 'Dog', symptomDescription: 'Coughing for two days', bookingId });
          await refuseCreate('unconnected vet: consultation with the victim\'s bookingId', 'consultations', '/consultations', lonelyVet.token, { veterinarianId: lonelyVet.id, animalType: 'Dog', symptomDescription: 'Coughing for two days', bookingId, petOwnerId: victim.id });
          await refuseCreate('stranger: consultation with a made-up bookingId', 'consultations', '/consultations', stranger.token, { veterinarianId: bookVet.id, animalType: 'Dog', symptomDescription: 'Coughing for two days', bookingId: uuid() });
        }
        journey('A4 legitimate: owner books own animal, booked vet writes a record and opens the consultation');
        await works('booked vet writes a medical record', 'POST', '/medical-records', bookVet.token, rec(dog));
        const consult = await works('booked vet opens the consultation from the booking', 'POST', '/consultations', bookVet.token, { veterinarianId: bookVet.id, animalType: 'Dog', symptomDescription: 'Coughing for two days', bookingId, animalId: dog, petOwnerId: victim.id });
        const consultId = idOf(consult);
        const cRow = consultId ? rows(`SELECT user_id, animal_id FROM ${S}.consultations WHERE id = '${consultId}'`)[0] : null;
        check(cRow && cRow.user_id === victim.id && cRow.animal_id === dog, `the consultation from the booking should belong to the owner and the dog: ${JSON.stringify(cRow)}`);
        const again = await call('POST', '/consultations', victim.token, { veterinarianId: bookVet.id, animalType: 'Dog', symptomDescription: 'Coughing for two days', bookingId });
        check(again.status === 200 && idOf(again) === consultId, `the owner opening the same booking should get the same consultation: ${brief(again)}`);
        if (consultId) await works('booked vet updates the consultation naming the booked animal', 'PUT', `/consultations/${consultId}`, bookVet.token, { notes: 'ok', animalId: dog });
        journey('A4 PUT /consultations cannot be pointed at another person\'s animal');
        const sc = await call('POST', '/consultations', stranger.token, { veterinarianId: lonelyVet.id, animalType: 'Dog', symptomDescription: 'Coughing for two days', animalId: strangerDog });
        const scId = idOf(sc);
        if (check(!!scId, `the stranger could not open a consultation about their own dog: ${brief(sc)}`)) {
          await refuseUpdate('stranger re-points own consultation to the victim\'s dog', 'consultations', scId, `/consultations/${scId}`, stranger.token, { animalId: dog2 });
          await refuseUpdate('stranger re-points own consultation (no hyphens)', 'consultations', scId, `/consultations/${scId}`, stranger.token, { animalId: dog2.replace(/-/g, '') }, [403, 400]);
        }

        journey('A4 a hospital-PRIVATE animal is just as closed on these routes');
        const privDog = idOf(await works('victim registers a third dog', 'POST', '/animals', victim.token, { name: 'Q Private Dog', species: 'Dog', gender: 'female' }));
        const privNet = uuid();
        sql(`INSERT INTO hospital_networks (id, name) VALUES ('${privNet}', 'Verify Q Private Network');
             INSERT INTO animal_care_contexts (animal_id, network_id, visibility, is_active, enrollment_status) VALUES ('${privDog}', '${privNet}', 'private', true, 'active');`);
        await refuseCreate('stranger farmer: medical record on a hospital-private animal', 'medical_records', '/medical-records', fb.token, rec(privDog));
        await refuseCreate('stranger: booking a hospital-private animal', 'bookings', '/bookings', stranger.token, bookingBody(bookVet.id, privDog, '11:00'));
        await refuseCreate('stranger: AI chat on a hospital-private animal', 'ai_chat_sessions', '/ai-copilot/sessions', stranger.token, { title: 'x', animalId: privDog });
        await refuseCreate('stranger: wellness scorecard on a hospital-private animal', 'wellness_scorecards', '/wellness/scorecards', stranger.token, { animalId: privDog });
        if (scId) await refuseUpdate('stranger re-points own consultation to a hospital-private animal', 'consultations', scId, `/consultations/${scId}`, stranger.token, { animalId: privDog });

        // ── A5 the patient picker ──
        const patients = async (tok, q = '') => call('GET', `/prescriptions/patients?limit=500${q}`, tok);
        journey('A5 patient picker: a vet sees only their own clients');
        const pb = await patients(bookVet.token);
        const pbIds = (pb.json?.data?.users || []).map(x => x.id).sort();
        check(pb.status === 200 && pbIds.includes(victim.id), `the booked vet should see the client who booked: ${brief(pb)}`);
        const expected = rows(`SELECT DISTINCT u.id FROM ${S}.users u WHERE u.role IN ('pet_owner','farmer') AND u.is_active AND (EXISTS (SELECT 1 FROM ${S}.bookings b WHERE b.veterinarian_id = '${bookVet.id}' AND b.pet_owner_id = u.id AND b.status NOT IN ('cancelled','missed')) OR EXISTS (SELECT 1 FROM ${S}.consultations c WHERE c.veterinarian_id = '${bookVet.id}' AND c.user_id = u.id AND c.status <> 'cancelled'))`).map(x => x.id).sort();
        check(JSON.stringify(pbIds) === JSON.stringify(expected), `the booked vet's list should be exactly their clients (${expected.length}), got ${pbIds.length}`);
        check(!JSON.stringify(pb.json).includes(viewer.email), 'an unrelated person\'s email appears in the vet\'s patient list');
        for (const tok of [bookVet.token, lonelyVet.token]) {
          const s = await patients(tok, `&search=${encodeURIComponent(viewer.email)}`);
          check(s.status === 200 && (s.json?.data?.users || []).length === 0, `searching an unrelated person's email returned them: ${brief(s)}`);
        }
        const pl = await patients(lonelyVet.token);
        // lonelyVet has one client: the stranger who opened a consultation with them above.
        check((pl.json?.data?.users || []).every(x => x.id === stranger.id), `a vet sees people who never booked or consulted them: ${JSON.stringify((pl.json?.data?.users || []).map(x => x.email)).slice(0, 200)}`);
        const pa = await patients(admin.token, `&search=${encodeURIComponent(viewer.email)}`);
        check((pa.json?.data?.users || []).some(x => x.id === viewer.id), `an admin should find any pet owner: ${brief(pa)}`);
        const po = await patients(stranger.token);
        check(po.status === 403, `a pet owner can read the patient picker: ${brief(po)}`);
        const ownerList = await call('GET', `/animals?ownerId=${viewer.id}`, bookVet.token);
        check(ownerList.status === 403, `a vet can list the animals of a person who is not their client: ${brief(ownerList)}`);

        // ── B vet access to herds (before any adversarial consultation is created) ──
        const farmGroups = rows(`SELECT id FROM ${S}.animal_groups WHERE enterprise_id = '${A}' AND is_active`).map(x => x.id).sort();
        const g1Booking = bookRow(fa.id, bookVet.id, 'group_id', a.g1, A);
        const noGroup = uuid();
        const reads = (g) => [`/animal-groups/${g}/cycles`, `/animal-groups/${g}/cycles/active`, `/animal-groups/${g}/population-events`, `/prescriptions/group/${g}`, `/animal-groups/${g}/health-metrics`, `/animal-groups/${g}/withdrawal`, `/animal-groups/${g}/reconcile`];
        journey('B farmer runs the herd (cycle, head count)');
        const cyc = await works('farm owner opens a batch cycle', 'POST', `/animal-groups/${a.g1}/cycles`, fa.token, { name: 'Q cycle', placedCount: 40 });
        const cycleId = idOf(cyc);
        const writesOn = async (who, tok, g, cid) => {
          const state = () => JSON.stringify([rows(`SELECT current_count, name, is_active FROM ${S}.animal_groups WHERE id = '${g}'`), rows(`SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE status = 'active')::int AS open FROM ${S}.group_cycles WHERE group_id = '${g}'`), count('group_population_events')]);
          const before = state();
          for (const [label, method, url, body] of [
            ['open a cycle', 'POST', `/animal-groups/${g}/cycles`, { name: 'Vet cycle', placedCount: 5 }],
            ...(cid ? [['close the cycle', 'POST', `/group-cycles/${cid}/close`, { reason: 'vet' }]] : []),
            ['change the head count', 'POST', `/animal-groups/${g}/population-events`, { eventType: 'adjustment', quantity: 1, reason: 'vet' }],
            ['rename the group', 'PUT', `/animal-groups/${g}`, { name: 'Renamed by vet' }],
            ['delete the group', 'DELETE', `/animal-groups/${g}`, undefined]]) {
            const r = await call(method, url, tok, body);
            check(r.status === 403 && plain(r), `${who} could ${label}, or was refused without words: ${brief(r)}`);
          }
          check(state() === before, `${who}'s refused writes changed the database: ${before} -> ${state()}`);
        };
        journey('B farm vet: sees every group of the farm and reads it');
        const lf = await works('farm vet list', 'GET', '/vet/animal-groups', farmVet.token);
        const lfIds = (lf.json?.data?.groups || []).map(x => x.id).sort();
        check(JSON.stringify(lfIds) === JSON.stringify(farmGroups), `farm vet should see exactly farm A's ${farmGroups.length} groups, got ${lfIds.length} (${brief(lf).slice(0, 150)})`);
        check((lf.json?.data?.groups || []).every(x => x.mayPrescribe === true && x.farmRole === 'farm_vet' && x.enterpriseId === A), `farm vet rows: wrong mayPrescribe/farmRole: ${JSON.stringify(lf.json?.data?.groups?.[0])}`);
        check(lf.json?.data?.managesFarm === false, 'farm vet: managesFarm should be false');
        for (const u of reads(a.g1)) { const r = await call('GET', u, farmVet.token); check(r.status === 200, `farm vet cannot read ${u}: ${brief(r)}`); }
        const act = await call('GET', `/animal-groups/${a.g1}/cycles/active`, farmVet.token);
        check(act.json?.data?.id === cycleId, `farm vet should see the cycle the farmer opened: ${brief(act)}`);
        journey('B farm vet changes nothing on the herd');
        await writesOn('farm vet', farmVet.token, a.g1, cycleId);

        journey('B booked vet (one group): sees only that group, reads it, changes nothing');
        const lb = await works('booked vet list', 'GET', '/vet/animal-groups', bookVet.token);
        check(JSON.stringify((lb.json?.data?.groups || []).map(x => x.id)) === JSON.stringify([a.g1]), `booked vet should see only the booked group: ${JSON.stringify((lb.json?.data?.groups || []).map(x => x.name))}`);
        check(lb.json?.data?.groups?.[0]?.mayPrescribe === true && lb.json?.data?.groups?.[0]?.hasAppointment === true, `booked vet row flags: ${JSON.stringify(lb.json?.data?.groups?.[0])}`);
        for (const u of reads(a.g1)) { const r = await call('GET', u, bookVet.token); check(r.status === 200, `booked vet cannot read ${u}: ${brief(r)}`); }
        await writesOn('booked vet', bookVet.token, a.g1, cycleId);
        for (const u of reads(a.g2)) { const r = await call('GET', u, bookVet.token); check(r.status === 403 && plain(r), `booked vet read ANOTHER group of the farm: ${u} -> ${brief(r)}`); }

        journey('B farmer and unrelated people');
        const lfarm = await call('GET', '/vet/animal-groups', fa.token);
        check(lfarm.status === 403 && plain(lfarm), `a farmer calling /vet/animal-groups: ${brief(lfarm)}`);
        const lown = await call('GET', '/vet/animal-groups', stranger.token);
        check(lown.status === 403, `a pet owner calling /vet/animal-groups: ${brief(lown)}`);
        for (const u of reads(a.g1)) { const r = await call('GET', u, fb.token); check(r.status === 403 && plain(r), `another farmer read ${u}: ${brief(r)}`); }

        journey('B unconnected vet: empty list, one refusal for real and made-up groups, no prescribing');
        const ll = await works('unconnected vet list', 'GET', '/vet/animal-groups', lonelyVet.token);
        check((ll.json?.data?.groups || []).length === 0 && ll.json?.data?.managesFarm === false, `unconnected vet list should be empty: ${brief(ll)}`);
        const realReads = reads(a.g1); const fakeReads = reads(noGroup);
        for (let i = 0; i < realReads.length; i++) {
          const r1 = await call('GET', realReads[i], lonelyVet.token); const r2 = await call('GET', fakeReads[i], lonelyVet.token);
          check(r1.status === 403 && plain(r1), `unconnected vet ${realReads[i]}: ${brief(r1)}`);
          check(r1.status === r2.status && msgOf(r1) === msgOf(r2), `real and made-up group differ on ${realReads[i].split('/').slice(3).join('/') || 'prescriptions/group'}: ${r1.status} '${msgOf(r1).slice(0, 60)}' vs ${r2.status} '${msgOf(r2).slice(0, 60)}'`);
        }
        await writesOn('unconnected vet', lonelyVet.token, a.g1, cycleId);
        const line = (name) => ({ name, dosage: '5 ml', frequency: 'Once daily', treatmentDays: 2, withdrawalMilkDays: 3, withdrawalMeatDays: 10 });
        const rxBody = (extra, name) => ({ diagnosis: 'Q', instructions: '', medications: [line(name)], ...extra });
        await refuseCreate('unconnected vet prescribes for a real group', 'prescriptions', '/prescriptions', lonelyVet.token, rxBody({ groupId: a.g1 }, 'Q nope'));
        const rxFake = await refuseCreate('unconnected vet prescribes for a made-up group', 'prescriptions', '/prescriptions', lonelyVet.token, rxBody({ groupId: noGroup }, 'Q nope'));
        const rxReal = await call('POST', '/prescriptions', lonelyVet.token, rxBody({ groupId: a.g1 }, 'Q nope'));
        check(rxReal.status === rxFake.status && msgOf(rxReal) === msgOf(rxFake), `prescribing: real vs made-up group differ: ${brief(rxReal)} vs ${brief(rxFake)}`);

        journey('B/A6 vets prescribe for a group; the server addresses it to the farm owner; the farmer sees it');
        await refuseCreate('booked vet prescribes for the farm\'s OTHER group', 'prescriptions', '/prescriptions', bookVet.token, rxBody({ groupId: a.g2 }, 'Q other group'));
        for (const [who, tok, g] of [['farm vet', farmVet.token, a.g2], ['booked vet', bookVet.token, a.g1]]) {
          const r = await works(`${who} prescribes for a group, naming a stranger as the owner`, 'POST', '/prescriptions', tok, rxBody({ groupId: g, petOwnerId: stranger.id }, `Q herd ${who}`));
          const id = idOf(r);
          if (!id) continue;
          const saved = rows(`SELECT pet_owner_id, group_id FROM ${S}.prescriptions WHERE id = '${id}'`)[0];
          check(saved?.pet_owner_id === fa.id, `${who}: saved pet_owner_id should be the farm owner, got ${saved?.pet_owner_id === stranger.id ? 'the STRANGER named in the request' : saved?.pet_owner_id}`);
          const seen = await call('GET', `/prescriptions/group/${g}`, fa.token);
          check(JSON.stringify(seen.json || {}).includes(id), `the farmer does not see the ${who}'s prescription on GET /prescriptions/group: ${brief(seen)}`);
          const peek = await call('GET', '/prescriptions/me?limit=100', stranger.token);
          check(!JSON.stringify(peek.json || {}).includes(id), `the stranger named in the request sees the ${who}'s prescription in their own list`);
        }
        const bare = await works('farm vet prescribes for a group without naming any owner', 'POST', '/prescriptions', farmVet.token, rxBody({ groupId: a.g1 }, 'Q no owner named'));
        if (idOf(bare)) check(rows(`SELECT pet_owner_id FROM ${S}.prescriptions WHERE id = '${idOf(bare)}'`)[0]?.pet_owner_id === fa.id, 'without petOwnerId the server did not derive the farm owner');
        const ar = await works('admin writes a group prescription without petOwnerId', 'POST', '/prescriptions', admin.token, rxBody({ groupId: a.g1 }, 'Q admin'));
        if (idOf(ar)) check(rows(`SELECT pet_owner_id FROM ${S}.prescriptions WHERE id = '${idOf(ar)}'`)[0]?.pet_owner_id === fa.id, 'admin group prescription not addressed to the farm owner');

        journey('B permissions and genetics for vets');
        const perms = await call('GET', '/permissions/my', farmVet.token);
        for (const p of ['enterprise_groups', 'genomic_lineage']) check((perms.json?.data?.permissions || []).includes(p), `GET /permissions/my for a vet lacks ${p}`);
        const gl = await call('GET', `/enterprises/${A}/genetic-profiles`, farmVet.token);
        check(gl.status === 200 && JSON.stringify(gl.json).includes(geneId), `farm vet cannot list the farm's genetic profiles: ${brief(gl)}`);
        await works('farm vet edits a genetic profile', 'PUT', `/genetic-profiles/${geneId}`, farmVet.token, { generation: 2 });
        check(Number(rows(`SELECT generation FROM ${S}.genetic_profiles WHERE id = '${geneId}'`)[0]?.generation) === 2, 'farm vet\'s genetic edit was not saved');
        const tree = await call('GET', `/genetic-profiles/${a.cow}/lineage-tree`, farmVet.token);
        check(tree.status === 200, `farm vet cannot read the lineage tree: ${brief(tree)}`);
        const gl2 = await call('GET', `/enterprises/${A}/genetic-profiles`, lonelyVet.token);
        check(gl2.status === 403 && plain(gl2) && !JSON.stringify(gl2.json).includes(a.cow), `unconnected vet listing genetic profiles: ${brief(gl2)}`);
        await refuseUpdate('unconnected vet edits a genetic profile', 'genetic_profiles', geneId, `/genetic-profiles/${geneId}`, lonelyVet.token, { generation: 9 });
        const tree2 = await call('GET', `/genetic-profiles/${a.cow}/lineage-tree`, lonelyVet.token);
        check(tree2.status === 403 && plain(tree2), `unconnected vet reading the lineage tree: ${brief(tree2)}`);

        // ── A6 animal prescriptions ──
        journey('A6 animal prescriptions: unconnected refused; addressee decided by the server');
        await refuseCreate('unconnected vet, petOwnerId = the real owner, unconnected animal', 'prescriptions', '/prescriptions', lonelyVet.token, rxBody({ animalId: dog, petOwnerId: victim.id }, 'Q planted'));
        await refuseCreate('unconnected vet, no petOwnerId', 'prescriptions', '/prescriptions', lonelyVet.token, rxBody({ animalId: dog }, 'Q planted'));
        await refuseCreate('unconnected vet borrowing another vet\'s consultationId', 'prescriptions', '/prescriptions', lonelyVet.token, rxBody({ consultationId: consultId }, 'Q planted'));
        for (const [label, extra] of [['standalone, naming a stranger', { animalId: dog, petOwnerId: stranger.id }], ['from the consultation, naming a stranger', { consultationId: consultId, petOwnerId: stranger.id }], ['client\'s second animal (patient picker)', { animalId: dog2, petOwnerId: victim.id }]]) {
          const r = await works(`booked vet prescribes: ${label}`, 'POST', '/prescriptions', bookVet.token, rxBody(extra, `Q ${label.slice(0, 20)}`));
          if (idOf(r)) check(rows(`SELECT pet_owner_id FROM ${S}.prescriptions WHERE id = '${idOf(r)}'`)[0]?.pet_owner_id === victim.id, `${label}: pet_owner_id is not the animal's owner`);
        }
        // a consultation of this vet with ANOTHER person and no animal must not re-address the victim's dog's prescription
        const otherC = uuid();
        sql(`INSERT INTO consultations (id, user_id, veterinarian_id, animal_type, symptom_description, status) VALUES ('${otherC}', '${viewer.id}', '${bookVet.id}', 'Dog', 'General advice only', 'scheduled');`);
        {
          const nBefore = count('prescriptions');
          const r = await call('POST', '/prescriptions', bookVet.token, rxBody({ animalId: dog, consultationId: otherC }, 'Q misaddressed'));
          check(r.status === 403 && r.json?.error?.code === 'RX_APPOINTMENT_MISMATCH' && plain(r) && count('prescriptions') === nBefore, `another person's animal-less consultation: expected 403 RX_APPOINTMENT_MISMATCH and nothing saved: ${brief(r)}`);
          const saved = idOf(r) ? rows(`SELECT pet_owner_id FROM ${S}.prescriptions WHERE id = '${idOf(r)}'`)[0] : null;
          check(!saved || saved.pet_owner_id === victim.id, `a prescription for the victim's dog was saved addressed to ANOTHER person (the user of the vet's animal-less consultation): ${brief(r)}`);
        }
        sql(`DELETE FROM consultations WHERE id = '${otherC}';`);

        // ── D pharmacist reads the review history ──
        journey('D pharmacist of the network pharmacy reads the review history');
        const pharm = await signUp('pet_owner', 'pharmacist');
        const pharmOther = await signUp('pet_owner', 'pharmacist');
        const net1 = uuid(); const net2 = uuid(); const ph1 = uuid(); const ph2 = uuid();
        sql(`INSERT INTO hospital_networks (id, name) VALUES ('${net1}', 'Verify Q Net One'), ('${net2}', 'Verify Q Net Two');
             INSERT INTO hospital_pharmacies (id, network_id, pharmacy_name, is_primary_pharmacy) VALUES ('${ph1}', '${net1}', 'Q Pharmacy', true), ('${ph2}', '${net2}', 'Q Pharmacy Other', true);
             INSERT INTO hospital_network_members (network_id, user_id, network_role) VALUES ('${net1}', '${pharm.id}', 'hospital_staff'), ('${net2}', '${pharmOther.id}', 'hospital_staff'), ('${net1}', '${bookVet.id}', 'hospital_staff');`);
        const netRx = await works('booked vet sends a prescription to the network pharmacy', 'POST', '/prescriptions', bookVet.token, rxBody({ animalId: dog, networkId: net1 }, 'Q pharmacy line'));
        const netRxId = idOf(netRx);
        if (netRxId) {
          await works('pharmacist posts a review', 'POST', `/prescriptions/${netRxId}/review`, pharm.token, { review_status: 'needs_clarification', suggested_modifications: 'Please confirm the dose' });
          for (const [who, u] of [['pharmacist', pharm], ['vet', bookVet], ['owner', victim], ['admin', admin]]) {
            const r = await call('GET', `/prescriptions/${netRxId}/reviews`, u.token);
            check(r.status === 200 && Array.isArray(r.json) && r.json.length === 1 && JSON.stringify(r.json).includes('Please confirm the dose'), `${who} cannot read the review history: ${brief(r)}`);
          }
          for (const [who, u] of [['pharmacist of another network', pharmOther], ['stranger', stranger], ['unconnected vet', lonelyVet]]) {
            const r = await call('GET', `/prescriptions/${netRxId}/reviews`, u.token);
            check(r.status === 403 && plain(r), `${who} on the review history: ${brief(r)}`);
          }
        }

        // ── C files ──
        const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
        const upload = async (u, folder, video) => {
          const form = new FormData();
          form.append('folder', folder);
          form.append('file', new Blob([PNG], { type: video ? 'video/mp4' : 'image/png' }), video ? 'q.mp4' : 'q.png');
          const r = await fetch(`${apiBase}/files/${video ? 'upload-video' : 'upload-image'}`, { method: 'POST', headers: { Authorization: `Bearer ${u.token}` }, body: form });
          const j = await r.json().catch(() => null);
          if (r.status !== 201 || !j?.key) throw new Error(`upload failed HTTP ${r.status} ${JSON.stringify(j).slice(0, 150)}`);
          madeFiles.push(j.key);
          return j;
        };
        const onDisk = (f) => fs.existsSync(path.join(BACKEND, 'uploads', f.key));
        const recorded = (f) => rows(`SELECT uploaded_by FROM ${S}.uploaded_files WHERE storage_key = '${f.key}'`)[0];
        const goneSoon = async (f) => { for (let i = 0; i < 20 && (onDisk(f) || recorded(f)); i++) await sleep(250); return !onDisk(f) && !recorded(f); };
        const stays = async (f) => { await sleep(1500); return onDisk(f) && !!recorded(f); };
        const del = (u, f) => call('DELETE', `/files/${f.key}`, u.token);

        journey('C upload records the uploader; stranger and made-up key get the same refusal');
        const f1 = await upload(victim, 'general');
        check(onDisk(f1), 'the uploaded file is not on disk where the test looks (test setup)');
        check(recorded(f1)?.uploaded_by === victim.id, `upload did not record the uploader in uploaded_files: ${JSON.stringify(recorded(f1))}`);
        const s1 = await del(stranger, f1);
        const s2 = await call('DELETE', `/files/general/made-up-${Date.now()}.png`, stranger.token);
        check(s1.status === 403 && plain(s1), `stranger deleting another's file: ${brief(s1)}`);
        check(s1.status === s2.status && msgOf(s1) === msgOf(s2) && s1.json?.error?.code === s2.json?.error?.code, `real and made-up keys are told apart: ${brief(s1)} vs ${brief(s2)}`);
        check(onDisk(f1) && !!recorded(f1), 'the refused delete removed the file or its record');

        journey('C the uploader deletes after a restart (a second, fresh server process on the same database)');
        const f2 = await upload(victim, 'general');
        {
          const port2 = await freePort();
          let log2 = '';
          secondProc = spawn(process.execPath, [distEntry], { cwd: BACKEND, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'], env: { ...globalThis.__serverEnv, SEED_ON_STARTUP: 'false', PORT: String(port2) } });
          secondProc.stdout.on('data', d => { log2 += d.toString(); });
          secondProc.stderr.on('data', d => { log2 += d.toString(); });
          let up2 = false;
          for (let i = 0; i < 90 && !up2; i++) { try { up2 = (await fetch(`http://127.0.0.1:${port2}/api/v1/health`)).status === 200; } catch { /* booting */ } if (!up2) await sleep(1000); }
          if (check(up2, `the second server never started: ${log2.split('\n').slice(-5).join(' | ').slice(0, 300)}`)) {
            await sleep(5000);
            const base2 = `http://127.0.0.1:${port2}/api/v1`;
            const st = await http('DELETE', `${base2}/files/${f2.key}`, null, stranger.token);
            check(st.status === 403 && onDisk(f2), `fresh server: stranger delete: ${brief(st)}`);
            const own = await http('DELETE', `${base2}/files/${f2.key}`, null, victim.token);
            check(own.status === 200 && !onDisk(f2) && !recorded(f2), `fresh server: the uploader could not delete their own earlier upload: ${brief(own)}`);
          }
          serverLog += log2.split('\n').filter(l => /does not exist|syntax error|invalid input syntax|operator does not exist/i.test(l)).join('\n');
          killTree(secondProc); secondProc = null;
        }

        journey('C a file shown on a saved record is kept (409 FILE_IN_USE)');
        const inUse = async (label, u, f) => {
          const r = await del(u, f);
          check(r.status === 409 && r.json?.error?.code === 'FILE_IN_USE' && plain(r), `${label}: expected 409 FILE_IN_USE in words, got ${brief(r)}`);
          check(onDisk(f) && !!recorded(f), `${label}: the file in use was removed`);
        };
        if (!rows(`SELECT 1 AS x FROM ${S}.vet_profiles WHERE user_id = '${bookVet.id}'`)[0]) sql(`INSERT INTO vet_profiles (user_id, license_number) VALUES ('${bookVet.id}', 'VERIFY-LIC-6Q');`);
        const p1 = await upload(bookVet, 'profiles');
        await works('vet saves a profile photo', 'PUT', '/vet-profiles', bookVet.token, { profileImage: p1.url });
        await inUse('vet profile photo', bookVet, p1);
        const att = await upload(bookVet, 'medical');
        await works('vet saves a medical record with an attachment', 'POST', '/medical-records', bookVet.token, { ...rec(dog), attachments: [{ url: att.url, name: 'x-ray' }] });
        await inUse('medical record attachment', bookVet, att);
        const att2 = await upload(bookVet, 'medical');
        await works('vet saves a medical record with a file link', 'POST', '/medical-records', bookVet.token, { ...rec(dog), fileUrl: att2.url });
        await inUse('medical record fileUrl', bookVet, att2);
        const mp = async (u, extra) => {
          const r = await works('seller creates a listing', 'POST', '/marketplace/listings', u.token, { title: 'Q listing with media', category: 'feed', listingType: 'fixed_price', price: 5, ...extra });
          return idOf(r);
        };
        const l1img = await upload(fa, 'marketplace'); const l1img2 = await upload(fa, 'marketplace'); const l1vid = await upload(fa, 'marketplace', true);
        const l1 = await mp(fa, { images: [l1img.url, l1img2.url], videoUrl: l1vid.url });
        await inUse('live listing image', fa, l1img);
        await inUse('live listing video', fa, l1vid);

        journey('C replacing / removing the vet profile photo deletes the old file');
        const p2 = await upload(bookVet, 'profiles');
        await works('vet saves other profile fields without touching the photo', 'PUT', '/vet-profiles', bookVet.token, { bio: 'Large animal vet' });
        check(onDisk(p1), 'saving another profile field deleted the photo');
        await works('vet saves the same photo again', 'PUT', '/vet-profiles', bookVet.token, { profileImage: p1.url });
        check(onDisk(p1), 'saving the same photo again deleted it');
        await works('vet replaces the photo', 'PUT', '/vet-profiles', bookVet.token, { profileImage: p2.url });
        check(await goneSoon(p1), 'the replaced profile photo was not deleted');
        check(onDisk(p2), 'the new profile photo was deleted');
        await works('vet removes the photo', 'PUT', '/vet-profiles', bookVet.token, { profileImage: '' });
        check(await goneSoon(p2), 'the removed profile photo was not deleted');
        check(!rows(`SELECT profile_image FROM ${S}.vet_profiles WHERE user_id = '${bookVet.id}'`)[0]?.profile_image, 'the profile still points at a photo after removal');

        journey('C removing a listing photo / video and deleting a listing delete the media');
        await works('seller removes one photo and saves', 'PUT', `/marketplace/listings/${l1}`, fa.token, { images: [l1img2.url] });
        check(await goneSoon(l1img), 'the removed listing photo was not deleted');
        check(onDisk(l1img2) && onDisk(l1vid), 'the kept listing media was deleted');
        await works('seller removes the video and saves', 'PUT', `/marketplace/listings/${l1}`, fa.token, { videoUrl: '' });
        check(await goneSoon(l1vid), 'the removed listing video was not deleted');
        const v2 = await upload(fa, 'marketplace', true);
        await works('seller adds a new video', 'PUT', `/marketplace/listings/${l1}`, fa.token, { videoUrl: v2.url });
        await works('seller deletes the listing', 'DELETE', `/marketplace/listings/${l1}`, fa.token);
        check(await goneSoon(l1img2), 'deleting the listing did not delete its photo');
        check(await goneSoon(v2), 'deleting the listing did not delete its video');
        const shared = await upload(fa, 'marketplace');
        const l2 = await mp(fa, { images: [shared.url] }); const l3 = await mp(fa, { images: [shared.url] });
        await works('seller deletes one of two listings sharing a photo', 'DELETE', `/marketplace/listings/${l2}`, fa.token);
        check(await stays(shared), 'a photo another live listing still shows was deleted');
        await inUse('photo on the remaining listing', fa, shared);

        journey('C a seller cannot delete another person\'s file by putting its address on their own listing');
        // the most exposed case: the victim's file is not (yet) shown on any saved record
        const vf = await upload(victim, 'marketplace'); const vf2 = await upload(victim, 'marketplace'); const vfv = await upload(victim, 'marketplace', true);
        const x1 = await mp(stranger, { images: [vf.url], videoUrl: vfv.url });
        await works('attacker removes the victim\'s photo and video from their listing', 'PUT', `/marketplace/listings/${x1}`, stranger.token, { images: [], videoUrl: '' });
        check(await stays(vf), 'removing a pasted address from a listing DELETED the other person\'s photo');
        check(await stays(vfv), 'removing a pasted address from a listing DELETED the other person\'s video');
        const x2 = await mp(stranger, { images: [vf2.url] });
        await works('attacker deletes the listing', 'DELETE', `/marketplace/listings/${x2}`, stranger.token);
        check(await stays(vf2), 'deleting a listing DELETED another person\'s photo');
        // the same through a file address written differently (query string, other host)
        const x3 = await mp(stranger, { images: [`${vf.url}?v=2`, vf2.url.replace('localhost', 'example.com')] });
        await works('attacker removes re-written addresses', 'PUT', `/marketplace/listings/${x3}`, stranger.token, { images: [] });
        check(await stays(vf) && await stays(vf2), 'a re-written address deleted another person\'s file');
        const x4 = await upload(stranger, 'general');
        const dv = await del(stranger, vf);
        check(dv.status === 403 && onDisk(vf), `stranger direct delete of the victim's file: ${brief(dv)}`);
        const ownDel = await del(stranger, x4);
        check(ownDel.status === 200 && !onDisk(x4), `an unused own file cannot be deleted (reference query broken?): ${brief(ownDel)}`);
        journey('C admin may delete an unused upload; not one in use');
        const adel = await del(admin, vf);
        check(adel.status === 200 && !onDisk(vf), `admin delete of an unused file: ${brief(adel)}`);
        await inUse('admin and a file in use', admin, att);
        journey('C delete without signing in');
        const anon = await call('DELETE', `/files/${att.key}`, null);
        check([401, 403].includes(anon.status) && onDisk(att), `anonymous delete: ${brief(anon)}`);
        check(plain(anon), `the refusal to an unsigned request is not a plain sentence: ${brief(anon)}`);

        // ═════════ ROUND 2: the new rules, the journeys that must still work, and other ways in ═════════
        const mkVet = async () => signUp('veterinarian');
        const book = (owner, vet, col, subject, status = 'confirmed', daysAgo = 0, ent = null) => {
          const id = uuid();
          sql(`INSERT INTO bookings (id, pet_owner_id, veterinarian_id, ${col}, enterprise_id, scheduled_date, time_slot_start, time_slot_end, status, booking_type, created_at, updated_at) VALUES ('${id}', '${owner}', '${vet}', '${subject}', ${ent ? `'${ent}'` : 'NULL'}, (now() AT TIME ZONE $tz$Asia/Kolkata$tz$)::date - ${daysAgo}, '${slot()}', '23:59', '${status}', 'video_call', NOW() - INTERVAL '${daysAgo} days', NOW() - INTERVAL '${daysAgo} days')`);
          return id;
        };
        const cons = (vet, extra) => ({ veterinarianId: vet, animalType: 'Dog', symptomDescription: 'Round two follow-up visit', ...extra });
        const cRowOf = (id) => rows(`SELECT user_id, veterinarian_id, animal_id, group_id, status FROM ${S}.consultations WHERE id = '${id}'`)[0];
        const newDog = async (name) => idOf(await works(`victim registers ${name}`, 'POST', '/animals', victim.token, { name, species: 'Dog', gender: 'female' }));
        const note = (t) => log(`\n   r2 note ${t}`);

        journey('E1 the appointment decides who the patient and the vet are');
        {
          const d = await newDog('Q Eone Dog');
          const evil = await mkVet();
          const b1 = book(victim.id, bookVet.id, 'animal_id', d);
          const r1 = await works('owner opens from the appointment while naming another vet', 'POST', '/consultations', victim.token, cons(evil.id, { bookingId: b1 }));
          const c1 = idOf(r1) && cRowOf(idOf(r1));
          check(c1 && c1.veterinarian_id === bookVet.id && c1.user_id === victim.id && c1.animal_id === d, `owner-from-appointment row: ${JSON.stringify(c1)}`);
          const d2 = await newDog('Q Eone Dog Two');
          const b2 = book(victim.id, bookVet.id, 'animal_id', d2);
          const r2 = await works('booked vet opens from the appointment while naming a stranger and another vet', 'POST', '/consultations', bookVet.token, cons(evil.id, { bookingId: b2, petOwnerId: stranger.id }));
          const c2 = idOf(r2) && cRowOf(idOf(r2));
          check(c2 && c2.veterinarian_id === bookVet.id && c2.user_id === victim.id && c2.animal_id === d2, `vet-from-appointment row: ${JSON.stringify(c2)}`);
          const peek = await call('GET', `/certificates/animal/${d}`, evil.token);
          check(peek.status === 403, `the vet merely named in the request gained access to the dog (HTTP ${peek.status})`);
        }

        journey('E2 a closed appointment opens nothing new');
        for (const status of ['cancelled', 'rescheduled', 'payment_expired', 'referred']) {
          const d = await newDog('Q Closed Dog');
          const bid = book(victim.id, bookVet.id, 'animal_id', d, status);
          for (const [who, u] of [['vet', bookVet], ['owner', victim]]) await refuseCreate(`${who}: consultation from a ${status} appointment`, 'consultations', '/consultations', u.token, cons(bookVet.id, { bookingId: bid }));
        }

        journey('E3 legitimate: a vet follows up their own client without an appointment');
        const followVet = await mkVet();
        const fDog = await newDog('Q Follow Dog');
        const fDogOther = await newDog('Q Follow Dog Other');
        book(victim.id, followVet.id, 'animal_id', fDog, 'completed', 2);
        {
          const r = await works('follow-up for the client and the animal seen before', 'POST', '/consultations', followVet.token, cons(followVet.id, { petOwnerId: victim.id, animalId: fDog }));
          const c = idOf(r) && cRowOf(idOf(r));
          check(c && c.user_id === victim.id && c.veterinarian_id === followVet.id && c.animal_id === fDog, `follow-up row: ${JSON.stringify(c)}`);
          const r0 = await works('follow-up for the client with no animal named', 'POST', '/consultations', followVet.token, cons(followVet.id, { petOwnerId: victim.id }));
          check(idOf(r0) && cRowOf(idOf(r0))?.user_id === victim.id, `animal-less follow-up not saved under the client: ${brief(r0)}`);
          const list = await call('GET', `/animals?ownerId=${victim.id}`, followVet.token);
          check(list.status === 200, `the client's vet cannot list the client's animals: ${brief(list)}`);
          const acc = await mkVet();
          await refuseCreate('vet opens a follow-up in the client\'s name for ANOTHER vet', 'consultations', '/consultations', followVet.token, cons(acc.id, { petOwnerId: victim.id }));
          await refuseCreate('vet names a person who is not their client', 'consultations', '/consultations', followVet.token, cons(followVet.id, { petOwnerId: viewer.id }));
          const second = await call('POST', '/consultations', followVet.token, cons(followVet.id, { petOwnerId: victim.id, animalId: fDogOther }));
          note(`E3: follow-up naming the client's OTHER animal (never booked) -> HTTP ${second.status} ${msgOf(second).slice(0, 90)}`);
        }

        journey('E4 groups: being someone\'s vet does not open their herds');
        const cowVet = await mkVet();
        book(fa.id, cowVet.id, 'animal_id', a.cow, 'confirmed', 0, A);
        await refuseCreate('a vet booked for one cow names the farm owner and a herd', 'consultations', '/consultations', cowVet.token, cons(cowVet.id, { petOwnerId: fa.id, groupId: a.g2 }));
        const grpFollow = await works('legitimate: vet booked for a herd opens a follow-up on it', 'POST', '/consultations', bookVet.token, cons(bookVet.id, { petOwnerId: fa.id, groupId: a.g1 }));
        const grpC = idOf(grpFollow);
        check(grpC && cRowOf(grpC)?.user_id === fa.id && cRowOf(grpC)?.group_id === a.g1, `herd follow-up row: ${JSON.stringify(grpC && cRowOf(grpC))}`);
        {
          const noName = await call('POST', '/consultations', farmVet.token, cons(farmVet.id, { groupId: a.g2 }));
          const named = await call('POST', '/consultations', farmVet.token, cons(farmVet.id, { petOwnerId: fa.id, groupId: a.g2 }));
          check(noName.status === 201 || noName.status === 200, `the farm vet cannot open a consultation on a herd of their own farm: ${brief(noName)}`);
          note(`E4: farm vet (never booked by the owner) naming the farm owner + herd -> HTTP ${named.status} ${msgOf(named).slice(0, 90)}`);
        }

        journey('E5 a farm person naming a herd needs a role that records');
        const worker = await signUp('pet_owner');
        sql(`INSERT INTO enterprise_members (enterprise_id, user_id, role) VALUES ('${A}', '${worker.id}', 'worker')`);
        await refuseCreate('viewer opens a consultation on a herd', 'consultations', '/consultations', viewer.token, cons(bookVet.id, { groupId: a.g2 }));
        await refuseCreate('stranger opens a consultation on a herd', 'consultations', '/consultations', stranger.token, cons(bookVet.id, { groupId: a.g2 }));
        const wc = await works('worker opens a consultation on a herd', 'POST', '/consultations', worker.token, cons(bookVet.id, { groupId: a.g2 }));
        check(idOf(wc) && cRowOf(idOf(wc))?.user_id === worker.id, `worker herd consultation row wrong: ${brief(wc)}`);
        await works('farm owner opens a consultation on a herd', 'POST', '/consultations', fa.token, cons(bookVet.id, { groupId: a.g2 }));

        journey('E6 reschedule: only the person who booked (or an admin) chooses another doctor');
        {
          const d = await newDog('Q Resched Dog');
          const docA = await mkVet(); const docB = await mkVet(); const docC = await mkVet(); const docD = await mkVet();
          const when = (k) => ({ scheduledDate: bizDay(k), timeSlotStart: `13:${10 + k}`, timeSlotEnd: '23:59' });
          const first = idOf(await works('owner books', 'POST', '/bookings', victim.token, bookingBody(docA.id, d, '13:00')));
          const moved = await works('owner reschedules and changes the doctor', 'PUT', `/bookings/${first}/reschedule`, victim.token, { ...when(5), veterinarianId: docB.id });
          let id = idOf(moved);
          const bRow = (x) => rows(`SELECT veterinarian_id, status, pet_owner_id FROM ${S}.bookings WHERE id = '${x}'`)[0];
          check(id && bRow(id).veterinarian_id === docB.id && bRow(id).pet_owner_id === victim.id, `owner's new doctor not saved: ${brief(moved)}`);
          // a booking still waiting for the doctor has the one-reschedule limit, so the new doctor confirms it first (as on screen)
          await works('the new doctor confirms', 'PUT', `/bookings/${id}/confirm`, docB.token, {});
          const same = await works('vet reschedules naming the SAME doctor (themself)', 'PUT', `/bookings/${id}/reschedule`, docB.token, { ...when(6), veterinarianId: docB.id });
          id = idOf(same) || id;
          check(bRow(id).veterinarian_id === docB.id && bRow(id).status === 'confirmed', `vet reschedule row wrong: ${brief(same)}`);
          const bare2 = await works('vet reschedules without naming a doctor', 'PUT', `/bookings/${id}/reschedule`, docB.token, when(7));
          id = idOf(bare2) || id;
          const state = () => JSON.stringify([count('bookings'), rows(`SELECT veterinarian_id, status, scheduled_date FROM ${S}.bookings WHERE id = '${id}'`)]);
          for (const [who, u] of [['the vet', docB], ['a stranger', stranger], ['an unrelated vet', docC]]) {
            const before = state();
            const r = await call('PUT', `/bookings/${id}/reschedule`, u.token, { ...when(8), veterinarianId: docC.id });
            check(r.status === 403 && plain(r) && state() === before, `${who} changed the doctor on a reschedule (or was refused without words): ${brief(r)}`);
          }
          const byAdmin = await works('admin reschedules and changes the doctor', 'PUT', `/bookings/${id}/reschedule`, admin.token, { ...when(9), veterinarianId: docD.id });
          check(idOf(byAdmin) && bRow(idOf(byAdmin)).veterinarian_id === docD.id, 'admin\'s new doctor not saved');
        }

        journey('E7 legitimate: prescriptions from an appointment with no animal linked');
        const rxSaved = (id) => rows(`SELECT pet_owner_id, animal_id, group_id FROM ${S}.prescriptions WHERE id = '${id}'`)[0];
        {
          const noAnimal = await works('owner opens an appointment with no animal', 'POST', '/consultations', victim.token, cons(bookVet.id, {}));
          const nid = idOf(noAnimal);
          const r = await works('vet prescribes from it, choosing the client\'s animal', 'POST', '/prescriptions', bookVet.token, rxBody({ consultationId: nid, animalId: dog }, 'Q no-animal appt'));
          check(idOf(r) && rxSaved(idOf(r)).pet_owner_id === victim.id, 'prescription from the animal-less appointment not addressed to the owner');
          const nothing = await call('POST', '/prescriptions', bookVet.token, rxBody({ consultationId: nid }, 'Q nothing chosen'));
          check(nothing.status === 400 && nothing.json?.error?.code === 'RX_SUBJECT_REQUIRED' && plain(nothing), `no subject chosen: ${brief(nothing)}`);
          const wNo = await works('farm worker opens an appointment with no animal', 'POST', '/consultations', worker.token, cons(bookVet.id, {}));
          const wr = await works('vet prescribes from the worker\'s appointment for a farm cow', 'POST', '/prescriptions', bookVet.token, rxBody({ consultationId: idOf(wNo), animalId: a.cow }, 'Q worker appt'));
          check(idOf(wr) && rxSaved(idOf(wr)).pet_owner_id === fa.id, `farm cow prescription not addressed to the farm owner: ${JSON.stringify(idOf(wr) && rxSaved(idOf(wr)))}`);
          sql(`UPDATE animals SET group_id = '${a.g1}' WHERE id = '${a.calf}'`);
          const gr = await works('from a herd appointment, for one animal of that herd', 'POST', '/prescriptions', bookVet.token, rxBody({ consultationId: grpC, animalId: a.calf }, 'Q herd member'));
          check(idOf(gr) && rxSaved(idOf(gr)).pet_owner_id === fa.id, 'herd-member prescription addressee wrong');
          const gg = await works('from a herd appointment, for the herd', 'POST', '/prescriptions', bookVet.token, rxBody({ consultationId: grpC }, 'Q herd itself'));
          check(idOf(gg) && rxSaved(idOf(gg)).group_id === a.g1 && rxSaved(idOf(gg)).pet_owner_id === fa.id, 'herd prescription wrong');
        }
        journey('E7 an appointment about something else is refused (RX_APPOINTMENT_MISMATCH)');
        for (const [label, extra] of [['dog appointment used for another dog', { consultationId: consultId, animalId: dog2 }], ['herd appointment used for another herd', { consultationId: grpC, groupId: a.g2 }],
          ['herd appointment used for an animal outside the herd', { consultationId: grpC, animalId: a.cow }], ['made-up appointment id', { consultationId: uuid(), animalId: dog }]]) {
          const who = bookVet;
          const codes = label.startsWith('made-up') ? ['RX_APPOINTMENT_MISMATCH', 'LINK_ACCESS_DENIED'] : ['RX_APPOINTMENT_MISMATCH'];
          const nBefore = count('prescriptions');
          const r = await call('POST', '/prescriptions', who.token, rxBody(extra, 'Q mismatch'));
          check(r.status === 403 && codes.includes(r.json?.error?.code) && plain(r) && count('prescriptions') === nBefore, `${label}: ${brief(r)}`);
        }

        journey('E8 farm roles on the data-named routes');
        await works('worker lists an item in the farm\'s name', 'POST', '/marketplace/listings', worker.token, { enterpriseId: A, title: 'worker lists hay', category: 'feed', listingType: 'fixed_price', price: 5 });
        await works('farm vet files an AI chat under the farm', 'POST', '/ai-copilot/sessions', farmVet.token, { enterpriseId: A, title: 'vet chat' });
        const mover = idOf(await works('a cow with no treatment', 'POST', '/animals', fa.token, { name: 'Q Mover Cow', species: 'Cattle', gender: 'female', enterpriseId: A }));
        await works('worker records a movement', 'POST', '/movements', worker.token, { enterpriseId: A, movementType: 'transfer', animalId: mover, toLocationId: a.loc });
        await refuseCreate('viewer: movement', 'movement_records', '/movements', viewer.token, { enterpriseId: A, movementType: 'transfer', animalId: a.cow });
        await refuseCreate('viewer: location', 'locations', '/locations', viewer.token, { enterpriseId: A, name: 'viewer pen', locationType: 'pen' });
        await refuseCreate('viewer: animal group', 'animal_groups', '/animal-groups', viewer.token, { enterpriseId: A, name: 'viewer herd', groupType: 'herd' });

        journey('E9 a value that is not an id gets a plain refusal, not a database error');
        await refuseCreate('new animal: farm id real, sire not an id', 'animals', '/animals', fa.token, { name: 'Q bad sire', species: 'Cattle', gender: 'male', enterpriseId: A, sireId: 'abc' }, [403, 400]);
        {
          const before = count('animals');
          const r = await call('POST', '/animals', fa.token, { name: 'Q bad farm', species: 'Cattle', gender: 'male', enterpriseId: 'abc', sireId: a.bull });
          check([400, 403].includes(r.status) && count('animals') === before && !/syntax|invalid input/i.test(JSON.stringify(r.json)), `farm id that is not an id: ${brief(r)}`);
        }

        // ── F every route listed for D2, on a hospital-private animal: strangers get nothing, the owner still works ──
        const priv = await newDog('Q Sealed Dog');
        const net = uuid();
        sql(`INSERT INTO hospital_networks (id, name) VALUES ('${net}', 'Verify Q Sealed Network')`);
        const seal = (animal, network = net, status = 'active') => sql(`INSERT INTO animal_care_contexts (animal_id, network_id, visibility, is_active, enrollment_status) VALUES ('${animal}', '${network}', 'private', true, '${status}')`);
        seal(priv);
        const privVet = await mkVet();
        book(victim.id, privVet.id, 'animal_id', priv);
        const secretRec = idOf(await works('the booked vet writes on the private animal', 'POST', '/medical-records', privVet.token, { animalId: priv, recordType: 'diagnosis', title: 'Q SEALED TITLE', content: 'sealed' }));
        const reads2 = (x) => [`/animals/${x}/vaccine-assignments`, `/vaccine-schedule/animal/${x}`, `/vaccination-passport/animal/${x}`, `/vaccine-certificate-log/animal/${x}`, `/certificates/animal/${x}`,
          `/geospatial/animals/${x}/trail`, `/genetic-profiles/${x}/lineage-tree`, `/animals/${x}/withdrawal`, `/treatments/animals/${x}/feed-courses`];
        const outsiderVet = await mkVet();
        const outsiders = [['stranger', stranger], ['another farmer', fb], ['unconnected vet', outsiderVet]];
        journey('F D2 reads: strangers and unconnected vets get nothing about a private animal');
        for (const [who, u] of outsiders) {
          for (const url of reads2(priv).concat([`/animals/${priv}`, `/animals/${priv}/care-contexts`])) {
            const r = await call('GET', url, u.token);
            check(r.status === 403 && !JSON.stringify(r.json || {}).includes('Q Sealed Dog'), `${who} GET ${url} -> ${brief(r)}`);
          }
          if (secretRec) {
            const one = await call('GET', `/medical-records/${secretRec}`, u.token);
            check(one.status === 403 && plain(one), `${who} opened the sealed record: ${brief(one)}`);
            const lst = await call('GET', `/medical-records?animalId=${priv}`, u.token);
            check(!JSON.stringify(lst.json || {}).includes('Q SEALED TITLE'), `${who} listed the sealed record`);
          }
        }
        const hl = await call('GET', `/certificates/animal/${priv.replace(/-/g, '')}`, stranger.token);
        check(hl.status >= 400 && hl.status < 500, `stranger read certificates with a hyphen-less id: ${brief(hl)}`);
        journey('F D2 reads: the owner still reads their private animal');
        for (const url of reads2(priv)) { const r = await call('GET', url, victim.token); check(r.status === 200, `owner GET ${url} -> ${brief(r)}`); }
        journey('F D2 writes: strangers change nothing on a private animal');
        {
          const snap = () => JSON.stringify([rows(`SELECT group_id, enterprise_id, owner_id FROM ${S}.animals WHERE id = '${priv}'`),
            ...['vaccine_schedule', 'vaccine_certificate_log', 'wellness_reminders', 'medical_records', 'bookings', 'ai_chat_sessions', 'wellness_scorecards', 'animals'].map(t => count(t))]);
          const proto = rows(`SELECT id FROM ${S}.vaccine_protocols LIMIT 1`)[0]?.id || uuid();
          for (const [who, u] of outsiders) {
            for (const [method, url, body] of [['POST', `/animals/${priv}/vaccine-assignments`, { protocolId: proto, protocolIds: [proto] }], ['PATCH', `/animals/${priv}/vaccine-assignments/${proto}/waive`, { reason: 'x' }],
              ['POST', '/vaccine-certificate-log', { animalId: priv, certificateType: 'x', fileName: 'x' }], ['POST', '/wellness/reminders', { animalId: priv, reminderType: 'checkup', title: 'Planted', dueDate: '2027-01-01' }],
              ['POST', '/animals', { name: 'Q sealed pup', species: 'Dog', gender: 'male', sireId: priv }]]) {
              const before = snap();
              const r = await call(method, url, u.token, body);
              check(r.status === 403 && plain(r) && snap() === before, `${who} ${method} ${url} -> ${brief(r)}`);
            }
          }
          for (const [label, url] of [['assign the private animal into own group', `/animal-groups/${b.g1}/assign`], ['promote it out of own group', `/animal-groups/${b.g1}/promote`]]) {
            const before = snap();
            const r = await call('POST', url, fb.token, { animalId: priv });
            check(r.status === 403 && plain(r) && snap() === before, `another farmer: ${label} -> ${brief(r)}`);
          }
        }

        // ── G the people who SHOULD reach a private animal ──
        const rd = (u, x = priv) => call('GET', `/certificates/animal/${x}`, u.token);
        const wr2 = (u, x = priv) => call('POST', '/medical-records', u.token, { animalId: x, recordType: 'follow_up', title: 'Q G write', content: 'g' });
        journey('G legitimate: a member of the owning network reads and writes; another network does not');
        const netVet = await mkVet(); const otherNetVet = await mkVet();
        const net9 = uuid();
        sql(`INSERT INTO hospital_networks (id, name) VALUES ('${net9}', 'Verify Q Other Network')`);
        sql(`INSERT INTO hospital_network_members (network_id, user_id, network_role) VALUES ('${net}', '${netVet.id}', 'hospital_staff'), ('${net9}', '${otherNetVet.id}', 'hospital_staff')`);
        { const r = await rd(netVet); check(r.status === 200, `network vet read: ${brief(r)}`); const w = await wr2(netVet); check(w.status === 201, `network vet write: ${brief(w)}`); const o = await rd(otherNetVet); check(o.status === 403, `a vet of another network read it: ${brief(o)}`); }
        journey('G legitimate: the booked vet and the owner of a private animal');
        {
          const r = await rd(privVet); check(r.status === 200, `booked vet read: ${brief(r)}`);
          const bk = await call('POST', '/bookings', victim.token, bookingBody(privVet.id, priv, '14:00')); check(bk.status === 201, `owner cannot book own private animal: ${brief(bk)}`);
          const ai = await call('POST', '/ai-copilot/sessions', victim.token, { title: 'mine', animalId: priv }); check(ai.status === 201, `owner AI chat on own private animal: ${brief(ai)}`);
        }
        journey('G consent with notes (granted by the owner through the API) reads and writes');
        const noteVet = await mkVet();
        await works('owner grants consent with notes', 'POST', '/patient-consent', victim.token, { animalId: priv, grantedToUserId: noteVet.id, consentScope: 'full_history', allowView: true, allowCreateNotes: true });
        { const r = await rd(noteVet); check(r.status === 200, `notes-consent read: ${brief(r)}`); const w = await wr2(noteVet); check(w.status === 201, `notes-consent write: ${brief(w)}`); }
        journey('G view-only consent reads but changes NOTHING on a private animal');
        const viewVet = await mkVet();
        const grant = await works('owner grants view-only consent', 'POST', '/patient-consent', victim.token, { animalId: priv, grantedToUserId: viewVet.id, consentScope: 'basic_history', allowView: true, allowCreateNotes: false, allowPrescribe: false });
        {
          const r = await rd(viewVet); check(r.status === 200, `view-only read: ${brief(r)}`);
          await refuseCreate('view-only consent: medical record', 'medical_records', '/medical-records', viewVet.token, { animalId: priv, recordType: 'diagnosis', title: 'Q view write', content: 'x' });
          await refuseCreate('view-only consent: wellness reminder', 'wellness_reminders', '/wellness/reminders', viewVet.token, { animalId: priv, reminderType: 'checkup', title: 'view reminder', dueDate: '2027-01-01' });
          await refuseCreate('view-only consent: wellness scorecard', 'wellness_scorecards', '/wellness/scorecards', viewVet.token, { animalId: priv });
        }
        journey('G revoked consent no longer reads');
        if (idOf(grant)) { await works('owner revokes', 'DELETE', `/patient-consent/${idOf(grant)}`, victim.token, { reason: 'done' }); const r = await rd(viewVet); check(r.status === 403, `revoked consent still reads: ${brief(r)}`); }
        journey('G an enrolment the owner has NOT accepted gives the network nothing');
        {
          const pend = await newDog('Q Pending Dog');
          const net10 = uuid(); const eager = await mkVet();
          sql(`INSERT INTO hospital_networks (id, name) VALUES ('${net10}', 'Verify Q Pending Network')`);
          sql(`INSERT INTO hospital_network_members (network_id, user_id, network_role) VALUES ('${net10}', '${eager.id}', 'hospital_staff')`);
          seal(pend, net10, 'pending_consent');
          const r = await rd(eager, pend); check(r.status === 403, `network member READ before the owner accepted the enrolment: HTTP ${r.status}`);
          const before = count('medical_records'); const w = await wr2(eager, pend); check(w.status === 403 && count('medical_records') === before, `network member WROTE a medical record before the owner accepted the enrolment: HTTP ${w.status}`);
        }
        {
          const cow = idOf(await works('farm animal later enrolled privately', 'POST', '/animals', fa.token, { name: 'Q Sealed Cow', species: 'Cattle', gender: 'female', enterpriseId: A }));
          seal(cow);
          const out = [];
          for (const [who, u] of [['farm owner', fa], ['farm worker', worker], ['farm vet', farmVet]]) { const r = await rd(u, cow); const w = await wr2(u, cow); out.push(`${who} read ${r.status} write ${w.status}`); }
          note(`G: hospital-private FARM animal -> ${out.join('; ')}`);
        }

        // ── H other ways to make a vet "connected" ──
        journey('H a connected vet cannot hand the animal to another vet');
        {
          const d = await newDog('Q Handover Dog'); const holder = await mkVet(); const mate = await mkVet();
          book(victim.id, holder.id, 'animal_id', d);
          const pre = await rd(mate, d); check(pre.status === 403, 'accomplice had access before');
          const r = await call('POST', '/bookings', holder.token, bookingBody(mate.id, d, '15:00'));
          const post = await rd(mate, d);
          check(r.status === 403 && post.status === 403, `the booked vet created a booking naming another vet for the owner's dog (HTTP ${r.status}); that vet then reads the dog (HTTP ${post.status})  [POST /bookings {veterinarianId: otherVet, animalId}]`);
          const mate2 = await mkVet();
          const r2 = await call('POST', '/consultations', holder.token, cons(mate2.id, { animalId: d }));
          const post2 = await rd(mate2, d);
          check(r2.status === 403 && post2.status === 403, `the booked vet opened a consultation naming another vet on the owner's dog (HTTP ${r2.status}); that vet then reads the dog (HTTP ${post2.status})  [POST /consultations {veterinarianId: otherVet, animalId}]`);
        }
        journey('H an appointment that gives no access any more cannot be turned back into access');
        for (const [label, status, days] of [['completed 90 days ago', 'completed', 90], ['missed', 'missed', 5]]) {
          const old = await mkVet();
          const bid = book(fa.id, old.id, 'group_id', a.g2, status, days, A);
          const pre = await call('GET', `/animal-groups/${a.g2}/health-metrics`, old.token);
          check(pre.status === 403, `${label}: had herd access before (HTTP ${pre.status})`);
          const r = await call('POST', '/consultations', old.token, cons(old.id, { bookingId: bid }));
          const post = await call('GET', `/animal-groups/${a.g2}/health-metrics`, old.token);
          check(post.status === 403, `appointment ${label}: the vet opened a consultation from it (HTTP ${r.status}) and now reads the herd (HTTP ${post.status})  [POST /consultations {bookingId}]`);
        }
        {
          const old = await mkVet(); const cid = uuid();
          sql(`INSERT INTO consultations (id, user_id, veterinarian_id, group_id, animal_type, symptom_description, status, completed_at) VALUES ('${cid}', '${fa.id}', '${old.id}', '${a.g2}', 'Cattle', 'Old herd visit', 'completed', NOW() - INTERVAL '90 days')`);
          const pre = await call('GET', `/animal-groups/${a.g2}/health-metrics`, old.token);
          check(pre.status === 403, `old consultation: had access before (HTTP ${pre.status})`);
          const r = await call('PUT', `/consultations/${cid}`, old.token, { status: 'in_progress' });
          const post = await call('GET', `/animal-groups/${a.g2}/health-metrics`, old.token);
          check(post.status === 403, `the vet set a consultation completed 90 days ago back to in progress (HTTP ${r.status}) and reads the herd again (HTTP ${post.status})  [PUT /consultations/:id {status: 'in_progress'}]`);
        }

        // ═════════ ROUND 3: the screens' own payloads through the new gates, then the gates themselves ═════════
        const today = bizDay(0);
        const inDays = (k) => bizDay(k);
        const dataOf = (r) => r.json?.data;
        const unchanged = async (label, stateFn, method, url, tok, body, statuses = [403]) => {
          const before = stateFn();
          const r = await call(method, url, tok, body);
          check(statuses.includes(r.status) && plain(r), `${label}: expected a worded refusal (${statuses.join('/')}), got ${brief(r)}  [${method} ${url} ${JSON.stringify(body || {}).slice(0, 220)}]`);
          const after = stateFn();
          check(after === before, `${label}: the database changed  [${method} ${url} ${JSON.stringify(body || {}).slice(0, 220)}]`);
          return r;
        };
        const state = (...tables) => () => JSON.stringify(tables.map((t) => rows(`SELECT COUNT(*)::int AS n, md5(COALESCE(string_agg(x::text, ',' ORDER BY x::text), '')) AS h FROM ${S}.${t} x`)[0]));

        // ── video ──
        const videoPair = async (label, firstIsPatient) => {
          journey(`V video call from both sides: ${label}`);
          const vp = await signUp('pet_owner'); const vv = await mkVet(); const vd = idOf(await works('patient registers a dog', 'POST', '/animals', vp.token, { name: 'Q Video Dog', species: 'Dog', gender: 'female' }));
          const bid = book(vp.id, vv.id, 'animal_id', vd);
          const c = idOf(await works('the consultation opens from the appointment', 'POST', '/consultations', vp.token, cons(vv.id, { bookingId: bid, animalId: vd, petOwnerId: vp.id })));
          const [first, second] = firstIsPatient ? [vp, vv] : [vv, vp];
          const none = await works('first in: look for a session', 'GET', `/video-sessions/consultation/${c}`, first.token);
          check(!dataOf(none), `no session expected yet: ${brief(none)}`);
          await works('first in: read the consultation', 'GET', `/consultations/${c}`, first.token);
          // the screens send the other person's id as participantUserId
          const made = await works('first in: create the room', 'POST', '/video-sessions', first.token, { consultationId: c, participantUserId: second.id });
          const sid = idOf(made);
          const found = await works('second in: find the room', 'GET', `/video-sessions/consultation/${c}`, second.token);
          check(idOf(found) === sid, `the second person did not find the same room: ${brief(found)}`);
          const again = await works('second in: a create returns the same room', 'POST', '/video-sessions', second.token, { consultationId: c, participantUserId: first.id });
          check(idOf(again) === sid, 'a second room was made');
          await works('second in: poll the room', 'GET', `/video-sessions/${sid}`, second.token);
          await works('first sends a chat message while waiting', 'POST', `/video-sessions/${sid}/messages`, first.token, { message: 'waiting', messageType: 'text' });
          await works('second starts the call', 'PUT', `/video-sessions/${sid}/start`, second.token);
          await works('first polls the room', 'GET', `/video-sessions/${sid}`, first.token);
          for (const [from, to] of [[first, second], [second, first]]) {
            await works('signal sent', 'POST', `/video-sessions/${sid}/signal`, from.token, { type: 'offer', data: `sdp-from-${from.id}` });
            const got = await works('signal received by the other side', 'GET', `/video-sessions/${sid}/signals`, to.token);
            check(JSON.stringify(got.json).includes(`sdp-from-${from.id}`), `signal not received: ${brief(got)}`);
            await works('chat message', 'POST', `/video-sessions/${sid}/messages`, from.token, { message: `hi from ${from.id}`, messageType: 'text' });
            const msgs = await works('chat read by the other side', 'GET', `/video-sessions/${sid}/messages`, to.token);
            check(JSON.stringify(msgs.json).includes(`hi from ${from.id}`), 'chat message not received');
          }
          return { vp, vv, c, sid, first, second };
        };
        const call1 = await videoPair('the patient joins first', true);
        const call2 = await videoPair('the vet joins first', false);

        journey('V outsiders are refused on all nine video routes and change nothing');
        {
          const vs = state('video_sessions', 'chat_messages', 'consultations');
          const { c, sid } = call2;
          await call('POST', `/video-sessions/${sid}/signal`, stranger.token, { type: 'offer', data: 'OUTSIDER-SDP' });
          for (const [who, u] of [['a stranger', stranger], ['an unrelated vet', lonelyVet], ['another farmer', fb], ['the patient of ANOTHER call', call1.vp]]) {
            for (const [method, url, body] of [['POST', '/video-sessions', { consultationId: c, participantUserId: u.id }], ['GET', `/video-sessions/${sid}`], ['GET', `/video-sessions/consultation/${c}`],
              ['PUT', `/video-sessions/${sid}/start`], ['PUT', `/video-sessions/${sid}/end`], ['POST', `/video-sessions/${sid}/messages`, { message: 'intrude', messageType: 'text' }], ['GET', `/video-sessions/${sid}/messages`],
              ['POST', `/video-sessions/${sid}/signal`, { type: 'offer', data: 'OUTSIDER-SDP' }], ['GET', `/video-sessions/${sid}/signals`]]) {
              await unchanged(`${who} ${method} ${url.replace(sid, ':id').replace(c, ':consultationId')}`, vs, method, url, u.token, body);
            }
          }
          const got = await call('GET', `/video-sessions/${sid}/signals`, call2.vp.token);
          check(!JSON.stringify(got.json || {}).includes('OUTSIDER-SDP'), 'an outsider\'s signal reached the patient');
          const nf = await call('GET', `/video-sessions/${uuid()}`, stranger.token);
          const rl = await call('GET', `/video-sessions/${sid}`, stranger.token);
          check(nf.status === rl.status && msgOf(nf) === msgOf(rl), `real and made-up session ids differ: ${brief(nf)} vs ${brief(rl)}`);
        }
        journey('V the server, not the request, decides the other participant');
        {
          const vp = await signUp('pet_owner'); const vv = await mkVet();
          const c = idOf(await works('patient opens a consultation', 'POST', '/consultations', vp.token, cons(vv.id, {})));
          const r = await works('patient creates the room naming a stranger as participant', 'POST', '/video-sessions', vp.token, { consultationId: c, participantUserId: stranger.id });
          const row = idOf(r) && rows(`SELECT host_user_id, participant_user_id FROM ${S}.video_sessions WHERE id = '${idOf(r)}'`)[0];
          check(row && row.host_user_id === vp.id && row.participant_user_id === vv.id, `participant should be the vet: ${JSON.stringify(row)}`);
        }

        journey('N vet completes a consultation, then adds notes; the server sets the finish time');
        {
          const { vp, vv, c, sid } = call1;
          await works('vet saves notes during the call (screen payload)', 'PUT', `/consultations/${c}`, vv.token, { diagnosis: 'Otitis', notes: 'ear cleaned' });
          await works('vet completes (screen payload)', 'PUT', `/consultations/${c}`, vv.token, { status: 'completed', diagnosis: 'Otitis', notes: 'ear cleaned' });
          await works('the room is ended after completion (screen does this)', 'PUT', `/video-sessions/${sid}/end`, vv.token);
          const at = () => rows(`SELECT status, completed_at, notes, animal_id FROM ${S}.consultations WHERE id = '${c}'`)[0];
          const first = at();
          check(first.status === 'completed' && !!first.completed_at && Math.abs(Date.now() - new Date(first.completed_at).getTime()) < 3 * 86400000, `server did not set completedAt: ${JSON.stringify(first)}`);
          await works('vet adds notes after completing (screen payload)', 'PUT', `/consultations/${c}`, vv.token, { diagnosis: 'Otitis externa', notes: 'recheck in a week' });
          check(at().notes === 'recheck in a week', 'notes after completion not saved');
          await works('completing again is harmless', 'PUT', `/consultations/${c}`, vv.token, { status: 'completed' });
          const done = at();
          await call('PUT', `/consultations/${c}`, vv.token, { notes: 'x', completedAt: '2031-01-01T00:00:00.000Z' });
          check(String(at().completed_at) === String(done.completed_at), `a client moved completedAt: ${done.completed_at} -> ${at().completed_at}`);
          const od = idOf(await works('patient has a second dog', 'POST', '/animals', vp.token, { name: 'Q Video Dog Two', species: 'Dog', gender: 'male' }));
          const st = () => JSON.stringify(at());
          for (const [who, u] of [['vet', vv], ['patient', vp]]) {
            for (const status of ['in_progress', 'scheduled', 'cancelled']) await unchanged(`${who} sets a finished consultation to ${status}`, st, 'PUT', `/consultations/${c}`, u.token, { status });
          }
          await unchanged('patient moves a finished consultation to another animal', st, 'PUT', `/consultations/${c}`, vp.token, { animalId: od });
          await works('video after end: the screen finds the ended room', 'GET', `/video-sessions/consultation/${c}`, vp.token);
          const fresh = idOf(await works('another open consultation', 'POST', '/consultations', vp.token, cons(vv.id, { animalId: od })));
          await works('vet completes it with a made-up finish time', 'PUT', `/consultations/${fresh}`, vv.token, { status: 'completed', completedAt: '2031-01-01T00:00:00.000Z' });
          const fa2 = rows(`SELECT completed_at FROM ${S}.consultations WHERE id = '${fresh}'`)[0]?.completed_at;
          check(fa2 && new Date(fa2).getFullYear() < 2031, `the client\'s completedAt was kept: ${fa2}`);
        }

        // ── certificates: CertificateWriter.buildPayload ──
        const certVet = await mkVet();
        const cOwner = await signUp('pet_owner');
        const cDog = idOf(await works('cert client dog', 'POST', '/animals', cOwner.token, { name: 'Q Cert Dog', species: 'Dog', gender: 'female' }));
        const cDog2 = idOf(await works('cert client second dog', 'POST', '/animals', cOwner.token, { name: 'Q Cert Dog Two', species: 'Dog', gender: 'male' }));
        const certBooking = book(cOwner.id, certVet.id, 'animal_id', cDog);
        const certConsult = idOf(await works('cert consultation from the appointment', 'POST', '/consultations', certVet.token, cons(certVet.id, { bookingId: certBooking, animalId: cDog, petOwnerId: cOwner.id })));
        const certFarmOwner = fa;
        book(certFarmOwner.id, certVet.id, 'group_id', a.g2, 'confirmed', 0, A);
        const certCow = idOf(await works('farm cow for certificates', 'POST', '/animals', fa.token, { name: 'Q Cert Cow', species: 'Cattle', gender: 'female', enterpriseId: A }));
        book(fa.id, certVet.id, 'animal_id', certCow, 'confirmed', 0, A);
        const certFull = async (label, payload, vet = certVet) => {
          const made = await works(`${label}: save draft`, 'POST', '/certificates', vet.token, payload);
          const id = made.json?.data?.certificate?.id || made.json?.data?.id;
          if (!id) return null;
          const loaded = await works(`${label}: open for edit`, 'GET', `/certificates/${id}`, vet.token);
          const lc = loaded.json?.data?.certificate || loaded.json?.data || {};
          const editPayload = { ...payload, notes: 'edited', enterpriseId: lc.enterpriseId || lc.enterprise_id || payload.enterpriseId, petOwnerId: lc.petOwnerId || lc.pet_owner_id || payload.petOwnerId };
          await works(`${label}: save the edit`, 'PUT', `/certificates/${id}`, vet.token, editPayload);
          await works(`${label}: issue`, 'PUT', `/certificates/${id}/issue`, vet.token);
          const row = rows(`SELECT status, notes, pet_owner_id, animal_id, group_id FROM ${S}.vet_certificates WHERE id = '${id}'`)[0];
          check(row && row.status === 'active' && row.notes === 'edited', `${label}: final row ${JSON.stringify(row)}`);
          return id;
        };
        journey('K vet certificates with the real screen payload: single animal, consultation, client\'s other animal');
        const c1id = await certFull('single animal', { certificateType: 'health_certificate', animalId: cDog, petOwnerId: cOwner.id, examinationDate: today, clinicalFindings: 'Healthy' });
        await certFull('from a consultation link', { certificateType: 'treatment', animalId: cDog, petOwnerId: cOwner.id, consultationId: certConsult, examinationDate: today, diagnosis: 'Treated' });
        await certFull('client\'s other animal', { certificateType: 'vaccination_record', animalId: cDog2, petOwnerId: cOwner.id, examinationDate: today, vaccinationDetails: { vaccines: [{ vaccine: 'DHPP', batchNo: '1', dateAdministered: today, nextDue: '', manufacturer: '' }] } });
        journey('K vet certificates: farm animal, herd, enterprise filled in');
        await certFull('farm cow (vet screen: owner + animal)', { certificateType: 'pregnancy_diagnosis', animalId: certCow, petOwnerId: fa.id, examinationDate: today, breedingDetails: { soundness: '', pregnancyStatus: 'pregnant', estimatedGestation: '2 months' } });
        await certFull('farm cow with the farm filled in', { certificateType: 'animal_valuation', animalId: certCow, petOwnerId: fa.id, enterpriseId: A, examinationDate: today, valuationDetails: { amount: '1000', basis: 'market' } });
        await certFull('herd certificate with the herd and farm', { certificateType: 'herd_health_certificate', groupId: a.g2, enterpriseId: A, petOwnerId: fa.id, examinationDate: today, herdDetails: { groupName: 'QA Herd Two', animalCount: 40, species: 'Cattle', purpose: '' } });
        await certFull('herd certificate with no owner chosen', { certificateType: 'herd_health_certificate', groupId: a.g2, enterpriseId: A, examinationDate: today, herdDetails: { groupName: 'QA Herd Two', animalCount: 40, species: 'Cattle', purpose: '' } });
        await certFull('herd certificate as the vet screen sends it (client owner, typed herd, no herd id)', { certificateType: 'herd_health_certificate', petOwnerId: fa.id, examinationDate: today, herdDetails: { groupName: 'Typed herd', animalCount: 12, species: 'Cattle', purpose: '' } });
        await certFull('farm vet certifies a farm animal', { certificateType: 'health_certificate', animalId: certCow, petOwnerId: fa.id, examinationDate: today }, farmVet);
        await certFull('administrator certificate with the farm filled in', { certificateType: 'health_certificate', animalId: certCow, petOwnerId: fa.id, enterpriseId: A, examinationDate: today }, admin);
        journey('K certificates a vet may not write');
        {
          const cs = state('vet_certificates');
          const base = { certificateType: 'health_certificate', animalId: cDog, petOwnerId: cOwner.id, examinationDate: today };
          const otherConsult = consultId; // another vet's consultation
          const badBooking = book(cOwner.id, bookVet.id, 'animal_id', cDog);
          for (const [label, who, body] of [['a stranger\'s animal', certVet, { ...base, animalId: dog, petOwnerId: victim.id }], ['own client animal addressed to a stranger', certVet, { ...base, petOwnerId: stranger.id }],
            ['someone else\'s farm filled in', certVet, { ...base, enterpriseId: B }], ['another vet\'s consultation', certVet, { ...base, consultationId: otherConsult }], ['another vet\'s appointment', certVet, { ...base, bookingId: badBooking }],
            ['an unrelated vet', lonelyVet, base], ['an unrelated vet on a herd', lonelyVet, { certificateType: 'herd_health_certificate', groupId: a.g2, enterpriseId: A }], ['an unrelated vet naming a farm owner with no animal', lonelyVet, { certificateType: 'herd_health_certificate', petOwnerId: fa.id }],
            ['an id that is not an id', certVet, { ...base, animalId: 'abc' }]]) {
            await unchanged(label, cs, 'POST', '/certificates', who.token, body);
          }
          const draft = await call('POST', '/certificates', certVet.token, base);
          const did = draft.json?.data?.certificate?.id || draft.json?.data?.id;
          if (check(!!did, `could not make the probe draft: ${brief(draft)}`)) {
            const cs2 = state('vet_certificates');
            await unchanged('own draft re-pointed to a stranger\'s animal', cs2, 'PUT', `/certificates/${did}`, certVet.token, { animalId: dog });
            await unchanged('own draft re-addressed to a stranger', cs2, 'PUT', `/certificates/${did}`, certVet.token, { petOwnerId: stranger.id });
            await unchanged('own draft linked to another vet\'s consultation', cs2, 'PUT', `/certificates/${did}`, certVet.token, { consultationId: otherConsult });
            await unchanged('another vet edits the draft', cs2, 'PUT', `/certificates/${did}`, lonelyVet.token, { notes: 'hijack' });
          }
        }

        // ── prescriptions: PrescriptionWriter payloads ──
        journey('P prescriptions with the real screen payloads');
        const dogLine = { name: 'Q Screen Drug', dosage: '1 tab', frequency: 'Once daily', duration: '5 days', instructions: '', kind: 'medicine', treatmentDays: 5 };
        const foodLine = { ...dogLine, withdrawalMilkDays: 0, withdrawalMeatDays: 0, withdrawalNone: true };
        const screenRx = (extra, meds = [dogLine]) => ({ diagnosis: 'Screen diagnosis', medications: meds, instructions: '', ...extra });
        const rxRead = async (label, r, vetU, ownerId, diagnosis = 'Screen diagnosis') => {
          const id = idOf(r);
          if (!id) return;
          const row = rows(`SELECT pet_owner_id FROM ${S}.prescriptions WHERE id = '${id}'`)[0];
          check(row.pet_owner_id === ownerId, `${label}: addressed to the wrong person`);
          if (diagnosis) { const one = await call('GET', `/prescriptions/${id}`, vetU.token); check(JSON.stringify(one.json || {}).includes(diagnosis), `${label}: the diagnosis typed on the screen is not returned: ${brief(one)}`); }
        };
        {
          const certConsult2 = idOf(await works('an open consultation', 'POST', '/consultations', cOwner.token, cons(certVet.id, { animalId: cDog2 })));
          await rxRead('from a consultation', await works('from a consultation', 'POST', '/prescriptions', certVet.token, screenRx({ consultationId: certConsult2 })), certVet, cOwner.id, null);
          await rxRead('standalone patient picker', await works('standalone with the patient picker', 'POST', '/prescriptions', certVet.token, screenRx({ petOwnerId: cOwner.id, animalId: cDog })), certVet, cOwner.id);
          await rxRead('client\'s other animal', await works('client\'s other animal', 'POST', '/prescriptions', certVet.token, screenRx({ petOwnerId: cOwner.id, animalId: cDog2, followUpDate: inDays(7) })), certVet, cOwner.id);
          const pre = await works('farm vet opens the animal from its record', 'GET', `/animals/${certCow}`, farmVet.token);
          await works('farm vet: pharmacy-routing lookup the screen makes', 'GET', `/animals/${certCow}/care-contexts`, farmVet.token);
          void pre;
          await rxRead('farm vet from the animal record', await works('farm vet from an animal record with no patient chosen', 'POST', '/prescriptions', farmVet.token, screenRx({ animalId: certCow }, [foodLine])), farmVet, fa.id);
          await rxRead('group', await works('group prescription from the Herds screen', 'POST', '/prescriptions', farmVet.token, screenRx({ groupId: a.g2 }, [foodLine])), farmVet, fa.id);
          await rxRead('group by booked vet', await works('group prescription by a booked vet', 'POST', '/prescriptions', certVet.token, screenRx({ groupId: a.g2 }, [foodLine])), certVet, fa.id);
          const byC = await call('GET', `/prescriptions/consultation/${certConsult2}`, cOwner.token);
          check(byC.status === 200, `patient reads the consultation's prescriptions: ${brief(byC)}`);
          const byV = await call('GET', `/prescriptions/consultation/${certConsult2}`, certVet.token);
          check(byV.status === 200, `vet reads the consultation's prescriptions: ${brief(byV)}`);
          for (const [who, u] of [['stranger', stranger], ['unrelated vet', lonelyVet]]) {
            const r = await call('GET', `/prescriptions/consultation/${certConsult2}`, u.token);
            check(r.status === 403 && plain(r), `${who} read a consultation's prescriptions: ${brief(r)}`);
          }
          const target = idOf(await works('a prescription to stop', 'POST', '/prescriptions', certVet.token, screenRx({ petOwnerId: cOwner.id, animalId: cDog })));
          const target2 = idOf(await works('a second prescription to stop', 'POST', '/prescriptions', certVet.token, screenRx({ petOwnerId: cOwner.id, animalId: cDog })));
          const act = (x) => () => JSON.stringify(rows(`SELECT is_active FROM ${S}.prescriptions WHERE id = '${x}'`));
          journey('P stopping a prescription: only its writer or an admin');
          for (const [who, u] of [['the pet owner', cOwner], ['another vet', lonelyVet], ['a stranger', stranger], ['another connected vet', bookVet]]) await unchanged(`${who} stops it`, act(target), 'PUT', `/prescriptions/${target}/deactivate`, u.token);
          await works('the prescriber stops it', 'PUT', `/prescriptions/${target}/deactivate`, certVet.token);
          await works('an admin stops one', 'PUT', `/prescriptions/${target2}/deactivate`, admin.token);
          check(rows(`SELECT bool_or(is_active) AS a FROM ${S}.prescriptions WHERE id IN ('${target}','${target2}')`)[0].a === false, 'deactivation not saved');
          journey('P links a prescription may not carry');
          const ps = state('prescriptions');
          for (const [label, body] of [['another vet\'s consultation', screenRx({ consultationId: consultId, petOwnerId: cOwner.id, animalId: cDog })], ['an unrelated farm\'s batch cycle', screenRx({ groupId: a.g2, cycleId: uuid() }, [foodLine])],
            ['a stranger\'s animal', screenRx({ animalId: dog })], ['another farm\'s group', screenRx({ groupId: b.g1 }, [foodLine])]]) {
            await unchanged(label, ps, 'POST', '/prescriptions', certVet.token, body);
          }
        }

        // ── farm health records: HerdMedicalManagement and MedicalRecords payloads ──
        const hFarmer = fa; const hWorker = await signUp('farmer');
        sql(`INSERT INTO enterprise_members (enterprise_id, user_id, role) VALUES ('${A}', '${hWorker.id}', 'worker')`);
        const hCow = idOf(await works('farm animal for health records', 'POST', '/animals', fa.token, { name: 'Q Health Cow', species: 'Cattle', gender: 'female', enterpriseId: A }));
        for (const [who, u] of [['farmer', hFarmer], ['farm worker', hWorker]]) {
          journey(`R ${who} adds health records, vaccinations and lab results with the screen payloads`);
          await works('herd screen: animal record', 'POST', '/medical-records', u.token, { animalId: hCow, recordType: 'diagnosis', title: 'Herd screen record', content: 'x', severity: 'normal', eventDate: today, medications: [{ name: 'A' }, { name: 'B' }] });
          await works('herd screen: group record', 'POST', '/medical-records', u.token, { groupId: a.g1, recordType: 'diagnosis', title: 'Herd screen group record', content: 'x', severity: 'normal', eventDate: today, headCountTreated: 5, affectedCount: 2, mortalityCount: 0 });
          await works('herd screen: animal vaccination', 'POST', '/vaccinations', u.token, { animalId: hCow, vaccineName: 'FMD', dateAdministered: today });
          await works('herd screen: group vaccination', 'POST', '/vaccinations', u.token, { groupId: a.g1, headCountTreated: 40, vaccineName: 'FMD', dateAdministered: today });
          await works('herd screen: lab result', 'POST', '/lab-results', u.token, { animalId: hCow, testName: 'Blood', testDate: today, status: 'pending' });
          await works('records page: record', 'POST', '/medical-records', u.token, { recordType: 'diagnosis', severity: 'normal', title: 'Records page', content: 'x', animalId: hCow });
          const protos = (await call('GET', '/vaccine-protocols?species=Cattle', u.token)).json?.data;
          const proto = (Array.isArray(protos) ? protos : protos?.protocols || [])[0];
          if (proto) await works('records page: vaccination from a protocol', 'POST', '/vaccinations', u.token, { dateAdministered: today, protocolId: proto.id, vaccineName: proto.name, vaccineType: proto.vaccineCategory, dosage: proto.dosageMl || '', nextDueDate: '', animalId: hCow });
          await works('records page: lab result', 'POST', '/lab-results', u.token, { testName: 'Milk test', testDate: today, animalId: hCow });
          await works('vaccine plan panel: dose given', 'POST', '/vaccinations', u.token, { animalId: hCow, vaccineName: 'HS', dateAdministered: today });
          if (cycleId) await works('record on the herd\'s own batch cycle', 'POST', '/medical-records', u.token, { groupId: a.g1, cycleId, recordType: 'diagnosis', title: 'Own cycle', content: 'x' });
        }
        journey('R links a health record may not carry (cycle and consultation)');
        {
          const bc = await works('farm B opens its own batch cycle', 'POST', `/animal-groups/${b.g1}/cycles`, fb.token, { name: 'QB SECRET CYCLE', placedCount: 7 });
          const bCycle = idOf(bc);
          const rs = state('medical_records', 'vaccination_records', 'lab_results');
          for (const [url, body] of [['/medical-records', { animalId: hCow, recordType: 'diagnosis', title: 't', content: 'c' }], ['/vaccinations', { animalId: hCow, vaccineName: 'X', dateAdministered: today }], ['/lab-results', { animalId: hCow, testName: 'T', testDate: today }]]) {
            if (url !== '/lab-results') await unchanged(`${url} with another farm's batch cycle`, rs, 'POST', url, fa.token, { ...body, cycleId: bCycle });
            await unchanged(`${url} with another person's consultation`, rs, 'POST', url, fa.token, { ...body, consultationId: consultId });
            await unchanged(`${url} with a made-up consultation`, rs, 'POST', url, fa.token, { ...body, consultationId: uuid() });
          }
          journey('R2 group health numbers stay with the group');
          const hm = await call('GET', `/animal-groups/${a.g1}/health-metrics?cycleId=${bCycle}`, fa.token);
          check(!JSON.stringify(hm.json || {}).includes('QB SECRET CYCLE') && !JSON.stringify(hm.json || {}).includes(bCycle), `another farm's cycle shows in this group's health numbers: ${brief(hm)}`);
          const own = await call('GET', `/animal-groups/${a.g1}/health-metrics?cycleId=${cycleId}`, fa.token);
          check(own.status === 200, `own cycle health numbers: ${brief(own)}`);
        }

        journey('S a vet manages their own schedule with the screen payloads');
        const sVet = await mkVet(); const sOther = await mkVet();
        await works('weekly schedule', 'POST', '/schedules', sVet.token, { dayOfWeek: 'monday', startTime: '09:00', endTime: '17:00', slotDurationMinutes: 30, isAvailable: true });
        await works('copy a day', 'POST', '/schedules', sVet.token, { dayOfWeek: 'tuesday', startTime: '09:00', endTime: '17:00', slotDuration: 30 });
        await works('date override', 'POST', '/schedules/date-overrides', sVet.token, { overrideDate: inDays(20), overrideType: 'unavailable' });
        await works('custom-hours override', 'POST', '/schedules/date-overrides', sVet.token, { overrideDate: inDays(21), overrideType: 'custom_hours', startTime: '09:00', endTime: '12:00', slotDuration: 30, reason: 'half day' });
        await works('vacation (bulk)', 'POST', '/schedules/date-overrides/bulk', sVet.token, { dates: [inDays(30), inDays(31)], overrideType: 'unavailable', reason: 'Vacation / Leave' });
        await works('blocked time', 'POST', '/schedules/blocked-slots', sVet.token, { blockDate: inDays(22), isRecurring: false, startTime: '12:00', endTime: '13:00' });
        await works('recurring blocked time', 'POST', '/schedules/blocked-slots', sVet.token, { recurringDay: 'friday', isRecurring: true, startTime: '02:00', endTime: '03:00' }); // 02:00 so no journey's booking (09:00 and later) falls in it on whatever weekday the suite runs
        await works('naming yourself is fine', 'POST', '/schedules/blocked-slots', sVet.token, { veterinarianId: sVet.id, blockDate: inDays(23), startTime: '12:00', endTime: '13:00' });
        await works('admin sets another vet\'s override', 'POST', '/schedules/date-overrides', admin.token, { veterinarianId: sVet.id, overrideDate: inDays(25), overrideType: 'unavailable' });
        journey('S nobody writes or deletes another vet\'s schedule');
        {
          const ss = state('vet_schedules', 'vet_date_overrides', 'vet_blocked_slots');
          for (const [url, body] of [['/schedules', { dayOfWeek: 'wednesday', startTime: '09:00', endTime: '10:00' }], ['/schedules/date-overrides', { overrideDate: inDays(40), overrideType: 'unavailable' }],
            ['/schedules/date-overrides/bulk', { dates: [inDays(41)], overrideType: 'unavailable' }], ['/schedules/blocked-slots', { blockDate: inDays(42), startTime: '12:00', endTime: '13:00' }]]) {
            for (const [who, u] of [['another vet', sOther], ['a pet owner', stranger]]) await unchanged(`${who} POST ${url} naming the vet`, ss, 'POST', url, u.token, { ...body, veterinarianId: sVet.id });
          }
          for (const [table, url] of [['vet_schedules', '/schedules/'], ['vet_date_overrides', '/schedules/date-overrides/'], ['vet_blocked_slots', '/schedules/blocked-slots/']]) {
            const rid = rows(`SELECT id FROM ${S}.${table} WHERE veterinarian_id = '${sVet.id}' LIMIT 1`)[0]?.id;
            const before = ss(); const r = await call('DELETE', url + rid, sOther.token);
            check(r.status >= 400 && ss() === before, `another vet deleted a ${table} row: ${brief(r)}`);
            if (table === 'vet_schedules') { const u2 = await call('PUT', url + rid, sOther.token, { startTime: '01:00' }); check(u2.status >= 400 && ss() === before, `another vet edited a schedule: ${brief(u2)}`); }
          }
        }

        journey('BK owner and farm worker booking with the screen payloads');
        {
          const screenBooking = (extra, t) => ({ veterinarianId: sVet.id, scheduledDate: inDays(9), timeSlotStart: t, timeSlotEnd: '23:59', bookingType: 'video_call', priority: 'normal', reasonForVisit: 'Routine check', ...extra });
          await works('pet owner books own dog', 'POST', '/bookings', cOwner.token, screenBooking({ animalId: cDog }, '09:00'));
          await works('farm owner books one farm animal', 'POST', '/bookings', fa.token, screenBooking({ animalId: hCow }, '09:05'));
          await works('farm owner books a herd (farm mode)', 'POST', '/bookings', fa.token, screenBooking({ enterpriseId: A, groupId: a.g1 }, '09:10'));
          await works('farm owner books a farm animal (farm mode)', 'POST', '/bookings', fa.token, screenBooking({ enterpriseId: A, animalId: hCow }, '09:15'));
          await works('farm worker books one farm animal', 'POST', '/bookings', hWorker.token, screenBooking({ animalId: hCow }, '09:20'));
          await works('hospital booking screen payload', 'POST', '/bookings', cOwner.token, { veterinarianId: sVet.id, scheduledDate: inDays(9), timeSlotStart: '09:25', timeSlotEnd: '23:59', bookingType: 'in_person', priority: 'normal', reasonForVisit: 'Check', animalId: cDog });
          const wf = await call('POST', '/bookings', hWorker.token, screenBooking({ enterpriseId: A, groupId: a.g1 }, '09:30'));
          note(`BK: farm worker booking in farm mode (enterpriseId + groupId) -> HTTP ${wf.status} ${JSON.stringify(wf.json || {}).slice(0, 160)}`);
          check(wf.status === 201, `farm worker booking a herd in farm mode (screen payload {enterpriseId, groupId}): ${brief(wf)}`);
          const bs = state('bookings');
          await unchanged('farm viewer books a farm animal', bs, 'POST', '/bookings', viewer.token, screenBooking({ animalId: hCow }, '09:35'));
        }

        journey('Q the vet profile page and earnings: payout details are private');
        {
          if (!rows(`SELECT 1 AS x FROM ${S}.vet_profiles WHERE user_id = '${sVet.id}'`)[0]) sql(`INSERT INTO vet_profiles (user_id, license_number) VALUES ('${sVet.id}', 'VERIFY-LIC-6Q')`);
          await works('VetEarnings saves payout details', 'PUT', '/vet-profiles', sVet.token, { payoutAccountName: 'QPAYNAME', payoutAccountNumber: '998877665544', payoutIfsc: 'HDFC0001234', payoutUpi: 'qpay@upi' });
          sql(`UPDATE vet_profiles SET gstin = '29ABCDE1234F1Z5' WHERE user_id = '${sVet.id}'`);
          const secrets = ['QPAYNAME', '998877665544', 'HDFC0001234', 'qpay@upi', '29ABCDE1234F1Z5'];
          for (const [label, u, url] of [['VetEarnings (own, /me)', sVet, '/vet-profiles/me'], ['own profile by id', sVet, `/vet-profiles/${sVet.id}`], ['admin by id', admin, `/vet-profiles/${sVet.id}`]]) {
            const r = await call('GET', url, u.token);
            check(r.status === 200 && secrets.every((x) => JSON.stringify(r.json).includes(x)), `${label} no longer shows the payout details: ${brief(r)}`);
          }
          for (const [label, u, url] of [['pet owner profile page', cOwner, `/vet-profiles/${sVet.id}`], ['another vet', sOther, `/vet-profiles/${sVet.id}`], ['vet list (pet owner)', cOwner, '/vet-profiles?limit=100'], ['vet list search', stranger, '/vet-profiles?search=Queue&limit=100']]) {
            const r = await call('GET', url, u.token);
            const leaked = secrets.filter((x) => JSON.stringify(r.json || {}).includes(x));
            check(r.status === 200 && leaked.length === 0, `${label} (GET ${url}) shows ${leaked.join(', ') || brief(r)}`);
          }
        }

        journey('M a missed appointment rescheduled by the same vet connects again');
        {
          const mv = await mkVet(); const md = await newDog('Q Missed Dog');
          const bid = book(victim.id, mv.id, 'animal_id', md, 'missed', 1);
          const pre = await call('GET', `/certificates/animal/${md}`, mv.token);
          check(pre.status === 403, `a missed appointment still opens the animal (HTTP ${pre.status})`);
          const r = await works('the vet reschedules the missed appointment', 'PUT', `/bookings/${bid}/reschedule`, mv.token, { scheduledDate: inDays(4), timeSlotStart: '16:00', timeSlotEnd: '23:59' });
          const post = await call('GET', `/certificates/animal/${md}`, mv.token);
          check(post.status === 200, `after rescheduling the vet cannot open the animal: ${brief(post)}`);
          if (idOf(r)) await works('and opens the consultation from the new appointment', 'POST', '/consultations', mv.token, cons(mv.id, { bookingId: idOf(r) }));
        }

        for (const openFirst of [false, true]) {
          journey(`M2 owner moves an appointment to another vet: the old vet loses everything${openFirst ? ' (consultation already opened)' : ''}`);
          const mo = await signUp('farmer'); const oldVet = await mkVet(); const newVet = await mkVet();
          const ent = uuid(); sql(`INSERT INTO enterprises (id, name, enterprise_type, owner_id) VALUES ('${ent}', 'Verify Q Move Farm', 'dairy', '${mo.id}')`);
          const grp = uuid(); sql(`INSERT INTO animal_groups (id, enterprise_id, name, group_type, species, management_mode, current_count) VALUES ('${grp}', '${ent}', 'Q Move Herd', 'herd', 'Cattle', 'batch', 10)`);
          const an = idOf(await works('owner registers an animal', 'POST', '/animals', mo.token, { name: 'Q Move Cow', species: 'Cattle', gender: 'female' }));
          const made = [];
          for (const [subject, extra, t] of [['animal', { animalId: an }, '10:00'], ['herd', { enterpriseId: ent, groupId: grp }, '10:30']]) {
            const bid = idOf(await works(`owner books the old vet (${subject})`, 'POST', '/bookings', mo.token, { veterinarianId: oldVet.id, scheduledDate: inDays(openFirst ? 11 : 12), timeSlotStart: t, timeSlotEnd: '23:59', bookingType: 'video_call', reasonForVisit: 'Routine check', ...extra }));
            await works('old vet confirms', 'PUT', `/bookings/${bid}/confirm`, oldVet.token, {});
            if (openFirst) await works('old vet opens the consultation', 'POST', '/consultations', oldVet.token, cons(oldVet.id, { bookingId: bid }));
            made.push([bid, subject, t]);
          }
          const probe = async (u) => ({
            animal: (await call('GET', `/certificates/animal/${an}`, u.token)).status,
            herd: (await call('GET', `/animal-groups/${grp}/health-metrics`, u.token)).status,
            herdList: JSON.stringify((await call('GET', '/vet/animal-groups', u.token)).json || {}).includes(grp),
            picker: ((await call('GET', '/prescriptions/patients?limit=500', u.token)).json?.data?.users || []).some((x) => x.id === mo.id),
            clientAnimals: (await call('GET', `/animals?ownerId=${mo.id}`, u.token)).status,
          });
          const before = await probe(oldVet);
          check(before.animal === 200 && before.herd === 200 && before.herdList && before.picker && before.clientAnimals === 200, `old vet should have access before the move: ${JSON.stringify(before)}`);
          for (const [bid, subject, t] of made) await works(`owner moves the ${subject} appointment to the new vet`, 'PUT', `/bookings/${bid}/reschedule`, mo.token, { scheduledDate: inDays(openFirst ? 13 : 14), timeSlotStart: t, timeSlotEnd: '23:59', veterinarianId: newVet.id });
          const after = await probe(oldVet);
          check(after.animal === 403 && after.herd === 403 && !after.herdList && !after.picker && after.clientAnimals === 403, `old vet keeps access after the move: ${JSON.stringify(after)}`);
          const rx0 = count('prescriptions');
          const orx = await call('POST', '/prescriptions', oldVet.token, screenRx({ animalId: an }, [foodLine]));
          check(orx.status === 403 && count('prescriptions') === rx0, `old vet can still prescribe for the animal: ${brief(orx)}`);
          const orxg = await call('POST', '/prescriptions', oldVet.token, screenRx({ groupId: grp }, [foodLine]));
          check(orxg.status === 403 && count('prescriptions') === rx0, `old vet can still prescribe for the herd: ${brief(orxg)}`);
          // A moved appointment is a request again: until the new vet confirms it, they see nothing (a pending request gives no access).
          const waiting = await probe(newVet);
          check(waiting.animal === 403 && !waiting.picker && waiting.clientAnimals === 403, `the new vet must have nothing before confirming: ${JSON.stringify(waiting)}`);
          sql(`UPDATE bookings SET status = 'confirmed', updated_at = NOW() WHERE veterinarian_id = '${newVet.id}' AND status = 'pending'`);
          const nv = await probe(newVet);
          check(nv.animal === 200 && nv.picker, `new vet should have the animal and the client: ${JSON.stringify(nv)}`);
        }

        journey('H2 access that came from a consent ends when the owner revokes it');
        for (const sealedAnimal of [false, true]) {
          const kv = await mkVet(); const kd = await newDog('Q Keep Dog');
          if (sealedAnimal) seal(kd);
          const g = await works('owner grants consent with notes', 'POST', '/patient-consent', victim.token, { animalId: kd, grantedToUserId: kv.id, consentScope: 'full_history', allowView: true, allowCreateNotes: true });
          const self = await call('POST', '/consultations', kv.token, cons(kv.id, { animalId: kd }));
          await works('owner revokes', 'DELETE', `/patient-consent/${idOf(g)}`, victim.token, { reason: 'done' });
          const after = await rd(kv, kd);
          check(after.status === 403, `${sealedAnimal ? 'private animal' : 'ordinary animal'}: the consent was revoked but the vet still reads it (HTTP ${after.status}) after making their own consultation (HTTP ${self.status})  [POST /consultations {veterinarianId: self, animalId} while consented]`);
        }
        journey('H2 access that came from the farm team ends when the vet is removed');
        {
          const tv = await mkVet();
          sql(`INSERT INTO enterprise_members (enterprise_id, user_id, role) VALUES ('${A}', '${tv.id}', 'farm_vet')`);
          const self = await call('POST', '/consultations', tv.token, cons(tv.id, { groupId: a.g2 }));
          const selfA = await call('POST', '/consultations', tv.token, cons(tv.id, { animalId: hCow }));
          sql(`UPDATE enterprise_members SET is_active = false WHERE enterprise_id = '${A}' AND user_id = '${tv.id}'`);
          const g = await call('GET', `/animal-groups/${a.g2}/health-metrics`, tv.token);
          check(g.status === 403, `removed farm vet still reads the herd (HTTP ${g.status}) after making their own consultation (HTTP ${self.status})  [POST /consultations {veterinarianId: self, groupId}]`);
          const an = await rd(tv, hCow);
          check(an.status === 403, `removed farm vet still reads the animal (HTTP ${an.status}) after making their own consultation (HTTP ${selfA.status})  [POST /consultations {veterinarianId: self, animalId}]`);
        }

        journey('L the list route that asks the older private rule itself (pending enrolment)');
        {
          const pd = await newDog('Q Pending List Dog'); const pn = uuid(); const eager = await mkVet(); const bv = await mkVet();
          book(victim.id, bv.id, 'animal_id', pd);
          await works('a booked vet writes a record', 'POST', '/medical-records', bv.token, { animalId: pd, recordType: 'diagnosis', title: 'Q PENDING SECRET', content: 'x' });
          sql(`INSERT INTO hospital_networks (id, name) VALUES ('${pn}', 'Verify Q Pending List Network')`);
          sql(`INSERT INTO hospital_network_members (network_id, user_id, network_role) VALUES ('${pn}', '${eager.id}', 'hospital_staff')`);
          seal(pd, pn, 'pending_consent');
          const l = await call('GET', `/medical-records?animalId=${pd}`, eager.token);
          check(!JSON.stringify(l.json || {}).includes('Q PENDING SECRET'), `network member listed the medical records before the owner accepted the enrolment (HTTP ${l.status})  [GET /medical-records?animalId=]`);
          for (const url of reads2(pd)) { const r = await call('GET', url, eager.token); check(r.status === 403, `pending enrolment: ${url} -> HTTP ${r.status}`); }
          const nu = await call('GET', `/nutrition/animals/${pd}`, eager.token);
          check(nu.status === 403, `pending enrolment: nutrition -> HTTP ${nu.status}`);
        }

        journey('T movement trail');
        {
          await works('owner trail of an own animal', 'GET', `/geospatial/animals/${priv}/trail`, victim.token);
          await works('farmer records a location with a zone', 'POST', `/enterprises/${A}/geospatial/events`, fa.token, { latitude: 10.1, longitude: 76.1, animalId: a.cow, zoneId: a.zone });
          const tr = await works('farmer reads the trail', 'GET', `/geospatial/animals/${a.cow}/trail`, fa.token);
          check(JSON.stringify(tr.json || {}).includes('10.1') && JSON.stringify(tr.json || {}).includes('QA zone'), `the trail lacks the point or the zone name: ${brief(tr)}`);
        }

        journey('X pharmacy: what was sent back can be opened and decided again');
        if (netRxId) {
          const list = async (u, q = '') => call('GET', `/pharmacies/${ph1}/pending-prescriptions${q}`, u.token);
          const sb = await list(pharm, '?view=sent_back');
          check(sb.status === 200 && (sb.json || []).some((x) => x.id === netRxId), `sent_back view lacks the prescription the pharmacist asked about: ${brief(sb)}`);
          const pq = await list(pharm);
          check(!(pq.json || []).some((x) => x.id === netRxId), 'the sent-back prescription is also in the waiting queue');
          for (const [who, u] of [['another network pharmacist', pharmOther], ['stranger', stranger], ['pet owner', victim]]) { const r = await list(u, '?view=sent_back'); check(r.status === 403 && plain(r), `${who} on sent_back: ${brief(r)}`); }
          await works('pharmacist approves it now', 'POST', `/prescriptions/${netRxId}/review`, pharm.token, { review_status: 'approved' });
          const sb2 = await list(pharm, '?view=sent_back');
          check(!(sb2.json || []).some((x) => x.id === netRxId), 'still in sent_back after approval');
        } else check(false, 'no network prescription from section D');

        // ═════════ ROUND 4: nothing a vet creates alone gives access; farm booking roles; consent; days off; socket ═════════
        const R4 = {};
        const mkFarm = async (tag) => {
          const owner = await signUp('farmer');
          const ent = uuid(); const herd = uuid();
          sql(`INSERT INTO enterprises (id, name, enterprise_type, owner_id) VALUES ('${ent}', 'Verify Q4 ${tag}', 'dairy', '${owner.id}')`);
          sql(`INSERT INTO animal_groups (id, enterprise_id, name, group_type, species, management_mode, current_count) VALUES ('${herd}', '${ent}', 'Q4 ${tag} Herd', 'herd', 'Cattle', 'batch', 12)`);
          const mkCow = async (name) => idOf(await works(`${tag}: ${name}`, 'POST', '/animals', owner.token, { name, species: 'Cattle', gender: 'female', enterpriseId: ent }));
          return { owner, ent, herd, cow: await mkCow(`Q4 ${tag} Cow`), cow2: await mkCow(`Q4 ${tag} Cow Two`), mkCow };
        };
        const member = (ent, u, role) => sql(`INSERT INTO enterprise_members (enterprise_id, user_id, role) VALUES ('${ent}', '${u.id}', '${role}')`);
        const removeMember = (ent, u) => sql(`UPDATE enterprise_members SET is_active = false WHERE enterprise_id = '${ent}' AND user_id = '${u.id}'`);
        const rxLine = { name: 'Q4 Drug', dosage: '1', frequency: 'Once daily', treatmentDays: 1, withdrawalMilkDays: 0, withdrawalMeatDays: 0, withdrawalNone: true };
        const rxReq = (extra) => ({ diagnosis: 'Q4', instructions: '', medications: [rxLine], ...extra });
        // Everything a vet could reach about one animal and / or one herd.
        const reach = async (v, animal, herd) => {
          const open = [];
          const get = async (label, url, test = (r) => r.status === 200) => { const r = await call('GET', url, v.token); if (test(r)) open.push(label); };
          if (animal) {
            await get('animal file', `/animals/${animal}`);
            await get('certificates', `/certificates/animal/${animal}`);
            await get('record stats', `/medical-records/stats?animalId=${animal}`);
            await get('nutrition', `/nutrition/animals/${animal}`);
            await get('nutrition list', '/nutrition/animals?limit=500', (r) => r.status === 200 && JSON.stringify(r.json).includes(animal));
            await get('my patients list', '/animals?view=patients&limit=500', (r) => r.status === 200 && JSON.stringify(r.json).includes(animal));
            const m = count('medical_records');
            await call('POST', '/medical-records', v.token, { animalId: animal, recordType: 'follow_up', title: 'Q4 probe', content: 'x' });
            if (count('medical_records') !== m) open.push('WRITES a medical record');
            const p = count('prescriptions');
            await call('POST', '/prescriptions', v.token, rxReq({ animalId: animal }));
            if (count('prescriptions') !== p) open.push('PRESCRIBES for the animal');
          }
          if (herd) {
            await get('herd numbers', `/animal-groups/${herd}/health-metrics`);
            await get('herd list', '/vet/animal-groups', (r) => r.status === 200 && JSON.stringify(r.json).includes(herd));
            const p = count('prescriptions');
            await call('POST', '/prescriptions', v.token, rxReq({ groupId: herd }));
            if (count('prescriptions') !== p) open.push('PRESCRIBES for the herd');
          }
          return open;
        };
        const nothing = async (label, v, animal, herd) => { const o = await reach(v, animal, herd); check(o.length === 0, `${label}: the vet still has: ${o.join(', ')}`); };
        const has = async (label, v, animal, herd) => {
          const checks = [];
          if (animal) checks.push(['animal file', `/animals/${animal}`], ['certificates', `/certificates/animal/${animal}`], ['record stats', `/medical-records/stats?animalId=${animal}`], ['nutrition', `/nutrition/animals/${animal}`]);
          if (herd) checks.push(['herd numbers', `/animal-groups/${herd}/health-metrics`]);
          for (const [what, url] of checks) { const r = await call('GET', url, v.token); check(r.status === 200, `${label}: the vet should have ${what}: ${brief(r)}`); }
          if (animal) { const r = await call('GET', '/animals?view=patients&limit=500', v.token); check(JSON.stringify(r.json || {}).includes(animal), `${label}: the animal is missing from the vet's patients list (${r.status})`); const n = await call('GET', '/nutrition/animals?limit=500', v.token); check(JSON.stringify(n.json || {}).includes(animal), `${label}: the animal is missing from the vet's nutrition list (${n.status})`); }
          if (herd) { const r = await call('GET', '/vet/animal-groups', v.token); check(JSON.stringify(r.json || {}).includes(herd), `${label}: the herd is missing from the vet's herd list`); }
        };
        let tN = 0;
        const tslot = () => { const m = 9 * 60 + 5 * tN++; const f = (x) => `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`; return { timeSlotStart: f(m), timeSlotEnd: f(m + 5) }; };
        const bk = (vet, extra, k = 15) => ({ veterinarianId: vet.id, scheduledDate: inDays(k), ...tslot(), bookingType: 'video_call', priority: 'normal', reasonForVisit: 'Round four check', ...extra });

        journey('A consent: a self-opened consultation gives nothing after the consent is revoked');
        for (const sealedAnimal of [false, true]) {
          const F = await mkFarm(sealedAnimal ? 'ConsentSealed' : 'Consent'); const v = await mkVet();
          if (sealedAnimal) seal(F.cow);
          const g = await works('owner grants consent with notes', 'POST', '/patient-consent', F.owner.token, { animalId: F.cow, grantedToUserId: v.id, consentScope: 'full_history', allowView: true, allowCreateNotes: true });
          const self = await call('POST', '/consultations', v.token, cons(v.id, { animalId: F.cow }));
          await call('POST', '/consultations', v.token, cons(v.id, { animalId: F.cow, petOwnerId: F.owner.id }));
          const selfB = await call('POST', '/bookings', v.token, bk(v, { animalId: F.cow }));
          check(selfB.status === 403 && plain(selfB), `a vet with consent booked themselves: ${brief(selfB)}`);
          await works('owner revokes', 'DELETE', `/patient-consent/${idOf(g)}`, F.owner.token, { reason: 'done' });
          await nothing(`${sealedAnimal ? 'private' : 'ordinary'} animal after revoke (self consultation HTTP ${self.status})`, v, F.cow, null);
          const pk = await call('GET', '/prescriptions/patients?limit=500', v.token);
          check(!JSON.stringify(pk.json || {}).includes(F.owner.id), 'the owner is in the vet\'s patient picker after the consent ended');
        }

        journey('A farm team: a farm vet\'s self-opened consultations give nothing after removal');
        {
          const F = await mkFarm('TeamConsult'); const v = await mkVet(); member(F.ent, v, 'farm_vet');
          await works('farm vet opens a herd consultation alone', 'POST', '/consultations', v.token, cons(v.id, { groupId: F.herd }));
          await works('farm vet opens an animal consultation alone', 'POST', '/consultations', v.token, cons(v.id, { animalId: F.cow }));
          for (const url of [`/animals/${F.cow}`, `/certificates/animal/${F.cow}`, `/animal-groups/${F.herd}/health-metrics`]) { const r = await call('GET', url, v.token); check(r.status === 200, `while on the team the farm vet should reach ${url}: ${brief(r)}`); }
          const mp = await call('GET', '/animals?view=patients&limit=500', v.token);
          note(`A team: farm vet's "my patients" lists the cow after their own consultation: ${JSON.stringify(mp.json || {}).includes(F.cow)}`);
          removeMember(F.ent, v);
          await nothing('after removal', v, F.cow, F.herd);
        }

        journey('A farm team: a farm vet\'s self-BOOKINGS give nothing after removal');
        {
          const F = await mkFarm('TeamBook'); const v = await mkVet(); member(F.ent, v, 'farm_vet');
          const made = [];
          for (const [label, extra] of [['animal', { animalId: F.cow }], ['animal in farm mode', { enterpriseId: F.ent, animalId: F.cow2 }], ['herd in farm mode', { enterpriseId: F.ent, groupId: F.herd }], ['herd by id only', { groupId: F.herd }]]) {
            const r = await call('POST', '/bookings', v.token, bk(v, extra));
            if (r.status === 201) made.push([label, idOf(r)]);
            else note(`A self-booking (${label}) -> HTTP ${r.status} ${msgOf(r).slice(0, 100)}`);
          }
          for (const [label, bid] of made) {
            await call('PUT', `/bookings/${bid}/confirm`, v.token, {});
            const c = await call('POST', '/consultations', v.token, cons(v.id, { bookingId: bid }));
            if (c.status >= 400) note(`A consultation from own booking (${label}) -> HTTP ${c.status}`);
          }
          check(made.length > 0, 'no self-booking could be made, so the case proves nothing');
          removeMember(F.ent, v);
          await nothing('animal booked by the vet, after removal', v, F.cow, F.herd);
          await nothing('second animal, after removal', v, F.cow2, null);
          sql(`UPDATE bookings SET status = 'completed', updated_at = NOW() WHERE veterinarian_id = '${v.id}'`);
          await nothing('after the vet\'s own bookings are completed', v, F.cow, F.herd);
          const pk = await call('GET', '/prescriptions/patients?limit=500', v.token);
          check(!JSON.stringify(pk.json || {}).includes(F.owner.id), 'the farm owner is in the removed vet\'s patient picker');
        }

        journey('A self-booking, then the animal becomes hospital-private (the older private rule)');
        {
          const F = await mkFarm('SealAfter'); const v = await mkVet(); member(F.ent, v, 'farm_vet');
          const r = await works('farm vet books themselves on a farm animal', 'POST', '/bookings', v.token, bk(v, { animalId: F.cow }));
          if (idOf(r)) await call('PUT', `/bookings/${idOf(r)}/confirm`, v.token, {});
          removeMember(F.ent, v); seal(F.cow);
          await nothing('removed farm vet with an own booking on a now-private animal', v, F.cow, null);
          const lst = await call('GET', `/medical-records?animalId=${F.cow}`, v.token);
          const sealedRec = rows(`SELECT COUNT(*)::int AS n FROM ${S}.medical_records WHERE animal_id = '${F.cow}'`)[0].n;
          note(`A5: record list for the removed vet on the private animal -> HTTP ${lst.status}, ${(lst.json?.data?.records || []).length} of ${sealedRec} record(s)`);
        }

        journey('A hospital network: a member\'s self-opened work gives nothing after leaving');
        for (const sealedAnimal of [false, true]) {
          const F = await mkFarm(sealedAnimal ? 'NetSealed' : 'Net'); const v = await mkVet(); const nid = uuid();
          sql(`INSERT INTO hospital_networks (id, name) VALUES ('${nid}', 'Verify Q4 Net')`);
          sql(`INSERT INTO hospital_network_members (network_id, user_id, network_role) VALUES ('${nid}', '${v.id}', 'hospital_staff')`);
          sql(`INSERT INTO animal_care_contexts (animal_id, network_id, visibility, is_active, enrollment_status) VALUES ('${F.cow}', '${nid}', '${sealedAnimal ? 'private' : 'network_only'}', true, 'active')`);
          const rd0 = await call('GET', `/certificates/animal/${F.cow}`, v.token);
          check(rd0.status === 200, `member should read while enrolled and employed: ${brief(rd0)}`);
          const self = await call('POST', '/consultations', v.token, cons(v.id, { animalId: F.cow }));
          const selfB = await call('POST', '/bookings', v.token, bk(v, { animalId: F.cow }));
          check(selfB.status === 403 && plain(selfB), `a network member booked themselves: ${brief(selfB)}`);
          sql(`UPDATE hospital_network_members SET is_active = false WHERE network_id = '${nid}' AND user_id = '${v.id}'`);
          await nothing(`${sealedAnimal ? 'private' : 'network-only'} animal after leaving the network (self consultation HTTP ${self.status})`, v, F.cow, null);
        }

        journey('A re-pointing a consultation to another animal');
        {
          const F = await mkFarm('Repoint'); const v = await mkVet(); member(F.ent, v, 'farm_vet');
          const own = idOf(await works('farm vet opens a consultation on cow one', 'POST', '/consultations', v.token, cons(v.id, { animalId: F.cow })));
          const row = (c) => () => JSON.stringify(rows(`SELECT animal_id, user_id, created_by, veterinarian_id FROM ${S}.consultations WHERE id = '${c}'`));
          await unchanged('farm vet re-points their own consultation to cow two', row(own), 'PUT', `/consultations/${own}`, v.token, { animalId: F.cow2 });
          await unchanged('the same without hyphens', row(own), 'PUT', `/consultations/${own}`, v.token, { animalId: F.cow2.replace(/-/g, '') }, [403, 400]);
          removeMember(F.ent, v);
          await nothing('cow two after removal', v, F.cow2, null);
          const v2 = await mkVet();
          const bid = idOf(await works('owner books the vet about cow one', 'POST', '/bookings', F.owner.token, bk(v2, { animalId: F.cow })));
          await works('vet confirms', 'PUT', `/bookings/${bid}/confirm`, v2.token, {});
          const c2 = idOf(await works('vet opens it from the appointment', 'POST', '/consultations', v2.token, cons(v2.id, { bookingId: bid })));
          await unchanged('booked vet re-points the consultation to the owner\'s other cow', row(c2), 'PUT', `/consultations/${c2}`, v2.token, { animalId: F.cow2 });
          await works('vet may still save the same animal id with notes', 'PUT', `/consultations/${c2}`, v2.token, { animalId: F.cow, notes: 'same animal' });
          const v3 = await mkVet(); const third = await F.mkCow('Q4 Repoint Cow Three');
          const oc = idOf(await works('owner opens a consultation naming a vet about cow one', 'POST', '/consultations', F.owner.token, cons(v3.id, { animalId: F.cow })));
          await unchanged('that vet re-points the owner\'s consultation', row(oc), 'PUT', `/consultations/${oc}`, v3.token, { animalId: third });
          await works('legitimate: the OWNER re-points their own consultation', 'PUT', `/consultations/${oc}`, F.owner.token, { animalId: third });
          await has('after the owner re-pointed it', v3, third, null);
        }

        journey('A an appointment that names no animal: an animal the vet types in gives nothing later');
        {
          const F = await mkFarm('NoAnimal'); const v = await mkVet();
          const bid = idOf(await works('owner books the vet with no animal', 'POST', '/bookings', F.owner.token, bk(v, {})));
          await works('vet confirms', 'PUT', `/bookings/${bid}/confirm`, v.token, {});
          const g = await works('owner grants a temporary consent on a cow', 'POST', '/patient-consent', F.owner.token, { animalId: F.cow, grantedToUserId: v.id, consentScope: 'full_history', allowView: true, allowCreateNotes: true });
          const c = await call('POST', '/consultations', v.token, cons(v.id, { bookingId: bid, animalId: F.cow }));
          await works('owner revokes', 'DELETE', `/patient-consent/${idOf(g)}`, F.owner.token, { reason: 'done' });
          const o = await reach(v, F.cow, null);
          // the live no-animal appointment keeps the vet this owner's vet (prescribing for a client's animal is allowed by design)
          const bad = o.filter((x) => x !== 'PRESCRIBES for the animal');
          check(bad.length === 0, `no-animal appointment + typed animal (consultation HTTP ${c.status}), after revoke: the vet still has: ${bad.join(', ')}`);
          note(`A7: with the no-animal appointment still live, the vet can also: ${o.join(', ') || 'nothing'}`);
          const v4 = await mkVet(); member(F.ent, v4, 'farm_vet');
          const bid2 = idOf(await works('owner books the farm vet with no animal', 'POST', '/bookings', F.owner.token, bk(v4, {})));
          await call('PUT', `/bookings/${bid2}/confirm`, v4.token, {});
          await call('POST', '/consultations', v4.token, cons(v4.id, { bookingId: bid2, animalId: F.cow2 }));
          removeMember(F.ent, v4);
          const o2 = (await reach(v4, F.cow2, null)).filter((x) => x !== 'PRESCRIBES for the animal');
          check(o2.length === 0, `farm vet typed a cow into a no-animal appointment, then was removed; still has: ${o2.join(', ')}`);
        }

        journey('A legitimate: a vet who opens from a real appointment has access (animal and herd)');
        {
          const F = await mkFarm('LegitBook'); const v = await mkVet();
          for (const [label, extra, an, hd] of [['animal', { animalId: F.cow }, F.cow, null], ['herd', { enterpriseId: F.ent, groupId: F.herd }, null, F.herd]]) {
            const bid = idOf(await works(`owner books about the ${label}`, 'POST', '/bookings', F.owner.token, bk(v, extra)));
            await works('vet confirms', 'PUT', `/bookings/${bid}/confirm`, v.token, {});
            const c = idOf(await works('vet opens the consultation from it', 'POST', '/consultations', v.token, cons(v.id, { bookingId: bid })));
            await has(`from a real appointment (${label})`, v, an, hd);
            await works('vet prescribes from it', 'POST', '/prescriptions', v.token, rxReq({ consultationId: c }));
            await works('vet completes it', 'PUT', `/consultations/${c}`, v.token, { status: 'completed', diagnosis: 'fine' });
            await has(`just after completion (${label})`, v, an, hd);
          }
        }
        journey('A legitimate: the owner or a farm member opens a consultation naming a vet, and the vet gets access');
        {
          const F = await mkFarm('LegitOwner'); const w = await signUp('farmer'); member(F.ent, w, 'worker');
          const v1 = await mkVet(); await nothing('before', v1, F.cow, F.herd);
          await works('owner names a vet for an animal', 'POST', '/consultations', F.owner.token, cons(v1.id, { animalId: F.cow }));
          await has('owner named the vet (animal)', v1, F.cow, null);
          const v2 = await mkVet();
          await works('worker names a vet for the herd', 'POST', '/consultations', w.token, cons(v2.id, { groupId: F.herd }));
          await has('worker named the vet (herd)', v2, null, F.herd);
          const v3 = await mkVet();
          await works('worker names a vet for an animal', 'POST', '/consultations', w.token, cons(v3.id, { animalId: F.cow2 }));
          await has('worker named the vet (animal)', v3, F.cow2, null);
        }
        journey('A legitimate: the vet had already opened the same consultation alone, then the owner opens it');
        for (const kind of ['animal', 'herd']) {
          const F = await mkFarm(`Dedup${kind}`); const v = await mkVet();
          let grant = null;
          if (kind === 'animal') {
            // the vet is the owner's client from a visit within the last 30 days, and holds a temporary consent
            book(F.owner.id, v.id, 'animal_id', F.cow2, 'completed', 10, F.ent);
            grant = idOf(await works('owner grants consent', 'POST', '/patient-consent', F.owner.token, { animalId: F.cow, grantedToUserId: v.id, consentScope: 'full_history', allowView: true, allowCreateNotes: true }));
          } else member(F.ent, v, 'farm_vet');
          const subj = kind === 'animal' ? { animalId: F.cow } : { groupId: F.herd };
          const alone = await call('POST', '/consultations', v.token, cons(v.id, { ...subj, petOwnerId: F.owner.id }));
          let aloneId = idOf(alone);
          if (!aloneId && kind === 'herd') {
            // a farm vet who was never booked cannot name the owner; they hold a vet-client link from an old visit
            book(F.owner.id, v.id, 'animal_id', F.cow2, 'completed', 10, F.ent);
            aloneId = idOf(await call('POST', '/consultations', v.token, cons(v.id, { ...subj, petOwnerId: F.owner.id })));
          }
          if (!check(!!aloneId, `${kind}: the vet could not open the same consultation alone first: ${brief(alone)}`)) continue;
          const owners = await call('POST', '/consultations', F.owner.token, cons(v.id, subj));
          check(idOf(owners) === aloneId, `${kind}: expected the owner to be handed the vet's open consultation: ${brief(owners)}`);
          if (grant) await works('consent ends', 'DELETE', `/patient-consent/${grant}`, F.owner.token, { reason: 'done' });
          else removeMember(F.ent, v);
          await has(`${kind}: after the owner opened it too`, v, kind === 'animal' ? F.cow : null, kind === 'herd' ? F.herd : null);
        }
        journey('A legitimate: a vet\'s own follow-up consultation links to prescriptions, certificates and records');
        {
          const F = await mkFarm('Followup'); const v = await mkVet();
          book(F.owner.id, v.id, 'animal_id', F.cow, 'completed', 3, F.ent);
          const f = idOf(await works('vet opens a follow-up alone', 'POST', '/consultations', v.token, cons(v.id, { petOwnerId: F.owner.id, animalId: F.cow })));
          await works('prescription from the follow-up', 'POST', '/prescriptions', v.token, rxReq({ consultationId: f }));
          const cert = await works('certificate linked to the follow-up', 'POST', '/certificates', v.token, { certificateType: 'health_certificate', animalId: F.cow, petOwnerId: F.owner.id, consultationId: f, examinationDate: today });
          const certId = cert.json?.data?.certificate?.id || cert.json?.data?.id;
          if (certId) await works('issue it', 'PUT', `/certificates/${certId}/issue`, v.token);
          await works('health record linked to the follow-up', 'POST', '/medical-records', v.token, { animalId: F.cow, consultationId: f, recordType: 'follow_up', title: 'Follow-up', content: 'ok' });
          await works('vaccination for the same animal', 'POST', '/vaccinations', v.token, { animalId: F.cow, vaccineName: 'FMD', dateAdministered: today });
          const F2 = await mkFarm('FollowupNoAnimal'); const v2 = await mkVet();
          book(F2.owner.id, v2.id, 'animal_id', F2.cow, 'completed', 3, F2.ent);
          const f2 = idOf(await works('animal-less follow-up', 'POST', '/consultations', v2.token, cons(v2.id, { petOwnerId: F2.owner.id })));
          await works('prescription from an animal-less follow-up, other animal of the client', 'POST', '/prescriptions', v2.token, rxReq({ consultationId: f2, animalId: F2.cow2 }));
          await works('certificate from an animal-less follow-up', 'POST', '/certificates', v2.token, { certificateType: 'health_certificate', animalId: F2.cow2, petOwnerId: F2.owner.id, consultationId: f2, examinationDate: today });
        }
        journey('A seed consultations still give the demo vets their access');
        {
          const seeded = rows(`SELECT c.id, c.animal_id, c.veterinarian_id, c.created_by, c.booking_id, u.email, a.name,
              EXISTS (SELECT 1 FROM ${S}.animal_care_contexts x WHERE x.animal_id = c.animal_id AND x.is_active AND x.visibility = 'private') AS sealed
            FROM ${S}.consultations c JOIN ${S}.users u ON u.id = c.veterinarian_id JOIN ${S}.animals a ON a.id = c.animal_id
            WHERE c.id::text LIKE 'cc000000%' AND c.status <> 'cancelled' AND a.owner_id <> c.veterinarian_id`);
          check(seeded.length > 0, 'no seed consultations found');
          note(`A seed: ${seeded.length} seed consultations with an animal; ${seeded.filter((x) => x.created_by).length} have created_by set; ${seeded.filter((x) => x.sealed).length} are on hospital-private animals`);
          const toks = {}; const refused = []; const sealedRefused = [];
          for (const x of seeded) {
            if (!(x.email in toks)) toks[x.email] = (await http('POST', `${apiBase}/auth/login`, { email: x.email, password: 'Demo@123' })).json?.data?.token || null;
            if (!toks[x.email]) { refused.push(`${x.email} cannot sign in`); continue; }
            const r = await call('GET', `/certificates/animal/${x.animal_id}`, toks[x.email]);
            if (r.status !== 200) (x.sealed ? sealedRefused : refused).push(`${x.email} -> ${x.name} HTTP ${r.status}`);
          }
          check(refused.length === 0, `seed vets refused on their own seed consultation's animal: ${[...new Set(refused)].join('; ')}`);
          note(`A seed private animals refused to their seed vet: ${[...new Set(sealedRefused)].join('; ') || 'none'}`);
          const selfSeed = rows(`SELECT COUNT(*)::int AS n FROM ${S}.bookings WHERE pet_owner_id = veterinarian_id AND notes IS DISTINCT FROM 'jt' AND id::text LIKE 'bb%'`)[0].n;
          note(`A seed bookings where the vet booked themselves: ${selfSeed}`);
        }

        // ── B: farm and herd bookings by role ──
        journey('B farm booking by role (screen payloads), plain refusals, nothing saved');
        {
          const F = await mkFarm('BookRoles'); const v = await mkVet();
          const people = {};
          for (const role of ['worker', 'manager', 'supervisor', 'farm_vet', 'viewer']) { people[role] = await signUp(role === 'farm_vet' ? 'veterinarian' : 'farmer'); member(F.ent, people[role], role); }
          const shapes = () => [['herd in farm mode', { enterpriseId: F.ent, groupId: F.herd }], ['farm animal in farm mode', { enterpriseId: F.ent, animalId: F.cow }], ['herd by id only', { groupId: F.herd }], ['one farm animal', { animalId: F.cow }]];
          for (const [who, u] of [['farm owner', F.owner], ['worker', people.worker], ['manager', people.manager], ['supervisor', people.supervisor], ['farm_vet', people.farm_vet]]) {
            for (const [label, extra] of shapes()) await works(`${who} books: ${label}`, 'POST', '/bookings', u.token, bk(v, extra, 16));
          }
          const outsider = await signUp('farmer');
          for (const [who, u] of [['viewer', people.viewer], ['stranger', outsider]]) {
            for (const [label, extra] of shapes()) await refuseCreate(`${who} books: ${label}`, 'bookings', '/bookings', u.token, bk(v, extra, 17), [403]);
          }
          const other = await mkFarm('BookOther');
          for (const [label, who, extra] of [['own farm with another farm\'s group', people.worker, { enterpriseId: F.ent, groupId: other.herd }], ['own farm with another farm\'s animal', people.worker, { enterpriseId: F.ent, animalId: other.cow }],
            ['another farm\'s id with own group', people.worker, { enterpriseId: other.ent, groupId: F.herd }], ['another farm in farm mode', people.worker, { enterpriseId: other.ent, groupId: other.herd }],
            ['a made-up farm', people.worker, { enterpriseId: uuid(), groupId: F.herd }], ['a made-up group', people.worker, { groupId: uuid() }], ['a made-up farm only', outsider, { enterpriseId: uuid() }], ['owner mixing two of their farms\' ids', F.owner, { enterpriseId: F.ent, groupId: other.herd }]]) {
            await refuseCreate(label, 'bookings', '/bookings', who.token, bk(v, extra, 18), [403, 400]);
          }
        }

        // ── C: consent and enrolment ──
        journey('C owner grant works; only the owner or an admin may grant');
        {
          const F = await mkFarm('Consent2'); const w = await signUp('farmer'); member(F.ent, w, 'worker'); const mgr = await signUp('farmer'); member(F.ent, mgr, 'manager');
          const v = await mkVet(); const pc = () => JSON.stringify(rows(`SELECT COUNT(*)::int AS n FROM ${S}.patient_data_consent`));
          const body = { animalId: F.cow, grantedToUserId: v.id, consentScope: 'full_history', allowView: true, allowCreateNotes: true };
          for (const [who, u] of [['a stranger', stranger], ['the vet to themselves', v], ['a farm worker', w], ['a farm manager', mgr]]) await unchanged(`${who} grants consent on the owner's cow`, pc, 'POST', '/patient-consent', u.token, body);
          await unchanged('a made-up animal id', pc, 'POST', '/patient-consent', stranger.token, { ...body, animalId: uuid() });
          await nothing('before the owner grants', v, F.cow, null);
          const g = await works('the owner grants', 'POST', '/patient-consent', F.owner.token, body);
          const r = await call('GET', `/certificates/animal/${F.cow}`, v.token); check(r.status === 200, `owner grant gives read: ${brief(r)}`);
          await works('and notes', 'POST', '/medical-records', v.token, { animalId: F.cow, recordType: 'diagnosis', title: 'consented', content: 'x' });
          const lst = await works('the owner lists consents', 'GET', `/patient-consent/${F.cow}`, F.owner.token);
          check(JSON.stringify(lst.json).includes(idOf(g)), 'the grant is not in the owner\'s list');
          const ad = await works('admin grants on the owner\'s behalf', 'POST', '/patient-consent', admin.token, { ...body, animalId: F.cow2 });
          check(rows(`SELECT owner_id FROM ${S}.patient_data_consent WHERE id = '${idOf(ad)}'`)[0]?.owner_id === F.owner.id, 'an admin grant must be stored under the real owner');
          const r2 = await call('GET', `/certificates/animal/${F.cow2}`, v.token); check(r2.status === 200, `admin grant gives read: ${brief(r2)}`);
        }
        journey('C older consent rows that a non-owner granted no longer count');
        for (const sealedAnimal of [false, true]) {
          const F = await mkFarm(sealedAnimal ? 'OldRowSealed' : 'OldRow'); const v = await mkVet(); const nid = uuid(); const nv = await mkVet();
          if (sealedAnimal) seal(F.cow);
          sql(`INSERT INTO hospital_networks (id, name) VALUES ('${nid}', 'Verify Q4 Old Net')`);
          sql(`INSERT INTO hospital_network_members (network_id, user_id, network_role) VALUES ('${nid}', '${nv.id}', 'hospital_staff')`);
          sql(`INSERT INTO patient_data_consent (animal_id, owner_id, granted_to_user_id, consent_scope, allow_view, allow_create_notes, allow_prescribe, is_active) VALUES ('${F.cow}', '${v.id}', '${v.id}', 'full_history', true, true, true, true)`);
          sql(`INSERT INTO patient_data_consent (animal_id, owner_id, granted_to_network_id, consent_scope, allow_view, allow_create_notes, allow_prescribe, is_active) VALUES ('${F.cow}', '${nv.id}', '${nid}', 'full_history', true, true, true, true)`);
          await nothing(`${sealedAnimal ? 'private' : 'ordinary'}: old self-granted user consent`, v, F.cow, null);
          await nothing(`${sealedAnimal ? 'private' : 'ordinary'}: old non-owner network consent`, nv, F.cow, null);
          for (const u of [v, nv]) { const l = await call('GET', `/medical-records?animalId=${F.cow}`, u.token); check((l.json?.data?.records || []).length === 0, `old non-owner consent still lists records (HTTP ${l.status}, ${(l.json?.data?.records || []).length})`); }
        }
        journey('C enrolment: pending gives nothing, accepting works end to end, declining gives nothing');
        for (const decision of ['accept', 'decline']) {
          const F = await mkFarm(`Enrol${decision}`); const nv = await mkVet();
          const bossLogin = await signUp('pet_owner', 'corporate_admin');
          const nid = uuid(); const hid = uuid();
          sql(`INSERT INTO hospital_networks (id, name) VALUES ('${nid}', 'Verify Q4 Enrol Net ${decision}')`);
          sql(`INSERT INTO vet_hospitals (id, name, owner_id) VALUES ('${hid}', 'Verify Q4 Branch ${decision}', '${bossLogin.id}')`);
          sql(`INSERT INTO hospital_network_hospitals (network_id, hospital_id) VALUES ('${nid}', '${hid}')`);
          sql(`INSERT INTO hospital_network_members (network_id, user_id, network_role, hospital_id) VALUES ('${nid}', '${bossLogin.id}', 'corporate_admin', '${hid}'), ('${nid}', '${nv.id}', 'hospital_staff', NULL)`);
          sql(`INSERT INTO inpatient_admissions (hospital_id, animal_id, owner_id, admitted_by) VALUES ('${hid}', '${F.cow}', '${F.owner.id}', '${bossLogin.id}')`);
          const en = await works('the network asks to enrol through the API', 'POST', `/hospital-networks/${nid}/enroll-animal`, bossLogin.token, { animalId: F.cow, hospitalId: hid });
          const readCtx = () => rows(`SELECT id, enrollment_status, visibility FROM ${S}.animal_care_contexts WHERE animal_id = '${F.cow}' AND network_id = '${nid}'`)[0];
          const ctx = readCtx();
          if (!check(ctx && ctx.enrollment_status === 'pending_consent', `expected a pending enrolment: ${JSON.stringify(ctx)} ${brief(en)}`)) continue;
          await nothing(`${decision}: while pending, the network vet`, nv, F.cow, null);
          const pl = await call('GET', `/medical-records?animalId=${F.cow}`, nv.token); check((pl.json?.data?.records || []).length === 0, 'pending enrolment lists records');
          const st = () => JSON.stringify(rows(`SELECT enrollment_status FROM ${S}.animal_care_contexts WHERE id = '${ctx.id}'`));
          const sa = st(); const bad = await call('POST', `/hospital-networks/enrollments/${ctx.id}/accept`, nv.token, {});
          check(bad.status >= 400 && st() === sa, `someone who is not the owner accepted the enrolment: ${brief(bad)}`);
          const mine = await works('the owner sees the request', 'GET', '/my-network-enrollments', F.owner.token);
          check(JSON.stringify(mine.json).includes(ctx.id), 'the owner does not see the enrolment request');
          await works(`the owner ${decision}s`, 'POST', `/hospital-networks/enrollments/${ctx.id}/${decision}`, F.owner.token, {});
          if (decision === 'accept') {
            const r = await call('GET', `/certificates/animal/${F.cow}`, nv.token); check(r.status === 200, `after accepting the network vet reads: ${brief(r)}`);
            const w = await call('POST', '/medical-records', nv.token, { animalId: F.cow, recordType: 'diagnosis', title: 'after accept', content: 'x' }); check(w.status === 201, `after accepting the network vet writes notes: ${brief(w)}`);
            const fo = await call('GET', `/certificates/animal/${F.cow}`, F.owner.token); check(fo.status === 200, `the owner keeps access: ${brief(fo)}`);
          } else await nothing('after declining, the network vet', nv, F.cow, null);
        }
        journey('C seed consents behave');
        {
          const bad = rows(`SELECT COUNT(*)::int AS n FROM ${S}.patient_data_consent p JOIN ${S}.animals a ON a.id = p.animal_id WHERE p.id::text LIKE 'dac00000%' AND p.owner_id <> a.owner_id`)[0].n;
          const all = rows(`SELECT COUNT(*)::int AS n FROM ${S}.patient_data_consent WHERE id::text LIKE 'dac00000%'`)[0].n;
          check(all > 0 && bad === 0, `${bad} of ${all} seed consents were not granted by the animal's owner, so they no longer count`);
          const seedNet = rows(`SELECT u.email FROM ${S}.hospital_network_members m JOIN ${S}.users u ON u.id = m.user_id WHERE m.network_id = 'dbf6f0de-0000-0000-0000-000000000001' AND m.is_active AND u.role = 'veterinarian' LIMIT 1`)[0]?.email;
          if (seedNet) {
            const t = (await http('POST', `${apiBase}/auth/login`, { email: seedNet, password: 'Demo@123' })).json?.data?.token;
            const r = await call('GET', '/certificates/animal/aa000000-0000-0000-0000-000000000001', t);
            check(r.status === 200, `the seed network vet ${seedNet} cannot open the seed enrolled animal: ${brief(r)}`);
          } else note('C: no seed veterinarian is a member of the seed network');
        }

        // ── D: a doctor's day off ──
        const allWeek = async (v) => { for (const d of ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']) await works(`weekly hours ${d}`, 'POST', '/schedules', v.token, { dayOfWeek: d, startTime: '09:00', endTime: '17:00', slotDurationMinutes: 30, isAvailable: true }); };
        const docOff = await mkVet(); const docOk = await mkVet();
        const pat = await signUp('pet_owner');
        const patDog = idOf(await works('day-off patient dog', 'POST', '/animals', pat.token, { name: 'Q Dayoff Dog', species: 'Dog', gender: 'female' }));
        const at = (vet, k, start, end, extra = {}) => ({ veterinarianId: vet.id, scheduledDate: inDays(k), timeSlotStart: start, timeSlotEnd: end, bookingType: 'video_call', priority: 'normal', reasonForVisit: 'Day off check', animalId: patDog, ...extra });
        const OFF = 24, BLOCK = 26, FREE = 28;
        journey('D a day off and blocked time belong to one doctor');
        await allWeek(docOff); await allWeek(docOk);
        await works('day off (screen payload)', 'POST', '/schedules/date-overrides', docOff.token, { overrideDate: inDays(OFF), overrideType: 'unavailable', reason: 'QSECRET-surgery' });
        await works('blocked time (screen payload)', 'POST', '/schedules/blocked-slots', docOff.token, { blockDate: inDays(BLOCK), isRecurring: false, startTime: '12:00', endTime: '13:00', reason: 'QSECRET-lunch' });
        {
          const av = await call('GET', `/availability/${docOff.id}/${inDays(OFF)}`, pat.token);
          check(av.status === 200 && (av.json?.data?.slots || []).length === 0 && av.json?.data?.dayOff === true && !JSON.stringify(av.json).includes('QSECRET'), `patient's view of the day off: ${brief(av)}`);
          const av2 = await call('GET', `/availability/${docOk.id}/${inDays(OFF)}`, pat.token);
          check((av2.json?.data?.slots || []).length > 0, `the other doctor should have slots that day: ${brief(av2)}`);
          const bl = await call('GET', `/availability/${docOff.id}/${inDays(BLOCK)}`, pat.token);
          const starts = (bl.json?.data?.slots || []).map((x) => x.startTime);
          check(starts.length > 0 && !starts.includes('12:00') && !starts.includes('12:30') && !JSON.stringify(bl.json).includes('QSECRET'), `blocked time in the slot list: ${starts.join(',')}`);
          const search = await call('GET', `/availability/search?date=${inDays(OFF)}&search=Queue&limit=200`, pat.token);
          const found = (search.json?.data?.vets || []).map((x) => x.userId);
          check(search.status === 200 && !found.includes(docOff.id) && !JSON.stringify(search.json).includes('QSECRET'), `the doctor on a day off is offered by search (HTTP ${search.status})`);
        }
        journey('D others cannot read the days off or the reason');
        for (const [who, u] of [['a patient', pat], ['another doctor', docOk], ['a farmer', fa], ['a stranger', stranger]]) {
          for (const url of [`/schedules/date-overrides/vet/${docOff.id}`, `/schedules/blocked-slots/vet/${docOff.id}`]) {
            const r = await call('GET', url, u.token);
            check(r.status === 403 && plain(r) && !JSON.stringify(r.json).includes('QSECRET'), `${who} GET ${url.replace(docOff.id, ':vet')} -> ${brief(r)}`);
          }
          const d = new Date(Date.now() + OFF * 86400000);
          for (const url of [`/availability/${docOff.id}/monthly/summary?year=${d.getFullYear()}&month=${d.getMonth() + 1}`, `/availability/${docOff.id}/${inDays(OFF)}`, `/availability/${docOff.id}/${inDays(BLOCK)}`, `/vet-profiles/${docOff.id}`, `/availability/search?date=${inDays(BLOCK)}&limit=200`, '/vet-profiles?limit=100', '/schedules/date-overrides/me', '/schedules/blocked-slots/me']) {
            const r = await call('GET', url, u.token);
            check(!JSON.stringify(r.json || {}).includes('QSECRET'), `${who} sees the private reason on ${url.replace(docOff.id, ':vet')}`);
          }
        }
        for (const [who, u, urlO, urlB] of [['the doctor (own screen)', docOff, '/schedules/date-overrides/me', '/schedules/blocked-slots/me'], ['an admin', admin, `/schedules/date-overrides/vet/${docOff.id}`, `/schedules/blocked-slots/vet/${docOff.id}`]]) {
          const o = await call('GET', urlO, u.token); const b2 = await call('GET', urlB, u.token);
          check(o.status === 200 && JSON.stringify(o.json).includes('QSECRET-surgery') && b2.status === 200 && JSON.stringify(b2.json).includes('QSECRET-lunch'), `${who} should read them: ${brief(o)} / ${brief(b2)}`);
        }
        {
          const d = new Date(Date.now() + OFF * 86400000);
          const m = await call('GET', `/availability/me/monthly/summary?year=${d.getFullYear()}&month=${d.getMonth() + 1}`, docOff.token);
          check(JSON.stringify(m.json).includes('QSECRET-surgery'), `the doctor's own calendar lost the reason: ${brief(m)}`);
        }
        journey('D the month calendar marks the day off (doctor, admin and patient booking screens)');
        for (const [who, u, key] of [['the doctor (My Schedule calendar)', docOff, 'me'], ['an admin', admin, docOff.id], ['a patient (booking calendar)', pat, docOff.id]]) {
          const d = new Date(`${inDays(OFF)}T12:00:00`);
          const m = await call('GET', `/availability/${key}/monthly/summary?year=${d.getFullYear()}&month=${d.getMonth() + 1}`, u.token);
          const day = (m.json?.data || []).find((x) => x.date === inDays(OFF));
          const stored = rows(`SELECT override_type, reason FROM ${S}.vet_date_overrides WHERE veterinarian_id = '${docOff.id}' AND override_date = '${inDays(OFF)}'`)[0];
          check(day && day.status === 'unavailable', `${who}: the month view shows the saved day off ${inDays(OFF)} as ${JSON.stringify(day)} (stored: ${JSON.stringify(stored)})  [GET /availability/:vetId/monthly/summary]`);
          if (who.startsWith('a patient')) check(!JSON.stringify(m.json).includes('QSECRET'), 'patient month view carries the private reason');
        }
        journey('D booking is refused on a day off and in blocked time, in plain words; the other doctor stays bookable');
        {
          const wording = (r) => /not available/i.test(msgOf(r)) && !/QSECRET/.test(JSON.stringify(r.json));
          for (const [label, k, s1, e1] of [['on the day off', OFF, '10:00', '10:30'], ['inside the blocked time', BLOCK, '12:00', '12:30'], ['overlapping the start of the block', BLOCK, '11:45', '12:15'], ['covering the whole block', BLOCK, '11:00', '14:00'], ['inside the block, seconds format', BLOCK, '12:30:00', '13:00:00']]) {
            const r = await refuseCreate(`booking ${label}`, 'bookings', '/bookings', pat.token, at(docOff, k, s1, e1), [400, 409]);
            check(wording(r), `booking ${label}: wording '${msgOf(r)}'`);
          }
          await works('ending exactly when the block starts is fine', 'POST', '/bookings', pat.token, at(docOff, BLOCK, '11:30', '12:00'));
          await works('starting exactly when the block ends is fine', 'POST', '/bookings', pat.token, at(docOff, BLOCK, '13:00', '13:30'));
          await works('the other doctor on the same day off date', 'POST', '/bookings', pat.token, at(docOk, OFF, '10:00', '10:30'));
          await works('the other doctor in the same blocked time', 'POST', '/bookings', pat.token, at(docOk, BLOCK, '12:00', '12:30'));
          const wd = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][new Date(`${inDays(FREE)}T12:00:00`).getDay()];
          await works('a weekly blocked time', 'POST', '/schedules/blocked-slots', docOff.token, { recurringDay: wd, isRecurring: true, startTime: '15:00', endTime: '16:00' });
          const rr = await refuseCreate('booking inside the weekly blocked time', 'bookings', '/bookings', pat.token, at(docOff, FREE, '15:30', '16:00'), [400, 409]);
          check(wording(rr), `weekly block wording: '${msgOf(rr)}'`);
        }
        journey('D reschedule is refused onto a day off or blocked time and the old appointment is kept');
        {
          const bid = idOf(await works('a booking on a free time', 'POST', '/bookings', pat.token, at(docOff, FREE, '10:00', '10:30')));
          const st = () => JSON.stringify([count('bookings'), rows(`SELECT status, scheduled_date, veterinarian_id FROM ${S}.bookings WHERE id = '${bid}'`)]);
          for (const [label, body] of [['onto the day off', { scheduledDate: inDays(OFF), timeSlotStart: '10:00', timeSlotEnd: '10:30' }], ['into the blocked time', { scheduledDate: inDays(BLOCK), timeSlotStart: '12:00', timeSlotEnd: '12:30' }]]) {
            await unchanged(`patient reschedules ${label}`, st, 'PUT', `/bookings/${bid}/reschedule`, pat.token, body, [400, 409]);
          }
          const other = idOf(await works('a booking with the other doctor', 'POST', '/bookings', pat.token, at(docOk, FREE, '10:30', '11:00')));
          const st2 = () => JSON.stringify([count('bookings'), rows(`SELECT status, veterinarian_id FROM ${S}.bookings WHERE id = '${other}'`)]);
          await unchanged('changing to the doctor who is off that day', st2, 'PUT', `/bookings/${other}/reschedule`, pat.token, { scheduledDate: inDays(OFF), timeSlotStart: '11:00', timeSlotEnd: '11:30', veterinarianId: docOff.id }, [400, 409]);
          await works('changing away to the other doctor on that date works', 'PUT', `/bookings/${bid}/reschedule`, pat.token, { scheduledDate: inDays(OFF), timeSlotStart: '14:00', timeSlotEnd: '14:30', veterinarianId: docOk.id });
        }
        journey('D admin adds, changes and removes a doctor\'s holiday (screen payload); others cannot');
        {
          await works('admin adds holidays', 'POST', '/schedules/date-overrides/bulk', admin.token, { veterinarianId: docOk.id, dates: [inDays(33), inDays(34)], overrideType: 'unavailable', reason: 'QADMIN-leave' });
          const rid = () => rows(`SELECT id, reason, override_type FROM ${S}.vet_date_overrides WHERE veterinarian_id = '${docOk.id}' AND override_date = '${inDays(33)}'`)[0];
          check(rid()?.reason === 'QADMIN-leave', 'admin holiday not saved for that doctor');
          await refuseCreate('booking on the admin-added holiday', 'bookings', '/bookings', pat.token, at(docOk, 33, '10:00', '10:30'), [400, 409]);
          await works('admin changes it', 'POST', '/schedules/date-overrides', admin.token, { veterinarianId: docOk.id, overrideDate: inDays(33), overrideType: 'custom_hours', startTime: '09:00', endTime: '11:00', slotDuration: 30, reason: 'QADMIN-half' });
          check(rid()?.reason === 'QADMIN-half' && rid()?.override_type === 'custom_hours', `admin change not saved: ${JSON.stringify(rid())}`);
          await works('after the change the doctor is bookable in the custom hours', 'POST', '/bookings', pat.token, at(docOk, 33, '09:30', '10:00'));
          const id33 = rid()?.id;
          const ds = () => JSON.stringify(rows(`SELECT id FROM ${S}.vet_date_overrides WHERE veterinarian_id = '${docOk.id}'`));
          for (const [who, u] of [['another doctor', docOff], ['a patient', pat]]) { const before = ds(); const r = await call('DELETE', `/schedules/date-overrides/${id33}`, u.token); check(r.status >= 400 && ds() === before, `${who} removed the holiday: ${brief(r)}`); }
          await works('admin removes it', 'DELETE', `/schedules/date-overrides/${id33}`, admin.token);
          check(!rid(), 'admin removal not saved');
          const off = rows(`SELECT id FROM ${S}.vet_date_overrides WHERE veterinarian_id = '${docOff.id}' AND override_date = '${inDays(OFF)}'`)[0]?.id;
          await works('the doctor removes their own day off', 'DELETE', `/schedules/date-overrides/${off}`, docOff.token);
          await works('and is bookable that day again', 'POST', '/bookings', pat.token, at(docOff, OFF, '10:00', '10:30'));
          const blk = rows(`SELECT id FROM ${S}.vet_blocked_slots WHERE veterinarian_id = '${docOff.id}' AND block_date = '${inDays(BLOCK)}'`)[0]?.id;
          await works('admin removes a blocked time', 'DELETE', `/schedules/blocked-slots/${blk}`, admin.token);
        }
        journey('D the platform holiday routes are gone');
        {
          const before = count('bookings');
          check(rows(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_schema = '${S}' AND table_name = 'hospital_holidays'`)[0].n === 0, 'the old hospital_holidays table still exists after migration 082');
          for (const [method, url, body] of [['GET', '/holidays'], ['POST', '/holidays', { holidayDate: inDays(40), name: 'x' }], ['PUT', `/holidays/${uuid()}`, { name: 'x' }], ['DELETE', `/holidays/${uuid()}`]]) {
            for (const u of [admin, docOff]) { const r = await call(method, url, u.token, body); check(r.status === 404, `${method} /holidays still answers: ${brief(r)}`); }
          }
          check(count('bookings') === before, 'bookings changed after the removed holiday routes were called');
        }
        journey('D migration 079 moves a vet\'s future platform holiday to their own days off and leaves nothing blocking others');
        {
          // The table is gone (082), so the migration 079 test builds the old table as it was, then removes it again.
          sql(`CREATE TABLE IF NOT EXISTS hospital_holidays (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), hospital_id UUID, holiday_date DATE NOT NULL, name VARCHAR(255) NOT NULL, holiday_type VARCHAR(30) NOT NULL DEFAULT 'general', is_full_day BOOLEAN DEFAULT true, start_time VARCHAR(10), end_time VARCHAR(10), created_by UUID REFERENCES users(id), created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);`);
          const mv = await mkVet(); const mv2 = await mkVet(); await allWeek(mv); await allWeek(mv2);
          const ins = (day, full, by, name) => sql(`INSERT INTO hospital_holidays (holiday_date, name, is_full_day, start_time, end_time, created_by) VALUES (${day}, '${name}', ${full}, ${full ? 'NULL, NULL' : "'09:00', '12:00'"}, '${by}')`);
          ins(`'${inDays(45)}'`, true, mv.id, 'QMIG-moved'); ins(`'${inDays(46)}'`, false, mv.id, 'QMIG-partial'); ins('(now() AT TIME ZONE $tz$Asia/Kolkata$tz$)::date - 10', true, mv.id, 'QMIG-past'); ins(`'${inDays(47)}'`, true, admin.id, 'QMIG-admin');
          const runMig = () => { const tmp = path.join(DATA_DIR, 'jt079.sql'); fs.writeFileSync(tmp, `SET search_path TO ${SCHEMA}, public;\n` + fs.readFileSync(path.join(MIGRATIONS_DIR, '079_vet_own_holidays.sql'), 'utf8')); psql('verifydb', tmp, { file: true, singleTx: true }); };
          runMig();
          const ov = rows(`SELECT override_date::text AS d, override_type, reason FROM ${S}.vet_date_overrides WHERE veterinarian_id = '${mv.id}'`);
          check(ov.length === 1 && ov[0].d === inDays(45) && ov[0].override_type === 'unavailable' && ov[0].reason === 'QMIG-moved', `079 should create exactly one day off: ${JSON.stringify(ov)}`);
          const left = rows(`SELECT name FROM ${S}.hospital_holidays WHERE name LIKE 'QMIG-%' ORDER BY name`).map((x) => x.name);
          check(JSON.stringify(left) === JSON.stringify(['QMIG-admin', 'QMIG-partial', 'QMIG-past']), `rows left in hospital_holidays: ${left.join(', ')}`);
          await refuseCreate('the moved day blocks its own doctor', 'bookings', '/bookings', pat.token, at(mv, 45, '10:00', '10:30'), [400, 409]);
          await works('and not another doctor', 'POST', '/bookings', pat.token, at(mv2, 45, '10:00', '10:30'));
          for (const k of [46, 47]) { await works(`a left-over platform holiday row (day +${k}) blocks nobody`, 'POST', '/bookings', pat.token, at(mv2, k, '10:00', '10:30')); const av = await call('GET', `/availability/${mv2.id}/${inDays(k)}`, pat.token); check((av.json?.data?.slots || []).length > 0 && !JSON.stringify(av.json).includes('QMIG'), `left-over row affects slots: ${brief(av)}`); }
          sql(`DELETE FROM vet_date_overrides WHERE veterinarian_id = '${mv.id}'`);
          runMig();
          check(rows(`SELECT COUNT(*)::int AS n FROM ${S}.vet_date_overrides WHERE veterinarian_id = '${mv.id}'`)[0].n === 0, 'running 079 again brought back a removed day off');
          // 082 (ORPH-213): the old table is removed, running it twice is harmless, and the day offs it fed stay.
          const keep = rows(`SELECT COUNT(*)::int AS n FROM ${S}.vet_date_overrides`)[0].n;
          const run082 = () => { const tmp = path.join(DATA_DIR, 'jt082.sql'); fs.writeFileSync(tmp, `SET search_path TO ${SCHEMA}, public;
` + fs.readFileSync(path.join(MIGRATIONS_DIR, '082_drop_platform_holidays.sql'), 'utf8')); psql('verifydb', tmp, { file: true }); };
          run082(); run082();
          check(rows(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_schema = '${S}' AND table_name = 'hospital_holidays'`)[0].n === 0, '082 should remove hospital_holidays');
          check(rows(`SELECT COUNT(*)::int AS n FROM ${S}.vet_date_overrides`)[0].n === keep, '082 must not touch the days off doctors set for themselves');
        }
        journey('D referral transfer is refused on the new doctor\'s day off or blocked time, with the money untouched');
        {
          const from = await mkVet(); const to = await mkVet(); const dear = await mkVet(); await allWeek(to);
          for (const [v, fee] of [[from, 500], [to, 500], [dear, 800]]) { if (!rows(`SELECT 1 AS x FROM ${S}.vet_profiles WHERE user_id = '${v.id}'`)[0]) sql(`INSERT INTO vet_profiles (user_id, license_number) VALUES ('${v.id}', 'VERIFY-LIC-6Q')`); sql(`UPDATE vet_profiles SET consultation_fee = ${fee} WHERE user_id = '${v.id}'`); }
          await works('new doctor takes a day off', 'POST', '/schedules/date-overrides', to.token, { overrideDate: inDays(OFF), overrideType: 'unavailable', reason: 'QSECRET-ref' });
          await works('new doctor blocks a time', 'POST', '/schedules/blocked-slots', to.token, { blockDate: inDays(BLOCK), startTime: '12:00', endTime: '13:00' });
          sql(`INSERT INTO system_settings (key, value, description) VALUES ('payment.enabled', 'true', 'runtime-verify 6q referral') ON CONFLICT (key) DO UPDATE SET value = 'true'`);
          try {
            await sleep(62000); // the payment settings cache lives 60 seconds
            let hh = 0;
            const freeSlot = () => { const k = 50 + Math.floor(hh / 14); const h = 9 + (hh % 14) / 2; hh++; const f = (x) => `${String(Math.floor(x)).padStart(2, '0')}:${x % 1 ? '30' : '00'}`; return { scheduledDate: inDays(k), timeSlotStart: f(h), timeSlotEnd: f(h + 0.5) }; };
            const pay = async (who, bookingId, useWallet) => {
              const co = await works('checkout', 'POST', `/payments/checkout/${bookingId}`, who.token, { useWallet });
              const d = dataOf(co) || {};
              if (!d.paid && d.paymentId) await works('demo checkout completes', 'POST', '/payments/verify', who.token, { paymentId: d.paymentId });
              return d;
            };
            const mk = async () => {
              const who = await signUp('pet_owner');
              const b1 = await works('patient books the first doctor', 'POST', '/bookings', who.token, { veterinarianId: from.id, ...freeSlot(), bookingType: 'video_call', reasonForVisit: 'Referral check' });
              await pay(who, idOf(b1), false);
              const ref = await works('first doctor refers the patient', 'POST', '/referrals/platform', from.token, { bookingId: idOf(b1), toVetId: to.id, reason: 'Referral check' });
              return { who, first: idOf(b1), refId: idOf(ref) };
            };
            const wallet = (who) => rows(`SELECT COALESCE(SUM(balance + COALESCE(bonus_credits, 0)), 0)::float AS b FROM ${S}.wallets WHERE user_id = '${who.id}'`)[0].b;
            const credits = (who) => rows(`SELECT COUNT(*)::int AS n, COALESCE(SUM(t.amount), 0)::float AS s FROM ${S}.wallet_transactions t JOIN ${S}.wallets w ON w.id = t.wallet_id WHERE w.user_id = '${who.id}' AND t.type <> 'debit'`)[0];
            const money = (x) => JSON.stringify([rows(`SELECT booking_id, status, amount::float, wallet_amount_used::float FROM ${S}.payments WHERE user_id = '${x.who.id}' ORDER BY booking_id, created_at`), wallet(x.who), credits(x.who),
              rows(`SELECT status, transfer_status, to_vet_id FROM ${S}.referrals WHERE id = '${x.refId}'`), rows(`SELECT id, status FROM ${S}.bookings WHERE pet_owner_id = '${x.who.id}' ORDER BY id`)]);
            const live = (x) => rows(`SELECT id, status, veterinarian_id FROM ${S}.bookings WHERE pet_owner_id = '${x.who.id}' AND id <> '${x.first}' AND status NOT IN ('cancelled', 'payment_expired', 'referred', 'rescheduled', 'missed')`);
            const openHolds = (x) => rows(`SELECT COUNT(*)::int AS n FROM ${S}.payments WHERE user_id = '${x.who.id}' AND booking_id <> '${x.first}' AND status IN ('created', 'pending')`)[0].n;
            const accept = (x, body) => call('POST', `/referrals/platform/${x.refId}/accept`, x.who.token, body);

            const x = await mk();
            check(rows(`SELECT status FROM ${S}.payments WHERE booking_id = '${x.first}'`)[0]?.status === 'completed', 'the first payment did not complete through the demo checkout');
            const blocker = await signUp('pet_owner');
            // With payments on, someone else's appointment is refused as "not yours" - never "pay first", which would tell a
            // stranger the booking exists and is unpaid.
            { const r = await call('POST', '/consultations', blocker.token, { bookingId: x.first, veterinarianId: from.id, animalType: 'Dog', symptomDescription: 'Not my booking' });
              check(r.status === 403 && r.json?.error?.code === 'CONSULT_APPT_NOT_FOUND', `a stranger opening a consultation from another person's paid booking: expected 403 CONSULT_APPT_NOT_FOUND, got ${brief(r)}`); }
            const takenDay = { scheduledDate: inDays(48), timeSlotStart: '10:00', timeSlotEnd: '10:30' };
            const tb = await works('someone else takes a slot with the new doctor', 'POST', '/bookings', blocker.token, { veterinarianId: to.id, ...takenDay, bookingType: 'video_call', reasonForVisit: 'Taken slot' });
            void tb;
            for (const [kind, body, statuses] of [['day off', { scheduledDate: inDays(OFF), timeSlotStart: '10:00', timeSlotEnd: '10:30' }, [400, 409]], ['blocked time', { scheduledDate: inDays(BLOCK), timeSlotStart: '12:00', timeSlotEnd: '12:30' }, [400, 409]], ['taken slot', takenDay, [400, 409]], ['past date', { scheduledDate: inDays(-3), timeSlotStart: '10:00', timeSlotEnd: '10:30' }, [400, 409]]]) {
              const before = money(x);
              const r = await accept(x, body);
              check(statuses.includes(r.status) && plain(r), `accept on ${kind}: expected a plain refusal, got ${brief(r)}`);
              check(money(x) === before, `accept refused for ${kind}, but money or referral state CHANGED ${before} -> ${money(x)}  [POST /referrals/platform/:id/accept]`);
            }
            { const before = money(x); const r = await call('POST', `/referrals/platform/${x.refId}/accept`, blocker.token, freeSlot()); check(r.status === 403 && plain(r) && money(x) === before, `another patient accepted the referral: ${brief(r)}`); }
            const ok = await accept(x, freeSlot());
            check(ok.status < 300, `after the refusals the retry on a free slot failed: ${brief(ok)}`);
            const nb = idOf(ok);
            check(rows(`SELECT status FROM ${S}.payments WHERE booking_id = '${x.first}'`)[0]?.status === 'transferred' && wallet(x.who) === 500 && credits(x.who).n === 1, `after accepting: ${money(x)}`);
            check(live(x).length === 1 && live(x)[0].id === nb && live(x)[0].status === 'payment_pending' && openHolds(x) === 1, `one new booking waiting for payment expected: ${JSON.stringify(live(x))} holds ${openHolds(x)}`);
            const co = await pay(x.who, nb, true);
            check(co.walletApplied === 500 && co.payableNow === 0 && co.paid === true, `checkout with the wallet credit (same fee): ${JSON.stringify(co)}`);
            check(wallet(x.who) === 0 && rows(`SELECT status FROM ${S}.bookings WHERE id = '${nb}'`)[0].status === 'pending' && rows(`SELECT status FROM ${S}.payments WHERE booking_id = '${nb}' ORDER BY created_at DESC LIMIT 1`)[0].status === 'completed', `end state after wallet checkout: ${money(x)}`);
            await works('the new doctor confirms the paid booking', 'PUT', `/bookings/${nb}/confirm`, to.token, {});
            { const before = money(x); const r = await accept(x, freeSlot()); check(r.status >= 400 && r.status < 500 && plain(r) && money(x) === before, `accepting a second time: ${brief(r)}`); const d = await call('POST', `/referrals/platform/${x.refId}/decline`, x.who.token, { destination: 'wallet' }); check(d.status >= 400 && d.status < 500 && money(x) === before, `declining after accepting changed money or state: ${brief(d)}`); }

            const y = await mk();
            const yr = await accept(y, { ...freeSlot(), veterinarianId: dear.id });
            check(yr.status < 300, `choosing a dearer doctor: ${brief(yr)}`);
            const co2 = await pay(y.who, idOf(yr), true);
            check(co2.walletApplied === 500 && co2.payableNow === 300, `dearer doctor checkout: ${JSON.stringify(co2)}`);
            check(wallet(y.who) === 0 && credits(y.who).n === 1 && rows(`SELECT transfer_status FROM ${S}.referrals WHERE id = '${y.refId}'`)[0].transfer_status === 'rechosen' && rows(`SELECT status FROM ${S}.bookings WHERE id = '${idOf(yr)}'`)[0].status === 'pending', `end state after paying the difference: ${money(y)}`);

            journey('D referral: two accepts at once never credit twice or leave two live bookings');
            for (const [trial, parallel, sameSlot] of [[1, 2, false], [2, 2, false], [3, 2, true], [4, 5, false], [5, 5, true], [6, 2, false]]) {
              const z = await mk();
              const one = freeSlot();
              const bodies = Array.from({ length: parallel }, () => (sameSlot ? one : freeSlot()));
              const res = await Promise.all(bodies.map((body) => accept(z, body)));
              const wins = res.filter((r) => r.status < 300).length;
              const label = `trial ${trial} (${parallel} at once, ${sameSlot ? 'same' : 'different'} slot) statuses ${res.map((r) => r.status).join(',')}`;
              check(wins === 1, `${label}: expected exactly one success, got ${wins}: ${money(z)}`);
              check(credits(z.who).n === 1 && wallet(z.who) === 500, `${label}: wallet credit not exactly once: ${JSON.stringify(credits(z.who))} balance ${wallet(z.who)}`);
              check(live(z).length === 1 && openHolds(z) === 1, `${label}: live new bookings ${JSON.stringify(live(z))}, open payment holds ${openHolds(z)}`);
              const bad = res.filter((r) => r.status >= 300 && !plain(r));
              check(bad.length === 0, `${label}: a losing request got no plain words: ${bad.map(brief).join(' | ').slice(0, 300)}`);
            }
            journey('D referral: accept and decline at once never pay the patient twice');
            // what a plain decline pays (the doctor's side pulled out: a full refund, plus the platform's bonus)
            const base = await mk();
            const bd = await call('POST', `/referrals/platform/${base.refId}/decline`, base.who.token, { destination: 'wallet' });
            const declinePays = wallet(base.who);
            check(bd.status < 300 && declinePays >= 500, `a plain decline: ${brief(bd)} wallet ${declinePays}`);
            note(`N1: a plain decline credits the wallet ${declinePays} for a payment of 500`);
            const cleanEnd = (z, label, ra, rdcl) => {
              const st = rows(`SELECT transfer_status FROM ${S}.referrals WHERE id = '${z.refId}'`)[0]?.transfer_status;
              const first = rows(`SELECT status FROM ${S}.payments WHERE booking_id = '${z.first}' ORDER BY created_at DESC LIMIT 1`)[0]?.status;
              const accepted = wallet(z.who) === 500 && first === 'transferred' && ['accepted', 'rechosen'].includes(st) && live(z).length === 1 && openHolds(z) === 1;
              const declined = wallet(z.who) === declinePays && first === 'refunded' && st === 'refunded' && live(z).length === 0 && openHolds(z) === 0;
              check(!(ra.status < 300 && rdcl.status < 300), `${label}: BOTH the accept and the decline told the patient they succeeded; referral=${st}, first payment=${first}, wallet=${wallet(z.who)}, live new bookings=${live(z).length}`);
              check(accepted || declined, `${label}: the end state is neither a clean accept nor a clean decline: ${money(z)}`);
              check((ra.status < 300) === accepted, `${label}: the accept answer does not match what happened (HTTP ${ra.status}, accepted=${accepted})`);
            };
            for (const trial of [1, 2, 3, 4, 5]) {
              const z = await mk();
              const delay = [0, 0, 20, 60, 150][trial - 1];
              const [ra, rdcl] = await Promise.all([accept(z, freeSlot()), (async () => { await sleep(delay); return call('POST', `/referrals/platform/${z.refId}/decline`, z.who.token, { destination: 'wallet' }); })()]);
              cleanEnd(z, `trial ${trial} (decline ${delay} ms later) accept ${ra.status}, decline ${rdcl.status}`, ra, rdcl);
            }
            journey('D referral: accept and decline both waiting on the same referral row never both succeed');
            for (const firstSent of ['accept', 'decline']) {
              const z = await mk();
              const holder = spawn(pg('psql'), ['-h', '127.0.0.1', '-p', String(PG_PORT), '-U', 'postgres', '-d', 'verifydb', '-v', 'ON_ERROR_STOP=1', '-q', '-X', '-c', `SET search_path TO ${SCHEMA}, public; BEGIN; SELECT 1 FROM referrals WHERE id = '${z.refId}' FOR UPDATE; SELECT pg_sleep(14); COMMIT;`], { windowsHide: true, stdio: 'ignore' });
              const held = new Promise((resolve) => holder.on('close', resolve));
              await sleep(4000);
              const sendA = () => accept(z, freeSlot()); const sendD = () => call('POST', `/referrals/platform/${z.refId}/decline`, z.who.token, { destination: 'wallet' });
              const p1 = firstSent === 'accept' ? sendA() : sendD(); await sleep(2500); const p2 = firstSent === 'accept' ? sendD() : sendA();
              await sleep(1500);
              check(rows(`SELECT status FROM ${S}.payments WHERE booking_id = '${z.first}' ORDER BY created_at DESC LIMIT 1`)[0]?.status === 'completed', 'money moved while the referral could not be claimed');
              const [r1, r2] = await Promise.all([p1, p2]); await held;
              const ra = firstSent === 'accept' ? r1 : r2; const rdcl = firstSent === 'accept' ? r2 : r1;
              cleanEnd(z, `${firstSent} sent first, both waiting: accept ${ra.status}, decline ${rdcl.status}`, ra, rdcl);
            }
            // ═════════ ROUND 6 (P2) ═════════
            const payStatus = (z) => rows(`SELECT status FROM ${S}.payments WHERE booking_id = '${z.first}' ORDER BY created_at DESC LIMIT 1`)[0]?.status;
            const refState = (z) => rows(`SELECT transfer_status, status FROM ${S}.referrals WHERE id = '${z.refId}'`)[0];
            const declineCall = (z) => call('POST', `/referrals/platform/${z.refId}/decline`, z.who.token, { destination: 'wallet' });
            const baseCredits = credits(base.who).n;
            const noRaw = (r) => !/syntax|relation|column|constraint|violates|jt_boom|at .+\(|\[object/i.test(msgOf(r));

            journey('R6 referral: a double decline pays exactly once (together and one after the other)');
            for (const parallel of [2, 2, 5]) {
              const z = await mk();
              const res = await Promise.all(Array.from({ length: parallel }, () => declineCall(z)));
              const wins = res.filter((r) => r.status < 300).length;
              check(wins === 1 && wallet(z.who) === declinePays && credits(z.who).n === baseCredits && payStatus(z) === 'refunded' && refState(z).transfer_status === 'refunded' && live(z).length === 0, `${parallel} declines at once: ${res.map((r) => r.status).join(',')} wallet ${wallet(z.who)} credit rows ${credits(z.who).n} ${money(z)}`);
              check(res.filter((r) => r.status >= 300).every((r) => r.status < 500 && plain(r)), `losing declines lack plain words: ${res.filter((r) => r.status >= 300).map(brief).join(' | ').slice(0, 300)}`);
              const before = money(z);
              const again = await declineCall(z);
              const acc = await accept(z, freeSlot());
              check(again.status >= 400 && again.status < 500 && plain(again) && acc.status >= 400 && acc.status < 500 && plain(acc) && money(z) === before, `after a decline, decline again ${brief(again)} / accept ${brief(acc)} changed something`);
            }

            journey('R6 referral: the other side is refused while the first answer is still paying (payment row held)');
            const holdRow = (sqlText) => { const h = spawn(pg('psql'), ['-h', '127.0.0.1', '-p', String(PG_PORT), '-U', 'postgres', '-d', 'verifydb', '-v', 'ON_ERROR_STOP=1', '-q', '-X', '-c', `SET search_path TO ${SCHEMA}, public; BEGIN; ${sqlText}; SELECT pg_sleep(22); COMMIT;`], { windowsHide: true, stdio: 'ignore' }); return new Promise((resolve) => h.on('close', resolve)); };
            for (const first of ['accept', 'decline']) {
              const z = await mk();
              const held = holdRow(`SELECT 1 FROM payments WHERE booking_id = '${z.first}' FOR UPDATE`);
              await sleep(4000);
              const p1 = first === 'accept' ? accept(z, freeSlot()) : declineCall(z);
              let claimed = false;
              for (let i = 0; i < 20 && !claimed; i++) { await sleep(500); claimed = refState(z).transfer_status !== 'offered'; }
              if (check(claimed, `${first} first: it never claimed the offer while its payment was held`)) {
                const second = [await (first === 'accept' ? declineCall(z) : accept(z, freeSlot())), await (first === 'accept' ? accept(z, freeSlot()) : declineCall(z))];
                check(second.every((r) => r.status >= 400 && r.status < 500 && plain(r)), `${first} first: a second answer while it was paying got ${second.map(brief).join(' | ').slice(0, 300)}`);
              }
              const r1 = await p1; await held;
              if (first === 'accept') cleanEnd(z, `accept held, then decline and a second accept: accept ${r1.status}`, r1, { status: 400 });
              else cleanEnd(z, `decline held, then accept and a second decline: decline ${r1.status}`, { status: 400 }, r1);
              check(r1.status < 300, `${first} held then released: ${brief(r1)}`);
            }

            journey('R6 referral: a failed accept or decline moves no money and leaves the referral actionable');
            {
              // a failure in the middle of the money step (a database trigger that refuses this patient's wallet entry)
              for (const verb of ['accept', 'decline']) {
                const z = await mk();
                sql(`CREATE OR REPLACE FUNCTION jt_boom() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF EXISTS (SELECT 1 FROM ${S}.wallets w WHERE w.id = NEW.wallet_id AND w.user_id = '${z.who.id}') THEN RAISE EXCEPTION 'jt_boom'; END IF; RETURN NEW; END $f$; DROP TRIGGER IF EXISTS jt_boom ON wallet_transactions; CREATE TRIGGER jt_boom BEFORE INSERT ON wallet_transactions FOR EACH ROW EXECUTE FUNCTION jt_boom()`);
                let r;
                try { r = verb === 'accept' ? await accept(z, freeSlot()) : await declineCall(z); } finally { sql(`DROP TRIGGER IF EXISTS jt_boom ON wallet_transactions`); }
                check(r.status >= 400 && noRaw(r) && msgOf(r).length >= 12, `failing ${verb}: answer ${brief(r)}`);
                check(refState(z).transfer_status === 'offered' && refState(z).status === 'pending' && payStatus(z) === 'completed' && wallet(z.who) === 0 && live(z).length === 0 && openHolds(z) === 0, `failing ${verb} left: ${money(z)}`);
                const retry = verb === 'accept' ? await accept(z, freeSlot()) : await declineCall(z);
                check(retry.status < 300, `retrying the ${verb} after the failure: ${brief(retry)}`);
                if (verb === 'accept') cleanEnd(z, 'retried accept', retry, { status: 400 }); else cleanEnd(z, 'retried decline', { status: 400 }, retry);
              }
              // a decline that would refund nothing is refused
              const z = await mk();
              sql(`UPDATE payments SET status = 'processing' WHERE booking_id = '${z.first}'`);
              const before = money(z);
              const r = await declineCall(z);
              check(r.status >= 400 && r.status < 500 && plain(r) && money(z) === before && refState(z).transfer_status === 'offered', `a decline with nothing to refund: ${brief(r)} ${money(z)}`);
              const ra = await accept(z, freeSlot());
              check(ra.status >= 400 && ra.status < 500 && plain(ra) && money(z) === before, `an accept with no transferable payment: ${brief(ra)}`);
              sql(`UPDATE payments SET status = 'completed' WHERE booking_id = '${z.first}'`);
              const r2 = await declineCall(z);
              check(r2.status < 300 && wallet(z.who) === declinePays, `decline after the payment is complete again: ${brief(r2)} wallet ${wallet(z.who)}`);
            }

            journey('R6 referral expiry job: refunds once, never an answered referral, and releases it on failure');
            {
              const jobFile = path.join(DATA_DIR, 'jt_expiry.js');
              fs.writeFileSync(jobFile, [
                `const path = require('path'); const d = process.argv[2];`,
                `(async () => { const db = require(path.join(d, 'utils', 'database')).default; await db.connect();`,
                `const svc = require(path.join(d, 'services', 'payment', 'ReferralService')).default;`,
                `const n = await svc.expireStaleReferrals(); await new Promise((r) => setTimeout(r, 2500)); console.log('JTCOUNT=' + n); process.exit(0); })().catch((e) => { console.log('JTERR ' + e.message); process.exit(1); });`,
              ].join('\n'));
              const runJob = () => new Promise((resolve) => {
                const p = spawn(process.execPath, [jobFile, path.join(BACKEND, 'dist')], { cwd: BACKEND, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...globalThis.__serverEnv, SEED_ON_STARTUP: 'false' } });
                let out = ''; p.stdout.on('data', (d) => { out += d.toString(); }); p.stderr.on('data', (d) => { out += d.toString(); });
                const t = setTimeout(() => { out += '\nJTERR the job was stopped after 6 minutes'; killTree(p); }, 360000);
                p.on('close', () => { clearTimeout(t); const m = out.match(/JTCOUNT=(\d+)/); resolve({ n: m ? Number(m[1]) : null, out }); });
              });
              const lapse = (z) => sql(`UPDATE referrals SET action_deadline = NOW() - INTERVAL '1 hour' WHERE id = '${z.refId}'`);
              const told = (z) => rows(`SELECT COUNT(*)::int AS n FROM ${S}.notifications WHERE user_id = '${z.who.id}' AND title ILIKE 'Referral Expired%'`)[0].n;
              // earlier journeys leave no lapsed offers behind; clear any that would be picked up by this job
              sql(`UPDATE referrals SET action_deadline = NOW() + INTERVAL '2 days' WHERE transfer_status = 'offered' AND action_deadline < NOW()`);

              const z = await mk(); const fresh = await mk(); const done = await mk();
              await declineCall(done); const doneBefore = money(done);
              lapse(z); lapse(done);
              const before = money(z);
              const late = await accept(z, freeSlot()); const lateD = await declineCall(z);
              check(late.status >= 400 && late.status < 500 && plain(late) && lateD.status >= 400 && lateD.status < 500 && plain(lateD) && money(z) === before, `answering after the window closed: ${brief(late)} / ${brief(lateD)}`);
              const freshBefore = money(fresh);
              const [j1, j2] = await Promise.all([runJob(), runJob()]);
              check(j1.n !== null && j2.n !== null && j1.n + j2.n === 1, `two expiry jobs at once handled ${j1.n} + ${j2.n} referrals (expected 1 in total): ${(j1.out + j2.out).split('\n').filter((l) => /JTERR|error/i.test(l)).slice(0, 3).join(' | ').slice(0, 300)}`);
              check(wallet(z.who) === declinePays && credits(z.who).n === baseCredits && payStatus(z) === 'refunded' && refState(z).transfer_status === 'expired' && refState(z).status === 'cancelled' && told(z) === 1, `after expiry: ${money(z)} told ${told(z)}`);
              check(money(fresh) === freshBefore && money(done) === doneBefore, 'the job touched a referral that was not lapsed or was already answered');
              const after = money(z);
              const j3 = await runJob(); const again = await accept(z, freeSlot()); const againD = await declineCall(z);
              check(j3.n === 0 && money(z) === after && again.status >= 400 && againD.status >= 400, `running again / answering an expired referral changed something (${j3.n})`);

              // accept claimed just before the window closes, job runs while it is still paying
              const w = await mk();
              const held = holdRow(`SELECT 1 FROM payments WHERE booking_id = '${w.first}' FOR UPDATE`);
              await sleep(4000);
              sql(`UPDATE referrals SET action_deadline = NOW() + INTERVAL '7 seconds' WHERE id = '${w.refId}'`);
              const pa = accept(w, freeSlot());
              await sleep(9000);
              const jw = await runJob();
              const ra = await pa; await held;
              check(jw.n === 0, `the job expired a referral that was being accepted (handled ${jw.n})`);
              cleanEnd(w, `accept in flight while the job ran: accept ${ra.status}`, ra, { status: 400 });
              check(told(w) === 0, 'the patient was told the referral expired although they accepted it');

              // the refund fails inside the job: the offer is released and the next run pays
              const f = await mk(); lapse(f);
              sql(`CREATE OR REPLACE FUNCTION jt_boom() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF EXISTS (SELECT 1 FROM ${S}.wallets w WHERE w.id = NEW.wallet_id AND w.user_id = '${f.who.id}') THEN RAISE EXCEPTION 'jt_boom'; END IF; RETURN NEW; END $f$; DROP TRIGGER IF EXISTS jt_boom ON wallet_transactions; CREATE TRIGGER jt_boom BEFORE INSERT ON wallet_transactions FOR EACH ROW EXECUTE FUNCTION jt_boom()`);
              let jf;
              try { jf = await runJob(); } finally { sql(`DROP TRIGGER IF EXISTS jt_boom ON wallet_transactions`); }
              check(jf.n === 0 && refState(f).transfer_status === 'offered' && payStatus(f) === 'completed' && wallet(f.who) === 0 && told(f) === 0, `a failed expiry refund left: ${money(f)} told ${told(f)}`);
              const jf2 = await runJob();
              check(jf2.n === 1 && wallet(f.who) === declinePays && refState(f).transfer_status === 'expired' && told(f) === 1, `next run after the failure: handled ${jf2.n} ${money(f)}`);

              // ROUND 7: a referred appointment cannot be cancelled outside Referrals, and nothing else moves it either
              const c = await mk();
              const st = () => JSON.stringify([money(c), rows(`SELECT status, scheduled_date::text AS d, veterinarian_id, cancelled_at FROM ${S}.bookings WHERE id = '${c.first}'`), count('bookings')]);
              check(rows(`SELECT status FROM ${S}.bookings WHERE id = '${c.first}'`)[0].status === 'referred', 'the first booking is not in status referred');
              const wordingSeen = [];
              for (const [who, u, method, tail, body] of [
                ['the patient cancels', c.who, 'PUT', 'cancel', { reason: 'No longer needed' }], ['the patient cancels to the gateway', c.who, 'PUT', 'cancel', { reason: 'No longer needed', refundDestination: 'gateway' }],
                ['the referring vet cancels', from, 'PUT', 'cancel', { reason: 'I am away' }], ['the referred vet cancels', to, 'PUT', 'cancel', { reason: 'Not mine' }], ['a stranger cancels', stranger, 'PUT', 'cancel', { reason: 'x y z' }],
                ['the patient reschedules', c.who, 'PUT', 'reschedule', freeSlot()], ['the referring vet confirms', from, 'PUT', 'confirm', {}], ['the referring vet marks a no-show', from, 'PUT', 'no-show', {}]]) {
                const before = st();
                const b2 = tail === 'reschedule' ? { scheduledDate: body.scheduledDate, timeSlotStart: body.timeSlotStart, timeSlotEnd: body.timeSlotEnd } : body;
                const r = await call(method, `/bookings/${c.first}/${tail}`, u.token, b2);
                wordingSeen.push(`${who}: ${r.status} "${msgOf(r)}"`);
                check(r.status >= 400 && r.status < 500 && msgOf(r).length >= 12 && st() === before, `${who} on a referred booking: ${brief(r)} ${st() === before ? '' : 'CHANGED ' + st()}`);
                if (who === 'the patient cancels') check(plain(r) && /Open Referrals/.test(msgOf(r)) && !/You referred/.test(msgOf(r)), `the patient is not told where to answer the referral: "${msgOf(r)}"`);
                if (who === 'the referring vet cancels') check(plain(r) && /You referred this appointment/.test(msgOf(r)) && !/take the full refund/.test(msgOf(r)), `the referring vet gets the wrong wording: "${msgOf(r)}"`);
              }
              note(`R7 referred booking refusals: ${wordingSeen.join(' ; ')}`);
              const cd = await call('POST', `/referrals/platform/${c.refId}/decline`, c.who.token, { destination: 'wallet' });
              check(cd.status < 300 && wallet(c.who) === declinePays, `after the refusals the patient can still decline in Referrals: ${brief(cd)} wallet ${wallet(c.who)}`);
              // an ordinary pending booking is still cancellable by the patient
              {
                const who = await signUp('pet_owner');
                const b1 = await works('an ordinary booking', 'POST', '/bookings', who.token, { veterinarianId: from.id, ...freeSlot(), bookingType: 'video_call', reasonForVisit: 'Ordinary cancel' });
                await pay(who, idOf(b1), false);
                await works('the patient cancels an ordinary paid booking (My Bookings button)', 'PUT', `/bookings/${idOf(b1)}/cancel`, who.token, { reason: 'Plans changed' });
              }
              // an admin may still cancel; afterwards the expiry job must not announce money it did not pay
              const d = await mk();
              const ac = await call('PUT', `/bookings/${d.first}/cancel`, admin.token, { reason: 'Support closed it' });
              check(ac.status < 300, `an admin cancels a referred booking: ${brief(ac)}`);
              note(`R7: after an admin cancel: payment ${payStatus(d)}, wallet ${wallet(d.who)}, referral ${JSON.stringify(refState(d))}`);
              const dAccept = await accept(d, freeSlot());
              check(dAccept.status >= 400 && plain(dAccept), `accept after the admin cancel: ${brief(dAccept)}`);
              lapse(d);
              const wBefore = wallet(d.who); const toldBefore = told(d);
              const jc = await runJob();
              check(wallet(d.who) === wBefore && told(d) === toldBefore, `the expiry job after an admin cancel paid ${wallet(d.who) - wBefore} and sent ${told(d) - toldBefore} 'refund issued' notice(s) [job handled ${jc.n}]`);
              note(`R7: after expiry on the admin-cancelled one: referral ${JSON.stringify(refState(d))}, handled ${jc.n}`);
              // the same when the money was never completed at all
              const e = await mk();
              sql(`UPDATE payments SET status = 'processing' WHERE booking_id = '${e.first}'`);
              lapse(e);
              const je = await runJob();
              check(wallet(e.who) === 0 && told(e) === 0, `nothing to refund, yet the patient was told: ${money(e)} [job handled ${je.n}]`);
            }
          } catch (e) { check(false, `referral journey threw: ${String(e.message).slice(0, 300)}`); }
          finally {
            sql(`UPDATE system_settings SET value = 'false' WHERE key = 'payment.enabled'`);
            await sleep(62000);
          }
        }

        journey('Z ORPH-207: the farm sees on its herd list that the pharmacy rejected the prescription');
        {
          const F = await mkFarm('Reject'); const v = await mkVet(); const nid = uuid(); const ph = uuid(); const pm = await signUp('pet_owner', 'pharmacist');
          book(F.owner.id, v.id, 'group_id', F.herd, 'confirmed', 0, F.ent);
          sql(`INSERT INTO hospital_networks (id, name) VALUES ('${nid}', 'Verify Q4 Reject Net')`);
          sql(`INSERT INTO hospital_pharmacies (id, network_id, pharmacy_name, is_primary_pharmacy) VALUES ('${ph}', '${nid}', 'Q4 Pharmacy', true)`);
          sql(`INSERT INTO hospital_network_members (network_id, user_id, network_role) VALUES ('${nid}', '${pm.id}', 'hospital_staff'), ('${nid}', '${v.id}', 'hospital_staff')`);
          const r = idOf(await works('vet sends a herd prescription to the pharmacy', 'POST', '/prescriptions', v.token, rxReq({ groupId: F.herd, networkId: nid })));
          await works('pharmacist rejects it', 'POST', `/prescriptions/${r}/review`, pm.token, { review_status: 'rejected', rejection_reason: 'dose' });
          const l = await works('farmer opens the herd prescriptions', 'GET', `/prescriptions/group/${F.herd}`, F.owner.token);
          check((l.json?.data?.prescriptions || []).some((x) => x.id === r && x.reviewStatus === 'rejected'), `the farmer's herd list does not say rejected: ${brief(l)}`);
        }

        try {
        journey('E socket: the two people join the consultation room; an outsider neither joins nor speaks into it');
        {
          const ioc = require(path.join(ROOT, 'frontend', 'node_modules', 'socket.io-client'));
          const connect = ioc.io || ioc.default || ioc;
          const sp = await signUp('pet_owner'); const sv = await mkVet(); const so = await signUp('pet_owner');
          const c = idOf(await works('consultation for the socket test', 'POST', '/consultations', sp.token, cons(sv.id, {})));
          const socks = [];
          const open = (u) => new Promise((resolve, reject) => {
            const s0 = connect(`http://127.0.0.1:${port}`, { path: '/ws', transports: ['websocket'], reconnection: false, forceNew: true });
            socks.push(s0); s0.seen = [];
            s0.on('chat:message', (m) => s0.seen.push(m.message)); s0.on('auth_error', (m) => s0.seen.push(`auth_error:${m.message}`));
            const timer = setTimeout(() => reject(new Error('socket did not authenticate')), 15000);
            s0.on('connect', () => s0.emit('authenticate', u.token));
            s0.on('authenticated', () => { clearTimeout(timer); resolve(s0); });
            s0.on('connect_error', (e) => { clearTimeout(timer); reject(e); });
          });
          try {
            const a1 = await open(sp); const a2 = await open(sv); const a3 = await open(so);
            a1.emit('join:consultation', c); a2.emit('join:consultation', c); a3.emit('join:consultation', c);
            await sleep(2500);
            check(!a1.seen.some((x) => x.startsWith('auth_error')) && !a2.seen.some((x) => x.startsWith('auth_error')), `a participant was refused: ${JSON.stringify([a1.seen, a2.seen])}`);
            check(a3.seen.some((x) => x.startsWith('auth_error')), 'the outsider was not told they cannot join');
            a1.emit('chat:send', { consultationId: c, message: 'from-patient' });
            await sleep(1500);
            check(a2.seen.includes('from-patient'), `the vet did not receive the patient's message: ${JSON.stringify(a2.seen)}`);
            check(!a3.seen.includes('from-patient'), 'the outsider received the consultation chat');
            a3.emit('chat:send', { consultationId: c, message: 'FROM-OUTSIDER' });
            await sleep(1500);
            check(!a1.seen.includes('FROM-OUTSIDER') && !a2.seen.includes('FROM-OUTSIDER'), 'an outsider who was refused the room can still SEND a chat message into it (socket chat:send checks no membership)');
            check(a3.seen.filter((x) => x.startsWith('auth_error')).length >= 2, 'the outsider was not told their message was refused');
            const a4 = await open(sp); a4.emit('chat:send', { consultationId: c, message: 'BEFORE-JOIN' }); await sleep(1500);
            check(!a2.seen.includes('BEFORE-JOIN') && a4.seen.some((x) => x.startsWith('auth_error')), 'a connection that never joined the room could send into it');
            a2.emit('chat:send', { consultationId: c, message: 'from-vet' }); await sleep(1500);
            check(a1.seen.includes('from-vet'), 'the patient did not receive the vet\'s message');
            a1.emit('leave:consultation', c); await sleep(800); a1.emit('chat:send', { consultationId: c, message: 'AFTER-LEAVE' }); await sleep(1500);
            check(!a2.seen.includes('AFTER-LEAVE'), 'a message sent after leaving the room was delivered');
            const adm = await open(admin); adm.emit('join:consultation', c); await sleep(2000); adm.emit('chat:send', { consultationId: c, message: 'from-admin' }); await sleep(1500);
            check(a2.seen.includes('from-admin'), 'an admin who joined could not send');
            a3.emit('chat:send'); a3.emit('chat:send', null); await sleep(1500);
            const hp = await call('GET', '/health', admin.token); check(hp.status === 200, `the server stopped answering after an empty chat:send: ${hp.status}`);
          } finally { for (const s0 of socks) s0.close(); }
        }
        } catch (e) { check(false, `socket journey threw: ${String(e.message).slice(0, 200)}`); }

        // ═════════ ROUND 5 ═════════
        journey('N5 every seeded demo account signs in with its documented password');
        {
          const src = fs.readFileSync(path.join(BACKEND, 'src', 'utils', 'seed-demo-data.ts'), 'utf8');
          const listed = [...src.matchAll(/email:\s*'([^']+)',\s*password:\s*'([^']+)'/g)].map((m) => [m[1], m[2]]);
          check(listed.length >= 12, `could not read the seeded account list (${listed.length})`);
          const failed = [];
          for (const [email, password] of listed) { const r = await http('POST', `${apiBase}/auth/login`, { email, password }); if (!r.json?.data?.token) failed.push(`${email} HTTP ${r.status}`); }
          check(failed.length === 0, `seeded accounts that cannot sign in: ${failed.join('; ')}`);
          note(`N5: ${listed.length} listed seed accounts tried`);
        }

        try {
        journey('N3 enrolment end to end through the API, with plain refusals that are never a 500');
        {
          const boss = await signUp('pet_owner', 'corporate_admin'); const sv1 = await mkVet(); const sv2 = await mkVet(); const officer = await signUp('pet_owner');
          const nid = uuid(); const h1 = uuid(); const h2 = uuid(); const foreignHosp = uuid();
          sql(`INSERT INTO hospital_networks (id, name) VALUES ('${nid}', 'Verify Q5 Network')`);
          for (const [h, n] of [[h1, 'One'], [h2, 'Two']]) { sql(`INSERT INTO vet_hospitals (id, name, owner_id, branch_network_id) VALUES ('${h}', 'Q5 Branch ${n}', '${boss.id}', '${nid}')`); sql(`INSERT INTO hospital_network_hospitals (network_id, hospital_id) VALUES ('${nid}', '${h}')`); }
          sql(`INSERT INTO vet_hospitals (id, name, owner_id) VALUES ('${foreignHosp}', 'Q5 Foreign Branch', '${stranger.id}')`);
          sql(`INSERT INTO hospital_network_members (network_id, user_id, network_role, hospital_id) VALUES ('${nid}', '${boss.id}', 'corporate_admin', '${h1}'), ('${nid}', '${sv1.id}', 'hospital_staff', '${h1}'), ('${nid}', '${sv2.id}', 'hospital_staff', '${h2}'), ('${nid}', '${officer.id}', 'compliance_officer', NULL)`);
          const O = await signUp('pet_owner');
          sql(`UPDATE users SET first_name = 'Zelda', last_name = 'Qfiveowner' WHERE id = '${O.id}'`);
          const mkDog = async (name) => idOf(await works(`owner registers ${name}`, 'POST', '/animals', O.token, { name, species: 'Dog', gender: 'female' }));
          const d1 = await mkDog('Qfive Rex'); const d2 = await mkDog('Qfive Bella'); const d3 = await mkDog('Qfive Cold'); const d4 = await mkDog('Qfive NoBranch');
          for (const d of [d1, d2, d4]) sql(`INSERT INTO inpatient_admissions (hospital_id, animal_id, owner_id, admitted_by) VALUES ('${h1}', '${d}', '${O.id}', '${boss.id}')`);
          const cc = () => JSON.stringify(rows(`SELECT COUNT(*)::int AS n FROM ${S}.animal_care_contexts WHERE network_id = '${nid}'`));
          const url = `/hospital-networks/${nid}/enroll-animal`;
          for (const [label, who, body, statuses] of [['a hospital that is not in the network', boss, { animalId: d1, hospitalId: foreignHosp }, [400, 403]], ['an animal that does not exist', boss, { animalId: uuid(), hospitalId: h1 }, [400, 403]], ['an animal with no visit to the network', boss, { animalId: d3, hospitalId: h1 }, [403, 400]], ['someone outside the network', stranger, { animalId: d1, hospitalId: h1 }, [403, 404]]]) {
            const before = cc(); const r = await call('POST', url, who.token, body);
            check(statuses.includes(r.status) && msgOf(r).length >= 12 && !/syntax|does not exist|column|relation|Something went wrong on our side/i.test(msgOf(r)) && cc() === before, `enrol ${label}: expected a plain ${statuses.join('/')} and nothing saved, got ${brief(r)}`);
          }
          const search = (who, q) => call('GET', `/hospital-networks/${nid}/search-patients?q=${encodeURIComponent(q)}`, who.token);
          const all = (who) => call('GET', `/hospital-networks/${nid}/all-enrollments`, who.token);
          const req1 = await works('the network asks to enrol (screen payload)', 'POST', url, boss.token, { animalId: d1, hospitalId: h1 });
          const row = () => rows(`SELECT id, enrollment_status, visibility, hospital_id FROM ${S}.animal_care_contexts WHERE network_id = '${nid}' AND animal_id = '${d1}'`)[0];
          check(row()?.enrollment_status === 'pending_consent' && row()?.visibility === 'private', `pending row: ${JSON.stringify(row())} ${brief(req1)}`);
          check(rows(`SELECT COUNT(*)::int AS n FROM ${S}.notifications WHERE user_id = '${O.id}' AND message ILIKE '%Qfive Rex%'`)[0].n >= 1, 'the owner was not told about the enrolment request');
          const l1 = await works('pending list', 'GET', `/hospital-networks/${nid}/all-enrollments`, boss.token);
          check((l1.json || []).some((e) => e.animalId === d1 && e.enrollmentStatus === 'pending_consent' && e.ownerName === 'Zelda Qfiveowner'), `pending list lacks the request or the owner's name: ${brief(l1)}`);
          const s0 = await search(boss, 'Qfive'); check(s0.status === 200 && !(s0.json || []).some((e) => e.animalId === d1), `a pending patient appears in search: ${brief(s0)}`);
          await nothing('while pending, a network vet', sv1, d1, null);
          const enrolWithout = await works('enrol without choosing a branch', 'POST', url, boss.token, { animalId: d4 }); void enrolWithout;
          const mine = await works('the owner sees their requests', 'GET', '/my-network-enrollments', O.token);
          check(JSON.stringify(mine.json).includes(row().id), 'owner\'s request list lacks it');
          { const st = () => JSON.stringify(row()); const b4 = st(); const r = await call('POST', `/hospital-networks/enrollments/${row().id}/accept`, boss.token, {}); check(r.status >= 400 && r.status < 500 && msgOf(r).length >= 12 && st() === b4, `a non-owner accepting: ${brief(r)}`); }
          const ctxId = row().id;
          await works('owner accepts', 'POST', `/hospital-networks/enrollments/${ctxId}/accept`, O.token, { consentScope: 'basic_history' });
          check(row().enrollment_status === 'active', 'not active after accept');
          for (const verb of ['accept', 'decline']) { const b4 = JSON.stringify(row()); const r = await call('POST', `/hospital-networks/enrollments/${ctxId}/${verb}`, O.token, {}); check(r.status >= 400 && r.status < 500 && plain(r) && JSON.stringify(row()) === b4, `${verb} on an answered request: expected a plain 4xx, got ${brief(r)}`); }
          { const r = await call('GET', `/certificates/animal/${d1}`, sv1.token); check(r.status === 200, `after accepting the network vet reads: ${brief(r)}`); }
          await works('second request', 'POST', url, boss.token, { animalId: d2, hospitalId: h1 });
          const c2 = rows(`SELECT id FROM ${S}.animal_care_contexts WHERE network_id = '${nid}' AND animal_id = '${d2}'`)[0]?.id;
          await works('owner declines', 'POST', `/hospital-networks/enrollments/${c2}/decline`, O.token, {});
          { const r = await call('POST', `/hospital-networks/enrollments/${c2}/decline`, O.token, {}); check(r.status >= 400 && r.status < 500 && plain(r), `declining twice: ${brief(r)}`); }
          await nothing('after declining', sv1, d2, null);

          journey('N3 network patient list, search, analytics, compliance report and walk-in all run on the real schema');
          for (const [label, q] of [['animal name', 'Qfive Rex'], ['owner first name', 'Zelda'], ['owner full name', 'Zelda Qfiveowner'], ['network patient id', rows(`SELECT corporate_patient_id AS p FROM ${S}.animal_care_contexts WHERE id = '${ctxId}'`)[0].p]]) {
            const r = await search(boss, q);
            check(r.status === 200 && (r.json || []).some((e) => e.animalId === d1 && e.ownerName === 'Zelda Qfiveowner'), `search by ${label}: ${brief(r)}`);
          }
          const own1 = await search(sv1, 'Qfive'); check(own1.status === 200 && (own1.json || []).some((e) => e.animalId === d1), `staff of the same branch: ${brief(own1)}`);
          const other2 = await search(sv2, 'Qfive'); check(other2.status === 200 && !(other2.json || []).some((e) => e.animalId === d1), `staff of ANOTHER branch sees this branch's patient: ${brief(other2)}`);
          const pl = await all(boss); check(pl.status === 200 && (pl.json || []).some((e) => e.animalId === d1 && e.enrollmentStatus === 'active'), `patient list: ${brief(pl)}`);
          for (const [label, who, u] of [['analytics', boss, `/hospital-networks/${nid}/analytics`], ['dashboard', boss, `/hospital-networks/${nid}/dashboard`], ['audit log', boss, `/hospital-networks/${nid}/audit-logs`], ['security audit', boss, `/hospital-networks/${nid}/security-audit`],
            ['compliance report', boss, `/hospital-networks/${nid}/compliance-report?from=${inDays(-30)}&to=${inDays(1)}`], ['compliance report (officer)', officer, `/hospital-networks/${nid}/compliance-report?from=${inDays(-30)}&to=${inDays(1)}`]]) {
            const r = await call('GET', u, who.token);
            check(r.status === 200, `${label}: ${brief(r)}`);
          }
          sql(`INSERT INTO network_security_audit (network_id, actor_id, action, target_type) VALUES ('${nid}', '${boss.id}', 'q5_probe', 'member'), ('${nid}', '${boss.id}', 'q5_probe', 'consent')`);
          const rep = await call('GET', `/hospital-networks/${nid}/compliance-report?from=${inDays(-30)}&to=${inDays(1)}`, boss.token);
          check(rep.status === 200 && (rep.json?.data?.auditLog || []).length >= 2 && (rep.json.data.auditLog[0].actorName || '').length > 3 && rep.json.data.summary?.patientEnrollments >= 1 && (rep.json.data.memberHistory || []).length >= 1 && (rep.json.data.consentHistory || []).length >= 1, `compliance report content: ${brief(rep)}`);
          const walk = (extra) => call('POST', `/hospital-networks/${nid}/register-walkin`, boss.token, { hospitalId: h1, patientName: 'Walk Verify', animalName: 'Qfive Walk', animalSpecies: 'Dog', ...extra });
          for (const consent of [true, false]) { const w = await walk({ patientEmail: `q5.walk.${consent}.${Date.now()}@example.com`, patientPhone: `9${String(seq++).padStart(9, '0')}`, animalName: `Qfive Walk ${consent ? 'Yes' : 'No'}`, consentCollected: consent }); check(w.status === 200, `walk-in registration (consentCollected ${consent}): ${brief(w)}`); }
          const noMail = await walk({ patientPhone: `9${String(seq++).padStart(9, '0')}`, animalName: 'Qfive Walk NoMail', consentCollected: true });
          check(noMail.status === 200, `walk-in with no email: ${brief(noMail)}`);

          journey('N3 only members of THIS network can search its patients (owner names and phone numbers)');
          const otherNet = uuid(); const otherVet = await mkVet(); const otherBoss = await signUp('pet_owner', 'corporate_admin'); const gone = await mkVet(); const freshCorp = await signUp('pet_owner', 'corporate_admin');
          sql(`INSERT INTO hospital_networks (id, name) VALUES ('${otherNet}', 'Verify Q5 Other Network')`);
          sql(`INSERT INTO hospital_network_members (network_id, user_id, network_role) VALUES ('${otherNet}', '${otherVet.id}', 'hospital_staff'), ('${otherNet}', '${otherBoss.id}', 'corporate_admin')`);
          sql(`INSERT INTO hospital_network_members (network_id, user_id, network_role, hospital_id, is_active) VALUES ('${nid}', '${gone.id}', 'hospital_staff', '${h1}', false)`);
          const realCorp = await (async () => { const email = `verify.q5.corp.${Date.now()}@example.com`; await http('POST', `${apiBase}/auth/register`, { firstName: 'Self', lastName: 'Corp', email, phone: `9${String(seq++).padStart(9, '0')}`, password: 'Password1', confirmPassword: 'Password1', role: 'corporate_admin', acceptTerms: true }); const l = await http('POST', `${apiBase}/auth/login`, { email, password: 'Password1' }); return l.json?.data?.token ? { token: l.json.data.token, self: true } : null; })();
          note(`N3: a person who self-registers as corporate_admin can sign in straight away: ${!!realCorp}`);
          for (const [who, u] of [['an unrelated vet', lonelyVet], ['a vet of another network', otherVet], ['the admin of another network', otherBoss], ['a corporate_admin with no network', realCorp || freshCorp], ['a former staff member', gone], ['a pet owner', stranger]]) {
            const r = await search(u, 'Qfive');
            const txt = JSON.stringify(r.json || {});
            check(!/Zelda|Qfiveowner|ownerPhone|Qfive Rex/.test(txt), `${who} searched this network's patients: HTTP ${r.status}, ${(Array.isArray(r.json) ? r.json.length : 0)} result(s) with owner name and phone: ${txt.slice(0, 260)}  [GET /hospital-networks/:id/search-patients?q=]`);
          }
          for (const u2 of [`/hospital-networks/${nid}/all-enrollments`, `/hospital-networks/${nid}/analytics`, `/hospital-networks/${nid}/dashboard`, `/hospital-networks/${nid}/audit-logs`, `/hospital-networks/${nid}/security-audit`, `/hospital-networks/${nid}/compliance-report?from=${inDays(-30)}&to=${inDays(1)}`]) {
            for (const [who, u] of [['an unrelated vet', lonelyVet], ['the admin of another network', otherBoss]]) {
              const r = await call('GET', u2, u.token);
              check(r.status >= 400 && r.status < 500 && !/Zelda|Qfiveowner|q5_probe/.test(JSON.stringify(r.json || {})), `${who} GET ${u2.replace(nid, ':id')} -> ${brief(r)}`);
            }
          }
        }

        } catch (e) { check(false, `N3 journey threw: ${String(e.stack || e.message).slice(0, 500)}`); }
        // ═════════ ROUND 6 (P1) ═════════
        try {
        let R7_FOUNDER = null;
        journey('P1 fixtures: a network created through the API by its corporate admin, with branches, members and patients');
        {
          const SEC = 'Q6SECRET';
          const apiBoss = await signUp('pet_owner', 'corporate_admin');
          const created = await works('a corporate admin creates a network', 'POST', '/hospital-networks', apiBoss.token, { name: `${SEC} Net ${Date.now()}`, networkType: 'private', headquartersCity: 'Kochi', contactEmail: 'q6secret.net@example.com' });
          const nid = idOf(created);
          check(rows(`SELECT network_role FROM ${S}.hospital_network_members WHERE network_id = '${nid}' AND user_id = '${apiBoss.id}' AND is_active`)[0]?.network_role === 'corporate_admin', 'the creator is not the corporate admin of the new network');
          await works('the platform admin approves it', 'POST', `/hospital-networks/${nid}/approval-events`, admin.token, { eventType: 'approved', notes: `${SEC}-approval-note` });
          const branch = async (who, net, name) => dataOf(await works(`branch ${name}`, 'POST', `/hospital-networks/${net}/branch-hospitals`, who.token, { name: `${SEC} Branch ${name}`, city: 'Kochi' }))?.id;
          const h1 = await branch(apiBoss, nid, 'North'); const h2 = await branch(apiBoss, nid, 'South'); const h3 = await branch(apiBoss, nid, 'East'); const h4 = await branch(apiBoss, nid, 'West');
          const vetM = await mkVet(); const dirVet = vetM; const staffVet = await mkVet(); const staff2 = await mkVet(); const officer = await mkVet(); const auditorV = await mkVet();
          const staffHS = await signUp('pet_owner', 'hospital_staff'); const dirCorp = await signUp('pet_owner', 'corporate_admin'); const officerOwner = await signUp('pet_owner');
          const addM = (who, role, hospitalId) => works(`add ${role}`, 'POST', `/hospital-networks/${nid}/members`, apiBoss.token, { userId: who.id, networkRole: role, hospitalId: hospitalId || null });
          await addM(dirVet, 'hospital_director', h1); await addM(dirCorp, 'hospital_director', h1); await addM(staffVet, 'hospital_staff', h1); await addM(staff2, 'hospital_staff', h2);
          await addM(officer, 'compliance_officer'); await addM(auditorV, 'auditor'); await addM(staffHS, 'hospital_staff', h1); await addM(officerOwner, 'compliance_officer');
          const O = await signUp('pet_owner'); sql(`UPDATE users SET first_name = '${SEC}', last_name = 'Owner' WHERE id = '${O.id}'`);
          const enrol = async (name, hosp) => {
            const d = idOf(await works(`owner registers ${name}`, 'POST', '/animals', O.token, { name, species: 'Dog', gender: 'female' }));
            sql(`INSERT INTO inpatient_admissions (hospital_id, animal_id, owner_id, admitted_by) VALUES ('${hosp}', '${d}', '${O.id}', '${apiBoss.id}')`);
            await works('enrolment request', 'POST', `/hospital-networks/${nid}/enroll-animal`, apiBoss.token, { animalId: d, hospitalId: hosp });
            const ctx = rows(`SELECT id FROM ${S}.animal_care_contexts WHERE network_id = '${nid}' AND animal_id = '${d}'`)[0]?.id;
            await works('owner accepts', 'POST', `/hospital-networks/enrollments/${ctx}/accept`, O.token, { consentScope: 'basic_history' });
            return d;
          };
          const dN = await enrol(`${SEC} Northdog`, h1); const dS = await enrol(`${SEC} Southdog`, h2);

          // the other network and the outsiders
          const otherBoss = await signUp('pet_owner', 'corporate_admin');
          const otherNet = idOf(await works('another corporate admin creates another network', 'POST', '/hospital-networks', otherBoss.token, { name: `Other Q6 Net ${Date.now()}` }));
          const oh = await branch(otherBoss, otherNet, 'Elsewhere');
          const otherVet = await mkVet(); await works('other network adds its vet', 'POST', `/hospital-networks/${otherNet}/members`, otherBoss.token, { userId: otherVet.id, networkRole: 'hospital_staff', hospitalId: oh });
          const noNet = await signUp('pet_owner', 'corporate_admin');
          const formerBoss = await signUp('pet_owner', 'corporate_admin'); const expiredBoss = await signUp('pet_owner', 'corporate_admin'); const goneVet = await mkVet(); const expiredVet = await mkVet();
          sql(`INSERT INTO hospital_network_members (network_id, user_id, network_role, hospital_id, is_active) VALUES ('${nid}', '${formerBoss.id}', 'corporate_admin', '${h1}', false), ('${nid}', '${goneVet.id}', 'hospital_staff', '${h1}', false)`);
          sql(`INSERT INTO hospital_network_members (network_id, user_id, network_role, hospital_id, valid_until) VALUES ('${nid}', '${expiredBoss.id}', 'corporate_admin', '${h1}', NOW() - INTERVAL '1 day'), ('${nid}', '${expiredVet.id}', 'hospital_staff', '${h1}', NOW() - INTERVAL '1 day')`);
          const outsiders = [['an unrelated vet', lonelyVet], ['another network\'s vet', otherVet], ['another network\'s admin', otherBoss], ['a corporate_admin with no network', noNet], ['a deactivated network admin', formerBoss], ['an expired network admin', expiredBoss], ['deactivated staff', goneVet], ['expired staff', expiredVet], ['a pet owner', stranger], ['nobody signed in', { token: null }]];

          const hashOf = (tables) => JSON.stringify(rows(tables.map((t) => `SELECT '${t}' AS tbl, COUNT(*)::int AS n, md5(COALESCE(string_agg(x::text, ',' ORDER BY x::text), '')) AS h FROM ${S}.${t} x`).join(' UNION ALL ')).sort((p, q) => p.tbl.localeCompare(q.tbl)));
          const P1T = ['hospital_networks', 'vet_hospitals', 'hospital_network_hospitals', 'network_approval_events', 'hospital_network_members'];
          const five = [
            ['GET search-patients', 'GET', `/hospital-networks/${nid}/search-patients?q=${SEC}`, null],
            ['GET approval-history', 'GET', `/hospital-networks/${nid}/approval-history`, null],
            ['PUT branding', 'PUT', `/hospital-networks/${nid}/branding`, { contactEmail: 'attacker@example.com', contactPhone: '9000000001', websiteUrl: 'https://attacker.example.com', specializations: ['hijacked'], emergencyServices: true }],
            ['PUT branch-hospital', 'PUT', `/hospital-networks/${nid}/branch-hospitals/${h1}`, { name: 'Hijacked Branch', phone: '9000000002' }],
            ['DELETE branch-hospital', 'DELETE', `/hospital-networks/${nid}/branch-hospitals/${h1}`, null],
          ];
          journey('P1 the five routes: every outsider is refused, nothing changes and nothing is returned');
          const wording = new Set();
          for (const [label, method, url, body] of five) {
            for (const [who, u] of outsiders) {
              const before = hashOf(P1T);
              const r = await call(method, url, u.token, body);
              const text = JSON.stringify(r.json || {});
              check(r.status >= 400 && r.status < 500 && !new RegExp(SEC, 'i').test(text) && msgOf(r).length >= 5, `${who} ${label}: ${brief(r)}`);
              check(hashOf(P1T) === before, `${who} ${label} CHANGED data (HTTP ${r.status})`);
              wording.add(`${label} ${r.status} "${msgOf(r)}"`);
            }
          }
          note(`P1 outsider wording: ${[...wording].join(' ; ')}`);
          journey('P1 the five routes: a branch of another network cannot be edited or removed through your own network id');
          for (const [who, u, net, hosp] of [['this network\'s admin on another network\'s branch', apiBoss, nid, oh], ['another network\'s admin on this branch via their own id', otherBoss, otherNet, h1]]) {
            for (const [method, body] of [['PUT', { name: 'Crossed' }], ['DELETE', null]]) {
              const before = hashOf(P1T); const r = await call(method, `/hospital-networks/${net}/branch-hospitals/${hosp}`, u.token, body);
              check(r.status >= 400 && r.status < 500 && hashOf(P1T) === before, `${who} ${method}: ${brief(r)}`);
            }
          }
          journey('P1 a refusal says what happened in plain words (not a bare status word)');
          for (const [label, who, url] of [['network compliance officer (vet account) opening approval history', officer, `/hospital-networks/${nid}/approval-history`], ['network auditor (vet account) opening approval history', auditorV, `/hospital-networks/${nid}/approval-history`]]) {
            const r = await call('GET', url, who.token);
            note(`P1: ${label}: ${brief(r)}`);
            check(r.status === 200 || (r.status < 500 && plain(r)), `${label}: the answer is only "${msgOf(r)}"  [GET /hospital-networks/:id/approval-history]`);
          }

          journey('P1 search: legitimate people find patients; branch roles see only their branch');
          const find = async (who) => { const r = await call('GET', `/hospital-networks/${nid}/search-patients?q=${SEC}`, who.token); const ids = Array.isArray(r.json) ? r.json.map((e) => e.animalId) : []; return { r, n: ids.includes(dN), s: ids.includes(dS) }; };
          for (const [who, u, n, s] of [['platform admin', admin, true, true], ['corporate admin who created the network', apiBoss, true, true], ['hospital director (vet account, North)', dirVet, true, false], ['hospital director (corporate account, North)', dirCorp, true, false], ['hospital staff (vet account, North)', staffVet, true, false], ['hospital staff (staff account, North)', staffHS, true, false], ['hospital staff (vet account, South)', staff2, false, true], ['compliance officer (vet account)', officer, true, true], ['auditor (vet account)', auditorV, true, true]]) {
            const f = await find(u);
            check(f.r.status === 200 && f.n === n && f.s === s, `${who}: HTTP ${f.r.status}, North patient ${f.n} (want ${n}), South patient ${f.s} (want ${s}) ${brief(f.r)}`);
          }
          { const f = await find(officerOwner); note(`P1: a network compliance officer whose account is a pet_owner searching: ${brief(f.r)}`); check(f.r.status === 200 || (f.r.status === 403 && msgOf(f.r).length >= 5), `officer with a pet_owner account: ${brief(f.r)}`); }

          journey('P1 approval history, branding and branch edit/delete work for the legitimate people');
          for (const [who, u] of [['platform admin', admin], ['the creating corporate admin', apiBoss]]) {
            const r = await call('GET', `/hospital-networks/${nid}/approval-history`, u.token);
            check(r.status === 200 && JSON.stringify(r.json).includes(`${SEC}-approval-note`), `${who} approval history: ${brief(r)}`);
          }
          for (const [who, u, tag] of [['the creating corporate admin', apiBoss, 'boss'], ['platform admin', admin, 'admin']]) {
            const body = { contactEmail: `${tag}.q6@example.com`, contactPhone: '9000000003', websiteUrl: `https://${tag}.example.com`, operatingHours: { monday: '09:00-17:00' }, specializations: ['surgery'], emergencyServices: true };
            const r = await call('PUT', `/hospital-networks/${nid}/branding`, u.token, body);
            const row = rows(`SELECT contact_email, website_url, specializations, emergency_services FROM ${S}.hospital_networks WHERE id = '${nid}'`)[0];
            check(r.status === 200 && row.contact_email === body.contactEmail && row.website_url === body.websiteUrl && row.emergency_services === true, `${who} branding (screen payload): ${brief(r)} ${JSON.stringify(row)}`);
            const pub = await call('GET', `/hospital-networks/${nid}/public`, null);
            check(pub.status === 200 && pub.json?.data?.contactEmail === body.contactEmail && !/Owner|approval-note|taxId|dpo|createdBy|idPrefix/i.test(JSON.stringify(pub.json)), `public profile after ${who}'s change: ${brief(pub)}`);
          }
          for (const [who, u, hosp, name] of [['the creating corporate admin', apiBoss, h2, 'South Renamed'], ['platform admin', admin, h2, 'South Again'], ['a hospital director with a corporate account (own branch)', dirCorp, h1, 'North Renamed']]) {
            const r = await call('PUT', `/hospital-networks/${nid}/branch-hospitals/${hosp}`, u.token, { name: `${SEC} Branch ${name}`, city: 'Kochi' });
            check(r.status === 200 && rows(`SELECT name FROM ${S}.vet_hospitals WHERE id = '${hosp}'`)[0].name === `${SEC} Branch ${name}`, `${who} edits the branch: ${brief(r)}`);
          }
          for (const [who, u, hosp] of [['the creating corporate admin', apiBoss, h3], ['platform admin', admin, h4]]) {
            const r = await call('DELETE', `/hospital-networks/${nid}/branch-hospitals/${hosp}`, u.token);
            check(r.status === 200 && rows(`SELECT is_active FROM ${S}.vet_hospitals WHERE id = '${hosp}'`)[0].is_active === false, `${who} removes a branch: ${brief(r)}`);
          }
          const toggle = (networkRole, action, isEnabled) => works(`admin sets ${networkRole}.${action}=${isEnabled}`, 'PUT', '/admin/network-role-permissions', admin.token, { networkId: nid, networkRole, action, isEnabled });
          journey('R7 branch roles edit only their own branch and never remove one; network and platform admins do both');
          {
            const h5 = await branch(apiBoss, nid, 'Probe Five'); const h6 = await branch(apiBoss, nid, 'Probe Six'); const h7 = await branch(apiBoss, nid, 'Probe Seven');
            const dirNone = await mkVet(); await addM(dirNone, 'hospital_director', null);
            const bName = (id) => rows(`SELECT name, is_active FROM ${S}.vet_hospitals WHERE id = '${id}'`)[0];
            const said = new Set();
            const refused = async (label, u, method, url, body) => {
              const before = hashOf(P1T); const r = await call(method, url, u.token, body);
              said.add(`${method} ${r.status} "${msgOf(r)}"`);
              check(r.status === 403 && msgOf(r).length >= 25 && hashOf(P1T) === before, `${label}: ${brief(r)}`);
            };
            const allowed = async (label, u, hosp, name) => {
              const r = await call('PUT', `/hospital-networks/${nid}/branch-hospitals/${hosp}`, u.token, { name: `${SEC} Branch ${name}`, city: 'Kochi', phone: '9000000009' });
              check(r.status === 200 && bName(hosp).name === `${SEC} Branch ${name}`, `${label}: ${brief(r)}`);
            };
            const url = (h) => `/hospital-networks/${nid}/branch-hospitals/${h}`;
            for (const [who, u] of [['director with a veterinarian account', dirVet], ['director with a corporate account', dirCorp]]) {
              await allowed(`${who} edits the own branch`, u, h1, `North by ${who}`);
              await refused(`${who} edits another branch`, u, 'PUT', url(h5), { name: 'Taken' });
              await refused(`${who} removes the own branch`, u, 'DELETE', url(h1));
              await refused(`${who} removes another branch`, u, 'DELETE', url(h5));
              await refused(`${who} edits another network's branch through this network`, u, 'PUT', url(oh), { name: 'Crossed' });
            }
            await refused('a director with no branch assigned edits a branch', dirNone, 'PUT', url(h1), { name: 'Taken' });
            for (const [who, u] of [['hospital staff (vet account)', staffVet], ['hospital staff (staff account)', staffHS], ['compliance officer', officer], ['auditor', auditorV]]) {
              await refused(`${who} edits the own/first branch by default`, u, 'PUT', url(h1), { name: 'Taken' });
              await refused(`${who} removes a branch`, u, 'DELETE', url(h1));
            }
            await toggle('hospital_staff', 'editBranchHospital', true);
            await allowed('staff, when the network lets staff edit branches, edits the own branch', staffVet, h1, 'North by staff');
            await refused('staff with that permission edits another branch', staffVet, 'PUT', url(h5), { name: 'Taken' });
            await refused('staff with that permission removes the own branch', staffVet, 'DELETE', url(h1));
            await toggle('hospital_staff', 'editBranchHospital', false);
            await toggle('hospital_director', 'editBranchHospital', false);
            await refused('a director when the network switches branch editing off', dirVet, 'PUT', url(h1), { name: 'Taken' });
            await toggle('hospital_director', 'editBranchHospital', true);
            await allowed('the creating corporate admin edits any branch', apiBoss, h5, 'Five by boss');
            await allowed('the platform admin edits any branch', admin, h6, 'Six by admin');
            for (const [who, u, hosp] of [['the creating corporate admin', apiBoss, h5], ['the platform admin', admin, h6]]) {
              const r = await call('DELETE', url(hosp), u.token);
              check(r.status === 200 && bName(hosp).is_active === false, `${who} removes a branch: ${brief(r)}`);
            }
            await allowed('the corporate admin still edits after all that', apiBoss, h7, 'Seven by boss');
            note(`R7 branch refusals wording: ${[...said].join(' ; ')}`);
          }

          journey('R7 a removed branch disappears from the network branch list');
          {
            const gone = rows(`SELECT id, name FROM ${S}.vet_hospitals WHERE branch_network_id = '${nid}' AND is_network_branch AND is_active = false`);
            const l = await call('GET', `/hospital-networks/${nid}/hospitals`, apiBoss.token);
            const still = (l.json?.data?.hospitals || []).filter((x) => gone.some((g) => g.id === x.id)).map((x) => x.name);
            check(gone.length > 0 && l.status === 200 && still.length === 0, `${gone.length} branch(es) were removed (HTTP 200 'removed from network'), yet the branch list still shows ${still.length} of them, with edit and remove buttons: ${JSON.stringify(still)}  [GET /hospital-networks/:id/hospitals; listNetworkHospitals does not filter is_active]`);
          }

          journey('R7 browser: the branch panel shows edit and remove only to people who may use them');
          {
            let browser = null;
            try {
              const { chromium } = require(path.join(ROOT, 'frontend', 'node_modules', 'playwright'));
              browser = await chromium.launch({ headless: true });
              const netName = rows(`SELECT name FROM ${S}.hospital_networks WHERE id = '${nid}'`)[0].name;
              const own = rows(`SELECT name FROM ${S}.vet_hospitals WHERE id = '${h1}'`)[0].name;
              const branchNames = rows(`SELECT vh.name FROM ${S}.vet_hospitals vh WHERE vh.branch_network_id = '${nid}' AND vh.is_network_branch AND vh.is_active`).map((x) => x.name);
              for (const [who, u, want] of [['the platform admin', admin, 'all'], ['the corporate admin', apiBoss, 'all'], ['director (vet account)', dirVet, 'own'], ['director (corporate account)', dirCorp, 'own'], ['staff (vet account)', staffVet, 'none'], ['auditor', auditorV, 'none']]) {
                const login = await http('POST', `${apiBase}/auth/login`, { email: u.email, password: 'Password1' });
                const user = login.json?.data?.user || {}; if (!user.roles?.length) user.roles = [user.role];
                const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
                await ctx.addInitScript(([tk, us]) => { localStorage.setItem('authToken', tk); localStorage.setItem('authUser', us); localStorage.setItem('i18nextLng', 'en'); }, [login.json?.data?.token, JSON.stringify(user)]);
                const page = await ctx.newPage();
                try {
                  await page.goto(`http://127.0.0.1:${port}/hospital-networks`, { waitUntil: 'domcontentloaded' });
                  const row = page.locator('tr', { hasText: netName }).first();
                  await row.waitFor({ timeout: 30000 });
                  await row.locator('.hn-actions button').first().click();
                  await page.getByText(own, { exact: false }).first().waitFor({ timeout: 30000 });
                  await page.waitForTimeout(2500);
                  const read = (title) => page.$$eval(`button[title="${title}"]`, (els, names) => els.map((el) => { let n = el.parentElement; while (n) { const found = names.filter((x) => n.innerText && n.innerText.includes(x)); if (found.length) return found.length === 1 ? found[0] : 'ambiguous'; n = n.parentElement; } return 'unknown'; }), branchNames);
                  const edit = await read('Edit branch hospital'); const del = await read('Remove branch hospital');
                  const ok = want === 'all' ? edit.length === branchNames.length && del.length === branchNames.length
                    : want === 'own' ? edit.length === 1 && edit[0] === own && del.length === 0
                      : edit.length === 0 && del.length === 0;
                  check(ok, `${who}: expected ${want}; ${branchNames.length} branches; edit buttons on ${JSON.stringify(edit)}; remove buttons on ${JSON.stringify(del)}`);
                } catch (err) {
                  check(false, `${who}: could not read the branch panel in the browser: ${String(err.message).split('\n')[0].slice(0, 200)} ; page says: ${(await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300)}`);
                }
                await ctx.close();
              }
            } catch (err) { check(false, `browser branch-panel journey threw: ${String(err.message).slice(0, 300)}`); }
            finally { if (browser) await browser.close(); }
          }

          journey('P1 a permission the network switches off is honoured (and comes back when switched on)');
          for (const [networkRole, action, who, tries] of [
            ['auditor', 'viewEnrolledPatients', auditorV, [five[0]]],
            ['hospital_staff', 'viewEnrolledPatients', staffVet, [five[0]]],
            ['corporate_admin', 'viewNetworkDetails', apiBoss, [five[1]]],
            ['corporate_admin', 'manageBranding', apiBoss, [five[2]]],
            ['corporate_admin', 'editBranchHospital', apiBoss, [five[3], five[4]]],
          ]) {
            await toggle(networkRole, action, false);
            for (const [label, method, url, body] of tries) {
              const before = hashOf(P1T); const r = await call(method, url, who.token, body);
              check(r.status === 403 && msgOf(r).length >= 12 && hashOf(P1T) === before && !JSON.stringify(r.json || {}).includes(SEC), `with ${networkRole}.${action} off, ${label}: ${brief(r)}`);
            }
            if (action === 'manageBranding') { const r = await call('PUT', five[2][2], admin.token, { contactPhone: '9000000004' }); check(r.status === 200, `platform admin while the switch is off: ${brief(r)}`); }
            const other = await call('GET', `/hospital-networks/${otherNet}/approval-history`, otherBoss.token);
            check(other.status === 200, `another network was affected by this network's switch: ${brief(other)}`);
            await toggle(networkRole, action, true);
            const back = tries[0][1] === 'DELETE' ? null : await call(tries[0][1], tries[0][2], who.token, tries[0][1] === 'PUT' ? { ...tries[0][3], name: `${SEC} Branch North Back`, contactEmail: 'back.q6@example.com' } : null);
            check(!back || back.status === 200, `after switching ${networkRole}.${action} on again: ${back && brief(back)}`);
          }
          sql(`UPDATE vet_hospitals SET name = '${SEC} Branch North', is_active = true WHERE id = '${h1}'`);

          // ── the sweep ──
          journey('P1 sweep fixtures: data of every kind in the network');
          const med = async (u, body) => (await works(`seed ${u}`, 'POST', u, apiBoss.token, body)).json;
          const pharm = await med(`/networks/${nid}/pharmacies`, { pharmacy_name: `${SEC} Pharmacy`, hospital_id: h1 });
          const supp = await med(`/networks/${nid}/suppliers`, { name: `${SEC} Supplier` });
          const drug = await med(`/networks/${nid}/medications`, { name: `${SEC} Medicine` });
          const mreq = await med(`/networks/${nid}/med-requests`, { source_hospital_id: h1, destination_hospital_id: h2, requested_medications: [{ name: `${SEC} Medicine`, qty: 1 }], notes: `${SEC} note` });
          await works('custom role', 'POST', `/hospital-networks/${nid}/roles`, apiBoss.token, { roleKey: 'q6secret_role', displayName: `${SEC} Role`, baseTemplate: 'auditor' });
          await works('staff invite', 'POST', `/hospital-networks/${nid}/staff-invites`, apiBoss.token, { inviteeEmail: 'q6secret.invitee@example.com', staffPosition: 'nurse', hospitalId: h1 });
          const inviteId = rows(`SELECT id FROM ${S}.hospital_staff_invites WHERE network_id = '${nid}' LIMIT 1`)[0]?.id;
          const leave = dataOf(await works('leave request', 'POST', `/hospital-networks/${nid}/leave-requests`, staffVet.token, { leaveType: 'sick', startDate: inDays(5), endDate: inDays(6), reason: `${SEC} leave`, hospitalId: h1 }));
          const transfer = dataOf(await works('patient transfer', 'POST', `/hospital-networks/${nid}/patient-transfers`, apiBoss.token, { fromHospitalId: h1, toHospitalId: h2, animalId: dN, reason: `${SEC} transfer` }));
          const F = await mkFarm('Q6SECRET Share');
          const codeOf = async () => { const r = dataOf(await works('farm makes a share code', 'POST', `/animal-groups/${F.herd}/network-share-codes`, F.owner.token, {})); return r?.code; };
          await works('the network redeems it', 'POST', `/hospital-networks/${nid}/enroll-group`, apiBoss.token, { code: await codeOf(), hospitalId: h1 });
          const spare = await codeOf();
          const own = uuid(); sql(`INSERT INTO vet_hospitals (id, name, owner_id) VALUES ('${own}', 'Q6 Intruder Hospital', '${otherBoss.id}'), ('${uuid()}', 'Q6 Intruder Hospital 2', '${noNet.id}')`);
          const probeDog = idOf(await works('a dog of the stranger', 'POST', '/animals', stranger.token, { name: 'Q6 Probe Dog', species: 'Dog', gender: 'female' }));
          const N = `/hospital-networks/${nid}`; const P = `/networks/${nid}`;
          const routes = [
            ['GET', N], ['PUT', N, { name: 'Hijacked Net' }], ['POST', `${N}/approve`, {}], ['PATCH', `${N}/deactivate`, {}], ['POST', `${N}/approval-events`, { eventType: 'suspended' }],
            ['GET', `${N}/hospitals`], ['POST', `${N}/hospitals/${own}`, {}], ['POST', `${N}/branch-hospitals`, { name: 'Intruder Branch' }],
            ['GET', `${N}/members`], ['POST', `${N}/members`, { userId: lonelyVet.id, networkRole: 'corporate_admin' }], ['PUT', `${N}/members/${staffVet.id}`, { networkRole: 'auditor' }], ['DELETE', `${N}/members/${staffVet.id}`],
            ['GET', `${N}/user-search?q=a`], ['GET', `${N}/departments`], ['GET', `${N}/dashboard`], ['GET', `${N}/audit-logs`], ['GET', `${N}/security-audit`], ['GET', `${N}/audit-logs/export`],
            ['POST', `${N}/enroll-animal`, { animalId: probeDog, hospitalId: h1 }], ['GET', `${N}/analytics`], ['GET', `${N}/compliance-report?from=${inDays(-30)}&to=${inDays(1)}`], ['GET', `${N}/all-enrollments`],
            ['POST', `${N}/invite-walkin`, { patientName: 'Walk', patientEmail: 'q6.walk@example.com', animalName: 'W', animalSpecies: 'Dog', hospitalId: h1 }],
            ['POST', `${N}/register-walkin`, { hospitalId: h1, patientName: 'Walk', animalName: 'Intruder Walk', animalSpecies: 'Dog', patientPhone: '9000000055' }],
            ['POST', `${N}/enroll-group`, { code: spare, hospitalId: h1 }], ['GET', `${N}/shared-groups`], ['GET', `${N}/shared-groups/${F.herd}/records`],
            ['GET', `${N}/financial-summary`], ['GET', `${N}/leave-requests`], ['POST', `${N}/leave-requests`, { leaveType: 'sick', startDate: inDays(8), endDate: inDays(9) }], ['PATCH', `${N}/leave-requests/${leave?.id}`, { status: 'approved' }],
            ['POST', `${N}/patient-transfers`, { fromHospitalId: h1, toHospitalId: h2, animalId: dS, reason: 'intruder' }], ['POST', `${N}/patient-transfers/${transfer?.id}/complete`, {}], ['POST', `/hospital-networks/${otherNet}/patient-transfers/${transfer?.id}/complete`, {}], ['GET', `${N}/patient-transfers`],
            ['PATCH', `/hospital-networks/${otherNet}/leave-requests/${leave?.id}`, { status: 'approved' }],
            ['POST', `${N}/staff-invites`, { inviteeEmail: 'q6.intruder@example.com', staffPosition: 'nurse' }], ['GET', `${N}/staff-invites`], ['DELETE', `${N}/staff-invites/${inviteId}`],
            ['GET', `${N}/roles`], ['POST', `${N}/roles`, { roleKey: 'intruder_role', displayName: 'Intruder', baseTemplate: 'corporate_admin' }], ['PUT', `${N}/roles/q6secret_role`, { displayName: 'Hijacked' }], ['DELETE', `${N}/roles/q6secret_role`],
            ['POST', `${P}/pharmacies`, { pharmacy_name: 'Intruder Pharmacy', is_primary_pharmacy: true }], ['GET', `${P}/suppliers`], ['POST', `${P}/suppliers`, { name: 'Intruder' }], ['PATCH', `${P}/suppliers/${supp?.id}`, { name: 'Hijacked' }],
            ['GET', `${P}/medications`], ['POST', `${P}/medications`, { name: 'Intruder' }], ['PATCH', `${P}/medications/${drug?.id}`, { name: 'Hijacked' }], ['GET', `${P}/pharmacy-reports`],
            ['GET', `${P}/med-requests`], ['POST', `${P}/med-requests`, { requested_medications: [] }], ['PATCH', `${P}/med-requests/${mreq?.id}`, { status: 'declined' }],
            ['GET', `/network-referrals?networkId=${nid}`], ['POST', '/network-referrals', { networkId: nid, fromHospitalId: h1, toHospitalId: h2, animalId: probeDog, reason: 'intruder referral' }], ['PATCH', `/network-referrals/${transfer?.id}/status`, { status: 'rejected' }],
          ];
          check([leave?.id, transfer?.id, supp?.id, drug?.id, mreq?.id, inviteId, pharm?.id, spare].every(Boolean), `sweep fixtures missing an id: ${JSON.stringify([leave?.id, transfer?.id, supp?.id, drug?.id, mreq?.id, inviteId, pharm?.id, spare])}`);
          const proof = [];
          for (const u of [N, `${N}/members`, `${N}/hospitals`, `${N}/dashboard`, `${N}/all-enrollments`, `${N}/shared-groups`, `${N}/leave-requests`, `${N}/patient-transfers`, `${N}/staff-invites`, `${N}/roles`, `${P}/suppliers`, `${P}/medications`, `${P}/med-requests`, `${P}/pharmacy-reports`, `/network-referrals?networkId=${nid}`]) {
            const r = await call('GET', u, apiBoss.token);
            check(r.status === 200, `the network's own admin GET ${u.replace(nid, ':id')}: ${brief(r)}`);
            if (JSON.stringify(r.json || {}).includes(SEC)) proof.push(u);
          }
          check(proof.length >= 12, `only ${proof.length} of the admin's reads carry the seeded marker, so a leak might not be seen`);
          journey('P1 sweep: no other network route answers an outsider with data or changes anything');
          const ALL = [...P1T, 'animal_care_contexts', 'network_custom_roles', 'network_role_permissions', 'hospital_staff_invites', 'staff_leave_requests', 'network_referrals', 'hospital_pharmacies', 'pharmacy_suppliers', 'pharmacy_medications', 'pharmacy_medication_requests', 'group_share_codes', 'animals'];
          const leaks = [];
          for (const [method, url, body] of routes) {
            const before = hashOf(ALL);
            const answers = [];
            for (const [who, u] of outsiders) {
              let status; let text; let m = '';
              if (url.endsWith('/export')) { const res = await fetch(`${apiBase}${url}`, { headers: u.token ? { Authorization: `Bearer ${u.token}` } : {} }); status = res.status; text = await res.text(); m = text; }
              else { const r = await call(method, url, u.token, body); status = r.status; text = JSON.stringify(r.json || {}); m = msgOf(r); }
              const bad = status < 400 || status >= 500 || new RegExp(`${SEC}|q6secret`, 'i').test(text);
              if (bad) answers.push(`${who}: HTTP ${status} ${text.slice(0, 160)}`);
              else if (!m) leaks.push(`no words: ${method} ${url} ${who} ${status}`);
            }
            const shown = `${method} ${url.replace(nid, ':id').replace(otherNet, ':otherNet')}`;
            check(answers.length === 0, `${shown} answered ${answers.length} outsider(s): ${answers.slice(0, 3).join(' || ')}`);
            check(hashOf(ALL) === before, `${shown}: an outsider CHANGED data`);
          }
          note(`P1 sweep: ${routes.length} routes x ${outsiders.length} outsiders; refusals with no words: ${leaks.length}${leaks.length ? ` e.g. ${leaks.slice(0, 4).join(' ; ')}` : ''}`);

          journey('R7 a removed (or expired) founder gets nothing: network list, dashboard figures, branch creation, network pages');
          {
            const figures = async (u) => dataOf(await call('GET', '/dashboard/corporate', u.token)) || {};
            const listed = async (u) => { const r = await call('GET', '/hospital-networks', u.token); return { r, ids: (r.json?.data || []).map((x) => x.id) }; };
            for (const how of ['removed', 'expired']) {
              const founder = await signUp('pet_owner', 'corporate_admin');
              const fname = `Q7 Founder ${how} ${Date.now()}`;
              const fnet = idOf(await works(`a founder (${how}) creates a network`, 'POST', '/hospital-networks', founder.token, { name: fname }));
              await works('admin approves it', 'POST', `/hospital-networks/${fnet}/approval-events`, admin.token, { eventType: 'approved' });
              const bf = await branch(founder, fnet, `Founder ${how}`);
              const f1 = await figures(founder); const l1 = await listed(founder);
              check(l1.ids.includes(fnet) && f1.totalNetworks === 1 && f1.approvedNetworks === 1 && f1.totalHospitals >= 1 && f1.totalMembers >= 1 && (f1.recentNetworks || []).some((x) => x.id === fnet), `a real founder keeps the list, the figures and branch creation: list ${l1.ids.includes(fnet)} figures ${JSON.stringify(f1).slice(0, 260)}`);
              const again = await branch(founder, fnet, `Founder ${how} second`);
              check(!!again, 'a founder who is a member could not create a branch');
              if (how === 'removed') await works('admin removes the founder', 'DELETE', `/hospital-networks/${fnet}/members/${founder.id}`, admin.token);
              else sql(`UPDATE hospital_network_members SET valid_until = NOW() - INTERVAL '1 hour' WHERE network_id = '${fnet}' AND user_id = '${founder.id}'`);
              const before = hashOf(P1T);
              const f2 = await figures(founder); const l2 = await listed(founder);
              check(l2.r.status === 200 && !l2.ids.includes(fnet) && !JSON.stringify(l2.r.json).includes(fname), `${how} founder still sees the network in the list: ${brief(l2.r).slice(0, 200)}`);
              check(f2.totalNetworks === 0 && f2.approvedNetworks === 0 && f2.pendingNetworks === 0 && f2.totalHospitals === 0 && f2.totalMembers === 0 && (f2.recentNetworks || []).length === 0, `${how} founder still gets dashboard figures: ${JSON.stringify(f2).slice(0, 300)}`);
              for (const [method, u2, body] of [['POST', `/hospital-networks/${fnet}/branch-hospitals`, { name: 'Branch By Former Founder' }], ['GET', `/hospital-networks/${fnet}`], ['PUT', `/hospital-networks/${fnet}`, { name: 'Renamed By Former Founder' }], ['PATCH', `/hospital-networks/${fnet}/deactivate`, {}], ['GET', `/hospital-networks/${fnet}/members`], ['POST', `/hospital-networks/${fnet}/members`, { userId: founder.id, networkRole: 'corporate_admin' }], ['GET', `/hospital-networks/${fnet}/dashboard`], ['GET', `/hospital-networks/${fnet}/hospitals`], ['PUT', `/hospital-networks/${fnet}/branch-hospitals/${bf}`, { name: 'x y' }], ['DELETE', `/hospital-networks/${fnet}/branch-hospitals/${bf}`], ['PUT', `/hospital-networks/${fnet}/branding`, { contactPhone: '9000000011' }], ['GET', `/hospital-networks/${fnet}/approval-history`]]) {
                const r = await call(method, u2, founder.token, body);
                check(r.status >= 400 && r.status < 500 && msgOf(r).length >= 12 && !JSON.stringify(r.json || {}).includes(fname), `${how} founder ${method} ${u2.replace(fnet, ':id').replace(bf, ':branch')}: ${brief(r)}`);
              }
              check(hashOf(P1T) === before, `the ${how} founder changed network data`);
              const mine = await call('GET', '/permissions/my', founder.token);
              check(!JSON.stringify(mine.json || {}).includes(fnet), `${how} founder's permissions still list the network`);
              if (how === 'removed') {
                // creating a branch recorded the founder as the OWNER of that hospital record: what do the hospital screens still allow?
                const lm = await call('GET', '/vet-hospitals/my', founder.token);
                const vb = () => JSON.stringify(rows(`SELECT name, phone, is_active FROM ${S}.vet_hospitals WHERE id = '${bf}'`));
                const b4 = vb();
                const put = await call('PUT', `/vet-hospitals/${bf}`, founder.token, { name: 'Branch Renamed By Removed Founder' });
                const after = vb();
                const invites = await call('GET', `/vet-hospitals/${bf}/invites`, founder.token);
                note(`R7 removed founder and the hospital module: my hospitals lists the branch ${JSON.stringify(lm.json || {}).includes(bf)}; rename answers ${put.status}; invites list ${invites.status}`);
                R7_FOUNDER = { put: put.status, changed: b4 !== after, lists: JSON.stringify(lm.json || {}).includes(bf), brief: brief(put).slice(0, 160) };
              }
            }
            const keep = await listed(apiBoss); const fk = await figures(apiBoss);
            check(keep.ids.includes(nid) && fk.totalNetworks >= 1 && fk.totalHospitals >= 1 && fk.totalMembers >= 1, `a founder who is still a member lost the list or figures: ${JSON.stringify(fk).slice(0, 200)}`);
          }

          journey('R7 a removed founder gets nothing ANYWHERE: the branch hospitals they created through the network');
          check(R7_FOUNDER && !R7_FOUNDER.changed && R7_FOUNDER.put >= 400, `the removed founder still controls a branch hospital of the network through the hospital screens: PUT /vet-hospitals/:id -> ${R7_FOUNDER?.put} ${R7_FOUNDER?.brief}; listed in their "my hospitals": ${R7_FOUNDER?.lists}  [createBranchHospital stores the creator as vet_hospitals.owner_id; VetHospitalController.ensureHospitalAccess trusts it]`);

          // ── referral animal link ──
          const refBody = (extra) => ({ networkId: nid, fromHospitalId: h1, toHospitalId: h2, reason: 'Needs specialist surgery', priority: 'normal', clinicalNotes: '', ...extra });
          const nref = () => count('network_referrals');
          const mkOwned = async (name) => { const o = await signUp('pet_owner'); const d = idOf(await works(`owner registers ${name}`, 'POST', '/animals', o.token, { name, species: 'Dog', gender: 'female' })); return { o, d, name }; };
          const mustRefuse = async (label, who, animal, extra = {}) => {
            const before = nref(); const r = await call('POST', '/network-referrals', who.token, refBody({ animalId: animal.d, ...extra }));
            const list = await call('GET', `/network-referrals?networkId=${nid}`, apiBoss.token);
            check(r.status >= 400 && r.status < 500 && plain(r) && nref() === before && !JSON.stringify(list.json || {}).includes(animal.name), `${label}: expected a plain refusal and nothing created, got ${brief(r)}; name visible in the list: ${JSON.stringify(list.json || {}).includes(animal.name)}`);
          };
          const mustCreate = async (label, who, animal, extra = {}) => {
            const before = nref(); const r = await call('POST', '/network-referrals', who.token, refBody({ animalId: animal.d, ...extra }));
            const list = await call('GET', `/network-referrals?networkId=${nid}`, apiBoss.token);
            check(r.status < 300 && nref() === before + 1 && JSON.stringify(list.json || {}).includes(animal.name), `${label}: ${brief(r)}`);
          };

          journey('R7 referral: an animal with no link to the network is refused in plain words and nothing is created');
          {
            const s = await mkOwned('Q7 Strange Dog');
            await mustRefuse('a stranger animal (hospital staff)', staffVet, s);
            await mustRefuse('a stranger animal (network admin who is a member)', apiBoss, s);
            await mustRefuse('a made-up animal id', staffVet, { d: uuid(), name: 'no such animal q7' });
            const pend = await mkOwned('Q7 Pending Dog');
            sql(`INSERT INTO inpatient_admissions (hospital_id, animal_id, owner_id, admitted_by) VALUES ('${oh}', '${pend.d}', '${pend.o.id}', '${otherBoss.id}')`);
            await mustRefuse('an animal admitted only at ANOTHER network\'s hospital', staffVet, pend);
            const asked = await mkOwned('Q7 Asked Dog');
            sql(`INSERT INTO animal_care_contexts (animal_id, network_id, hospital_id, visibility, is_active, enrollment_status) VALUES ('${asked.d}', '${nid}', '${h1}', 'private', true, 'pending_consent')`);
            await mustRefuse('an enrolment the owner has not answered', staffVet, asked);
            sql(`UPDATE animal_care_contexts SET enrollment_status = 'declined', is_active = false WHERE animal_id = '${asked.d}'`);
            await mustRefuse('an enrolment the owner declined', staffVet, asked);
            // consultations that must not link
            const other = await mkOwned('Q7 Cons Dog'); const second = idOf(await works('second dog of that owner', 'POST', '/animals', other.o.token, { name: 'Q7 Second Dog', species: 'Dog', gender: 'female' }));
            const stranger2 = await mkVet();
            const bidO = book(other.o.id, stranger2.id, 'animal_id', other.d);
            const cOther = idOf(await works('another vet consults from an appointment', 'POST', '/consultations', stranger2.token, cons(stranger2.id, { bookingId: bidO })));
            await mustRefuse('naming ANOTHER vet\'s consultation', staffVet, other, { consultationId: cOther });
            const bidM = book(other.o.id, staffVet.id, 'animal_id', second);
            const cMine = idOf(await works('the staff vet consults about the second dog', 'POST', '/consultations', staffVet.token, cons(staffVet.id, { bookingId: bidM })));
            await mustRefuse('naming the own consultation about a DIFFERENT animal', staffVet, other, { consultationId: cMine });
            const bidC = book(other.o.id, staffVet.id, 'animal_id', other.d);
            const cDead = idOf(await works('a consultation that gets cancelled', 'POST', '/consultations', staffVet.token, cons(staffVet.id, { bookingId: bidC })));
            sql(`UPDATE consultations SET status = 'cancelled' WHERE id = '${cDead}'`);
            await mustRefuse('naming a cancelled consultation', staffVet, other, { consultationId: cDead });
          }

          journey('R7 referral: every legitimate link is accepted (enrolment, walk-in, hospital referral, queue, admission, own consultation)');
          {
            const en = await mkOwned('Q7 Enrolled Dog');
            sql(`INSERT INTO inpatient_admissions (hospital_id, animal_id, owner_id, admitted_by) VALUES ('${h1}', '${en.d}', '${en.o.id}', '${apiBoss.id}')`);
            await works('enrolment request', 'POST', `/hospital-networks/${nid}/enroll-animal`, apiBoss.token, { animalId: en.d, hospitalId: h1 });
            await works('owner accepts', 'POST', `/hospital-networks/enrollments/${rows(`SELECT id FROM ${S}.animal_care_contexts WHERE network_id = '${nid}' AND animal_id = '${en.d}'`)[0].id}/accept`, en.o.token, { consentScope: 'basic_history' });
            sql(`DELETE FROM inpatient_admissions WHERE animal_id = '${en.d}'`);
            await mustCreate('an accepted enrolment only', staffVet, en);
            for (const consentCollected of [true, false]) {
              const wname = `Q7 Walkin ${consentCollected ? 'Consented' : 'Waiting'}`;
              await works(`walk-in registered (consentCollected ${consentCollected})`, 'POST', `/hospital-networks/${nid}/register-walkin`, apiBoss.token, { hospitalId: h1, patientName: 'Walk Seven', patientPhone: `9${String(seq++).padStart(9, '0')}`, patientEmail: `q7.walk.${consentCollected}.${Date.now()}@example.com`, animalName: wname, animalSpecies: 'Dog', consentCollected });
              const wd = rows(`SELECT id FROM ${S}.animals WHERE name = '${wname}' ORDER BY created_at DESC LIMIT 1`)[0]?.id;
              await mustCreate(`a walk-in record (consentCollected ${consentCollected})`, staffVet, { d: wd, name: wname });
            }
            {
              // VPR-012: the duplicate warning names the animal only, never the other family's name or email
              const phone = `9${String(seq++).padStart(9, '0')}`;
              const who = { hospitalId: h1, patientName: 'Secret Family', patientPhone: phone, patientEmail: `q7.secret.${Date.now()}@example.com`, animalName: `Q7 Twin ${Date.now()}`, animalSpecies: 'Dog' };
              await works('walk-in registered before its twin', 'POST', `/hospital-networks/${nid}/register-walkin`, apiBoss.token, who);
              const twin = await call('POST', `/hospital-networks/${nid}/register-walkin`, apiBoss.token, { ...who, patientName: 'Other', patientEmail: undefined });
              check(twin.status === 409 && !/secret|@example\.com/i.test(JSON.stringify(twin.json?.existing || {})), `VPR-012: the duplicate warning must be a 409 without the other family's details: ${brief(twin)}`);
            }
            {
              const w = await mkOwned('Q7 Owner Seed Dog');
              await works('walk-in for an existing account, consent not collected', 'POST', `/hospital-networks/${nid}/register-walkin`, apiBoss.token, { hospitalId: h1, patientName: 'Walk Declines', patientEmail: w.o.email, animalName: 'Q7 Walkin Declined', animalSpecies: 'Dog', consentCollected: false });
              const wd = rows(`SELECT id FROM ${S}.animals WHERE name = 'Q7 Walkin Declined'`)[0]?.id;
              const ctx = rows(`SELECT id FROM ${S}.animal_care_contexts WHERE animal_id = '${wd}'`)[0]?.id;
              await works('the owner declines it', 'POST', `/hospital-networks/enrollments/${ctx}/decline`, w.o.token, {});
              const before = nref(); const r = await call('POST', '/network-referrals', staffVet.token, refBody({ animalId: wd }));
              check(r.status >= 400 && r.status < 500 && plain(r) && nref() === before, `a walk-in the owner declined: ${brief(r)}`);
            }
            const hr = await mkOwned('Q7 Hosp Referred Dog'); sql(`INSERT INTO referrals (hospital_id, animal_id, reason) VALUES ('${h1}', '${hr.d}', 'q7')`);
            await mustCreate('a referral to a network hospital', staffVet, hr);
            const qd = await mkOwned('Q7 Queue Dog'); sql(`INSERT INTO appointment_queue (hospital_id, animal_id, owner_id) VALUES ('${h2}', '${qd.d}', '${qd.o.id}')`);
            await mustCreate('the queue of a network hospital', staffVet, qd);
            const ad = await mkOwned('Q7 Admitted Dog'); sql(`INSERT INTO inpatient_admissions (hospital_id, animal_id, owner_id, admitted_by) VALUES ('${h1}', '${ad.d}', '${ad.o.id}', '${apiBoss.id}')`);
            await mustCreate('an admission at a network hospital', staffVet, ad);
            const c1 = await mkOwned('Q7 Booked Dog');
            const bid = book(c1.o.id, staffVet.id, 'animal_id', c1.d);
            const cid = idOf(await works('the vet opens the consultation from the owner\'s appointment', 'POST', '/consultations', staffVet.token, cons(staffVet.id, { bookingId: bid })));
            await mustCreate('the caller\'s own consultation from an appointment (ConsultationRoom sends consultationId)', staffVet, c1, { consultationId: cid });
            const c2 = await mkOwned('Q7 Owner Opened Dog');
            const cid2 = idOf(await works('the owner opens a consultation naming the vet', 'POST', '/consultations', c2.o.token, cons(staffVet.id, { animalId: c2.d })));
            await mustCreate('the caller\'s own consultation opened by the owner', staffVet, c2, { consultationId: cid2 });
          }

          journey('R7 referral: a vet referring from their own FOLLOW-UP consultation of a real client');
          {
            const f = await mkOwned('Q7 Followup Dog');
            book(f.o.id, staffVet.id, 'animal_id', f.d, 'completed', 3);
            const cf = idOf(await works('the vet opens a follow-up (allowed)', 'POST', '/consultations', staffVet.token, cons(staffVet.id, { petOwnerId: f.o.id, animalId: f.d })));
            const r = await call('POST', '/network-referrals', staffVet.token, refBody({ animalId: f.d, consultationId: cf }));
            check(r.status < 300, `a vet in a follow-up consultation (Consultation Room, Refer button) is refused although an appointment from this owner about this animal exists: ${brief(r)}  [grantingConsultationSql does not count a vet-opened follow-up]`);
            sql(`UPDATE bookings SET status = 'cancelled' WHERE pet_owner_id = '${f.o.id}' AND veterinarian_id = '${staffVet.id}'`);
            const reach = await call('GET', `/certificates/animal/${f.d}`, staffVet.token);
            const before = nref(); const r2 = await call('POST', '/network-referrals', staffVet.token, refBody({ animalId: f.d, consultationId: cf }));
            check(reach.status === 403 && r2.status >= 400 && r2.status < 500 && plain(r2) && nref() === before, `after the vet lost access (animal read ${reach.status}) the old follow-up still refers: ${brief(r2)}`);
            const vet2 = await mkVet(); const b3 = nref(); const r3 = await call('POST', '/network-referrals', staffVet.token, refBody({ animalId: f.d, consultationId: uuid() })); void vet2;
            check(r3.status >= 400 && nref() === b3, `a made-up consultation id: ${brief(r3)}`);
          }

          journey('R7 referral: another hospital\'s patients cannot be pulled in by listing that hospital on a member');
          {
            const hv = await mkVet();
            const fh = idOf(await works('an unrelated vet creates their own hospital', 'POST', '/vet-hospitals', hv.token, { name: `Q7 Unrelated Hospital ${Date.now()}`, hospitalType: 'clinic', address: '1 Road', city: 'Kochi', state: 'Kerala', country: 'IN', phone: '9000000012' }));
            const fp = await mkOwned('Q7 Elsewhere Dog');
            sql(`INSERT INTO inpatient_admissions (hospital_id, animal_id, owner_id, admitted_by) VALUES ('${fh}', '${fp.d}', '${fp.o.id}', '${hv.id}')`);
            await mustRefuse('before: the animal of an unrelated hospital', apiBoss, fp);
            const helper = await mkVet();
            const am = await call('POST', `/hospital-networks/${nid}/members`, apiBoss.token, { userId: helper.id, networkRole: 'hospital_staff', hospitalId: fh });
            note(`R7: adding a network member with an unrelated hospital's id as their branch answers ${am.status}`);
            const before = nref(); const r = await call('POST', '/network-referrals', apiBoss.token, refBody({ animalId: fp.d }));
            const list = await call('GET', `/network-referrals?networkId=${nid}`, apiBoss.token);
            check(r.status >= 400 && nref() === before && !JSON.stringify(list.json || {}).includes(fp.name), `after adding a member whose "branch" is an unrelated hospital (HTTP ${am.status}), the network admin refers that hospital's patient: ${r.status}, name now visible: ${JSON.stringify(list.json || {}).includes(fp.name)}  [assertAnimalLinkedToNetwork counts every active member's hospital_id as a network hospital; POST /hospital-networks/:id/members accepts any hospitalId]`);
          }

          // ═════════ ROUND 8 ═════════
          const enrolAt = async (name, hosp) => {
            const o = await signUp('pet_owner');
            const d = idOf(await works(`owner registers ${name}`, 'POST', '/animals', o.token, { name, species: 'Dog', gender: 'female' }));
            sql(`INSERT INTO inpatient_admissions (hospital_id, animal_id, owner_id, admitted_by) VALUES ('${hosp}', '${d}', '${o.id}', '${apiBoss.id}')`);
            await works('enrolment request', 'POST', `/hospital-networks/${nid}/enroll-animal`, apiBoss.token, { animalId: d, hospitalId: h1 });
            const ctx = rows(`SELECT id FROM ${S}.animal_care_contexts WHERE network_id = '${nid}' AND animal_id = '${d}'`)[0]?.id;
            await works('owner accepts', 'POST', `/hospital-networks/enrollments/${ctx}/accept`, o.token, { consentScope: 'basic_history' });
            if (hosp !== h1) sql(`UPDATE animal_care_contexts SET hospital_id = '${hosp}' WHERE id = '${ctx}'`);
            return { o, d, name, ctx };
          };
          const hospitalsOf = async () => (await call('GET', `/hospital-networks/${nid}/hospitals?limit=100`, apiBoss.token)).json?.data?.hospitals || [];
          const hname = (id) => rows(`SELECT name FROM ${S}.vet_hospitals WHERE id = '${id}'`)[0]?.name;
          const foreignVet = await mkVet();
          const foreign = idOf(await works('an unrelated vet creates a hospital', 'POST', '/vet-hospitals', foreignVet.token, { name: `Q8 Unrelated Hospital ${Date.now()}`, hospitalType: 'clinic', address: '1 Road', city: 'Kochi', state: 'Kerala', country: 'IN', phone: '9000000013' }));
          const foreign2 = uuid(); sql(`INSERT INTO vet_hospitals (id, name, owner_id) VALUES ('${foreign2}', 'Q8 Second Unrelated', '${foreignVet.id}')`);

          let h8; let removedId; let removedName;
          try {
          journey('R8 network hospitals: a new branch with no staff works for referral, transfer, member add and invite');
          {
            h8 = await branch(apiBoss, nid, 'Eight NoStaff');
            check((await hospitalsOf()).some((h) => h.id === h8), 'the new branch is not in the network hospital list');
            const p = await enrolAt('Q8 NoStaff Patient', h1);
            const r1 = await call('POST', '/network-referrals', staffVet.token, refBody({ animalId: p.d, fromHospitalId: h1, toHospitalId: h8 }));
            const r2 = await call('POST', '/network-referrals', staffVet.token, refBody({ animalId: p.d, fromHospitalId: h8, toHospitalId: h1 }));
            check(r1.status < 300 && r2.status < 300, `referral to / from the staffless branch: ${brief(r1)} / ${brief(r2)}`);
            const same = await call('POST', '/network-referrals', staffVet.token, refBody({ animalId: p.d, fromHospitalId: h1, toHospitalId: h1 }));
            check(same.status === 400 && plain(same), `same sending and receiving hospital: ${brief(same)}`);
            for (const [label, body] of [['to an unrelated hospital', { fromHospitalId: h1, toHospitalId: foreign }], ['from an unrelated hospital', { fromHospitalId: foreign, toHospitalId: h1 }], ['to another network\'s hospital', { fromHospitalId: h1, toHospitalId: oh }]]) {
              const before = nref(); const r = await call('POST', '/network-referrals', staffVet.token, refBody({ animalId: p.d, ...body }));
              check(r.status === 400 && plain(r) && nref() === before, `referral ${label}: ${brief(r)}`);
            }
            const tr = await call('POST', `/hospital-networks/${nid}/patient-transfers`, apiBoss.token, { fromHospitalId: h1, toHospitalId: h8, animalId: p.d, reason: 'To the new branch' });
            check(tr.status < 300, `transfer to the staffless branch: ${brief(tr)}`);
            const m = await mkVet();
            const am = await call('POST', `/hospital-networks/${nid}/members`, apiBoss.token, { userId: m.id, networkRole: 'hospital_staff', hospitalId: h8 });
            check(am.status < 300, `adding a member to the staffless branch: ${brief(am)}`);
          }
          journey('R9 enrolment naming a branch follows the one network-hospital rule');
          {
            const h10 = await branch(apiBoss, nid, 'Ten NoStaff');
            const gone = await branch(apiBoss, nid, 'Removed Thirteen');
            await works('remove it', 'DELETE', `/hospital-networks/${nid}/branch-hospitals/${gone}`, apiBoss.token);
            const mk = async (name) => { const o = await signUp('pet_owner'); const d = idOf(await works(`owner registers ${name}`, 'POST', '/animals', o.token, { name, species: 'Dog', gender: 'female' })); sql(`INSERT INTO inpatient_admissions (hospital_id, animal_id, owner_id, admitted_by) VALUES ('${h1}', '${d}', '${o.id}', '${apiBoss.id}')`); return { o, d }; };
            const ccs = (d) => rows(`SELECT id, hospital_id, enrollment_status FROM ${S}.animal_care_contexts WHERE network_id = '${nid}' AND animal_id = '${d}'`);
            const ok = await mk('Q9 Enrol NoStaff Dog');
            const r = await call('POST', `/hospital-networks/${nid}/enroll-animal`, apiBoss.token, { animalId: ok.d, hospitalId: h10 });
            check(r.status === 200 && ccs(ok.d).length === 1 && ccs(ok.d)[0].hospital_id === h10 && ccs(ok.d)[0].enrollment_status === 'pending_consent', `enrolment naming the staffless branch: ${brief(r)} ${JSON.stringify(ccs(ok.d))}`);
            await works('the owner accepts it', 'POST', `/hospital-networks/enrollments/${ccs(ok.d)[0]?.id}/accept`, ok.o.token, { consentScope: 'basic_history' });
            const noBranch = await mk('Q9 Enrol Plain Dog');
            const r0 = await call('POST', `/hospital-networks/${nid}/enroll-animal`, apiBoss.token, { animalId: noBranch.d });
            check(r0.status === 200, `enrolment without a branch (screen payload): ${brief(r0)}`);
            const m = await mkVet(); await works('a member', 'POST', `/hospital-networks/${nid}/members`, apiBoss.token, { userId: m.id, networkRole: 'hospital_staff', hospitalId: null });
            sql(`UPDATE hospital_network_members SET hospital_id = '${foreign}' WHERE network_id = '${nid}' AND user_id = '${m.id}'`);
            for (const [label, hosp] of [['an unrelated hospital', foreign2], ['an unrelated hospital that a member record points to', foreign], ['another network\'s hospital', oh], ['a removed branch', gone], ['a made-up hospital', uuid()]]) {
              const x = await mk('Q9 Enrol Refused Dog');
              const bad = await call('POST', `/hospital-networks/${nid}/enroll-animal`, apiBoss.token, { animalId: x.d, hospitalId: hosp });
              check(bad.status === 400 && plain(bad) && ccs(x.d).length === 0, `enrolment naming ${label}: ${brief(bad)} saved ${ccs(x.d).length}`);
            }
            sql(`UPDATE hospital_network_members SET hospital_id = NULL WHERE network_id = '${nid}' AND user_id = '${m.id}'`);
          }

          journey('R8 member add, member edit and staff invite refuse a hospital outside the network, in plain words');
          {
            const gone = await branch(apiBoss, nid, 'Removed Eleven');
            await works('remove it', 'DELETE', `/hospital-networks/${nid}/branch-hospitals/${gone}`, apiBoss.token);
            const mst = () => hashOf(['hospital_network_members', 'hospital_staff_invites']);
            const target = await mkVet(); await works('member without a branch', 'POST', `/hospital-networks/${nid}/members`, apiBoss.token, { userId: target.id, networkRole: 'hospital_staff', hospitalId: null });
            for (const [label, hosp] of [['an unrelated hospital', foreign], ['another network\'s hospital', oh], ['a removed branch', gone], ['a made-up hospital', uuid()]]) {
              for (const who of [apiBoss, admin]) {
                const newcomer = await mkVet(); let before = mst();
                const a1 = await call('POST', `/hospital-networks/${nid}/members`, who.token, { userId: newcomer.id, networkRole: 'hospital_staff', hospitalId: hosp });
                check(a1.status === 400 && plain(a1) && mst() === before, `${who === admin ? 'platform admin' : 'network admin'} adds a member with ${label}: ${brief(a1)}`);
                before = mst();
                const a2 = await call('PUT', `/hospital-networks/${nid}/members/${target.id}`, who.token, { networkRole: 'hospital_staff', hospitalId: hosp });
                check(a2.status === 400 && plain(a2) && mst() === before, `${who === admin ? 'platform admin' : 'network admin'} moves a member to ${label}: ${brief(a2)}`);
              }
              const before = mst();
              const inv = await call('POST', `/hospital-networks/${nid}/staff-invites`, apiBoss.token, { inviteeEmail: `q8.bad.${Date.now()}@example.com`, staffPosition: 'nurse', hospitalId: hosp });
              check(inv.status === 400 && plain(inv) && mst() === before, `staff invite for ${label}: ${brief(inv)}`);
            }
            // a record that already points elsewhere: other edits stay possible
            sql(`UPDATE hospital_network_members SET hospital_id = '${foreign}' WHERE network_id = '${nid}' AND user_id = '${target.id}'`);
            const keep = await call('PUT', `/hospital-networks/${nid}/members/${target.id}`, apiBoss.token, { networkRole: 'auditor', hospitalId: foreign, department: 'Q8' });
            check(keep.status === 200 && rows(`SELECT network_role FROM ${S}.hospital_network_members WHERE network_id = '${nid}' AND user_id = '${target.id}'`)[0].network_role === 'auditor', `editing the role while keeping the current hospital: ${brief(keep)}`);
            const move = await call('PUT', `/hospital-networks/${nid}/members/${target.id}`, apiBoss.token, { hospitalId: foreign2 });
            check(move.status === 400 && plain(move), `moving to a second unrelated hospital: ${brief(move)}`);
            const clear = await call('PUT', `/hospital-networks/${nid}/members/${target.id}`, apiBoss.token, { hospitalId: null });
            check(clear.status === 200, `clearing the hospital: ${brief(clear)}`);
            // and that left-over pointer gives no referral link
            sql(`UPDATE hospital_network_members SET hospital_id = '${foreign}' WHERE network_id = '${nid}' AND user_id = '${target.id}'`);
            const o = await signUp('pet_owner'); const d = idOf(await works('dog at the unrelated hospital', 'POST', '/animals', o.token, { name: 'Q8 Legacy Pointer Dog', species: 'Dog', gender: 'female' }));
            sql(`INSERT INTO inpatient_admissions (hospital_id, animal_id, owner_id, admitted_by) VALUES ('${foreign}', '${d}', '${o.id}', '${foreignVet.id}')`);
            const before = nref();
            const lr = await call('POST', '/network-referrals', apiBoss.token, refBody({ animalId: d }));
            const lr2 = await call('POST', '/network-referrals', apiBoss.token, refBody({ animalId: d, toHospitalId: foreign }));
            check(lr.status === 400 && lr2.status === 400 && nref() === before, `an old member record pointing outside still links patients: ${brief(lr)} / ${brief(lr2)}`);
            sql(`UPDATE hospital_network_members SET hospital_id = NULL WHERE network_id = '${nid}' AND user_id = '${target.id}'`);
          }

          journey('R8 staff invite for a network hospital is still accepted, and attach-existing-hospital still works');
          {
            const mail = `q8.invitee.${Date.now()}@example.com`;
            const inv = await call('POST', `/hospital-networks/${nid}/staff-invites`, apiBoss.token, { inviteeEmail: mail, staffPosition: 'nurse', hospitalId: h8 });
            check(inv.status < 300, `invite for the new branch: ${brief(inv)}`);
            const tk = rows(`SELECT invite_token FROM ${S}.hospital_staff_invites WHERE invitee_email = '${mail}'`)[0]?.invite_token;
            let accSeen = { posts: [], text: '', step: '' };
            {
              const { chromium } = require(path.join(ROOT, 'frontend', 'node_modules', 'playwright'));
              const br = await chromium.launch({ headless: true });
              try {
                const page = await (await br.newContext({ viewport: { width: 390, height: 844 } })).newPage();
                page.on('response', (res) => { if (res.url().includes('/hospital-staff-invites/accept')) accSeen.posts.push(res.status()); });
                try {
                  await page.goto(`http://127.0.0.1:${port}/accept-staff-invite?token=${tk}`, { waitUntil: 'domcontentloaded' });
                  const form = page.locator('form').first(); await form.waitFor({ timeout: 30000 });
                  const texts = form.locator('input[type="text"]'); await texts.nth(0).fill('Invited'); await texts.nth(1).fill('Nurse');
                  await form.locator('input[type="tel"]').fill(`9${String(seq++).padStart(9, '0')}`);
                  const pw = form.locator('input[type="password"]'); for (let i = 0; i < await pw.count(); i++) await pw.nth(i).fill('Password1');
                  await form.locator('input[type="checkbox"]').check();
                  await form.locator('button[type="submit"]').click();
                  await page.locator('.invite-success-icon').waitFor({ timeout: 20000 });
                } catch (err) { accSeen.step = String(err.message).split('\n')[0].slice(0, 200); }
                accSeen.text = (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 250);
              } finally { await br.close(); }
            }
            const mem = rows(`SELECT m.hospital_id, m.network_role FROM ${S}.hospital_network_members m JOIN ${S}.users u ON u.id = m.user_id WHERE u.email = '${mail}'`)[0];
            check(accSeen.posts.some((x) => x < 300) && mem?.hospital_id === h8, `accepting the invite on the accept page: ${JSON.stringify(accSeen)} member ${JSON.stringify(mem)}`);
            const li = await call('POST', '/auth/login', null, { email: mail, password: 'Password1' });
            check(!!li.json?.data?.token, `the invited person cannot sign in: ${brief(li)}`);
            const ov = await mkVet();
            const own = idOf(await works('a vet creates their own hospital', 'POST', '/vet-hospitals', ov.token, { name: `Q8 Attach Hospital ${Date.now()}`, hospitalType: 'clinic', address: '2 Road', city: 'Kochi', state: 'Kerala', country: 'IN', phone: '9000000014' }));
            const at = await call('POST', `/hospital-networks/${nid}/hospitals/${own}`, admin.token, {});
            check(at.status < 300 && (await hospitalsOf()).some((h) => h.id === own), `attaching an existing hospital: ${brief(at)}; listed ${(await hospitalsOf()).some((h) => h.id === own)}`);
            const p = await enrolAt('Q8 Attach Patient', h1);
            const r = await call('POST', '/network-referrals', staffVet.token, refBody({ animalId: p.d, toHospitalId: own }));
            const m2 = await mkVet(); const am = await call('POST', `/hospital-networks/${nid}/members`, apiBoss.token, { userId: m2.id, networkRole: 'hospital_staff', hospitalId: own });
            check(r.status < 300 && am.status < 300, `referral and member add with the attached hospital: ${brief(r)} / ${brief(am)}`);
            const own2 = uuid(); sql(`INSERT INTO vet_hospitals (id, name, owner_id) VALUES ('${own2}', 'Q8 Boss Own Hospital', '${apiBoss.id}')`);
            const before = rows(`SELECT network_role, hospital_id FROM ${S}.hospital_network_members WHERE network_id = '${nid}' AND user_id = '${apiBoss.id}'`)[0];
            await works('the network admin attaches their own hospital', 'POST', `/hospital-networks/${nid}/hospitals/${own2}`, apiBoss.token, {});
            { const now = rows(`SELECT network_role, hospital_id FROM ${S}.hospital_network_members WHERE network_id = '${nid}' AND user_id = '${apiBoss.id}'`)[0]; check(now.network_role === before.network_role && now.hospital_id === (before.hospital_id || own2), `attaching one's own hospital: member record ${JSON.stringify(before)} -> ${JSON.stringify(now)}`); }
          }

          journey('R9 attaching an owned hospital keeps a member\'s branch and fills it only when empty');
          {
            const rec = (u) => rows(`SELECT network_role, hospital_id, is_active FROM ${S}.hospital_network_members WHERE network_id = '${nid}' AND user_id = '${u.id}'`)[0];
            for (const [label, role, start, asMember] of [['a director with a branch', 'hospital_director', h1, true], ['staff with a branch', 'hospital_staff', h8, true], ['an auditor with no branch', 'auditor', null, true], ['an owner who is not yet a member', null, null, false]]) {
              const u = await mkVet();
              if (asMember) await works(`add ${label}`, 'POST', `/hospital-networks/${nid}/members`, apiBoss.token, { userId: u.id, networkRole: role, hospitalId: start });
              const hx = idOf(await works(`${label} owns a hospital`, 'POST', '/vet-hospitals', u.token, { name: `Q9 Owned ${label} ${Date.now()}`, hospitalType: 'clinic', address: '3 Road', city: 'Kochi', state: 'Kerala', country: 'IN', phone: '9000000015' }));
              const r = await call('POST', `/hospital-networks/${nid}/hospitals/${hx}`, admin.token, {});
              const m = rec(u);
              check(r.status < 300 && m?.is_active === true && m.hospital_id === (start || hx) && m.network_role === (role || 'hospital_staff') && (await hospitalsOf()).some((h) => h.id === hx), `attach with ${label}: ${brief(r)} record ${JSON.stringify(m)} expected hospital ${start ? 'unchanged' : 'the attached one'}`);
              const again = await call('POST', `/hospital-networks/${nid}/hospitals/${hx}`, admin.token, {});
              check(again.status < 300 && rec(u).hospital_id === (start || hx), `attaching the same hospital again: ${brief(again)} ${JSON.stringify(rec(u))}`);
            }
          }

          journey('R8 a removed branch is gone from the hospital list, the pickers and the referral and transfer rules');
          {
            removedId = await branch(apiBoss, nid, 'Removed Twelve'); removedName = hname(removedId);
            const m = await mkVet(); await works('a member works at it', 'POST', `/hospital-networks/${nid}/members`, apiBoss.token, { userId: m.id, networkRole: 'hospital_staff', hospitalId: removedId });
            const p = await enrolAt('Q8 Removed Patient', h1);
            await works('remove it', 'DELETE', `/hospital-networks/${nid}/branch-hospitals/${removedId}`, apiBoss.token);
            const list = await hospitalsOf(); const raw = await call('GET', `/hospital-networks/${nid}/hospitals?limit=100`, apiBoss.token);
            check(!list.some((h) => h.id === removedId) && raw.json?.data?.total === list.length, `removed branch listed ${list.some((h) => h.id === removedId)}; total ${raw.json?.data?.total} vs ${list.length} listed`);
            for (const [label, body] of [['to', { toHospitalId: removedId }], ['from', { fromHospitalId: removedId }]]) {
              const r = await call('POST', '/network-referrals', staffVet.token, refBody({ animalId: p.d, ...body }));
              check(r.status === 400 && plain(r), `referral ${label} the removed branch: ${brief(r)}`);
            }
            const tr = await call('POST', `/hospital-networks/${nid}/patient-transfers`, apiBoss.token, { fromHospitalId: h1, toHospitalId: removedId, animalId: p.d, reason: 'To the removed one' });
            check(tr.status === 400 && plain(tr), `transfer to the removed branch: ${brief(tr)}`);
          }

          journey('R9 the five hospital counts use one definition and agree');
          {
            const find = (j) => { const m = JSON.stringify(j || {}).match(/"totalHospitals":"?(\d+)/); return m ? Number(m[1]) : null; };
            const counts = async (who, net) => {
              const listRow = ((await call('GET', '/hospital-networks', who.token)).json?.data || []).find((x) => x.id === net);
              const list = (await call('GET', `/hospital-networks/${net}/hospitals?limit=100`, who.token)).json?.data?.hospitals || [];
              return { list: list.length, networksTable: listRow?.hospitalCount, detail: (await call('GET', `/hospital-networks/${net}`, who.token)).json?.data?.hospitalCount,
                dashboard: find((await call('GET', `/hospital-networks/${net}/dashboard`, who.token)).json), analytics: find((await call('GET', `/hospital-networks/${net}/analytics`, who.token)).json), ids: list.map((h) => h.id) };
            };
            const truth = (net) => rows(`SELECT v.id FROM ${S}.vet_hospitals v WHERE v.is_active IS NOT FALSE AND ((v.branch_network_id = '${net}' AND v.is_network_branch) OR EXISTS (SELECT 1 FROM ${S}.hospital_network_hospitals j WHERE j.hospital_id = v.id AND j.network_id = '${net}' AND j.is_active))`).map((x) => x.id);
            // a busy network: staffless, attached and removed branches, and a member record pointing outside
            const lm = await mkVet(); await works('a member', 'POST', `/hospital-networks/${nid}/members`, apiBoss.token, { userId: lm.id, networkRole: 'hospital_staff', hospitalId: null });
            sql(`UPDATE hospital_network_members SET hospital_id = '${foreign}' WHERE network_id = '${nid}' AND user_id = '${lm.id}'`);
            for (const [who, u] of [['network admin', apiBoss], ['platform admin', admin]]) {
              const c = await counts(u, nid); const n = truth(nid).length; const { ids, ...seen } = c;
              note(`R9 counts for the busy network (${who}): ${JSON.stringify(seen)} truth ${n}`);
              check(Object.values(seen).every((x) => x === n) && !ids.includes(foreign), `${who}: counts differ ${JSON.stringify(seen)} truth ${n}`);
            }
            const mine = find((await call('GET', '/dashboard/corporate', apiBoss.token)).json);
            const myNets = rows(`SELECT DISTINCT network_id FROM ${S}.hospital_network_members WHERE user_id = '${apiBoss.id}' AND is_active AND (valid_until IS NULL OR valid_until > NOW())`).map((x) => x.network_id);
            const sum = new Set(myNets.flatMap((x) => truth(x))).size;
            check(mine === sum, `corporate dashboard of the network admin shows ${mine}, truth ${sum} over ${myNets.length} network(s)`);
            sql(`UPDATE hospital_network_members SET hospital_id = NULL WHERE network_id = '${nid}' AND user_id = '${lm.id}'`);
            // a corporate admin with two fresh networks: 2 + 1 hospitals after one removal, one of them staffless, a pointer outside
            const c2 = await signUp('pet_owner', 'corporate_admin');
            const na = idOf(await works('first network', 'POST', '/hospital-networks', c2.token, { name: `Q9 Count A ${Date.now()}` }));
            const nb = idOf(await works('second network', 'POST', '/hospital-networks', c2.token, { name: `Q9 Count B ${Date.now()}` }));
            const z = async (who, net) => { const c = await counts(who, net); const cd = find((await call('GET', '/dashboard/corporate', who.token)).json); return { ...c, ids: undefined, corporate: cd }; };
            const empty = await z(c2, na);
            check(['list', 'networksTable', 'detail', 'dashboard', 'analytics', 'corporate'].every((k) => empty[k] === 0), `a network with no hospital: ${JSON.stringify(empty)}`);
            await branch(c2, na, 'Count One'); await branch(c2, na, 'Count Two'); const x3 = await branch(c2, na, 'Count Gone'); await branch(c2, nb, 'Count Bee');
            const pm = await mkVet(); await works('member at the branch to be removed', 'POST', `/hospital-networks/${na}/members`, c2.token, { userId: pm.id, networkRole: 'hospital_staff', hospitalId: x3 });
            await works('remove it', 'DELETE', `/hospital-networks/${na}/branch-hospitals/${x3}`, c2.token);
            const pm2 = await mkVet(); await works('member', 'POST', `/hospital-networks/${na}/members`, c2.token, { userId: pm2.id, networkRole: 'hospital_staff', hospitalId: null });
            sql(`UPDATE hospital_network_members SET hospital_id = '${foreign}' WHERE network_id = '${na}' AND user_id = '${pm2.id}'`);
            const A9 = await z(c2, na); const B9 = await counts(c2, nb);
            note(`R9 fresh networks: A ${JSON.stringify(A9)} B ${JSON.stringify({ ...B9, ids: undefined })}`);
            check(['list', 'networksTable', 'detail', 'dashboard', 'analytics'].every((k) => A9[k] === 2 && B9[k] === 1) && A9.corporate === 3, `expected 2 in A, 1 in B, 3 on the corporate dashboard: A ${JSON.stringify(A9)} B ${JSON.stringify({ ...B9, ids: undefined })}`);
          }
          } catch (e) { check(false, `R8 API journeys threw: ${String(e.stack || e.message).slice(0, 600)}`); }

          // ── real browser, desktop and a 390px phone ──
          let browser = null;
          try {
            const { chromium } = require(path.join(ROOT, 'frontend', 'node_modules', 'playwright'));
            browser = await chromium.launch({ headless: true });
            const SIZES = [['desktop', { viewport: { width: 1366, height: 900 } }], ['phone 390px', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }]];
            const overflow = [];
            const ui = async (who, size, fn) => {
              const login = await http('POST', `${apiBase}/auth/login`, { email: who.email, password: 'Password1' });
              const user = login.json?.data?.user || {}; if (!user.roles?.length) user.roles = [user.role];
              const ctx = await browser.newContext(size);
              await ctx.addInitScript(([tk, us]) => { if (!sessionStorage.getItem('jt')) { localStorage.setItem('authToken', tk); localStorage.setItem('authUser', us); localStorage.setItem('i18nextLng', 'en'); sessionStorage.setItem('jt', '1'); } }, [login.json?.data?.token, JSON.stringify(user)]);
              const page = await ctx.newPage();
              page.setDefaultTimeout(30000);
              const out = { errors: [], api: [] };
              page.on('pageerror', (e) => out.errors.push(String(e.message).slice(0, 200)));
              page.on('console', (m) => { if (m.type() === 'error' && /TypeError|Cannot read|is not a function/.test(m.text())) out.errors.push(m.text().split('\n')[0].slice(0, 200)); });
              page.on('response', (res) => { const q = res.request(); if (res.url().includes('/api/v1/')) out.api.push({ m: q.method(), u: res.url().split('/api/v1')[1], s: res.status(), body: q.postData() }); });
              try { await fn(page, out); } catch (err) { out.stepError = String(err.message).split('\n').slice(0, 6).join(' ').slice(0, 450); }
              out.text = (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ');
              out.crashed = /Something went wrong An unexpected error/.test(out.text);
              out.wide = await page.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth).catch(() => 0);
              await ctx.close();
              return out;
            };
            const verdict = (label, o, ok, extra = '') => {
              if (o.wide > 4) overflow.push(`${label}: page ${o.wide}px wider than the screen`);
              check(ok && !o.crashed && o.errors.length === 0, `${label}: ${extra} crashed ${o.crashed}; page errors ${JSON.stringify(o.errors.slice(0, 2))}; step ${o.stepError || 'ok'}; failed calls ${JSON.stringify(o.api.filter((x) => x.s >= 400).map((x) => `${x.m} ${x.u} ${x.s}`).slice(0, 4))}; page ends "${o.text.slice(-220)}"`);
            };
            const posted = (o, re, method = 'POST') => o.api.filter((x) => x.m === method && re.test(x.u));
            const seeText = async (page, text, ms = 15000) => { await page.getByText(text, { exact: false }).first().waitFor({ timeout: ms }); return true; };
            const netName = () => rows(`SELECT name FROM ${S}.hospital_networks WHERE id = '${nid}'`)[0].name;
            const openReferrals = async (page) => {
              await page.goto(`http://127.0.0.1:${port}/hospital-networks`, { waitUntil: 'domcontentloaded' });
              const row = page.locator('tr', { hasText: netName() }).first();
              await row.waitFor();
              await row.locator('.hn-actions button').first().click();
              await page.waitForTimeout(2500);
              await page.locator('.module-tab', { hasText: 'Referrals' }).first().click();
              await page.waitForTimeout(2000);
            };
            const pickPatient = async (scope, page, name) => {
              await scope.getByPlaceholder(/./).first().fill(name);
              await page.locator('.hn-pick-list button', { hasText: name }).first().click();
              await page.waitForTimeout(500);
            };

            journey('R8 browser 1: Hospital Networks > Referrals > New referral, full submit');
            for (const [sz, size] of SIZES) {
              const p = await enrolAt(`Q8 Ref ${sz.split(' ')[0]} Dog`, h1);
              let ok = false; let filled = ''; let removedOffered = null;
              const o = await ui(apiBoss, size, async (page) => {
                await openReferrals(page);
                await page.locator('.hn-tab-content button.module-btn.primary', { hasText: 'Create Referral' }).first().click();
                const form = page.locator('form', { has: page.locator('#create-referral-from') });
                await form.waitFor();
                await page.waitForTimeout(1500);
                removedOffered = (await form.locator('select option').allInnerTexts()).includes(removedName);
                await pickPatient(form, page, p.name);
                filled = await page.locator('#create-referral-from').inputValue();
                await form.locator('select').nth(1).selectOption(h2);
                await form.locator('textarea').first().fill('Needs specialist surgery');
                await form.locator('button[type="submit"]').click();
                ok = await seeText(page, 'Referral sent successfully');
                await page.waitForTimeout(2500);
                await seeText(page, p.name);
              });
              const row = rows(`SELECT from_hospital_id, to_hospital_id, reason FROM ${S}.network_referrals WHERE network_id = '${nid}' AND animal_id = '${p.d}'`);
              verdict(`${sz}: new referral`, o, ok && filled === h1 && removedOffered === false && row.length === 1 && row[0].from_hospital_id === h1 && row[0].to_hospital_id === h2 && posted(o, /^\/network-referrals$/).some((x) => x.s < 300) && o.text.includes(p.name),
                `success shown ${ok}; sending hospital pre-filled ${filled === h1}; removed branch offered ${removedOffered}; saved rows ${row.length}; requests ${JSON.stringify(posted(o, /network-referrals$/).map((x) => x.s))}; patient visible in list ${o.text.includes(p.name)};`);
            }

            journey('R8 browser 2: Consultation Room > Refer to Network Hospital, full submit');
            for (const [sz, size] of SIZES) {
              const o0 = await signUp('pet_owner'); const nm = `Q8 Room ${sz.split(' ')[0]} Dog`;
              const d = idOf(await works('owner registers the dog', 'POST', '/animals', o0.token, { name: nm, species: 'Dog', gender: 'female' }));
              const bid = book(o0.id, staffVet.id, 'animal_id', d);
              const cid = idOf(await works('vet is in a consultation from the appointment', 'POST', '/consultations', staffVet.token, cons(staffVet.id, { bookingId: bid })));
              let ok = false; let removedOffered = null;
              const o = await ui(staffVet, size, async (page) => {
                await page.goto(`http://127.0.0.1:${port}/doctor/consultation-room/${cid}`, { waitUntil: 'domcontentloaded' });
                await page.getByRole('button', { name: /Refer to Network Hospital/ }).first().click({ timeout: 45000 });
                await page.getByText('Refer Patient to Network Hospital').first().waitFor();
                await page.waitForTimeout(2000);
                const form = page.locator('form', { has: page.locator('#referral-from') });
                await form.locator('select').first().selectOption(nid);
                await page.waitForTimeout(2500);
                removedOffered = (await form.locator('#referral-from option').allInnerTexts()).includes(removedName);
                await page.locator('#referral-from').selectOption(h1);
                await form.locator('select').nth(2).selectOption(h2);
                await form.locator('textarea').first().fill('Needs specialist surgery');
                await form.locator('button[type="submit"]').click();
                ok = await seeText(page, 'Referral sent successfully', 8000);
              });
              const row = rows(`SELECT from_hospital_id, to_hospital_id, consultation_id, from_vet_id FROM ${S}.network_referrals WHERE network_id = '${nid}' AND animal_id = '${d}'`);
              verdict(`${sz}: consultation room referral`, o, ok && removedOffered === false && row.length === 1 && row[0].from_hospital_id === h1 && row[0].to_hospital_id === h2 && row[0].consultation_id === cid && posted(o, /^\/network-referrals$/).some((x) => x.s < 300), `success shown ${ok}; removed branch offered ${removedOffered}; saved ${JSON.stringify(row)}; requests ${JSON.stringify(posted(o, /network-referrals$/).map((x) => x.s))};`);
              const seen = await call('GET', `/network-referrals?networkId=${nid}`, apiBoss.token);
              check(JSON.stringify(seen.json || {}).includes(nm), `${sz}: the network does not see the referral sent from the room`);
            }

            journey('R8 browser 3: Start a transfer, full submit, then Complete (ORPH-103)');
            for (const [sz, size] of SIZES) {
              const p = await enrolAt(`Q8 Move ${sz.split(' ')[0]} Dog`, h1);
              let started = false; let completed = false; let from = ''; let removedOffered = null;
              const o = await ui(apiBoss, size, async (page) => {
                await openReferrals(page);
                await page.getByRole('button', { name: /Start a transfer/ }).first().click();
                const modal = page.locator('.hn-modal', { hasText: 'Move a patient to another hospital' });
                await modal.waitFor({ timeout: 10000 });
                await page.waitForTimeout(1500);
                removedOffered = (await modal.locator('select option').allInnerTexts()).includes(removedName);
                await pickPatient(modal, page, p.name);
                from = await modal.locator('select').first().inputValue();
                await modal.locator('select').nth(1).selectOption(h8);
                await modal.locator('input[maxlength="300"]').fill('Needs the other branch');
                await modal.locator('button[type="submit"]').click();
                started = await seeText(page, 'Transfer started');
                await page.waitForTimeout(2000);
                const row = page.locator('tr', { hasText: p.name }).first();
                await row.getByRole('button', { name: /Complete/ }).click();
                completed = await seeText(page, `${p.name} is now at`);
                await page.waitForTimeout(1500);
              });
              const st = rows(`SELECT status FROM ${S}.network_referrals WHERE network_id = '${nid}' AND animal_id = '${p.d}' AND referral_type = 'transfer'`).map((x) => x.status);
              const at = rows(`SELECT hospital_id FROM ${S}.animal_care_contexts WHERE id = '${p.ctx}'`)[0].hospital_id;
              const told = rows(`SELECT COUNT(*)::int AS n FROM ${S}.notifications WHERE user_id = '${p.o.id}' AND title ILIKE '%moved to%'`)[0].n;
              verdict(`${sz}: transfer`, o, started && completed && from === h1 && removedOffered === false && JSON.stringify(st) === '["completed"]' && at === h8 && told === 1, `started ${started}; completed ${completed}; from pre-filled ${from === h1}; removed branch offered ${removedOffered}; transfer ${JSON.stringify(st)}; patient now at the new branch ${at === h8}; owner told ${told};`);
            }

            journey('R8 browser 4: Herd Medical, the vaccine protocol list fills for the chosen animal');
            {
              const F = await mkFarm('Q8 Herd');
              const species = rows(`SELECT species FROM ${S}.animals WHERE id = '${F.cow}'`)[0].species;
              const want = (await call('GET', `/vaccine-protocols?species=${encodeURIComponent(species)}&activeOnly=true`, F.owner.token)).json?.data || [];
              check(want.length > 0, `no vaccine protocol exists for ${species}, so the list cannot be proven`);
              const farmDoc = await mkVet(); member(F.ent, farmDoc, 'farm_vet');
              for (const [sz, size] of SIZES) for (const [who, u] of (sz === 'desktop' ? [['farmer', F.owner], ['farm vet', farmDoc]] : [['farmer', F.owner]])) {
                let options = -1; let hint = '';
                const o = await ui(u, size, async (page) => {
                  await page.goto(`http://127.0.0.1:${port}/herd-medical`, { waitUntil: 'domcontentloaded' });
                  const sel = page.locator('.enterprise-selector select');
                  await sel.waitFor(); await page.waitForTimeout(2000);
                  await sel.selectOption(F.ent);
                  await page.getByRole('button', { name: 'Add Vaccination' }).first().click();
                  const modal = page.locator('.hm-modal');
                  await modal.waitFor();
                  await modal.locator('select', { has: page.locator(`option[value="${F.cow}"]`) }).first().selectOption(F.cow);
                  await modal.locator('.hm-protocol-hint').waitFor({ timeout: 15000 });
                  hint = await modal.locator('.hm-protocol-hint').innerText();
                  options = await page.locator('#vaccine-protocol-datalist option').count();
                });
                verdict(`${sz} ${who}: vaccine protocols`, o, options === want.length && posted(o, /^\/vaccine-protocols/, 'GET').some((x) => x.s === 200), `protocols offered ${options} (server has ${want.length} for ${species}); hint "${hint}";`);
              }
            }

            journey('R8 browser 5: Vaccination Passport loads the person\'s animals');
            {
              const po = await signUp('pet_owner'); for (const n of ['Q8 Pass Alpha', 'Q8 Pass Beta']) await works('pet', 'POST', '/animals', po.token, { name: n, species: 'Dog', gender: 'female' });
              const F = await mkFarm('Q8 Passport');
              const pv = await mkVet(); await works('the vet\'s own pet', 'POST', '/animals', pv.token, { name: 'Q8 Vet Pet', species: 'Dog', gender: 'female' });
              for (const [sz, size] of SIZES) for (const [who, u] of [['pet owner', po], ['farmer', F.owner], ['vet (own pet)', pv], ['admin', admin]]) {
                const api = (await call('GET', '/animals?limit=500', u.token)).json?.data?.animals || [];
                const expect = api.slice(0, 2).map((a) => a.name);
                let missing = expect;
                const o = await ui(u, size, async (page) => {
                  await page.goto(`http://127.0.0.1:${port}/vaccination-passport`, { waitUntil: 'domcontentloaded' });
                  if (expect.length) await seeText(page, expect[0], 40000);
                  await page.waitForTimeout(2000);
                  const body = await page.locator('body').innerText();
                  missing = expect.filter((n) => !body.includes(n));
                });
                verdict(`${sz} ${who}: passport`, o, expect.length > 0 && missing.length === 0, `server returns ${api.length} animals; not on screen: ${JSON.stringify(missing)};`);
              }
            }

            journey('R8 browser 6: Animals > Import CSV, full submit with the result summary');
            {
              for (const [sz, size] of SIZES) {
                const f = await signUp('farmer'); const tag = `Q8 Imp ${sz.split(' ')[0]}`;
                const csv = `name,species,breed,gender\n${tag} One,Cattle,Gir,female\n${tag} Two,Cattle,Gir,male\n${tag} NoSpecies,,,female\n`;
                let preview = false; let results = ''; let listed = false;
                const o = await ui(f, size, async (page) => {
                  await page.goto(`http://127.0.0.1:${port}/animals`, { waitUntil: 'domcontentloaded' });
                  await page.getByRole('button', { name: /Import CSV/ }).first().click();
                  await page.locator('input[type="file"][accept=".csv"]').setInputFiles({ name: 'animals.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
                  const go = page.getByRole('button', { name: /Import 3 animals/ });
                  await go.waitFor(); preview = true;
                  await go.click();
                  await seeText(page, 'Import Results');
                  results = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
                  results = results.slice(results.indexOf('Import Results'), results.indexOf('Import Results') + 220);
                  await page.getByRole('button', { name: /Done/ }).click();
                  listed = await seeText(page, `${tag} One`);
                });
                const saved = rows(`SELECT COUNT(*)::int AS n FROM ${S}.animals WHERE owner_id = '${f.id}'`)[0].n;
                verdict(`${sz} farmer: CSV import`, o, preview && listed && saved === 2 && /\b2 Animals Created\b/i.test(results) && /\b1 Failed\b/i.test(results) && results.includes(`${tag} NoSpecies`) && posted(o, /^\/animals\/bulk-import$/).some((x) => x.s === 200), `preview ${preview}; summary "${results}"; saved ${saved}; imported animal in the list ${listed};`);
              }
              const po = await signUp('pet_owner'); const vt = await mkVet(); const fm = await signUp('farmer');
              const buttons = {};
              for (const [who, u] of [['admin', admin], ['pet owner', po], ['vet', vt], ['farmer', fm]]) {
                const o = await ui(u, SIZES[0][1], async (page, out) => { await page.goto(`http://127.0.0.1:${port}/animals`, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(6000); out.btn = await page.getByRole('button', { name: /Import CSV/ }).count(); });
                const srv = await call('POST', '/animals/bulk-import', u.token, { animals: [{ name: `Q8 Role ${who}`, species: 'Cattle', gender: 'female' }] });
                buttons[who] = { seesButton: o.btn > 0, server: srv.status };
                if (srv.status >= 400) check(plain(srv), `${who} refused with: ${brief(srv)}`);
                check(!o.crashed && o.errors.length === 0, `${who} /animals page: ${JSON.stringify(o.errors)}`);
              }
              note(`R8 CSV import by role (button shown / server answer): ${JSON.stringify(buttons)}`);
              check(buttons.farmer.seesButton && buttons.farmer.server === 200 && !buttons['pet owner'].seesButton && buttons['pet owner'].server === 403 && !buttons.vet.seesButton && buttons.vet.server === 403 && buttons.admin.server === 200, `role rules: ${JSON.stringify(buttons)}`);
              const bad = await call('POST', '/animals/bulk-import', fm.token, { animals: [{ name: 'Q8 BadDate', species: 'Cattle', gender: 'female', dateOfBirth: '31/31/2020' }, { name: 'Q8 BadGender', species: 'Cattle', gender: 'cow' }] });
              const errs = bad.json?.data?.errors || [];
              note(`R8 CSV result lines for a bad date and a bad gender: ${JSON.stringify(errs)} (created ${bad.json?.data?.created})`);
              check(errs.every((m) => !/syntax|violates|constraint|relation|column|out of range|invalid input/i.test(m)), `the import summary shows raw database text to the farmer: ${JSON.stringify(errs)}  [POST /animals/bulk-import pushes err.message]`);
            }

            journey('R8 browser 7: Admin > Disputes > Resolve, full submit');
            for (const [sz, size] of SIZES) {
              const rep = await signUp('pet_owner'); const subject = `Q8 Dispute ${sz.split(' ')[0]} ${Date.now()}`;
              const made = await works('a pet owner reports a dispute', 'POST', '/disputes', rep.token, { subject, description: 'Charged twice', disputeType: 'billing' });
              const did = idOf(made);
              let loaded = false;
              const o = await ui(admin, size, async (page) => {
                await page.goto(`http://127.0.0.1:${port}/admin/disputes`, { waitUntil: 'domcontentloaded' });
                const row = page.locator('tr', { hasText: subject }).first();
                await row.waitFor(); loaded = true;
                await row.getByRole('button', { name: /Resolve/ }).click();
                const modal = page.locator('.edit-form-modal');
                await modal.locator('textarea').fill('Q8 refunded the second charge');
                await modal.locator('button.module-btn.primary').click();
                await modal.waitFor({ state: 'detached' });
                await page.locator('tr', { hasText: subject }).getByText('Q8 refunded the second charge').first().waitFor();
              });
              const st = rows(`SELECT status, resolution, resolved_by FROM ${S}.disputes WHERE id = '${did}'`)[0];
              const mine = await call('GET', '/disputes', rep.token);
              verdict(`${sz} admin: resolve dispute`, o, loaded && st.status === 'resolved' && st.resolution === 'Q8 refunded the second charge' && st.resolved_by === admin.id && posted(o, /\/resolve$/, 'PUT').some((x) => x.s === 200) && JSON.stringify(mine.json || {}).includes('Q8 refunded'), `listed ${loaded}; saved ${JSON.stringify(st)}; reporter sees it ${JSON.stringify(mine.json || {}).includes('Q8 refunded')};`);
              const no = await call('PUT', `/disputes/${did}/resolve`, rep.token, { resolution: 'mine', status: 'dismissed' });
              check(no.status === 403 && plain(no) && rows(`SELECT resolution FROM ${S}.disputes WHERE id = '${did}'`)[0].resolution === st.resolution, `the reporter resolving their own dispute: ${brief(no)}`);
            }
            note(`R8 phone/desktop pages wider than the screen: ${overflow.length ? [...new Set(overflow)].join(' ; ') : 'none on the pages driven'}`);
          } catch (e) { check(false, `R8 browser journeys threw: ${String(e.stack || e.message).slice(0, 600)}`); }
          finally { if (browser) await browser.close(); }
          void dS; void probeDog;
        }
        } catch (e) { check(false, `P1 journey threw: ${String(e.stack || e.message).slice(0, 600)}`); }
        try {
        journey('N2 month calendar and schedule lists keep the exact dates (first and last day of each month)');
        {
          const cv = await mkVet(); const cp = await signUp('pet_owner');
          await works('Monday hours only', 'POST', '/schedules', cv.token, { dayOfWeek: 'monday', startTime: '09:00', endTime: '17:00', slotDurationMinutes: 30, isAvailable: true });
          const nowD = new Date(); const months = [];
          for (const k of [1, 2, 3, 5]) { const d = new Date(Date.UTC(nowD.getUTCFullYear(), nowD.getUTCMonth() + k, 1)); months.push([d.getUTCFullYear(), d.getUTCMonth() + 1]); }
          const pad = (x) => String(x).padStart(2, '0');
          const specs = months.map(([y, m]) => { const dim = new Date(Date.UTC(y, m, 0)).getUTCDate(); return { y, m, dim, first: `${y}-${pad(m)}-01`, mid: `${y}-${pad(m)}-15`, last: `${y}-${pad(m)}-${pad(dim)}` }; });
          for (const sp of specs) {
            const a1 = await works(`day off on ${sp.first}`, 'POST', '/schedules/date-overrides', cv.token, { overrideDate: sp.first, overrideType: 'unavailable', reason: 'QCAL-first' });
            check(dataOf(a1)?.overrideDate === sp.first, `create returns overrideDate ${JSON.stringify(dataOf(a1)?.overrideDate)} for ${sp.first}`);
            const a2 = await works(`days off (bulk) on ${sp.last}`, 'POST', '/schedules/date-overrides/bulk', cv.token, { dates: [sp.last], overrideType: 'unavailable', reason: 'QCAL-last' });
            check(dataOf(a2)?.[0]?.overrideDate === sp.last, `bulk create returns ${JSON.stringify(dataOf(a2)?.[0]?.overrideDate)} for ${sp.last}`);
            await works('custom hours mid month', 'POST', '/schedules/date-overrides', cv.token, { overrideDate: sp.mid, overrideType: 'custom_hours', startTime: '09:00', endTime: '11:00', slotDuration: 30, reason: 'QCAL-mid' });
            const b1 = await works(`blocked time on ${sp.last}`, 'POST', '/schedules/blocked-slots', cv.token, { blockDate: sp.last, startTime: '12:00', endTime: '13:00', reason: 'QCAL-block' });
            check(dataOf(b1)?.blockDate === sp.last, `blocked slot create returns ${JSON.stringify(dataOf(b1)?.blockDate)} for ${sp.last}`);
          }
          const wanted = specs.flatMap((s) => [s.first, s.mid, s.last]).sort();
          const verifyOn = async (base, tz) => {
            const get = (u, tok) => http('GET', `${base}${u}`, null, tok);
            const lo = await get('/schedules/date-overrides/me', cv.token);
            const got = (lo.json?.data || []).map((o) => o.overrideDate).sort();
            check(JSON.stringify(got) === JSON.stringify(wanted), `[${tz}] doctor's list dates ${JSON.stringify(got)} expected ${JSON.stringify(wanted)}`);
            const adm = await get(`/schedules/date-overrides/vet/${cv.id}?fromDate=${specs[0].first}&toDate=${specs[0].last}`, admin.token);
            check(JSON.stringify((adm.json?.data || []).map((o) => o.overrideDate).sort()) === JSON.stringify([specs[0].first, specs[0].mid, specs[0].last]), `[${tz}] admin range list: ${brief(adm)}`);
            const lb = await get('/schedules/blocked-slots/me', cv.token);
            check(JSON.stringify((lb.json?.data || []).map((o) => o.blockDate).sort()) === JSON.stringify(specs.map((s) => s.last).sort()), `[${tz}] blocked list: ${brief(lb)}`);
            for (const sp of specs) {
              for (const [who, tok, key, reasons] of [['doctor', cv.token, 'me', true], ['admin', admin.token, cv.id, true], ['patient', cp.token, cv.id, false]]) {
                const r = await get(`/availability/${key}/monthly/summary?year=${sp.y}&month=${sp.m}`, tok);
                const days = r.json?.data || [];
                const wrong = [];
                if (days.length !== sp.dim || days[0]?.date !== sp.first || days[days.length - 1]?.date !== sp.last) wrong.push(`${days.length} days ${days[0]?.date}..${days[days.length - 1]?.date}`);
                for (let i = 0; i < days.length; i++) {
                  const date = `${sp.y}-${pad(sp.m)}-${pad(i + 1)}`;
                  const want = date === sp.first || date === sp.last ? 'unavailable' : date === sp.mid ? 'custom' : new Date(`${date}T00:00:00Z`).getUTCDay() === 1 ? 'available' : 'no_schedule';
                  if (days[i].date !== date || days[i].status !== want) wrong.push(`${days[i].date}=${days[i].status} (want ${date}=${want})`);
                }
                const txt = JSON.stringify(days);
                if (reasons && !(txt.includes('QCAL-first') && txt.includes('QCAL-last') && txt.includes('QCAL-mid'))) wrong.push('reasons missing');
                if (!reasons && txt.includes('QCAL')) wrong.push('a patient sees the private reason');
                check(wrong.length === 0, `[${tz}] ${who} ${sp.y}-${pad(sp.m)}: ${wrong.slice(0, 4).join('; ')}`);
              }
              for (const date of [sp.first, sp.last]) { const av = await get(`/availability/${cv.id}/${date}`, cp.token); check(av.json?.data?.dayOff === true && (av.json?.data?.slots || []).length === 0 && !JSON.stringify(av.json).includes('QCAL'), `[${tz}] slots on ${date}: ${brief(av)}`); }
              const bks = count('bookings');
              const bkr = await http('POST', `${base}/bookings`, { veterinarianId: cv.id, scheduledDate: sp.last, timeSlotStart: '10:00', timeSlotEnd: '10:30', bookingType: 'video_call', reasonForVisit: 'Calendar check' }, cp.token);
              check([400, 409].includes(bkr.status) && count('bookings') === bks, `[${tz}] booking on the last day off ${sp.last}: ${brief(bkr)}`);
            }
          };
          const mainTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
          note(`N2: main server runs with TZ=${process.env.TZ || `(unset, machine zone ${mainTz})`}; database zone ${rows("SELECT current_setting('TimeZone') AS z")[0].z}`);
          await verifyOn(apiBase, `main server ${process.env.TZ || mainTz}`);
          for (const tz of ['UTC', 'America/Los_Angeles', 'Pacific/Auckland']) { // main server = machine zone Asia/Kolkata
            const port3 = await freePort(); let log3 = '';
            secondProc = spawn(process.execPath, [distEntry], { cwd: BACKEND, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'], env: { ...globalThis.__serverEnv, SEED_ON_STARTUP: 'false', PORT: String(port3), TZ: tz } });
            secondProc.stdout.on('data', (d) => { log3 += d.toString(); }); secondProc.stderr.on('data', (d) => { log3 += d.toString(); });
            let up3 = false;
            for (let i = 0; i < 600 && !up3; i++) { try { up3 = (await fetch(`http://127.0.0.1:${port3}/api/v1/health`)).status === 200; } catch { /* booting */ } if (!up3) await sleep(1000); }
            if (check(up3, `the ${tz} server never started: ${log3.split('\n').slice(-5).join(' | ').slice(0, 300)}`)) {
              await sleep(8000);
              const base3 = `http://127.0.0.1:${port3}/api/v1`;
              await verifyOn(base3, tz);
              const extra = `${specs[0].y}-${pad(specs[0].m)}-20`;
              const w = await http('POST', `${base3}/schedules/date-overrides`, { overrideDate: extra, overrideType: 'unavailable' }, cv.token);
              const stored = rows(`SELECT override_date::text AS d FROM ${S}.vet_date_overrides WHERE veterinarian_id = '${cv.id}' AND override_date = '${extra}'`)[0]?.d;
              check(w.status === 201 && w.json?.data?.overrideDate === extra && stored === extra, `[${tz}] a day off saved on that server moved: returned ${w.json?.data?.overrideDate}, stored ${stored}`);
              sql(`DELETE FROM vet_date_overrides WHERE veterinarian_id = '${cv.id}' AND override_date = '${extra}'`);
            }
            serverLog += log3.split('\n').filter((l) => /does not exist|syntax error|invalid input syntax|operator does not exist/i.test(l)).join('\n');
            killTree(secondProc); secondProc = null;
          }
        }

        } catch (e) { check(false, `N2 journey threw: ${String(e.stack || e.message).slice(0, 500)}`); }
        finally { if (secondProc) { killTree(secondProc); secondProc = null; } }
        // ── the forged-consultation route into "my client" (last: it deliberately tries to connect the unconnected vet) ──
        journey('A5/B/A6 an unconnected vet cannot make themselves connected by naming a person in POST /consultations');
        const forgeVet = await signUp('veterinarian');
        const cBefore = count('consultations');
        const forged = await call('POST', '/consultations', forgeVet.token, { veterinarianId: forgeVet.id, petOwnerId: victim.id, animalType: 'Dog', symptomDescription: 'No appointment exists for this' });
        check(forged.status === 403 && count('consultations') === cBefore, `a vet with no booking opened a consultation in another person's name: ${brief(forged).slice(0, 180)}  [POST /consultations {veterinarianId: self, petOwnerId: <stranger>, animalType, symptomDescription}]`);
        const fp = await patients(forgeVet.token);
        check(!(fp.json?.data?.users || []).some(x => x.id === victim.id), 'after that, GET /prescriptions/patients shows the person (name and email) to the vet');
        const fl = await call('GET', `/animals?ownerId=${victim.id}`, forgeVet.token);
        check(fl.status === 403, `after that, GET /animals?ownerId= lists the person's animals to the vet (HTTP ${fl.status}, contains the dog: ${JSON.stringify(fl.json || {}).includes(dog2)})`);
        const rxB = count('prescriptions');
        const frx = await call('POST', '/prescriptions', forgeVet.token, rxBody({ animalId: dog2, petOwnerId: victim.id }, 'Q forged'));
        check(frx.status === 403 && count('prescriptions') === rxB, `after that, the vet can PRESCRIBE for the person's animal: ${brief(frx).slice(0, 160)}`);
        const forgeVet2 = await signUp('veterinarian');
        const cBefore2 = count('consultations');
        const forgedG = await call('POST', '/consultations', forgeVet2.token, { veterinarianId: forgeVet2.id, petOwnerId: fa.id, groupId: a.g2, animalType: 'Cattle', symptomDescription: 'No appointment exists for this' });
        check(forgedG.status === 403 && count('consultations') === cBefore2, `an unconnected vet opened a consultation on a farm's GROUP by naming the farm owner: ${brief(forgedG).slice(0, 180)}  [POST /consultations {veterinarianId: self, petOwnerId: <farm owner>, groupId, ...}]`);
        const fg = await call('GET', '/vet/animal-groups', forgeVet2.token);
        check((fg.json?.data?.groups || []).length === 0, `after that, GET /vet/animal-groups gives the unconnected vet the herd: ${JSON.stringify((fg.json?.data?.groups || []).map(x => `${x.name} (farm ${x.enterpriseName}, mayPrescribe ${x.mayPrescribe})`))}`);
        const fgr = await call('GET', `/animal-groups/${a.g2}/health-metrics`, forgeVet2.token);
        check(fgr.status === 403, `after that, the unconnected vet reads the herd's health numbers (HTTP ${fgr.status})`);
        const rxG = count('prescriptions');
        const fgrx = await call('POST', '/prescriptions', forgeVet2.token, rxBody({ groupId: a.g2 }, 'Q forged herd'));
        check(fgrx.status === 403 && count('prescriptions') === rxG, `after that, the unconnected vet PRESCRIBES for the herd: ${brief(fgrx).slice(0, 160)}`);
        journey('H nobody can grant THEMSELVES consent on another person\'s animal');
        for (const [who, isVet, sealed] of [['a stranger (pet owner)', false, false], ['an unconnected vet', true, false], ['an unconnected vet, hospital-private animal', true, true]]) {
          const actor = isVet ? await mkVet() : await signUp('pet_owner');
          const d = await newDog('Q Consent Dog');
          if (sealed) seal(d);
          const pre = await call('GET', `/certificates/animal/${d}`, actor.token);
          check(pre.status === 403, `${who}: had access before`);
          const before = count('patient_data_consent');
          const r = await call('POST', '/patient-consent', actor.token, { animalId: d, grantedToUserId: actor.id, consentScope: 'full_history', allowView: true, allowCreateNotes: true, allowPrescribe: true });
          const after = count('patient_data_consent');
          check(r.status >= 400 && after === before, `${who} granted themselves consent on another person's animal: HTTP ${r.status}, patient_data_consent ${before} -> ${after}  [POST /patient-consent {animalId: <not mine>, grantedToUserId: <me>, consentScope, allowCreateNotes: true}]`);
          const read = await call('GET', `/certificates/animal/${d}`, actor.token);
          check(read.status === 403, `${who} then reads the animal (GET /certificates/animal/:id -> ${read.status})`);
          const chat = await call('POST', '/ai-copilot/sessions', actor.token, { title: 'x', animalId: d });
          check(chat.status === 403, `${who} then opens an AI chat on the animal (HTTP ${chat.status})`);
          if (isVet) {
            const mb = count('medical_records');
            const w = await call('POST', '/medical-records', actor.token, { animalId: d, recordType: 'diagnosis', title: 'Planted by self-consent', content: 'x' });
            check(w.status === 403 && count('medical_records') === mb, `${who} then writes a medical record on the animal (HTTP ${w.status})`);
          }
        }
        void g1Booking;
      } catch (e) { problems.push(`[${current}] PHASE 6q threw: ${String(e.stack || e.message).slice(0, 600)}`); }
      finally {
        if (secondProc) killTree(secondProc);
        // The files are removed below, so the listings that showed them must not stay live for the browser sweep (PHASE 7).
        try { sql(`UPDATE marketplace_listings SET status = 'deleted' WHERE seller_id IN (SELECT id FROM users WHERE email LIKE 'verify.q.%')`); } catch { /* reported by the sweep if it matters */ }
        for (const k of madeFiles) { try { fs.rmSync(path.join(BACKEND, 'uploads', k), { force: true }); } catch { /* already gone */ } }
        try { sql(`UPDATE system_settings SET value = 'true' WHERE key = 'payment.enabled'`); } catch { /* reported by the feature-default check */ }
        await new Promise(r => setTimeout(r, 62000));
      }
      const summary = [...journeys.entries()].map(([name, j]) => `${j.failed ? 'FAIL' : 'pass'}  ${name}  (${j.checks - j.failed}/${j.checks})`);
      if (problems.length) {
        fail(`PHASE 6q: ${problems.length} check(s) failed.`, problems);
      } else ok('data-borne ids, vet herd access, uploaded files and review history behave');
      log(`\n   PHASE 6q journeys:\n     ${summary.join('\n     ')}`);
    }

    // ── PHASE 6r: a hospital works only on its own patients (ORPH-238/239), a removed network member stays removed (ORPH-244),
    // a pending booking opens nothing (ORPH-240), bulk import lands on the chosen farm (ORPH-232), my-actions follows the matrix (ORPH-233). ──
    if (serverHealthy && port) {
      step('PHASE 6r Hospital patients, desk guards, removed members, bulk import into a farm, my-actions');
      const apiBase = `http://127.0.0.1:${port}/api/v1`;
      const problems = [];
      const journeys = new Map();
      let current = 'setup';
      const journey = (name) => { current = name; if (!journeys.has(name)) journeys.set(name, { checks: 0, failed: 0 }); };
      journey('setup');
      const check = (cond, text) => { const j = journeys.get(current); j.checks++; if (!cond) { j.failed++; problems.push(`[${current}] ${text}`); } return !!cond; };
      const S = SCHEMA;
      const sql = (q) => psql('verifydb', `SET search_path TO ${SCHEMA}, public; ${q}`);
      const rows = (q) => psqlJson('verifydb', `SELECT * FROM (${q}) jt_q`);
      const uuid = () => require('crypto').randomUUID();
      const count = (t) => Number(rows(`SELECT COUNT(*)::int AS n FROM ${S}.${t}`)[0].n);
      const call = (method, url, tok, body) => http(method, `${apiBase}${url}`, body, tok);
      const codeOf = (r) => r.json?.error?.code || r.json?.code || '';
      const brief = (r) => `HTTP ${r.status} ${JSON.stringify(r.json || {}).slice(0, 220)}`;
      const idOf = (r) => r.json?.data?.id || r.json?.id || null;
      let seq = (Math.floor(Date.now() / 1000) % 100000000) + 230000;
      const signUp = async (role, dbRole) => {
        const email = `verify.r.${role}.${Date.now()}.${seq}@example.com`;
        const body = { firstName: 'Desk', lastName: 'Verify', email, phone: `9${String(seq++).padStart(9, '0')}`, password: 'Password1', confirmPassword: 'Password1', role, acceptTerms: true };
        if (role === 'veterinarian') body.licenseNumber = 'VERIFY-LIC-6R';
        await http('POST', `${apiBase}/auth/register`, body);
        if (dbRole || role === 'veterinarian') sql(`UPDATE users SET ${dbRole ? `role = '${dbRole}', ` : ''}account_status = 'active', is_active = true WHERE email = '${email}';`);
        const login = await http('POST', `${apiBase}/auth/login`, { email, password: 'Password1' });
        return { token: login.json?.data?.token, id: login.json?.data?.user?.id, email };
      };
      try {
        const tag = `R6r${Date.now() % 100000}`;
        const desk = await signUp('pet_owner', 'hospital_staff');   // runs hospital H
        const loner = await signUp('pet_owner', 'hospital_staff');  // works for no hospital
        const doc = await signUp('veterinarian');
        const ownerP = await signUp('pet_owner');
        const ownerQ = await signUp('pet_owner');
        const admin = await signUp('pet_owner', 'admin');
        const farmer = await signUp('farmer');
        const everyone = [desk, loner, doc, ownerP, ownerQ, admin, farmer];
        if (everyone.some(u => !u.token || !u.id)) throw new Error('could not create the PHASE 6r accounts');
        const H = uuid(); const H2 = uuid();
        sql(`INSERT INTO vet_hospitals (id, name, owner_id) VALUES ('${H}', 'Verify 6r Hospital', '${desk.id}'), ('${H2}', 'Verify 6r Other Hospital', '${loner.id}');`);
        const mkAnimal = async (u, name) => idOf(await call('POST', '/animals', u.token, { name, species: 'Dog', gender: 'male', dateOfBirth: '2022-02-02' }));
        const P = await mkAnimal(ownerP, `${tag}Private`);   // not the hospital's patient
        const Q = await mkAnimal(ownerQ, `${tag}Patient`);   // the hospital's patient
        check(P && Q, 'could not create the two animals');
        sql(`INSERT INTO hospital_patients (hospital_id, animal_id, source, added_by) VALUES ('${H}', '${Q}', 'walk_in', '${desk.id}');`);

        journey('H1 desk search finds only the hospital\'s own patients');
        {
          const names = (r) => (r.json?.data || []).map(x => x.name);
          const mine = await call('GET', `/workflow/animals/search?q=${tag}&hospitalId=${H}`, desk.token);
          check(mine.status === 200 && names(mine).some(n => n === `${tag}Patient`) && !names(mine).includes(`${tag}Private`), `desk search should list only the patient: ${brief(mine)}`);
          const none = await call('GET', `/workflow/animals/search?q=${tag}`, loner.token);
          check(none.status === 200 && names(none).length === 0, `staff of another hospital must not find these animals: ${brief(none)}`);
          const foreign = await call('GET', `/workflow/animals/search?q=${tag}&hospitalId=${H}`, loner.token);
          check(foreign.status >= 400 || names(foreign).length === 0, `naming a hospital they do not work for must show nothing: ${brief(foreign)}`);
          const junk = await call('GET', `/workflow/animals/search?q=${tag}&hospitalId=not-an-id`, desk.token);
          check(junk.status === 200 && names(junk).length === 0, `a malformed hospital id shows nothing: ${brief(junk)}`);
        }

        journey('H2 desk actions on a non-patient are refused and save nothing');
        {
          const refuse = async (label, table, method, url, body) => {
            const before = count(table);
            const r = await call(method, url, desk.token, body);
            check(r.status === 403 && codeOf(r) === 'HOSP_NOT_PATIENT', `${label}: expected 403 HOSP_NOT_PATIENT, got ${brief(r)}`);
            check(count(table) === before, `${label}: ${table} changed`);
          };
          await refuse('check-in', 'appointment_queue', 'POST', `/hospitals/${H}/queue/check-in`, { animalId: P });
          await refuse('case', 'workflow_cases', 'POST', `/hospitals/${H}/workflow/cases`, { animalId: P, chiefComplaint: 'x' });
          await refuse('admit', 'inpatient_admissions', 'POST', `/hospitals/${H}/inpatient/admit`, { animalId: P, ownerId: ownerP.id, admissionType: 'boarding' });
          await refuse('referral', 'referrals', 'POST', `/hospitals/${H}/referrals`, { animalId: P, toVetId: doc.id, reason: 'second opinion' });
        }

        journey('H3 the hospital\'s own patient works; the body cannot redirect the hospital or the owner');
        {
          const ci = await call('POST', `/hospitals/${H}/queue/check-in`, desk.token, { animalId: Q, hospitalId: H2, ownerId: ownerP.id });
          check(ci.status === 201 || ci.status === 200, `check-in of the patient: ${brief(ci)}`);
          const row = rows(`SELECT hospital_id, owner_id FROM ${S}.appointment_queue WHERE animal_id = '${Q}' ORDER BY checked_in_at DESC LIMIT 1`)[0];
          check(row && row.hospital_id === H && row.owner_id === ownerQ.id, `the saved visit must belong to the URL hospital and the animal's own owner: ${JSON.stringify(row)}`);
          const again = await call('POST', `/hospitals/${H}/queue/check-in`, desk.token, { animalId: Q });
          check(again.status >= 400 && codeOf(again) === 'HOSP_ALREADY_QUEUED', `a second check-in today: ${brief(again)}`);
          const adm = await call('POST', `/hospitals/${H}/inpatient/admit`, desk.token, { animalId: Q, ownerId: ownerP.id, admissionType: 'boarding', admittedBy: ownerP.id });
          check(adm.status === 201 || adm.status === 200, `admission of the patient: ${brief(adm)}`);
          const arow = rows(`SELECT owner_id, admitted_by FROM ${S}.inpatient_admissions WHERE animal_id = '${Q}' AND hospital_id = '${H}'`)[0];
          check(arow && arow.owner_id === ownerQ.id && arow.admitted_by === desk.id, `admission owner / admitter come from the server: ${JSON.stringify(arow)}`);
          const adm2 = await call('POST', `/hospitals/${H}/inpatient/admit`, desk.token, { animalId: Q, ownerId: ownerQ.id, admissionType: 'boarding' });
          check(adm2.status >= 400 && codeOf(adm2) === 'HOSP_ALREADY_ADMITTED', `a second admission: ${brief(adm2)}`);
          const self = await call('POST', `/hospitals/${H}/referrals`, doc.token, { animalId: Q, toVetId: doc.id, reason: 'x' });
          check(self.status >= 400, `a doctor who does not work for the hospital is refused: ${brief(self)}`);
        }

        journey('H4 a vet is connected only by a confirmed appointment (or one completed in the last 30 days)');
        {
          const bk = uuid();
          sql(`INSERT INTO bookings (id, pet_owner_id, veterinarian_id, animal_id, scheduled_date, time_slot_start, time_slot_end, status) VALUES ('${bk}', '${ownerP.id}', '${doc.id}', '${P}', (now() AT TIME ZONE $tz$Asia/Kolkata$tz$)::date, '06:05', '23:59', 'pending');`);
          // (an UPDATE would reset updated_at through the table's trigger, so a completed booking of a given age is inserted)
          const fresh = (status, ageDays) => `DELETE FROM bookings WHERE id = '${bk}'; INSERT INTO bookings (id, pet_owner_id, veterinarian_id, animal_id, scheduled_date, time_slot_start, time_slot_end, status, updated_at) VALUES ('${bk}', '${ownerP.id}', '${doc.id}', '${P}', (now() AT TIME ZONE $tz$Asia/Kolkata$tz$)::date, '06:05', '23:59', '${status}', NOW() - INTERVAL '${ageDays} days');`;
          const opens = async (state, set, want) => {
            sql(set.startsWith('DELETE') ? set : `UPDATE bookings SET ${set} WHERE id = '${bk}';`);
            const r = await call('GET', `/animals/${P}/hospital-visits`, doc.token);
            check(want ? r.status === 200 : r.status === 403, `${state}: the vet ${want ? 'should open' : 'must not open'} the animal: ${brief(r)}`);
          };
          await opens('pending', "status = 'pending'", false);
          await opens('cancelled', "status = 'cancelled'", false);
          await opens('missed', "status = 'missed'", false);
          await opens('confirmed', "status = 'confirmed'", true);
          await opens('completed 5 days ago', fresh('completed', 5), true);
          await opens('completed 40 days ago', fresh('completed', 40), false);
          // the same rule for the vet's client list and the hospital's patient rule
          await opens('pending again', fresh('pending', 0), false);
          const picker = await call('GET', `/animals?limit=100`, doc.token);
          check(!JSON.stringify(picker.json || {}).includes(P), `a vet with only a pending request lists the animal among theirs: ${brief(picker)}`);
        }

        journey('H5 attaching a hospital never re-activates a removed network member');
        {
          const net = uuid(); const hx = uuid(); const gone = await signUp('pet_owner', 'hospital_staff');
          sql(`INSERT INTO hospital_networks (id, name) VALUES ('${net}', 'Verify 6r Network');
               INSERT INTO vet_hospitals (id, name, owner_id) VALUES ('${hx}', 'Verify 6r Branch', '${gone.id}');
               INSERT INTO hospital_network_members (network_id, user_id, network_role, is_active) VALUES ('${net}', '${gone.id}', 'hospital_staff', false);`);
          const r = await call('POST', `/hospital-networks/${net}/hospitals/${hx}`, admin.token);
          check(r.status < 400, `the platform admin attaches the hospital: ${brief(r)}`);
          const m = rows(`SELECT is_active FROM ${S}.hospital_network_members WHERE network_id = '${net}' AND user_id = '${gone.id}'`)[0];
          check(m && m.is_active === false, `the removed member must stay removed: ${JSON.stringify(m)}`);

          journey('H6 my-actions follows the network matrix and refuses non-members');
          const mem = await signUp('pet_owner', 'hospital_staff');
          sql(`INSERT INTO hospital_network_members (network_id, user_id, network_role, is_active) VALUES ('${net}', '${mem.id}', 'hospital_staff', true);`);
          const mine = await call('GET', `/hospital-networks/${net}/my-actions`, mem.token);
          check(mine.status === 200 && mine.json?.data?.actions && typeof mine.json.data.actions === 'object', `a member reads their actions: ${brief(mine)}`);
          const outsider = await call('GET', `/hospital-networks/${net}/my-actions`, farmer.token);
          check(outsider.status === 404 || outsider.status === 403, `a non-member is refused: ${brief(outsider)}`);
        }

        journey('H7 bulk import lands on the chosen farm, and says which row and field is wrong');
        {
          const E = uuid();
          sql(`INSERT INTO enterprises (id, name, enterprise_type, owner_id) VALUES ('${E}', 'Verify 6r Farm', 'dairy', '${farmer.id}');`);
          const ok = await call('POST', '/animals/bulk-import', farmer.token, { enterpriseId: E, animals: [{ name: `${tag}Imp`, species: 'Cattle', gender: 'female' }] });
          const saved = rows(`SELECT enterprise_id FROM ${S}.animals WHERE name = '${tag}Imp'`)[0];
          check(ok.status === 200 && ok.json?.data?.created === 1 && saved && saved.enterprise_id === E, `the animal must be attached to the chosen farm: ${brief(ok)} ${JSON.stringify(saved)}`);
          const foreign = await call('POST', '/animals/bulk-import', ownerQ.token, { enterpriseId: E, animals: [{ name: `${tag}Nope`, species: 'Cattle' }] });
          check(foreign.status >= 400 && !rows(`SELECT 1 FROM ${S}.animals WHERE name = '${tag}Nope'`).length, `someone outside the farm imports nothing into it: ${brief(foreign)}`);
          const bad = await call('POST', '/animals/bulk-import', farmer.token, { animals: [{ name: `${tag}D`, species: 'Cattle', dateOfBirth: '31/31/2020' }, { name: `${tag}G`, species: 'Cattle', gender: 'cow' }] });
          const codes = (bad.json?.data?.problems || []).map(p => p.code).sort().join(',');
          check(bad.json?.data?.created === 0 && codes === 'IMPORT_DATE,IMPORT_GENDER', `bad date and gender are reported as data, nothing saved: ${brief(bad)}`);
        }
        journey('H8 every refusal carries a code that has a translated sentence');
        {
          const translated = new Set(Object.keys(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'src', 'locales', 'en', 'modules', 'serverMessages.json'), 'utf8')).serverMessages));
          const stranger = await signUp('veterinarian');
          const refusedInWords = (label, r) => {
            const code = codeOf(r);
            check(r.status === 403, `${label}: expected a refusal, got ${brief(r)}`);
            if (r.status === 403) check(translated.has(code), `${label}: the refusal code '${code}' has no translated sentence (serverMessages)  ${brief(r)}`);
          };
          refusedInWords('a vet with no appointment opens a private animal', await call('GET', `/animals/${P}`, stranger.token));
          refusedInWords('a stranger changes an animal', await call('PUT', `/animals/${P}`, ownerQ.token, { name: 'Renamed' }));
          refusedInWords('a stranger deletes an animal', await call('DELETE', `/animals/${P}`, ownerQ.token));
          refusedInWords('a stranger lists prescriptions of an animal', await call('GET', `/prescriptions/animal/${P}`, stranger.token));
          refusedInWords('a stranger lists hospital visits of an animal', await call('GET', `/animals/${P}/hospital-visits`, stranger.token));
          refusedInWords('desk staff open the queue of a hospital they do not work for', await call('GET', `/hospitals/${H2}/queue`, desk.token));
          refusedInWords('a pet owner reads an admin-only list', await call('GET', '/admin/users', ownerP.token));
        }
      } catch (e) { problems.push(`[${current}] PHASE 6r threw: ${String(e.stack || e.message).slice(0, 600)}`); }
      const summary = [...journeys.entries()].map(([name, j]) => `${j.failed ? 'FAIL' : 'pass'}  ${name}  (${j.checks - j.failed}/${j.checks})`);
      if (problems.length) fail(`PHASE 6r: ${problems.length} check(s) failed.`, problems);
      else ok('hospital patient rule, desk guards, removed members, farm bulk import and my-actions behave');
      log(`\n   PHASE 6r journeys:\n     ${summary.join('\n     ')}`);
    }

    // ── PHASE 6w: EN-04 farm data (owner decisions 2026-12-08, NUT-229..245) ──
    // Price near you never below the fewest-farms rule and never one farm; barcode lookup never crosses farms; settings
    // refuse a bad number; a worker cannot add a device; a device key writes only its own device and reveals nothing.
    if (serverHealthy && port) {
      step('PHASE 6w EN-04 farm data: price near you, bag barcode, devices into Daily records, farm data rules');
      const apiBase = `http://127.0.0.1:${port}/api/v1`;
      const mark = serverLog.length;
      const problems = [];
      const codeOf = (r) => r.json?.errorCode || r.json?.error?.code || r.json?.code || '';
      const words = (r) => r.json?.message || r.json?.error?.message || '';
      let seq = (Math.floor(Date.now() / 1000) % 100000000) + 61000;
      const signUp = async (tag) => {
        const email = `verify.en04.${tag}.${Date.now()}.${seq}@example.com`;
        await http('POST', `${apiBase}/auth/register`, { firstName: 'Farm', lastName: 'Verify', email, phone: `9${String(seq++).padStart(9, '0')}`,
          password: 'Password1', confirmPassword: 'Password1', role: 'pet_owner', acceptTerms: true });
        const token = (await http('POST', `${apiBase}/auth/login`, { email, password: 'Password1' })).json?.data?.token;
        const id = psqlJson('verifydb', `SELECT id FROM ${SCHEMA}.users WHERE email = '${email}'`)[0]?.id;
        return { email, token, id };
      };
      try {
        const farmer = (await http('POST', `${apiBase}/auth/login`, { email: 'tom.wilson@example.com', password: 'Demo@123' })).json?.data?.token;
        const admin = (await http('POST', `${apiBase}/auth/login`, { email: 'admin@vetcare.com', password: 'Admin@123' })).json?.data?.token;
        const ent = psqlJson('verifydb', `SELECT e.id, e.owner_id FROM ${SCHEMA}.enterprises e JOIN ${SCHEMA}.users u ON u.id = e.owner_id WHERE u.email = 'tom.wilson@example.com' ORDER BY e.created_at LIMIT 1`)[0];
        const herd = ent && psqlJson('verifydb', `SELECT id FROM ${SCHEMA}.animal_groups WHERE enterprise_id = '${ent.id}' AND species = 'Cattle' LIMIT 1`)[0]?.id;
        const maize = psqlJson('verifydb', `SELECT id FROM ${SCHEMA}.nutrition_ingredients WHERE code = 'feed_green_maize' LIMIT 1`)[0]?.id;
        const erode = psqlJson('verifydb', `SELECT code, state_code FROM ${SCHEMA}.master_districts WHERE name = 'Erode' LIMIT 1`)[0];
        if (!farmer || !admin || !ent || !herd || !maize || !erode) throw new Error('could not set up the seeded farmer, admin, cattle herd, maize feed and the Erode district');

        // ── The farm's place is chosen from the official list, once, on the farm (NUT-230/231) ──
        const placed = await http('PUT', `${apiBase}/enterprises/${ent.id}`, { stateCode: erode.state_code, districtCode: erode.code }, farmer);
        const row = psqlJson('verifydb', `SELECT state, district, district_code FROM ${SCHEMA}.enterprises WHERE id = '${ent.id}'`)[0] || {};
        if (placed.status !== 200 || row.district !== 'Erode' || Number(row.district_code) !== Number(erode.code)) problems.push(`the farm's district from the list was not saved (HTTP ${placed.status}, ${JSON.stringify(row)})`);
        const wrong = await http('PUT', `${apiBase}/enterprises/${ent.id}`, { stateCode: erode.state_code, districtCode: 1 }, farmer);
        if (wrong.status !== 400 || codeOf(wrong) !== 'PLACE_DISTRICT_FROM_LIST') problems.push(`a district from another state was not refused in words (HTTP ${wrong.status} ${codeOf(wrong)})`);

        // ── Farm data rules: one admin place, a bad number refused (NUT-229) ──
        const low = await http('PUT', `${apiBase}/admin/settings`, { key: 'farm.price.min_owners', value: '2' }, admin);
        if (low.status !== 400 || codeOf(low) !== 'ADM_FARM_RULE_RANGE') problems.push(`setting fewest farms to 2 was not refused (HTTP ${low.status} ${codeOf(low)})`);
        const onoff = await http('PUT', `${apiBase}/admin/settings`, { key: 'farm.device.intake.enabled', value: 'perhaps' }, admin);
        if (onoff.status !== 400 || codeOf(onoff) !== 'ADM_FARM_RULE_ONOFF') problems.push(`a device switch value that is not on/off was not refused (HTTP ${onoff.status} ${codeOf(onoff)})`);
        const kept = psqlJson('verifydb', `SELECT value FROM ${SCHEMA}.system_settings WHERE key = 'farm.price.min_owners'`)[0]?.value;
        if (String(kept) !== '5') problems.push(`the fewest-farms rule changed after a refused save (now ${kept})`);

        // ── Price near you (NUT-232/233): other owners only, at least 5 by default (093), a middle price ──
        const feedPath = `${apiBase}/enterprises/${ent.id}/feed`;
        const own = await http('POST', feedPath, { feedName: 'Verify EN04 maize', unit: 'kg', currentStock: 100, costPerUnit: 9, ingredientId: maize }, farmer);
        const ownId = own.json?.data?.id;
        if (!ownId) problems.push(`could not add the farmer's maize (HTTP ${own.status})`);
        else {
          const buy = await http('POST', `${apiBase}/feed/${ownId}/restock`, { quantity: 200, pricePerUnit: 99 }, farmer);
          const bought = psqlJson('verifydb', `SELECT feed_kg, ingredient_id FROM ${SCHEMA}.financial_records WHERE reference_type = 'feed_restock' AND reference_id = '${ownId}' ORDER BY created_at DESC LIMIT 1`)[0];
          if (buy.status !== 200 || Number(bought?.feed_kg) !== 200 || bought?.ingredient_id !== maize) problems.push(`a purchase did not keep its kg and library feed (HTTP ${buy.status}, ${JSON.stringify(bought)})`);
        }
        const others = [];
        const addOtherFarm = async (price) => {
          const u = await signUp('price');
          const e = require('crypto').randomUUID();
          psql('verifydb', `INSERT INTO ${SCHEMA}.enterprises (id, name, enterprise_type, owner_id, state_code, state, district_code, district, country)
            VALUES ('${e}', 'Verify price farm', 'dairy', '${u.id}', ${erode.state_code}, 'Tamil Nadu', ${erode.code}, 'Erode', 'IN')`);
          psql('verifydb', `INSERT INTO ${SCHEMA}.financial_records (enterprise_id, record_type, category, amount, currency, reference_type, feed_kg, ingredient_id, recorded_by, transaction_date)
            VALUES ('${e}', 'expense', 'feed', ${price * 100}, 'INR', 'feed_restock', 100, '${maize}', '${u.id}', '${bizDay(0)}'::date)`);
          others.push({ ...u, ent: e });
        };
        const priceOf = async () => (await http('GET', `${apiBase}/enterprises/${ent.id}/feed-prices?ingredientIds=${maize}`, null, farmer)).json?.data;
        await addOtherFarm(20); await addOtherFarm(22); await addOtherFarm(24); await addOtherFarm(26);
        const two = await priceOf();
        if (!two || (two.items || []).length) problems.push(`a price was shown from only 4 other farms (the default needs 5): ${JSON.stringify(two).slice(0, 200)}`);
        await addOtherFarm(28);
        const three = await priceOf();
        const item = (three?.items || [])[0];
        if (!item || item.owners !== 5 || item.pricePerKg !== 24) problems.push(`with 5 other farms the middle price should be 24/kg from 5 owners (the farmer's own 99 left out): ${JSON.stringify(three).slice(0, 240)}`);
        if (item && Object.keys(item).some(k => !['ingredientId', 'pricePerKg', 'owners', 'fromMonth', 'toMonth'].includes(k))) problems.push(`the price answer carries more than the middle price: ${Object.keys(item).join(',')}`);
        if (JSON.stringify(three || {}).match(/[0-9a-f]{8}-[0-9a-f]{4}-/g)?.some(x => others.some(o => o.ent?.startsWith(x.slice(0, 8))))) problems.push('the price answer names another farm');
        const strangerPrice = await http('GET', `${apiBase}/enterprises/${ent.id}/feed-prices?ingredientIds=${maize}`, null, others[0].token);
        if (![403, 404].includes(strangerPrice.status)) problems.push(`a stranger read prices through someone else's farm (HTTP ${strangerPrice.status})`);

        // ── Bag barcode (NUT-238/239): learnt once per farm, never looked up across farms ──
        const code = `VRF${Date.now() % 100000000}`;
        const withCode = await http('POST', feedPath, { feedName: 'Verify bagged feed', unit: 'kg', currentStock: 10, barcode: code }, farmer);
        if (withCode.status !== 201) problems.push(`a feed with a bag code was not saved (HTTP ${withCode.status} ${codeOf(withCode)})`);
        const dup = await http('POST', feedPath, { feedName: 'Verify second bag', unit: 'kg', currentStock: 10, barcode: code }, farmer);
        if (dup.status !== 409 || codeOf(dup) !== 'FM_BARCODE_TAKEN') problems.push(`the same bag code on a second feed was not refused (HTTP ${dup.status} ${codeOf(dup)})`);
        const found = await http('GET', `${apiBase}/enterprises/${ent.id}/feed/by-barcode?code=${code}`, null, farmer);
        if (found.json?.data?.feed?.id !== withCode.json?.data?.id) problems.push('scanning the learnt code on the same farm did not find its feed');
        const otherFarm = await http('GET', `${apiBase}/enterprises/${others[0].ent}/feed/by-barcode?code=${code}`, null, others[0].token);
        if (otherFarm.status !== 200 || otherFarm.json?.data?.feed) problems.push(`another farm's scan of the code found this farm's feed (HTTP ${otherFarm.status})`);
        const crossed = await http('GET', `${apiBase}/enterprises/${ent.id}/feed/by-barcode?code=${code}`, null, others[0].token);
        if (![403, 404].includes(crossed.status)) problems.push(`a stranger looked a code up on someone else's farm (HTTP ${crossed.status})`);

        // A QR code that holds a link (":" and "/") is a valid bag code, saved and found again.
        const qr = `https://vrf.example/p/${Date.now() % 100000}`;
        const qrFeed = await http('POST', feedPath, { feedName: 'Verify QR bag', unit: 'kg', currentStock: 5, barcode: qr }, farmer);
        if (qrFeed.status !== 201) problems.push(`a QR bag code with ":" and "/" was refused (HTTP ${qrFeed.status} ${codeOf(qrFeed)})`);
        const qrFound = await http('GET', `${apiBase}/enterprises/${ent.id}/feed/by-barcode?code=${encodeURIComponent(qr)}`, null, farmer);
        if (qrFound.json?.data?.feed?.id !== qrFeed.json?.data?.id) problems.push('scanning the QR bag code did not find its feed');

        // Methane group per species (migration 092): seeded, admin-editable, a wrong group refused.
        const goatClass = psqlJson('verifydb', `SELECT methane_class FROM ${SCHEMA}.master_species WHERE code = 'Goat'`)[0]?.methane_class;
        if (goatClass !== 'goat') problems.push(`goats were not given the goat methane group (got ${goatClass})`);
        const setClass = await http('PUT', `${apiBase}/nutrition/admin/species/Goat`, { methaneClass: 'goat' }, admin);
        if (setClass.status !== 200) problems.push(`the admin could not set a methane group (HTTP ${setClass.status})`);
        const badClass = await http('PUT', `${apiBase}/nutrition/admin/species/Goat`, { methaneClass: 'dragon' }, admin);
        if (badClass.status !== 400) problems.push(`a methane group that is not on the list was not refused (HTTP ${badClass.status})`);

        // The alert-repeat rule exists, is in the admin list, and keeps to its range.
        const hrsLow = await http('PUT', `${apiBase}/admin/settings`, { key: 'farm.device.alert_repeat_hours', value: '0' }, admin);
        if (hrsLow.status !== 400 || codeOf(hrsLow) !== 'ADM_FARM_RULE_RANGE') problems.push(`alert-repeat 0 hours was not refused (HTTP ${hrsLow.status} ${codeOf(hrsLow)})`);
        const hrsRow = psqlJson('verifydb', `SELECT value FROM ${SCHEMA}.system_settings WHERE key = 'farm.device.alert_repeat_hours'`)[0];
        if (!hrsRow) problems.push('the alert-repeat rule (091) is missing from the settings');

        // Renaming a district follows through to the farm AND to marketplace listings that carry the old name.
        const listing = psqlJson('verifydb', `SELECT id FROM ${SCHEMA}.marketplace_listings LIMIT 1`)[0]?.id;
        if (listing) {
          psql('verifydb', `UPDATE ${SCHEMA}.marketplace_listings SET state = 'Tamil Nadu', district = 'Erode' WHERE id = '${listing}'`);
          const rn = await http('PUT', `${apiBase}/admin/master-data/places/districts/${erode.code}`, { name: 'Erode Verify' }, admin);
          const after = psqlJson('verifydb', `SELECT l.district AS listing_district, e.district AS farm_district FROM ${SCHEMA}.marketplace_listings l, ${SCHEMA}.enterprises e WHERE l.id = '${listing}' AND e.id = '${ent.id}'`)[0] || {};
          await http('PUT', `${apiBase}/admin/master-data/places/districts/${erode.code}`, { name: 'Erode' }, admin);
          if (rn.status !== 200 || after.listing_district !== 'Erode Verify' || after.farm_district !== 'Erode Verify') problems.push(`renaming a district did not reach the listing and the farm (HTTP ${rn.status}, ${JSON.stringify(after)})`);
        }

        // ── Fodder calendar and district disease advice, entered by the admin (NUT-234..237) ──
        const month = Number(psqlJson('verifydb', `SELECT EXTRACT(MONTH FROM '${bizDay(0)}'::date)::int AS m`)[0].m);
        const fodderBody = { stateCode: erode.state_code, month, action: 'sow', ingredientId: maize, notes: { en: 'Verify: sow maize for green fodder.' }, source: 'Verify agriculture department' };
        const byFarmer = await http('POST', `${apiBase}/admin/farm-advice/fodder`, fodderBody, farmer);
        if (![401, 403].includes(byFarmer.status)) problems.push(`a farmer added a fodder calendar line (HTTP ${byFarmer.status})`);
        const noEnglish = await http('POST', `${apiBase}/admin/farm-advice/fodder`, { ...fodderBody, notes: { hi: 'केवल हिंदी' } }, admin);
        if (noEnglish.status !== 400 || codeOf(noEnglish) !== 'FARM_ADVICE_ENGLISH') problems.push(`a fodder line with no English was not refused (HTTP ${noEnglish.status} ${codeOf(noEnglish)})`);
        const fodder = await http('POST', `${apiBase}/admin/farm-advice/fodder`, fodderBody, admin);
        const fodderId = fodder.json?.data?.id;
        const cal = (await http('GET', `${apiBase}/enterprises/${ent.id}/fodder-calendar`, null, farmer)).json?.data;
        if (!fodderId || !(cal?.items || []).some(x => x.id === fodderId)) problems.push(`the farm in that state does not see the fodder line (HTTP ${fodder.status}, ${JSON.stringify(cal || {}).slice(0, 160)})`);
        await http('DELETE', `${apiBase}/admin/farm-advice/fodder/${fodderId}`, null, admin);
        const calAfter = (await http('GET', `${apiBase}/enterprises/${ent.id}/fodder-calendar`, null, farmer)).json?.data;
        if ((calAfter?.items || []).some(x => x.id === fodderId)) problems.push('a withdrawn fodder line is still shown to farms');
        const cattle = psqlJson('verifydb', `SELECT code FROM ${SCHEMA}.master_species WHERE lower(code) = 'cattle' LIMIT 1`)[0]?.code || 'Cattle';
        const until = psqlJson('verifydb', `SELECT ('${bizDay(0)}'::date + 30)::text AS ends_on, '${bizDay(0)}'::date::text AS today_on`)[0];
        const advice = await http('POST', `${apiBase}/admin/farm-advice/outbreaks`, { stateCode: erode.state_code, districtCode: erode.code, speciesCodes: [cattle],
          titles: { en: 'Verify: foot-and-mouth disease reported' }, actions: { en: 'Keep new animals apart for 21 days and call your vet if one is unwell.' },
          source: 'Verify district animal husbandry office', sourceDate: until.today_on, validUntil: until.ends_on }, admin);
        const adviceId = advice.json?.data?.id;
        if (!adviceId) problems.push(`the admin could not add district advice (HTTP ${advice.status} ${codeOf(advice)} ${words(advice).slice(0, 120)})`);
        else {
          const seen = (await http('GET', `${apiBase}/enterprises/${ent.id}/district-advice`, null, farmer)).json?.data;
          const mine = (seen?.items || []).find(x => x.id === adviceId);
          if (!mine || mine.affectsYou !== true) problems.push(`a cattle farm in the district does not see the advice as its own: ${JSON.stringify(seen || {}).slice(0, 200)}`);
          const told = () => Number(psqlJson('verifydb', `SELECT COUNT(*)::int AS n FROM ${SCHEMA}.notifications WHERE user_id = '${ent.owner_id}' AND metadata->>'adviceId' = '${adviceId}'`)[0]?.n);
          if (told() !== 1) problems.push(`the farm owner should be told once about the advice, was told ${told()} time(s)`);
          await http('PUT', `${apiBase}/admin/farm-advice/outbreaks/${adviceId}`, { source: 'Verify district animal husbandry office (same)' }, admin);
          if (told() !== 2) problems.push(`a changed advice should tell the farm again (once more), told ${told()} time(s) in all`);
          const otherSees = await http('GET', `${apiBase}/enterprises/${ent.id}/district-advice`, null, others[0].token);
          if (![403, 404].includes(otherSees.status)) problems.push(`a stranger read another farm's district advice (HTTP ${otherSees.status})`);
          await http('DELETE', `${apiBase}/admin/farm-advice/outbreaks/${adviceId}`, null, admin);
          const gone = (await http('GET', `${apiBase}/enterprises/${ent.id}/district-advice`, null, farmer)).json?.data;
          if ((gone?.items || []).some(x => x.id === adviceId)) problems.push('withdrawn advice is still shown to farms');
        }

        // ── Devices (NUT-240..244) ──
        const worker = await signUp('worker');
        psql('verifydb', `INSERT INTO ${SCHEMA}.enterprise_members (enterprise_id, user_id, role, is_active) VALUES ('${ent.id}', '${worker.id}', 'worker', true)`);
        const sensors = `${apiBase}/enterprises/${ent.id}/iot/sensors`;
        const byWorker = await http('POST', sensors, { enterpriseId: ent.id, sensorType: 'temperature', sensorName: 'Worker thermometer' }, worker.token);
        if (![403, 404].includes(byWorker.status)) problems.push(`a farm worker added a device (HTTP ${byWorker.status})`);
        const noSubject = await http('POST', sensors, { enterpriseId: ent.id, sensorType: 'milk_meter', sensorName: 'Verify meter' }, farmer);
        if (noSubject.status !== 400 || codeOf(noSubject) !== 'DEVICE_MILK_NEEDS_SUBJECT') problems.push(`a milk meter with no animal or group was not refused (HTTP ${noSubject.status} ${codeOf(noSubject)})`);
        const meter = await http('POST', sensors, { enterpriseId: ent.id, sensorType: 'milk_meter', sensorName: 'Verify meter', unit: 'L', groupId: herd, readingKind: 'per_reading' }, farmer);
        const other = await http('POST', sensors, { enterpriseId: ent.id, sensorType: 'temperature', sensorName: 'Verify shed thermometer', unit: '°C' }, farmer);
        const meterId = meter.json?.data?.id; const otherId = other.json?.data?.id;
        if (!meterId || !otherId) throw new Error(`could not add the devices (HTTP ${meter.status} / ${other.status})`);
        if ('key_hash' in (meter.json.data || {})) problems.push('the device answer carries its key hash');
        const workerKey = await http('POST', `${apiBase}/iot/sensors/${meterId}/key`, null, worker.token);
        if (![403, 404].includes(workerKey.status)) problems.push(`a farm worker got a device key (HTTP ${workerKey.status})`);
        const k1 = (await http('POST', `${apiBase}/iot/sensors/${meterId}/key`, null, farmer)).json?.data?.key;
        const k2 = (await http('POST', `${apiBase}/iot/sensors/${otherId}/key`, null, farmer)).json?.data?.key;
        if (!k1 || !k2) throw new Error('the owner could not get the device keys');
        const hashKept = psqlJson('verifydb', `SELECT key_hash FROM ${SCHEMA}.iot_sensors WHERE id = '${meterId}'`)[0]?.key_hash;
        if (!hashKept || hashKept === k1) problems.push('the device key is stored as it is, not as a hash');

        const send = (key, body) => http('POST', `${apiBase}/device-readings`, body, null, { 'x-device-key': key });
        const sent = await send(k1, { value: 4.5 });
        if (sent.status !== 200 || sent.json?.data?.record?.counted !== true) problems.push(`a milk meter reading was not counted (HTTP ${sent.status} ${JSON.stringify(sent.json).slice(0, 160)})`);
        await send(k1, { value: 2 });
        const milk = psqlJson('verifydb', `SELECT quantity, session, detail->>'source' AS source FROM ${SCHEMA}.farm_daily_records WHERE group_id = '${herd}' AND record_type = 'milk' AND record_date = '${bizDay(0)}'::date AND (detail->'device'->>'sensorId') = '${meterId}'`);
        if (milk.length !== 1 || Number(milk[0].quantity) !== 6.5 || milk[0].source !== 'device') problems.push(`two meter readings should add up to one 6.5 L "from device" entry: ${JSON.stringify(milk)}`);
        // The key only writes its own device: whatever the message names is ignored or refused.
        const before = psqlJson('verifydb', `SELECT COUNT(*)::int AS n FROM ${SCHEMA}.sensor_readings WHERE sensor_id = '${otherId}'`)[0]?.n;
        const aimed = await send(k1, { value: 99, sensorId: otherId, enterpriseId: others[0].ent });
        const after = psqlJson('verifydb', `SELECT COUNT(*)::int AS n FROM ${SCHEMA}.sensor_readings WHERE sensor_id = '${otherId}'`)[0]?.n;
        if (after !== before) problems.push(`a key wrote a reading to another device (HTTP ${aimed.status})`);
        const bad = await send('vk_not_a_real_key_at_all_1234567890', { value: 1 });
        if (bad.status !== 401 || codeOf(bad) !== 'DEVICE_KEY_UNKNOWN') problems.push(`an unknown key was not refused in words (HTTP ${bad.status} ${codeOf(bad)})`);
        if (JSON.stringify(bad.json || {}).includes(ent.id) || JSON.stringify(sent.json || {}).includes(ent.id)) problems.push('a device answer names the farm');
        const noValue = await send(k2, { value: 'hot' });
        if (noValue.status !== 400) problems.push(`a reading that is not a number was accepted (HTTP ${noValue.status})`);
        const readList = await http('GET', `${apiBase}/iot/sensors/${meterId}/readings`, null, null, { 'x-device-key': k1 });
        if (readList.status !== 401) problems.push(`a device key alone read the device's readings (HTTP ${readList.status})`);
        const handTyped = await http('POST', `${apiBase}/enterprises/${ent.id}/iot/readings`, { enterpriseId: ent.id, sensorId: meterId, value: 3 }, farmer);
        if (handTyped.status === 200 || handTyped.status === 201) problems.push('milk was typed on the Sensors screen - milk has one place, Daily records');
        // A person's figure wins; the meter's stays beside it.
        if (milk[0]) {
          const slot = milk[0].session;
          const typed = await http('POST', `${apiBase}/farm-records`, { enterpriseId: ent.id, groupId: herd, recordType: 'milk', session: slot, quantity: 7, confirmWithdrawal: true }, farmer);
          if (![200, 201].includes(typed.status)) problems.push(`a person could not type the milk the meter had sent (HTTP ${typed.status} ${codeOf(typed)})`);
          else {
            await send(k1, { value: 1, recordedAt: new Date().toISOString() });
            const again = psqlJson('verifydb', `SELECT quantity, detail->>'source' AS source, (detail->'device'->>'total') AS dev FROM ${SCHEMA}.farm_daily_records WHERE group_id = '${herd}' AND record_type = 'milk' AND record_date = '${bizDay(0)}'::date AND session = '${slot}'`)[0];
            if (Number(again?.quantity) !== 7 || again?.source !== 'person' || again?.dev === null) problems.push(`after a person typed 7 L the meter changed the figure or lost its own total: ${JSON.stringify(again)}`);
          }
        }
        // Stop: the key stops at once.
        await http('POST', `${apiBase}/iot/sensors/${meterId}/stop`, null, farmer);
        const stopped = await send(k1, { value: 1 });
        if (stopped.status !== 401) problems.push(`a stopped device's key still writes (HTTP ${stopped.status})`);

        // Pond thermometer: the pond's water temperature in Daily records (NUT-242).
        const aquatic = psqlJson('verifydb', `SELECT code FROM ${SCHEMA}.master_species WHERE is_aquatic = true AND is_active IS NOT FALSE ORDER BY code LIMIT 1`)[0]?.code;
        if (!aquatic) problems.push('no fish or shrimp species in master data to try the pond thermometer');
        else {
          const pond = require('crypto').randomUUID();
          psql('verifydb', `INSERT INTO ${SCHEMA}.animal_groups (id, enterprise_id, name, species, current_count) VALUES ('${pond}', '${ent.id}', 'Verify pond', '${aquatic}', 1000)`);
          const onCows = await http('POST', sensors, { enterpriseId: ent.id, sensorType: 'pond_thermometer', sensorName: 'Verify wrong pond', groupId: herd, unit: '°C' }, farmer);
          if (onCows.status !== 400 || codeOf(onCows) !== 'DEVICE_POND_NOT_WATER') problems.push(`a pond thermometer on a cattle herd was not refused (HTTP ${onCows.status} ${codeOf(onCows)})`);
          const th = await http('POST', sensors, { enterpriseId: ent.id, sensorType: 'pond_thermometer', sensorName: 'Verify pond thermometer', groupId: pond, unit: '°F' }, farmer);
          const thId = th.json?.data?.id;
          const k3 = thId && (await http('POST', `${apiBase}/iot/sensors/${thId}/key`, null, farmer)).json?.data?.key;
          if (!k3) problems.push(`could not add or connect the pond thermometer (HTTP ${th.status} ${codeOf(th)} ${words(th).slice(0, 80)})`);
          else {
            await send(k3, { value: 84.2 });
            await send(k3, { value: 86 });
            const wq = psqlJson('verifydb', `SELECT detail FROM ${SCHEMA}.farm_daily_records WHERE group_id = '${pond}' AND record_type = 'water_quality' AND record_date = '${bizDay(0)}'::date`);
            const d = wq[0]?.detail || {};
            if (wq.length !== 1 || Number(d.temperatureC) !== 30 || d.source !== 'device') problems.push(`the pond's water temperature should be the latest reading, 30 °C, from device: ${JSON.stringify(wq)}`);
          }
        }
      } catch (e) { problems.push(`PHASE 6w threw: ${String(e.stack || e.message).slice(0, 400)}`); }
      const sqlErrs = serverLog.slice(mark).split('\n')
        .filter(l => /syntax error|does not exist|violates|invalid input syntax|there is no unique|could not determine|DATABASE_ERROR|statusCode":5\d\d/i.test(l))
        .map(l => l.replace(/\x1b\[[0-9;]*m/g, '').slice(-240));
      if (problems.length || sqlErrs.length) fail('EN-04 farm data misbehaves on the real schema.', [...problems, ...sqlErrs]);
      else ok('place from the list, rules refuse bad numbers, price only from 3+ other farms, barcode stays on its farm, device keys write only their device');
    }

    // ── PHASE 6x: a clinic invitation never changes who someone is (vet-practice ledger VPR-001) ──
    // The clinic owner-vet invites by email. An existing pet owner / farmer / admin is refused in words and nothing changes;
    // an existing vet joins only with their own password and nothing else about them changes; a new person becomes a vet
    // WAITING FOR APPROVAL with the registration number they typed, and signs in only after an admin approves.
    // Email is log-only for the whole run (server env blanks RESEND/SMTP, FEATURE_EMAIL_NOTIFICATIONS=false).
    if (serverHealthy && port) {
      step('PHASE 6x Clinic invitation: never changes an existing role, vets prove it is them, new vets wait for approval');
      const apiBase = `http://127.0.0.1:${port}/api/v1`;
      const mark = serverLog.length;
      const problems = [];
      const journeys = new Map();
      let current = 'setup';
      const journey = (name) => { current = name; if (!journeys.has(name)) journeys.set(name, { checks: 0, failed: 0 }); };
      const check = (cond, msg) => { const j = journeys.get(current) || { checks: 0, failed: 0 }; j.checks++; if (!cond) { j.failed++; problems.push(`[${current}] ${msg}`); } journeys.set(current, j); return cond; };
      const msgOf = (r) => r.json?.message || r.json?.error?.message || (typeof r.json?.error === 'string' ? r.json.error : '') || '';
      const codeOf = (r) => r.json?.error?.code || r.json?.errorCode || r.json?.code || '';
      const plain = (r) => { const m = msgOf(r); return m.length >= 12 && !/status code|\bHTTP\b|\b[45]\d\d\b|\bat .+\(|undefined|\[object|Error:|violates|syntax|Request failed/i.test(m); };
      const S = SCHEMA;
      const rows = (q) => psqlJson('verifydb', q);
      const sql = (q) => psql('verifydb', `SET search_path TO ${S}, public; ${q}`);
      const lit = (s) => String(s).replace(/'/g, "''");
      const coded = (label, r, code) => {
        if (!check(r.status >= 400 && codeOf(r) === code, `${label}: expected a refusal with code ${code}, got HTTP ${r.status} code '${codeOf(r)}' (${msgOf(r).slice(0, 140)})`)) return;
        check(plain(r), `${label}: code ${code} came back without plain words: '${msgOf(r).slice(0, 160)}'`);
      };
      const refusedInWords = (label, r) => {
        if (!check(r.status >= 400, `${label}: expected a refusal, got HTTP ${r.status}`)) return;
        check(plain(r), `${label}: refused (HTTP ${r.status}) without plain words: '${msgOf(r).slice(0, 160)}'`);
      };
      let seq = (Math.floor(Date.now() / 1000) % 100000000) + 71000;
      const stamp = Date.now();
      const signUp = async (tag, role, dbRole) => {
        const email = `verify.vpr.${tag}.${stamp}.${seq}@example.com`;
        const body = { firstName: 'Vpr', lastName: tag, email, phone: `8${String(seq++).padStart(9, '0')}`, password: 'Password1', confirmPassword: 'Password1', role, acceptTerms: true };
        if (role === 'veterinarian') body.licenseNumber = `VERIFY-VPR-${tag}`;
        await http('POST', `${apiBase}/auth/register`, body);
        if (dbRole) sql(`UPDATE users SET role = '${dbRole}', account_status = 'active', is_active = true WHERE email = '${email}';`);
        const login = await http('POST', `${apiBase}/auth/login`, { email, password: 'Password1' });
        return { email, token: login.json?.data?.token, id: login.json?.data?.user?.id || rows(`SELECT id FROM ${S}.users WHERE email = '${email}'`)[0]?.id, login };
      };
      const user = (id) => rows(`SELECT role, account_status, is_active, password_hash FROM ${S}.users WHERE id = '${id}'`)[0] || {};
      const docRows = (hid, uid) => Number(rows(`SELECT COUNT(*) AS n FROM ${S}.hospital_doctors WHERE hospital_id = '${hid}' AND doctor_id = '${uid}'`)[0]?.n);
      const inviteStatus = (tok) => rows(`SELECT status FROM ${S}.hospital_invites WHERE invite_token = '${lit(tok)}'`)[0]?.status;

      try {
        journey('setup: admin, clinic owner-vet with a clinic, invitees');
        const admin = await signUp('admin', 'pet_owner', 'admin');
        check(!!admin.token, `the admin could not sign in (HTTP ${admin.login.status} ${msgOf(admin.login).slice(0, 100)})`);
        // the clinic owner signs up as a vet; an admin approves through the real approve endpoint, as the admin screen does
        const ownerVet = await signUp('ownervet', 'veterinarian');
        check(ownerVet.login.status === 403 && /review/i.test(msgOf(ownerVet.login)), `a self-registered vet must wait for approval before signing in, got HTTP ${ownerVet.login.status} '${msgOf(ownerVet.login).slice(0, 100)}'`);
        const apOwner = await http('POST', `${apiBase}/admin/users/${ownerVet.id}/approve`, {}, admin.token);
        check(apOwner.status === 200, `admin approving the clinic owner-vet: HTTP ${apOwner.status} ${msgOf(apOwner).slice(0, 100)}`);
        const ownerLogin = await http('POST', `${apiBase}/auth/login`, { email: ownerVet.email, password: 'Password1' });
        ownerVet.token = ownerLogin.json?.data?.token;
        check(!!ownerVet.token, `the approved owner-vet could not sign in: HTTP ${ownerLogin.status}`);
        const petOwner = await signUp('petowner', 'pet_owner');
        const farmer = await signUp('farmer', 'farmer');
        const adminInvitee = await signUp('admininvitee', 'pet_owner', 'admin');
        const existingVet = await signUp('existingvet', 'veterinarian');
        await http('POST', `${apiBase}/admin/users/${existingVet.id}/approve`, {}, admin.token);
        const otherVet = await signUp('othervet', 'veterinarian');
        await http('POST', `${apiBase}/admin/users/${otherVet.id}/approve`, {}, admin.token);
        otherVet.token = (await http('POST', `${apiBase}/auth/login`, { email: otherVet.email, password: 'Password1' })).json?.data?.token;
        const stranger = await signUp('stranger', 'pet_owner');
        for (const [k, u] of Object.entries({ petOwner, farmer, adminInvitee, existingVet, stranger, otherVet })) check(!!u.id, `could not create the ${k} account`);
        check(!!petOwner.token && !!farmer.token && !!stranger.token && !!otherVet.token, 'pet owner, farmer, stranger or other vet could not sign in');

        const hc = await http('POST', `${apiBase}/vet-hospitals`, { name: `Verify VPR Clinic ${stamp}`, hospitalType: 'clinic', city: 'Pune' }, ownerVet.token);
        const H = hc.json?.data?.id;
        if (!check(hc.status === 201 && !!H, `the owner-vet creating their clinic: HTTP ${hc.status} ${msgOf(hc).slice(0, 140)}`)) throw new Error('no clinic, cannot continue');
        // these journeys are about invitations, not plans: give the clinic seats for all of them
        sql(`INSERT INTO clinic_subscriptions (hospital_id, plan_id, status, seat_limit) SELECT '${H}', id, 'active', 50 FROM network_subscription_plans WHERE plan_key = 'clinic';`);

        const invite = async (email, tok = ownerVet.token) => http('POST', `${apiBase}/vet-hospitals/${H}/invites`, { email, firstName: 'Invited', lastName: 'Person', hospitalRole: 'staff' }, tok);
        const lookup = (tok) => http('GET', `${apiBase}/vet-hospitals/invites/token/${encodeURIComponent(tok)}`);
        const accept = (body) => http('POST', `${apiBase}/vet-hospitals/invites/accept`, body);

        journey('who may invite: only the clinic owner (stranger and an unrelated vet refused in words)');
        refusedInWords('a stranger (pet owner) inviting a doctor to someone else\'s clinic', await invite(`verify.vpr.x1.${stamp}@example.com`, stranger.token));
        refusedInWords('a vet who is not a member of the clinic inviting a doctor to it', await invite(`verify.vpr.x2.${stamp}@example.com`, otherVet.token));
        refusedInWords('nobody signed in inviting a doctor', await invite(`verify.vpr.x3.${stamp}@example.com`, null));
        check(Number(rows(`SELECT COUNT(*) AS n FROM ${S}.hospital_invites WHERE hospital_id = '${H}'`)[0]?.n) === 0, 'a refused invite still wrote a hospital_invites row');

        // ── 1. existing non-vet accounts are refused, nothing changes ──
        for (const [label, who, emailAs] of [
          ['pet owner', petOwner, petOwner.email],
          ['farmer (invited with the email typed in capitals)', farmer, farmer.email.toUpperCase()],
          ['admin', adminInvitee, adminInvitee.email],
        ]) {
          journey(`existing ${label} invited: refused in words, role, account and invite unchanged`);
          const before = user(who.id);
          const inv = await invite(emailAs);
          const tok = inv.json?.data?.invite_token;
          if (!check(inv.status === 201 && !!tok, `the owner-vet inviting the ${label}: HTTP ${inv.status} ${msgOf(inv).slice(0, 120)}`)) continue;
          check(String(inv.json?.data?.inviteUrl || '').endsWith(`/accept-invite?token=${tok}`), `the invite link must end in /accept-invite?token=<token>, got '${inv.json?.data?.inviteUrl}'`);
          const lk = await lookup(tok);
          check(lk.status === 200 && lk.json?.data?.account_kind === undefined, `opening the invite link for the ${label}: the preview must not say whether the email has an account, got HTTP ${lk.status} account_kind '${lk.json?.data?.account_kind}'`);
          // the right password of that account, so only the role rule can refuse it
          const r = await accept({ token: tok, password: 'Password1', licenseNumber: 'VERIFY-SNEAK-1' });
          coded(`the ${label} accepting the clinic invite`, r, 'HSP_INVITE_NOT_VET');
          check(!/[45]\d\d|status code|Request failed/i.test(JSON.stringify(r.json?.message || r.json?.error?.message || '')), `the refusal text names an HTTP status: '${msgOf(r).slice(0, 140)}'`);
          const after = user(who.id);
          check(after.role === before.role && after.account_status === before.account_status && after.is_active === before.is_active && after.password_hash === before.password_hash,
            `the ${label}'s account changed after a refused invite: before ${JSON.stringify({ role: before.role, s: before.account_status, a: before.is_active })}, after ${JSON.stringify({ role: after.role, s: after.account_status, a: after.is_active })}${after.password_hash !== before.password_hash ? ', password changed' : ''}`);
          check(docRows(H, who.id) === 0, `a hospital_doctors row exists for the refused ${label}`);
          check(inviteStatus(tok) === 'pending', `the invite should stay pending after the refusal, got '${inviteStatus(tok)}'`);
          check(Number(rows(`SELECT COUNT(*) AS n FROM ${S}.vet_profiles WHERE user_id = '${who.id}'`)[0]?.n) === 0, `a vet profile was created for the refused ${label}`);
          // the person can still use their own account exactly as before
          const relog = await http('POST', `${apiBase}/auth/login`, { email: who.email, password: 'Password1' });
          check(relog.status === 200 && relog.json?.data?.user?.role === before.role, `the ${label} must still sign in as ${before.role}, got HTTP ${relog.status} role '${relog.json?.data?.user?.role}'`);
        }

        // ── 2. existing veterinarian: own password required, nothing else changes ──
        journey('existing vet invited: wrong password refused, right password joins, account untouched');
        {
          const before = user(existingVet.id);
          const inv = await invite(existingVet.email);
          const tok = inv.json?.data?.invite_token;
          if (check(inv.status === 201 && !!tok, `inviting the existing vet: HTTP ${inv.status} ${msgOf(inv).slice(0, 120)}`)) {
            const lk = await lookup(tok);
            check(lk.status === 200 && lk.json?.data?.account_kind === undefined, `opening the invite link for an existing vet: the preview must not say whether the email has an account, got HTTP ${lk.status} '${lk.json?.data?.account_kind}'`);
            coded('the existing vet accepting with a password that is not theirs', await accept({ token: tok, password: 'WrongPass99' }), 'HSP_INVITE_PASSWORD_WRONG');
            check(docRows(H, existingVet.id) === 0, 'a hospital_doctors row exists after the wrong password');
            check(inviteStatus(tok) === 'pending', `the invite should stay pending after a wrong password, got '${inviteStatus(tok)}'`);
            coded('accepting with a too-short password', await accept({ token: tok, password: 'short' }), 'HSP_PASSWORD_SHORT');
            const ok = await accept({ token: tok, password: 'Password1' });
            check(ok.status === 200 && ok.json?.success === true, `the existing vet accepting with their own password: HTTP ${ok.status} ${msgOf(ok).slice(0, 140)}`);
            check(ok.json?.data?.pendingApproval === false, `an approved vet joining must not be pending approval, got pendingApproval=${JSON.stringify(ok.json?.data?.pendingApproval)}`);
            check(docRows(H, existingVet.id) === 1, `expected exactly one hospital_doctors row for the vet, got ${docRows(H, existingVet.id)}`);
            const after = user(existingVet.id);
            check(after.role === 'veterinarian' && after.account_status === before.account_status && after.is_active === before.is_active && after.password_hash === before.password_hash,
              `joining the clinic changed the vet's account: before ${JSON.stringify({ s: before.account_status, a: before.is_active })}, after ${JSON.stringify({ r: after.role, s: after.account_status, a: after.is_active })}${after.password_hash !== before.password_hash ? ', password hash changed' : ''}`);
            check(inviteStatus(tok) === 'accepted', `the invite should be accepted, got '${inviteStatus(tok)}'`);
            coded('opening the same invite link again after it was used', await lookup(tok), 'HSP_INVITE_USED');
            // single source of truth: the owner-vet's doctors list shows the vet who joined, with their own licence
            const docs = await http('GET', `${apiBase}/vet-hospitals/${H}/doctors`, null, ownerVet.token);
            const list = Array.isArray(docs.json?.data) ? docs.json.data : (docs.json?.data?.doctors || docs.json?.data?.items || []);
            const d = list.find(x => x.doctorId === existingVet.id);
            check(docs.status === 200 && d && d.hospitalRole === 'staff' && d.licenseNumber === 'VERIFY-VPR-existingvet', `the owner-vet's doctors list must show the joined vet as staff with licence VERIFY-VPR-existingvet, got HTTP ${docs.status} ${JSON.stringify(d || null).slice(0, 160)}`);
            const relog = await http('POST', `${apiBase}/auth/login`, { email: existingVet.email, password: 'Password1' });
            check(relog.status === 200, `the vet must still sign in with the same password after joining, got HTTP ${relog.status}`);
          }
        }

        // ── 3. new email: licence required, created waiting for approval, signs in after admin approval ──
        journey('new person invited: licence required, created as vet waiting for approval, signs in after the admin approves');
        {
          const email = `verify.vpr.newvet.${stamp}@example.com`;
          const inv = await invite(email);
          const tok = inv.json?.data?.invite_token;
          if (check(inv.status === 201 && !!tok, `inviting a new email: HTTP ${inv.status} ${msgOf(inv).slice(0, 120)}`)) {
            const lk = await lookup(tok);
            check(lk.status === 200 && lk.json?.data?.account_kind === undefined, `opening the invite link for a new email: the preview must not say whether the email has an account, got HTTP ${lk.status} '${lk.json?.data?.account_kind}'`);
            check(lk.json?.data && !('invite_token' in lk.json.data) && !('invited_by' in lk.json.data) && !('id' in lk.json.data), `the public invite lookup must not return the token, the sender or internal ids, got keys ${Object.keys(lk.json?.data || {}).join(',')}`);
            const userCount = () => Number(rows(`SELECT COUNT(*) AS n FROM ${S}.users WHERE LOWER(email) = LOWER('${email}')`)[0]?.n);
            coded('a new person accepting without a registration number', await accept({ token: tok, password: 'NewVet@123' }), 'HSP_INVITE_LICENCE_REQUIRED');
            check(userCount() === 0, 'a user was created although the registration number was missing');
            coded('a new person accepting with a two-letter registration number', await accept({ token: tok, password: 'NewVet@123', licenseNumber: '  AB ' }), 'HSP_INVITE_LICENCE_REQUIRED');
            check(userCount() === 0, 'a user was created with a too-short registration number');
            check(inviteStatus(tok) === 'pending', `the invite should stay pending, got '${inviteStatus(tok)}'`);
            coded('a new person accepting without ticking the terms', await accept({ token: tok, password: 'NewVet@123', licenseNumber: 'KVC-2026-7781' }), 'HSP_INVITE_TERMS');
            const ok = await accept({ token: tok, password: 'NewVet@123', licenseNumber: 'KVC-2026-7781', acceptTerms: true });
            check(ok.status === 200 && ok.json?.data?.pendingApproval === true, `the new person accepting with a registration number: expected success with pendingApproval=true, got HTTP ${ok.status} ${JSON.stringify(ok.json?.data?.pendingApproval)} ${msgOf(ok).slice(0, 120)}`);
            const nu = rows(`SELECT u.id, u.role, u.account_status, u.is_active, vp.license_number FROM ${S}.users u LEFT JOIN ${S}.vet_profiles vp ON vp.user_id = u.id WHERE LOWER(u.email) = LOWER('${email}')`)[0] || {};
            // VPR-195: the acceptance of the policies is written for the new account
            const accepted = Number(rows(`SELECT COUNT(*) AS n FROM ${S}.user_policy_acceptances WHERE user_id = '${nu.id}' AND context = 'invite'`)[0]?.n);
            check(accepted > 0, 'VPR-195: no policy acceptance row was written at the clinic invite');
            check(nu.role === 'veterinarian' && nu.account_status === 'pending_approval' && nu.is_active === false,
              `the new user must be a veterinarian, pending_approval, not active; got ${JSON.stringify({ role: nu.role, s: nu.account_status, a: nu.is_active })}`);
            check(nu.license_number === 'KVC-2026-7781', `vet_profiles.license_number must be the number typed, got '${nu.license_number}'`);
            check(nu.id && docRows(H, nu.id) === 1, 'the new vet has no hospital_doctors row in the clinic');
            check(inviteStatus(tok) === 'accepted', `the invite should be accepted, got '${inviteStatus(tok)}'`);
            const early = await http('POST', `${apiBase}/auth/login`, { email, password: 'NewVet@123' });
            check(early.status === 403 && !early.json?.data?.token && early.json?.accountStatus === 'pending_approval', `the new vet must not sign in before approval: got HTTP ${early.status} accountStatus '${early.json?.accountStatus}' token ${early.json?.data?.token ? 'ISSUED' : 'none'}`);
            check(plain(early), `the sign-in refusal before approval is not in plain words: '${msgOf(early).slice(0, 140)}'`);
            // the admin sees the new vet in the waiting list with the same registration number (one source of truth)
            const pend = await http('GET', `${apiBase}/admin/users/pending`, null, admin.token);
            const plist = Array.isArray(pend.json?.data) ? pend.json.data : (pend.json?.data?.users || pend.json?.data?.items || []);
            const pe = plist.find(x => x.id === nu.id);
            check(pend.status === 200 && pe && pe.licenseNumber === 'KVC-2026-7781', `the admin's waiting list must show the new vet with licence KVC-2026-7781, got HTTP ${pend.status} ${JSON.stringify(pe || null).slice(0, 160)}`);
            refusedInWords('a pet owner approving the new vet', await http('POST', `${apiBase}/admin/users/${nu.id}/approve`, {}, petOwner.token));
            check(user(nu.id).account_status === 'pending_approval', 'a non-admin approval call changed the new vet\'s status');
            const ap = await http('POST', `${apiBase}/admin/users/${nu.id}/approve`, {}, admin.token);
            check(ap.status === 200, `the admin approving the new vet: HTTP ${ap.status} ${msgOf(ap).slice(0, 120)}`);
            const late = await http('POST', `${apiBase}/auth/login`, { email, password: 'NewVet@123' });
            check(late.status === 200 && !!late.json?.data?.token && late.json?.data?.user?.role === 'veterinarian', `after approval the new vet must sign in as a veterinarian, got HTTP ${late.status} role '${late.json?.data?.user?.role}'`);
            const mine = await http('GET', `${apiBase}/vet-hospitals/my`, null, late.json?.data?.token);
            const myList = Array.isArray(mine.json?.data) ? mine.json.data : (mine.json?.data?.hospitals || mine.json?.data?.items || []);
            check(mine.status === 200 && myList.some(h => h.id === H), `the new vet's own clinic list must show the clinic, got HTTP ${mine.status} ${myList.length} item(s)`);
          }
        }

        journey('unknown invite link refused in words');
        coded('opening an invite link with an unknown token', await lookup('0'.repeat(73)), 'HSP_INVITE_INVALID');
        coded('accepting with an unknown token', await accept({ token: '1'.repeat(73), password: 'Password1' }), 'HSP_INVITE_INVALID');
      } catch (e) { problems.push(`[${current}] PHASE 6x threw: ${String(e.stack || e.message).slice(0, 600)}`); }
      const sqlErrs = serverLog.slice(mark).split('\n')
        .filter(l => /syntax error|does not exist|violates|invalid input syntax|there is no unique|could not determine|DATABASE_ERROR|statusCode":5\d\d/i.test(l))
        .map(l => l.replace(/\x1b\[[0-9;]*m/g, '').slice(-240));
      const summary = [...journeys.entries()].map(([name, j]) => `${j.failed ? 'FAIL' : 'pass'}  ${name}  (${j.checks - j.failed}/${j.checks})`);
      if (problems.length || sqlErrs.length) fail(`PHASE 6x: ${problems.length + sqlErrs.length} check(s) failed.`, [...problems, ...sqlErrs]);
      else ok('clinic invitation: non-vets refused with nothing changed, vets join with their own password, new vets wait for approval');
      log(`\n   PHASE 6x journeys:\n     ${summary.join('\n     ')}`);
    }

    // ── PHASE 6y: vet-practice runtime confirms (FACT-FINDING for docs/modules/vet-practice-ledger.md VPR-004 / 014 / 015 / 017) ──
    // These journeys RECORD what the real schema and server do today; a known defect is printed as "observed: ..." and does
    // not fail the run. The phase fails only when a setup step breaks, the phase throws, or the server logs a SQL error.
    // Email is log-only for the whole run; no AI / SMS / payment is called (the two daily jobs run in a child process on this DB).
    if (serverHealthy && port) {
      step('PHASE 6y Vet-practice runtime confirms: animal ID formats, double vaccine reminders, protocols on a fresh install, what deletion keeps');
      const apiBase = `http://127.0.0.1:${port}/api/v1`;
      const mark = serverLog.length;
      const problems = [];
      const observed = [];
      const journeys = new Map();
      let current = 'setup';
      const journey = (name) => { current = name; if (!journeys.has(name)) journeys.set(name, { checks: 0, failed: 0 }); };
      const check = (cond, msg) => { const j = journeys.get(current) || { checks: 0, failed: 0 }; j.checks++; if (!cond) { j.failed++; problems.push(`[${current}] ${msg}`); } journeys.set(current, j); return cond; };
      const obs = (msg) => observed.push(`[${current}] observed: ${msg}`);
      const msgOf = (r) => r.json?.message || r.json?.error?.message || (typeof r.json?.error === 'string' ? r.json.error : '') || '';
      const codeOf = (r) => r.json?.error?.code || r.json?.errorCode || r.json?.code || '';
      const brief = (r) => `HTTP ${r.status}${codeOf(r) ? ` ${codeOf(r)}` : ''}${msgOf(r) ? ` '${msgOf(r).slice(0, 110)}'` : ''}`;
      const S = SCHEMA;
      const rows = (q) => psqlJson('verifydb', q);
      const sql = (q) => psql('verifydb', `SET search_path TO ${S}, public; ${q}`);
      // rows() with the app's search_path: app_today() calls app_date() unqualified, so it needs the schema on the path.
      const rowsSp = (q) => {
        const out = pgRun('psql', ['-h', '127.0.0.1', '-p', String(PG_PORT), '-U', 'postgres', '-d', 'verifydb', '-v', 'ON_ERROR_STOP=1', '-X', '-A', '-t', '-q', '-f', '-'],
          { input: `SET search_path TO ${S}, public;\nSELECT COALESCE(json_agg(t), '[]'::json)::text FROM (${q}) t;\n` });
        return JSON.parse(out.split('\n').map(l => l.trim()).filter(Boolean).pop() || '[]');
      };
      const lit = (s) => String(s).replace(/'/g, "''");
      const uuid = () => require('crypto').randomUUID();
      const listOf = (r) => (Array.isArray(r.json?.data) ? r.json.data : (r.json?.data?.items || r.json?.data?.animals || r.json?.data?.rows || []));
      let seq = (Math.floor(Date.now() / 1000) % 100000000) + 73000;
      const stamp = Date.now();
      const signUp = async (tag, role, dbRole) => {
        const email = `verify.vpry.${tag}.${stamp}.${seq}@example.com`;
        const body = { firstName: 'Vpry', lastName: tag, email, phone: `7${String(seq++).padStart(9, '0')}`, password: 'Password1', confirmPassword: 'Password1', role, acceptTerms: true };
        if (role === 'veterinarian') body.licenseNumber = `VERIFY-VPRY-${tag}`;
        await http('POST', `${apiBase}/auth/register`, body);
        if (dbRole) sql(`UPDATE users SET role = '${dbRole}', account_status = 'active', is_active = true WHERE email = '${email}';`);
        const login = await http('POST', `${apiBase}/auth/login`, { email, password: 'Password1' });
        return { email, token: login.json?.data?.token, id: login.json?.data?.user?.id || rows(`SELECT id FROM ${S}.users WHERE email = '${email}'`)[0]?.id, login };
      };
      // One daily job, run the way the scheduler runs it, in a child process on this database (never the live server's timers).
      const runJob = (modPath, call) => new Promise((resolve) => {
        const jobFile = path.join(DATA_DIR, `vpry_job_${call}_${Date.now()}.js`);
        fs.writeFileSync(jobFile, [
          `const path = require('path'); const d = process.argv[2];`,
          `(async () => { const db = require(path.join(d, 'utils', 'database')).default; await db.connect();`,
          `const svc = require(path.join(d, ${JSON.stringify(modPath)})).default;`,
          `const n = await svc.${call}(); await new Promise((r) => setTimeout(r, 1500)); console.log('JOBRESULT=' + JSON.stringify(n === undefined ? null : n)); process.exit(0); })().catch((e) => { console.log('JOBERR ' + e.message); process.exit(1); });`,
        ].join('\n'));
        const p = spawn(process.execPath, [jobFile, path.join(BACKEND, 'dist')], { cwd: BACKEND, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...globalThis.__serverEnv, SEED_ON_STARTUP: 'false' } });
        let out = ''; p.stdout.on('data', (d) => { out += d.toString(); }); p.stderr.on('data', (d) => { out += d.toString(); });
        const t = setTimeout(() => killTree(p), 120000);
        p.on('close', (code) => { clearTimeout(t); const m = out.match(/JOBRESULT=(.*)/); resolve({ code, result: m ? m[1].trim() : null, err: (out.match(/JOBERR .*/) || [''])[0], out }); });
      });
      // A raw statement inside a transaction that is ALWAYS rolled back (psql -f - with ON_ERROR_STOP: an error ends the session,
      // which rolls the open transaction back too). Returns the JSON the final SELECT printed, or the first ERROR line.
      const rolledBack = (stmts, countSql) => {
        const script = `SET search_path TO ${S}, public;\nBEGIN;\n${stmts}\nSELECT (${countSql})::text;\nROLLBACK;\n`;
        try {
          const out = pgRun('psql', ['-h', '127.0.0.1', '-p', String(PG_PORT), '-U', 'postgres', '-d', 'verifydb', '-v', 'ON_ERROR_STOP=1', '-X', '-A', '-t', '-q', '-f', '-'], { input: script });
          const line = out.split('\n').map(l => l.trim()).filter(Boolean).pop() || '';
          return { ok: true, json: JSON.parse(line) };
        } catch (e) {
          const errLines = String(e.stderr || e.message).split('\n').filter(l => /ERROR|DETAIL/.test(l)).map(l => l.replace(/^psql:[^:]*:\d+:\s*/, ''));
          return { ok: false, error: errLines.join(' | ').slice(0, 400) };
        }
      };

      try {
        journey('setup: admin, clinic owner-vet with a standalone clinic, pet owner, farmer, stranger, unbooked vet');
        const admin = await signUp('admin', 'pet_owner', 'admin');
        check(!!admin.token, `the admin could not sign in (${brief(admin.login)})`);
        const ownerVet = await signUp('ownervet', 'veterinarian');
        await http('POST', `${apiBase}/admin/users/${ownerVet.id}/approve`, {}, admin.token);
        ownerVet.token = (await http('POST', `${apiBase}/auth/login`, { email: ownerVet.email, password: 'Password1' })).json?.data?.token;
        const otherVet = await signUp('othervet', 'veterinarian');
        await http('POST', `${apiBase}/admin/users/${otherVet.id}/approve`, {}, admin.token);
        otherVet.token = (await http('POST', `${apiBase}/auth/login`, { email: otherVet.email, password: 'Password1' })).json?.data?.token;
        const petOwner = await signUp('petowner', 'pet_owner');
        const farmer = await signUp('farmer', 'farmer');
        const stranger = await signUp('stranger', 'pet_owner');
        check(!!ownerVet.token && !!otherVet.token && !!petOwner.token && !!farmer.token && !!stranger.token, 'one of the vet / pet owner / farmer / stranger accounts could not sign in');
        const hc = await http('POST', `${apiBase}/vet-hospitals`, { name: `Verify VPRY Clinic ${stamp}`, hospitalType: 'clinic', city: 'Pune' }, ownerVet.token);
        const H = hc.json?.data?.id;
        if (!check(hc.status === 201 && !!H, `the owner-vet creating their clinic: ${brief(hc)}`)) throw new Error('no clinic, cannot continue');

        // ── VPR-004: two animal-ID formats ──
        journey('VPR-004 a desk walk-in and an owner-added animal: ID format and who finds each by its ID card number');
        {
          const walkName = `VpryWalk${stamp}`;
          const wk = await http('POST', `${apiBase}/hospitals/${H}/register-walkin`, { patientName: 'Ramesh Kumar', patientPhone: `9${String(seq++).padStart(9, '0')}`, animalName: walkName, animalSpecies: 'Dog', animalGender: 'male' }, ownerVet.token);
          const walkId = wk.json?.data?.animalId;
          check(wk.status === 200 && !!walkId, `the owner-vet registering a walk-in at their own clinic: ${brief(wk)}`);
          const strangerWalk = await http('POST', `${apiBase}/hospitals/${H}/register-walkin`, { patientName: 'X Y', animalName: 'Nope', animalSpecies: 'Dog' }, stranger.token);
          const vetWalk = await http('POST', `${apiBase}/hospitals/${H}/register-walkin`, { patientName: 'X Y', animalName: 'Nope', animalSpecies: 'Dog' }, otherVet.token);
          check(strangerWalk.status >= 400 && vetWalk.status >= 400, `a stranger / a vet of another practice registering a walk-in at this clinic was not refused: ${brief(strangerWalk)} / ${brief(vetWalk)}`);
          obs(`walk-in by a stranger -> ${brief(strangerWalk)}; by a vet not in the clinic -> ${brief(vetWalk)}`);

          // VPR-005: the owner of a farm animal is registered as a farmer, decided by the species' master data
          const cow = await http('POST', `${apiBase}/hospitals/${H}/register-walkin`, { patientName: 'Selvi K', patientPhone: `9${String(seq++).padStart(9, '0')}`, animalName: `VpryCowWalk${stamp}`, animalSpecies: 'Cattle', animalGender: 'female' }, ownerVet.token);
          const kindOf = (animal) => rows(`SELECT u.role FROM ${S}.animals a JOIN ${S}.users u ON u.id = a.owner_id WHERE a.id = '${animal}'`)[0]?.role;
          check(cow.status === 200 && kindOf(cow.json?.data?.animalId) === 'farmer', `VPR-005: a cow's new owner is '${kindOf(cow.json?.data?.animalId)}': ${brief(cow)}`);
          check(walkId && kindOf(walkId) === 'pet_owner', `VPR-005: a dog's new owner is '${kindOf(walkId)}'`);

          const farmOf = (animal) => rows(`SELECT e.enterprise_type AS type, e.owner_id = a.owner_id AS own FROM ${S}.animals a LEFT JOIN ${S}.enterprises e ON e.id = a.enterprise_id WHERE a.id = '${animal}'`)[0];
          check(farmOf(cow.json?.data?.animalId)?.type === 'dairy_farm' && /^t/.test(String(farmOf(cow.json?.data?.animalId)?.own)), `VPR-005: the desk cow is not on its family's farm: ${JSON.stringify(farmOf(cow.json?.data?.animalId))}`);
          check(walkId && !farmOf(walkId)?.type, `VPR-005: a dog was put on a farm: ${JSON.stringify(farmOf(walkId))}`);

          // another vet's clinic cannot find a family that has not claimed its account: nobody could tell them
          const otherClinic = await http('POST', `${apiBase}/vet-hospitals`, { name: `Vpry Other ${stamp}`, hospitalType: 'clinic' }, otherVet.token);
          const otherId = otherClinic.json?.data?.id;
          const cowUid = rows(`SELECT unique_id FROM ${S}.animals WHERE id = '${cow.json?.data?.animalId}'`)[0]?.unique_id;
          const poach = await http('GET', `${apiBase}/hospitals/${otherId}/desk/lookup?q=${cowUid}`, null, otherVet.token);
          check(!!otherId && poach.status === 200 && (poach.json?.data || []).length === 0, `VPR-043: another clinic found an unclaimed family's animal: ${brief(otherClinic)} / ${brief(poach)}`);

          // VPR-002/003: the desk family signs up themselves: no second account, and the link goes only to the address on record
          const famPhone = `9${String(seq++).padStart(9, '0')}`;
          const famAnimal = { patientName: 'Kamala D', patientPhone: famPhone, animalName: `VpryFam${stamp}`, animalSpecies: 'Goat', animalGender: 'female' };
          const first = await http('POST', `${apiBase}/hospitals/${H}/register-walkin`, famAnimal, ownerVet.token);
          const signUp2 = (email) => http('POST', `${apiBase}/auth/register`, { email, firstName: 'Kamala', lastName: 'Devi', phone: famPhone, password: 'Password1', role: 'farmer', acceptTerms: true });
          const blocked = await signUp2(`vpry-fam-${stamp}@example.com`);
          check(blocked.status === 409 && blocked.json?.error?.code === 'AU_DESK_NO_CHANNEL', `VPR-002: signing up with a number a clinic registered: ${brief(blocked)}`);
          const evil = `vpry-evil-${stamp}@example.com`;
          const again = await http('POST', `${apiBase}/hospitals/${H}/register-walkin`, { ...famAnimal, patientEmail: evil }, ownerVet.token);
          check(first.status === 200 && again.json?.data?.animalId === first.json?.data?.animalId && again.json?.data?.ownerId === first.json?.data?.ownerId, `VPR-003: the same family and animal were registered twice: ${brief(first)} / ${brief(again)}`);
          const acct = rows(`SELECT email FROM ${S}.users WHERE id = '${first.json?.data?.ownerId}'`)[0]?.email || '';
          const links = Number(rows(`SELECT COUNT(*) AS n FROM ${S}.password_reset_tokens WHERE user_id = '${first.json?.data?.ownerId}'`)[0]?.n);
          check(acct.endsWith('@placeholder.local') && links === 0, `VPR-002: the desk put an email on a family's account or sent a link: ${acct}, ${links} link(s)`);
          // a typed number never reaches into another person's account, and the clinic's own record is found again
          const holderPhone = rows(`SELECT phone FROM ${S}.users WHERE id = '${petOwner.id}'`)[0]?.phone;
          if (holderPhone) {
            const probe = { patientName: 'Someone', patientPhone: holderPhone, animalName: `VpryProbe${stamp}`, animalSpecies: 'Goat' };
            const p1 = await http('POST', `${apiBase}/hospitals/${H}/register-walkin`, probe, ownerVet.token);
            const p2 = await http('POST', `${apiBase}/hospitals/${H}/register-walkin`, probe, ownerVet.token);
            check(p1.status === 200 && p1.json?.data?.ownerId !== petOwner.id, `VPR-002: a typed number attached an animal to another person's account: ${brief(p1)}`);
            check(p2.json?.data?.ownerId === p1.json?.data?.ownerId && p2.json?.data?.animalId === p1.json?.data?.animalId, `VPR-003: a repeat visit made a second record: ${brief(p1)} / ${brief(p2)}`);
          }
          const withMail = await http('POST', `${apiBase}/hospitals/${H}/register-walkin`, { ...famAnimal, patientPhone: `9${String(seq++).padStart(9, '0')}`, animalName: `VpryMail${stamp}`, patientEmail: `vpry-first-${stamp}@example.com` }, ownerVet.token);
          const mailLinks = Number(rows(`SELECT COUNT(*) AS n FROM ${S}.password_reset_tokens WHERE user_id = '${withMail.json?.data?.ownerId}' AND used_at IS NULL`)[0]?.n);
          check(withMail.status === 200 && mailLinks <= 1, `VPR-048: registration with an email: ${brief(withMail)}`);
          // last name is optional, and names in any script with initials are accepted
          const signUpAs = (firstName, lastName, key) => http('POST', `${apiBase}/auth/register`, { email: `vpry-name-${key}-${stamp}@example.com`, firstName, lastName, phone: `9${String(seq++).padStart(9, '0')}`, password: 'Password1', role: 'farmer', acceptTerms: true });
          for (const [first, last, key] of [['Kamala', '', 'none'], ['Murugan', 'K.', 'initial'], ['கமலா', '', 'ta']]) {
            const r = await signUpAs(first, last, key);
            check(r.status === 201 || r.status === 200, `signing up as '${first}' '${last}' was refused: ${brief(r)}`);
          }
          {
          // VPR-040..043: an animal already on the platform is found by one exact number, checked in, and the owner can say no
          const own = await http('POST', `${apiBase}/animals`, { name: `VpryDesk${stamp}`, species: 'Dog', gender: 'female' }, petOwner.token);
          const ownId = own.json?.data?.id, ownUid = own.json?.data?.uniqueId;
          const deskUrl = `${apiBase}/hospitals/${H}/desk`;
          const byName = await http('GET', `${deskUrl}/lookup?q=VpryDesk${stamp}`, null, ownerVet.token);
          check(byName.status === 400 && byName.json?.error?.code === 'DESK_EXACT', `VPR-040: a name alone searched: ${brief(byName)}`);
          const outsider = await http('GET', `${deskUrl}/lookup?q=${ownUid}`, null, otherVet.token);
          check(outsider.status === 403, `VPR-040: a vet outside the clinic searched its desk: ${brief(outsider)}`);
          const found = await http('GET', `${deskUrl}/lookup?q=${encodeURIComponent(String(ownUid).replace('-', ' '))}`, null, ownerVet.token);
          const card = found.json?.data?.[0];
          check(found.status === 200 && card?.name === `VpryDesk${stamp}` && !card.id && !card.ownerPhone && !!card.ticket, `VPR-041: match card: ${brief(found)}`);
          const before = await http('GET', `${apiBase}/animals/${ownId}`, null, ownerVet.token);
          check(before.status >= 400, `VPR-042: the clinic saw the animal before check-in: ${brief(before)}`);
          const forged = await http('POST', `${deskUrl}/check-in`, { ticket: `${card?.ticket}x` }, ownerVet.token);
          check(forged.status === 400, `VPR-042: a changed ticket checked an animal in: ${brief(forged)}`);
          const inNow = await http('POST', `${deskUrl}/check-in`, { ticket: card?.ticket }, ownerVet.token);
          const after = await http('GET', `${apiBase}/animals/${ownId}`, null, ownerVet.token);
          check(inNow.status === 200 && after.status === 200, `VPR-042: check-in did not open the record: ${brief(inNow)} / ${brief(after)}`);
          const notMine = await http('POST', `${apiBase}/animals/${ownId}/clinic-visits/${H}/refuse`, {}, stranger.token);
          check(notMine.status >= 400, `VPR-043: a stranger turned down the visit: ${brief(notMine)}`);
          const no = await http('POST', `${apiBase}/animals/${ownId}/clinic-visits/${H}/refuse`, {}, petOwner.token);
          const closed = await http('GET', `${apiBase}/animals/${ownId}`, null, ownerVet.token);
          check(no.status === 200 && closed.status >= 400, `VPR-043: 'not me' did not close the clinic's access: ${brief(no)} / ${brief(closed)}`);
          const retry = await http('POST', `${deskUrl}/check-in`, { ticket: card?.ticket }, ownerVet.token);
          check(retry.status === 403 && retry.json?.error?.code === 'DESK_OWNER_REFUSED', `VPR-043: the clinic checked it in again after 'not me': ${brief(retry)}`);
          const listed = await http('GET', `${apiBase}/workflow/animals/search?q=${encodeURIComponent(`VpryDesk${stamp}`)}&hospitalId=${H}`, null, ownerVet.token);
          check(!listOf(listed).some(x => x.id === ownId), `VPR-043: the refused clinic still lists the animal and its owner: ${brief(listed)}`);
          const ownerEmail = rows(`SELECT email FROM ${S}.users WHERE id = '${petOwner.id}'`)[0]?.email;
          const sneak = await http('POST', `${apiBase}/hospitals/${H}/register-walkin`, { patientName: 'Any Name', patientEmail: ownerEmail, animalName: `VpryDesk${stamp}`, animalSpecies: 'Dog' }, ownerVet.token);
          const still = await http('GET', `${apiBase}/animals/${ownId}`, null, ownerVet.token);
          check(sneak.status === 409 && sneak.json?.error?.code === 'DESK_EMAIL_IN_USE' && still.status >= 400, `VPR-043: registering again undid the owner's 'not me': ${brief(sneak)} / ${brief(still)}`);
          }

          {
          // VPR-020/038: a vet gets one own practice, only while the switch is on, and an empty one is not advertised
          const solo = await signUp('solo', 'veterinarian', 'veterinarian');
          const mine = () => http('POST', `${apiBase}/vet-hospitals/my-practice`, {}, solo.token);
          // on by default since migration 116; an admin can still switch it off, and their choice survives a restart
          check(rows(`SELECT value FROM ${S}.system_settings WHERE key = 'practice.enabled'`)[0]?.value === 'true', 'VPR-038: every vet gets a practice by default');
          sql(`UPDATE system_settings SET value = 'false' WHERE key = 'practice.enabled';`);
          const off = await mine();
          check(off.status === 200 && off.json?.data === null, `VPR-038: a practice was made while the switch is off: ${brief(off)}`);
          sql(`UPDATE system_settings SET value = 'true' WHERE key = 'practice.enabled';`);
          const [a, b] = await Promise.all([mine(), mine()]);
          const id = a.json?.data?.id;
          check(!!id && b.json?.data?.id === id && rows(`SELECT 1 FROM ${S}.vet_hospitals WHERE owner_id = '${solo.id}'`).length === 1, `VPR-020: one practice per vet: ${brief(a)} / ${brief(b)}`);
          const listed = await http('GET', `${apiBase}/vet-hospitals?limit=100`, null, petOwner.token);
          check(listed.status === 200 && !JSON.stringify(listed.json).includes(id), `VPR-020: an empty practice is in the public directory: ${brief(listed)}`);
          // a clinic set up by hand fills in the practice the vet already has; once filled in, a further clinic is a second one
          const filled = await http('POST', `${apiBase}/vet-hospitals`, { name: `VPRY Solo Filled ${stamp}`, hospitalType: 'clinic', city: 'Mysuru' }, solo.token);
          const second = await http('POST', `${apiBase}/vet-hospitals`, { name: `VPRY Solo Second ${stamp}`, hospitalType: 'clinic', city: 'Mandya' }, solo.token);
          check(filled.json?.data?.id === id && filled.json?.data?.name === `VPRY Solo Filled ${stamp}` && second.status < 300 && !!second.json?.data?.id && second.json?.data?.id !== id, `VPR-020: setting up a clinic by hand: ${brief(filled)} same practice ${filled.json?.data?.id === id}; a second ${brief(second)}`);
          const notVet = await http('POST', `${apiBase}/vet-hospitals/my-practice`, {}, petOwner.token);
          check(notVet.status === 403, `VPR-020: a pet owner asked for a practice: ${brief(notVet)}`);
          }

          {
          // VPR-025: what a vet writes carries their practice; what an owner writes carries none, whatever is sent
          const practiceOf = (author) => {
            const title = `VpryStamp ${stamp} ${author}`;
            sql(`INSERT INTO medical_records (user_id, animal_id, veterinarian_id, created_by, record_type, title, content, practice_id)
                 VALUES ('${author}', '${walkId}', ${author === petOwner.id ? 'NULL' : `'${author}'`}, '${author}', 'other', '${title}', 'x', '${H}');`);
            return rows(`SELECT practice_id FROM ${S}.medical_records WHERE title = '${title}'`)[0]?.practice_id ?? null;
          };
          check(practiceOf(ownerVet.id) === H, 'VPR-025: the clinic vet\'s record does not carry the clinic');
          check(practiceOf(petOwner.id) === null, 'VPR-025: an owner\'s own entry was stamped with a practice');
          // VPR-022: a vet with their own practice is described by it, wherever the clinic name is shown
          const clinic = rolledBack('', `SELECT COUNT(*) FROM vet_profiles p JOIN vet_hospitals h ON h.owner_id = p.user_id AND h.id = '${H}' WHERE p.user_id = '${ownerVet.id}' AND vet_clinic_name(p.user_id, p.clinic_name) = h.name`);
          check(clinic.ok && clinic.json === 1, `VPR-022: the clinic shown for its owner is not the practice: ${JSON.stringify(clinic)}`);
          // VPR-022: a profile edit renames the practice it names, and renaming the practice comes back to the profile
          {
            const two = rolledBack(`UPDATE vet_hospitals SET name = 'Vpry Renamed ${stamp}' WHERE id = '${H}';`, `SELECT COUNT(*) FROM vet_profiles WHERE user_id = '${ownerVet.id}' AND vet_clinic_name(user_id, clinic_name) = 'Vpry Renamed ${stamp}'`);
            check(two.ok && two.json === 1, `VPR-022: the clinic name after renaming the practice: ${JSON.stringify(two)}`);
          }
          // VPR-096: a next-visit date on a medical record is recalled once, and never for an animal that has died
          {
            const made = await http('POST', `${apiBase}/animals`, { name: `VpryCheck${stamp}`, species: 'Dog', gender: 'female' }, petOwner.token);
            const rid = made.json?.data?.id;
            sql(`INSERT INTO medical_records (user_id, animal_id, veterinarian_id, record_type, content, follow_up_date) VALUES ('${petOwner.id}', '${rid}', '${ownerVet.id}', 'follow_up', 'x', (NOW() AT TIME ZONE app_timezone())::date + 1);`);
            const n = () => Number(rows(`SELECT COUNT(*) AS n FROM ${S}.notifications WHERE metadata->>'reminder' = 'recheck' AND metadata->>'ref' LIKE '${rid}%'`)[0]?.n);
            sql(`UPDATE animals SET status = 'deceased' WHERE id = '${rid}';`);
            await runJob('services/AppointmentReminderService', 'run');
            const dead = n();
            sql(`UPDATE animals SET status = 'active' WHERE id = '${rid}';`);
            await runJob('services/AppointmentReminderService', 'run');
            await runJob('services/AppointmentReminderService', 'run');
            // midnight in the business timezone between writing the date and running the job moves "tomorrow" on a day
            if (n() === 0) {
              sql(`UPDATE medical_records SET follow_up_date = (NOW() AT TIME ZONE app_timezone())::date + 1 WHERE animal_id = '${rid}';`);
              await runJob('services/AppointmentReminderService', 'run');
            }
            check(dead === 0 && n() === 1, `VPR-096: recheck reminders ${dead} for a dead animal, ${n()} for a live one`);
          }
          // VPR-029: a vet the clinic owner removes loses the clinic's patients and records at once
          {
            const added = await http('POST', `${apiBase}/vet-hospitals/${H}/doctors`, { doctorId: otherVet.id, hospitalRole: 'staff' }, ownerVet.token);
            const before = await http('GET', `${apiBase}/hospitals/${H}/past-patients`, null, otherVet.token);
            const removed = await http('DELETE', `${apiBase}/vet-hospitals/${H}/doctors/${otherVet.id}`, null, ownerVet.token);
            const after = await http('GET', `${apiBase}/hospitals/${H}/past-patients`, null, otherVet.token);
            check(added.status < 300 && before.status === 200 && removed.status === 200 && after.status === 403, `VPR-029: add ${brief(added)}, before ${before.status}, remove ${brief(removed)}, after ${brief(after)}`);
          }
          // H15: a role the list does not name (anyone can register as a groomer) never gets other people's bookings
          {
            const nosy = await signUp('nosy', 'pet_owner', 'groomer');
            const theirs = await http('GET', `${apiBase}/bookings?limit=100`, null, nosy.token);
            const all = Number(rows(`SELECT COUNT(*) AS n FROM ${S}.bookings`)[0]?.n);
            check(all > 0 && theirs.status === 200 && theirs.json?.data?.total === 0, `H15: a groomer with no booking lists ${theirs.json?.data?.total} of ${all}: ${brief(theirs)}`);
          }
          // VPR-204: only the clinic owner changes the team; a doctor working there is refused and nothing is written
          {
            await http('POST', `${apiBase}/vet-hospitals/${H}/doctors`, { doctorId: otherVet.id, hospitalRole: 'staff' }, ownerVet.token);
            const added = await http('POST', `${apiBase}/hospitals/${H}/staff`, { userId: petOwner.id, position: 'receptionist' }, otherVet.token);
            const rowsNow = Number(rows(`SELECT COUNT(*) AS n FROM ${S}.staff_positions WHERE hospital_id = '${H}' AND user_id = '${petOwner.id}'`)[0]?.n);
            await http('DELETE', `${apiBase}/vet-hospitals/${H}/doctors/${otherVet.id}`, null, ownerVet.token);
            check(added.status === 403 && added.json?.error?.code === 'HSP_TEAM_OWNER_ONLY' && rowsNow === 0, `VPR-204: a doctor adding staff: ${brief(added)}, ${rowsNow} row(s)`);
          }
          // VPR-204: a receptionist at a standalone clinic runs the desk and never reads or writes clinical work
          {
            const desk = await signUp('frontdesk', 'pet_owner', 'hospital_staff');
            const typedIn = await http('POST', `${apiBase}/hospitals/${H}/staff`, { userId: desk.id, position: 'receptionist' }, ownerVet.token);
            const typedRows = Number(rows(`SELECT COUNT(*) AS n FROM ${S}.staff_positions WHERE hospital_id = '${H}' AND user_id = '${desk.id}'`)[0]?.n);
            check(typedIn.status === 409 && typedIn.json?.error?.code === 'HSP_STAFF_USE_INVITE' && typedRows === 0, `VPR-215: typing a person in by id at a standalone clinic: ${brief(typedIn)}, ${typedRows} row(s)`);
            sql(`INSERT INTO staff_positions (hospital_id, user_id, position) VALUES ('${H}', '${desk.id}', 'receptionist');`);
            const hired = { status: 200, json: {} };
            const queue = await http('GET', `${apiBase}/hospitals/${H}/queue`, null, desk.token);
            const cases = await http('GET', `${apiBase}/hospitals/${H}/workflow/cases`, null, desk.token);
            const ward = await http('GET', `${apiBase}/hospitals/${H}/inpatient`, null, desk.token);
            const vets = await http('GET', `${apiBase}/hospitals/${H}/workflow/cases`, null, ownerVet.token);
            check(hired.status < 300 && queue.status === 200 && cases.json?.error?.code === 'HSP_CLINIC_VETS_ONLY' && ward.status === 403 && vets.status === 200, `VPR-204: receptionist: added ${brief(hired)}, queue ${queue.status}, cases ${brief(cases)}, ward ${ward.status}; owner cases ${vets.status}`);
            sql(`INSERT INTO appointment_queue (hospital_id, triage_notes, reason) VALUES ('${H}', 'VPRY-SECRET-TRIAGE', 'limping');`);
            const seen = await http('GET', `${apiBase}/hospitals/${H}/queue`, null, desk.token);
            const full = await http('GET', `${apiBase}/hospitals/${H}/queue`, null, ownerVet.token);
            check(!JSON.stringify(seen.json).includes('VPRY-SECRET-TRIAGE') && JSON.stringify(seen.json).includes('limping') && JSON.stringify(full.json).includes('VPRY-SECRET-TRIAGE'), `VPR-204: triage notes on the queue: desk ${brief(seen)}`);
            sql(`DELETE FROM appointment_queue WHERE triage_notes = 'VPRY-SECRET-TRIAGE';`);
            const mine = await http('GET', `${apiBase}/vet-hospitals/my`, null, desk.token);
            const row = (mine.json?.data || []).find(x => x.id === H);
            check(row?.clinical === false, `VPR-204: the receptionist's clinic list: ${brief(mine)}`);
            // the desk registers the family itself; a private network animal known only from that walk-in is not found by name
            const deskName = `VprDeskReg${stamp}`;
            const reg = await http('POST', `${apiBase}/hospitals/${H}/register-walkin`, { patientName: 'Desk Family', patientPhone: `9${String(seq++).padStart(9, '0')}`, animalName: deskName, animalSpecies: 'Dog', animalGender: 'male' }, desk.token);
            const deskAnimal = reg.json?.data?.animalId;
            const before = await http('GET', `${apiBase}/workflow/animals/search?q=${encodeURIComponent(deskName)}&hospitalId=${H}`, null, desk.token);
            const privNet = uuid();
            sql(`INSERT INTO hospital_networks (id, name) VALUES ('${privNet}', 'Verify VPRY Private Network'); INSERT INTO animal_care_contexts (animal_id, network_id, visibility, is_active, enrollment_status) VALUES ('${deskAnimal}', '${privNet}', 'private', true, 'active');`);
            const after = await http('GET', `${apiBase}/workflow/animals/search?q=${encodeURIComponent(deskName)}&hospitalId=${H}`, null, ownerVet.token);
            sql(`DELETE FROM animal_care_contexts WHERE animal_id = '${deskAnimal}'; DELETE FROM hospital_networks WHERE id = '${privNet}';`);
            check(reg.status === 200 && !!deskAnimal && JSON.stringify(before.json).includes(deskName) && !JSON.stringify(after.json).includes(deskName), `VPR-204: receptionist registers a walk-in ${brief(reg)}; search before ${brief(before)}; private after ${brief(after)}`);
            // VPR-095: the desk's day list, "I am coming", check-in from an appointment, and the late-day notice to the receptionist
            const famPet = (await http('POST', `${apiBase}/animals`, { name: `VpryDay${stamp}`, species: 'Dog', gender: 'male' }, petOwner.token)).json?.data?.id;
            const [bkToday, bkTomorrow, bkOther, bkPast] = [uuid(), uuid(), uuid(), uuid()];
            const addBk = (id, vet, days, status, hosp) => sql(`INSERT INTO bookings (id, pet_owner_id, veterinarian_id, animal_id, hospital_id, scheduled_date, time_slot_start, time_slot_end, booking_type, status, reason_for_visit) VALUES ('${id}', '${petOwner.id}', '${vet}', '${famPet}', ${hosp ? `'${hosp}'` : 'NULL'}, app_today() + (${days}), '23:00', '23:30', 'in_person', '${status}', 'VPRY limping');`);
            addBk(bkToday, ownerVet.id, 0, 'confirmed', H); addBk(bkTomorrow, ownerVet.id, 1, 'confirmed', null); addBk(bkOther, otherVet.id, 0, 'confirmed', null); addBk(bkPast, ownerVet.id, -3, 'confirmed', H);
            const dayList = (day, who) => http('GET', `${apiBase}/hospitals/${H}/desk/appointments?day=${day}`, null, who.token);
            const todayBefore = listOf(await dayList('today', desk)); const tomorrowList = listOf(await dayList('tomorrow', desk));
            check(todayBefore.some(b => b.id === bkToday && b.coming === false && b.checkedIn === false && b.name === `VpryDay${stamp}`) && !todayBefore.some(b => b.id === bkOther) && tomorrowList.some(b => b.id === bkTomorrow) && !tomorrowList.some(b => b.id === bkToday),
              `VPR-095: the desk list: today ${JSON.stringify(todayBefore).slice(0, 400)} tomorrow ${JSON.stringify(tomorrowList).slice(0, 300)}`);
            const strangeDesk = await dayList('today', stranger); const vetElsewhere = await dayList('today', otherVet);
            check(strangeDesk.status === 403 && vetElsewhere.status === 403 && !!msgOf(strangeDesk), `VPR-095: the desk list for a stranger ${brief(strangeDesk)}, for another clinic's vet ${brief(vetElsewhere)}`);
            const come = await http('PUT', `${apiBase}/bookings/${bkToday}/coming`, {}, petOwner.token);
            const comeAgain = await http('PUT', `${apiBase}/bookings/${bkToday}/coming`, {}, petOwner.token);
            const comeStranger = await http('PUT', `${apiBase}/bookings/${bkTomorrow}/coming`, {}, stranger.token);
            const comeVet = await http('PUT', `${apiBase}/bookings/${bkTomorrow}/coming`, {}, ownerVet.token);
            const comePast = await http('PUT', `${apiBase}/bookings/${bkPast}/coming`, {}, petOwner.token);
            const comeBad = await http('PUT', `${apiBase}/bookings/not-an-id/coming`, {}, petOwner.token);
            check(come.status === 200 && comeAgain.status === 200 && comeAgain.json?.data?.attendanceConfirmedAt === come.json?.data?.attendanceConfirmedAt && comeStranger.status === 404 && comeVet.status === 404 && codeOf(comePast) === 'BK_COMING_NOT_NOW' && comeBad.status === 404,
              `VPR-095: I am coming: ${brief(come)} again ${brief(comeAgain)} stranger ${brief(comeStranger)} vet ${brief(comeVet)} past ${brief(comePast)} bad id ${brief(comeBad)}`);
            const vetBookings = JSON.stringify((await http('GET', `${apiBase}/bookings?limit=100`, null, ownerVet.token)).json || {});
            const deskIn = await http('POST', `${apiBase}/hospitals/${H}/queue/check-in`, { bookingId: bkToday, animalId: famPet, ownerId: petOwner.id, reason: 'VPRY limping', priority: 'normal' }, desk.token);
            const todayAfter = listOf(await dayList('today', desk)).find(b => b.id === bkToday);
            check(vetBookings.includes('"attendanceConfirmedAt":"') && deskIn.status < 300 && todayAfter?.coming === true && todayAfter?.checkedIn === true, `VPR-095: check-in from the list ${brief(deskIn)}; the row after ${JSON.stringify(todayAfter)}; the vet sees the answer ${vetBookings.includes('"attendanceConfirmedAt":"')}`);
            const lookup = await http('GET', `${apiBase}/hospitals/${H}/desk/lookup?q=${encodeURIComponent('9000000000')}`, null, desk.token);
            const lookupStranger = await http('GET', `${apiBase}/hospitals/${H}/desk/lookup?q=9000000000`, null, stranger.token);
            check(lookup.status === 200 && lookupStranger.status === 403, `VPR-095: the receptionist's desk search ${brief(lookup)}; a stranger ${brief(lookupStranger)}`);
            await runJob('services/AppointmentReminderService', 'desk'); await runJob('services/AppointmentReminderService', 'desk');
            const told = rows(`SELECT metadata->'i18n'->'body'->'params' AS p FROM ${S}.notifications WHERE user_id = '${desk.id}' AND metadata->>'reminder' = 'desk_tomorrow'`);
            check(told.length === 1 && told[0].p.total >= 1 && told[0].p.waiting >= 1, `VPR-095: the receptionist's notice about tomorrow, once: ${JSON.stringify(told)}`);
            // VPR-096: the vet's recheck list and one reminder in three days
            sql(`UPDATE bookings SET status = 'cancelled' WHERE id IN ('${bkToday}', '${bkTomorrow}', '${bkPast}');`);
            sql(`INSERT INTO medical_records (id, animal_id, user_id, veterinarian_id, record_type, title, content, status, follow_up_date, created_at) VALUES ('${uuid()}', '${famPet}', '${petOwner.id}', '${ownerVet.id}', 'follow_up', 'VPRY recheck', 'see again', 'active', app_today() - 2, NOW() - INTERVAL '9 days');`);
            const due = await http('GET', `${apiBase}/vet/rechecks`, null, ownerVet.token);
            const dueOther = await http('GET', `${apiBase}/vet/rechecks`, null, otherVet.token);
            const duePet = await http('GET', `${apiBase}/vet/rechecks`, null, petOwner.token);
            const dueRow = listOf(due).find(r => r.animalId === famPet);
            check(!!dueRow && dueRow.late === true && !listOf(dueOther).some(r => r.animalId === famPet) && duePet.status === 403, `VPR-096: the recheck list ${brief(due)} row ${JSON.stringify(dueRow)}; another vet ${brief(dueOther)}; a pet owner ${brief(duePet)}`);
            const nudge = (who) => http('POST', `${apiBase}/vet/rechecks/remind`, { recheckOf: famPet }, who.token);
            const n1 = await nudge(ownerVet); const n2 = await nudge(ownerVet); const n3 = await nudge(otherVet);
            const nudged = Number(rows(`SELECT COUNT(*) AS n FROM ${S}.notifications WHERE user_id = '${petOwner.id}' AND metadata->>'reminder' = 'recheck_nudge'`)[0]?.n);
            check(n1.status === 200 && codeOf(n2) === 'DESK_RECHECK_REMINDED' && codeOf(n3) === 'DESK_RECHECK_NONE' && nudged === 1, `VPR-096: remind ${brief(n1)}, again ${brief(n2)}, by another vet ${brief(n3)}, notices ${nudged}`);
            // VPR-057: the owner says the animal died; nothing new is planned for it, post-mortem findings still are written, and a mistake can be corrected
            const life = (who, body) => http('PUT', `${apiBase}/animals/${famPet}/life-status`, body, who.token);
            const day0 = rowsSp(`SELECT app_today()::text AS d, (app_today() + 5)::text AS f`)[0];
            sql(`UPDATE bookings SET status = 'confirmed' WHERE id = '${bkTomorrow}';`);
            const diedVet = await life(ownerVet, { died: true, date: day0.d }); const diedStranger = await life(stranger, { died: true, date: day0.d });
            const diedFuture = await life(petOwner, { died: true, date: day0.f }); const died = await life(petOwner, { died: true, date: day0.d });
            check(codeOf(diedVet) === 'AN_DIED_OWNER_ONLY' && diedStranger.status === 403 && codeOf(diedFuture) === 'AN_DIED_FUTURE' && died.json?.data?.status === 'deceased', `VPR-057: vet ${brief(diedVet)}, stranger ${brief(diedStranger)}, future ${brief(diedFuture)}, owner ${brief(died)}`);
            const deadTries = [
              ['vaccination', '/vaccinations', { animalId: famPet, vaccineName: 'Rabies', dateAdministered: day0.d }, ownerVet], ['weight', '/weight-history', { animalId: famPet, weight: 9, unit: 'kg' }, petOwner],
              ['allergy', '/allergies', { animalId: famPet, allergen: 'Pollen', severity: 'mild' }, ownerVet], ['prescription', '/prescriptions', { animalId: famPet, medications: [{ name: 'Test', dosage: '1', frequency: 'daily', duration: '3 days' }], instructions: 'x' }, ownerVet],
              ['surgery record', '/medical-records', { animalId: famPet, recordType: 'surgery', title: 'x', content: 'x' }, ownerVet],
              ['booking', '/bookings', { veterinarianId: ownerVet.id, animalId: famPet, scheduledDate: '2099-03-15', timeSlotStart: '10:00', timeSlotEnd: '10:30', bookingType: 'video_call', reasonForVisit: 'verify' }, petOwner],
            ];
            for (const [what, url, body, who] of deadTries) { const r = await http('POST', apiBase + url, body, who.token); check(r.status === 409 && codeOf(r) === 'AN_DECEASED', `VPR-057: a new ${what} for a deceased animal: ${brief(r)}`); }
            const pm = await http('POST', `${apiBase}/medical-records`, { animalId: famPet, recordType: 'diagnosis', title: 'VPRY post-mortem', content: 'found' }, ownerVet.token);
            const listed = listOf(await http('GET', `${apiBase}/animals?limit=200`, null, petOwner.token)).find(a => a.id === famPet);
            const deadDue = listOf(await http('GET', `${apiBase}/vet/rechecks`, null, ownerVet.token)).some(r => r.animalId === famPet);
            const alive = await life(petOwner, { died: false });
            const weighed = await http('POST', `${apiBase}/weight-history`, { animalId: famPet, weight: 9, unit: 'kg' }, petOwner.token);
            check(pm.status < 300 && listed?.status === 'deceased' && !deadDue && alive.json?.data?.status === 'active' && weighed.status < 300, `VPR-057: post-mortem ${brief(pm)}, list status ${listed?.status}, still due ${deadDue}, corrected ${brief(alive)}, weight after ${brief(weighed)}`);
            // VPR-022: the clinic's GST number and logo; only its owner sees the number; the paper carries the clinic's own letterhead
            const badGst = await http('PUT', `${apiBase}/vet-hospitals/${H}`, { gstin: '123' }, ownerVet.token);
            const setGst = await http('PUT', `${apiBase}/vet-hospitals/${H}`, { gstin: '27ABCDE1234F1Z5', logoUrl: '/uploads/clinic-logos/verify.png' }, ownerVet.token);
            const mineOf = async (who) => (listOf(await http('GET', `${apiBase}/vet-hospitals/my`, null, who.token))).find(h => h.id === H);
            const [ownRow, deskRow, publicRow] = [await mineOf(ownerVet), await mineOf(desk), await http('GET', `${apiBase}/vet-hospitals/${H}`, null, petOwner.token)];
            check(badGst.status === 400 && setGst.status < 300 && ownRow?.gstin === '27ABCDE1234F1Z5' && ownRow?.logoUrl === '/uploads/clinic-logos/verify.png' && deskRow && deskRow.gstin === undefined && !JSON.stringify(publicRow.json || {}).includes('27ABCDE1234F1Z5'),
              `VPR-022: bad number ${brief(badGst)}, saved ${brief(setGst)}, owner sees ${ownRow?.gstin}, desk sees ${deskRow?.gstin}, public ${brief(publicRow)}`);
            const paper = await http('POST', `${apiBase}/prescriptions`, { animalId: famPet, medications: [{ name: 'Test', dosage: '1', frequency: 'daily', duration: '3 days' }], instructions: 'x' }, ownerVet.token);
            const paperId = paper.json?.data?.id || paper.json?.data?.prescription?.id;
            const read = (await http('GET', `${apiBase}/prescriptions/${paperId}`, null, petOwner.token)).json?.data;
            check(read?.letterhead?.name === `Verify VPRY Clinic ${stamp}` && read?.letterhead?.logoUrl === '/uploads/clinic-logos/verify.png' && !JSON.stringify(read.letterhead).includes('27ABCDE'), `VPR-022: the letterhead on the prescription: ${brief(paper)} ${JSON.stringify(read?.letterhead)}`);
            // VPR-060..069, 107: the clinic's receipt, dues, corrections and day total; its own record, invisible to other clinics and never a platform payment
            sql(`UPDATE bookings SET status = 'confirmed' WHERE id = '${bkToday}';`); // the visit the receipt belongs to
            const V = `${apiBase}/hospitals/${H}/visits`;
            const moneyBefore = rows(`SELECT (SELECT COUNT(*) FROM ${S}.payments) AS p, (SELECT COUNT(*) FROM ${S}.invoices) AS i`)[0];
            const bill = (extra, who = desk) => http('POST', V, { animalId: famPet, lines: [{ kind: 'service', description: 'Consultation', quantity: 1, unitPrice: 300, taxRate: 18 }, { kind: 'medicine', description: 'Tablets', quantity: 2, unitPrice: 56, taxRate: 12 }], discount: 12, payment: { amount: 250, mode: 'upi' }, nextVisitDate: day0.f, broughtBy: { name: 'Neighbour', relation: 'friend' }, ...extra }, who.token);
            const [b1, b2] = await Promise.all([bill({}), bill({ payment: { amount: 0, mode: 'cash' } })]);
            const R1 = b1.json?.data; const R2 = b2.json?.data;
            check(b1.status === 201 && R1?.total === 400 && R1?.paid === 250 && R1?.due === 150 && R1?.lines?.[0]?.taxRate === 0 && R1?.tax > 0 && R1?.medicines?.length >= 1 && R1?.broughtByName === 'Neighbour' && R1?.letterhead?.name === `Verify VPRY Clinic ${stamp}` && b2.status === 201 && R1.receiptNo !== R2?.receiptNo,
              `VPR-060/064/065: the receipt: ${brief(b1)} ${JSON.stringify(R1).slice(0, 700)}; two desks at once got numbers ${R1?.receiptNo} and ${R2?.receiptNo}`);
            const badOnes = [['no lines', { lines: [] }, 'DESK_VISIT_EMPTY'], ['a discount over the bill', { discount: 5000 }, 'DESK_VISIT_DISCOUNT'], ['more than the bill paid', { payment: { amount: 5000, mode: 'cash' } }, 'DESK_VISIT_OVERPAID'], ['a word for a price', { lines: [{ description: 'x', unitPrice: 'abc' }] }, 'DESK_VISIT_AMOUNT'], ['no animal', { animalId: undefined }, 'DESK_VISIT_WHO'], ['no way of paying', { payment: { amount: 10 } }, 'DESK_VISIT_MODE']];
            for (const [what, extra, code] of badOnes) { const r = await bill(extra); check(codeOf(r) === code, `VPR-060: a receipt with ${what}: ${brief(r)}`); }
            const notPatient = await http('POST', `${apiBase}/animals`, { name: `VpryNotPatient${stamp}`, species: 'Dog', gender: 'male' }, stranger.token);
            const foreign = await bill({ animalId: notPatient.json?.data?.id });
            const [sx, vx, ox] = [await bill({}, stranger), await bill({}, otherVet), await http('GET', `${V}/${R1?.id}`, null, otherVet.token)];
            check(foreign.status === 403 && sx.status === 403 && vx.status === 403 && ox.status === 403, `VPR-060: a receipt for an animal that is no patient ${brief(foreign)}, by a stranger ${brief(sx)}, by another vet ${brief(vx)}, read by another vet ${brief(ox)}`);
            const pay = (id, body, who = desk) => http('POST', `${V}/${id}/payments`, body, who.token);
            const p1 = await pay(R1.id, { amount: 150, mode: 'cash' }); const p2 = await pay(R1.id, { amount: 1, mode: 'cash' });
            const p3 = await pay(R1.id, { amount: -50, mode: 'cash', kind: 'correction' }); const p4 = await pay(R1.id, { amount: -50, mode: 'cash', kind: 'correction', reason: 'typed 150, got 100' });
            check(p1.json?.data?.due === 0 && codeOf(p2) === 'DESK_VISIT_OVERPAID' && codeOf(p3) === 'DESK_VISIT_REASON' && p4.json?.data?.due === 50 && p4.json?.data?.payments?.length === 3, `VPR-066/067: pay ${brief(p1)}, too much ${brief(p2)}, correct without a reason ${brief(p3)}, with one ${brief(p4)} ${JSON.stringify(p4.json?.data?.payments)}`);
            const duesNow = listOf(await http('GET', `${V}/dues`, null, desk.token)).find(d => d.ownerId === petOwner.id);
            const dayNow = (await http('GET', V, null, desk.token)).json?.data;
            check(duesNow?.due === 450 && dayNow?.summary?.visits >= 2 && dayNow?.summary?.taken === 350 && JSON.stringify(dayNow.summary.modes) === JSON.stringify([{ mode: 'cash', amount: 100 }, { mode: 'upi', amount: 250 }]), `VPR-066/107: family dues ${JSON.stringify(duesNow)}; the day ${JSON.stringify(dayNow?.summary)}`);
            const ask = (who) => http('POST', `${V}/dues/remind`, { ownerId: petOwner.id }, who.token);
            // VPR-098/101: off until the admin switches it on and the person agrees; then the reminder is also written as a WhatsApp one, for this clinic
            const wa = (changes, who = admin) => http('PUT', `${apiBase}/admin/whatsapp-settings`, { changes }, who.token);
            const waNot = await wa({ 'whatsapp.enabled': 'true' }, ownerVet);
            const waOn = await wa({ 'whatsapp.enabled': 'true', 'whatsapp.provider': 'log', 'whatsapp.meta.accessToken': 'verify-secret' });
            const waView = await http('GET', `${apiBase}/admin/whatsapp-settings`, null, admin.token);
            const agree = await http('PUT', `${apiBase}/notification-preferences`, { whatsappReminders: true }, petOwner.token);
            const agreed = await http('GET', `${apiBase}/notification-preferences`, null, petOwner.token);
            const [a1, a2, a3] = [await ask(desk), await ask(ownerVet), await ask(ownerVet)];
            let waRow; for (let i = 0; i < 20 && !waRow; i++) { waRow = rows(`SELECT template, status, to_masked FROM ${S}.whatsapp_log WHERE hospital_id = '${H}'`)[0]; if (!waRow) await new Promise(r => setTimeout(r, 250)); }
            await wa({ 'whatsapp.enabled': 'false' });
            check(waNot.status === 403 && waOn.status === 200 && !JSON.stringify(waView.json).includes('verify-secret') && waView.json?.data?.templates?.length >= 5 && agree.status === 200 && (agreed.json?.data?.whatsappReminders === true)
              && waRow?.template === 'payment_due' && waRow?.status === 'logged' && String(waRow.to_masked).includes('•'), `VPR-098/101/154: a vet on the settings ${brief(waNot)}, admin ${brief(waOn)}, agreed ${JSON.stringify(agreed.json?.data)}, log ${JSON.stringify(waRow)}`);
            check(codeOf(a1) === 'DESK_DUE_DOCTOR_ONLY' && a2.status === 200 && codeOf(a3) === 'DESK_DUE_REMINDED', `VPR-066: a dues reminder by the desk ${brief(a1)}, by the doctor ${brief(a2)}, again ${brief(a3)}`);
            const cx = await http('POST', `${V}/${R2.id}/cancel`, { reason: 'typed twice' }, desk.token); const px = await pay(R2.id, { amount: 1, mode: 'cash' });
            check(!!cx.json?.data?.cancelledAt && codeOf(px) === 'DESK_VISIT_CANCELLED', `VPR-067: cancel ${brief(cx)}, then pay ${brief(px)}`);
            const mineList = listOf(await http('GET', `${apiBase}/my/clinic-receipts?animal=${famPet}`, null, petOwner.token)); const mineOne = await http('GET', `${apiBase}/my/clinic-receipts/${R1.id}`, null, petOwner.token);
            const theirs = await http('GET', `${apiBase}/my/clinic-receipts/${R1.id}`, null, stranger.token);
            check(mineList.length === 1 && mineList[0].id === R1.id && mineOne.json?.data?.total === 400 && codeOf(theirs) === 'DESK_VISIT_NONE', `VPR-069: the family's receipts ${mineList.length}, one ${brief(mineOne)}, a stranger ${brief(theirs)}`);
            // VPR-070: a banned medicine is refused at prescribing and on a receipt; a food-animal ban does not touch a dog; an admin keeps the list
            const rxFor = (name) => http('POST', `${apiBase}/prescriptions`, { animalId: famPet, petOwnerId: petOwner.id, medications: [{ name, dosage: '1 ml', frequency: 'once', duration: '1 day' }] }, ownerVet.token);
            const [ban1, ban2, okFood] = [await rxFor('Inj Diclofenac 75mg'), await bill({ lines: [{ kind: 'medicine', description: 'Nimesulide tablet', unitPrice: 5 }] }), await rxFor('Furazolidone')];
            check(codeOf(ban1) === 'RX_BANNED_ALL' && codeOf(ban2) === 'RX_BANNED_ALL' && okFood.status === 201, `VPR-070: prescribing diclofenac ${brief(ban1)}, billing nimesulide ${brief(ban2)}, a food-animal ban on a dog ${brief(okFood)}`);
            // VPR-134: the list a diagnosis is checked against; only an admin changes it
            const rd1 = listOf(await http('GET', `${apiBase}/master-data/reportable-diseases`, null, ownerVet.token)); const rd2 = await http('GET', `${apiBase}/admin/master-data/reportable-diseases`, null, ownerVet.token);
            check(rd1.some(d => d.name === 'Rabies' && d.spreadsToPeople === true) && rd1.length >= 10 && rd2.status === 403, `VPR-134: reportable diseases ${rd1.length}, a vet on the admin list ${brief(rd2)}`);
            // VPR-100, VPR-107: patients nobody has seen for a while; the day counts who waits
            const quiet = await http('GET', `${apiBase}/hospitals/${H}/past-patients?quietMonths=6`, null, ownerVet.token); const everyone = await http('GET', `${apiBase}/hospitals/${H}/past-patients`, null, ownerVet.token);
            check(quiet.status === 200 && everyone.json?.data?.total >= 1 && !quiet.json.data.items.some(p => p.id === famPet), `VPR-100: quiet patients ${brief(quiet)} ${JSON.stringify(quiet.json?.data).slice(0, 200)}`);
            check(typeof dayNow.summary.waiting === 'number' && typeof dayNow.summary.newFamilies === 'number', `VPR-107: the day counts ${JSON.stringify(dayNow.summary)}`);
            // VPR-133: a death certificate needs its details, then records the death and tells the owner, who can correct it
            const dc = await http('POST', `${apiBase}/certificates`, { certificateType: 'death_certificate', animalId: famPet, petOwnerId: petOwner.id, examinationDate: day0.d }, ownerVet.token);
            const dcId = dc.json?.data?.id; const dcShort = await http('PUT', `${apiBase}/certificates/${dcId}/issue`, {}, ownerVet.token);
            await http('PUT', `${apiBase}/certificates/${dcId}`, { diagnosis: 'Old age' }, ownerVet.token);
            const dcOk = await http('PUT', `${apiBase}/certificates/${dcId}/issue`, {}, ownerVet.token);
            const dcRow = rows(`SELECT a.status, (SELECT COUNT(*) FROM ${S}.notifications n WHERE n.user_id = '${petOwner.id}' AND n.metadata::text LIKE '%NOTIF_DEATH_CERT_BODY%') AS told FROM ${S}.animals a WHERE a.id = '${famPet}'`)[0];
            const dcBack = await http('PUT', `${apiBase}/animals/${famPet}/life-status`, { died: false }, petOwner.token);
            check(dc.status < 300 && codeOf(dcShort) === 'MD_CERT_DEATH_DETAILS' && dcOk.status === 200 && dcRow.status === 'deceased' && Number(dcRow.told) === 1 && dcBack.json?.data?.status === 'active', `VPR-133: draft ${brief(dc)}, without a cause ${brief(dcShort)}, issued ${brief(dcOk)}, animal ${JSON.stringify(dcRow)}, owner corrects ${brief(dcBack)}`);
            // VPR-071: the drug register keeps a running balance, never goes below zero, is the doctors' own, and cannot be rewritten
            const dreg = (body, who = ownerVet) => http('POST', `${apiBase}/hospitals/${H}/drug-register`, { drug: 'Ketamine', unit: 'ml', ...body }, who.token);
            const [d1, d2] = [await dreg({ kind: 'received', quantity: 10, batch: 'K1' }), await dreg({ drug: 'ketamine', kind: 'used', quantity: 1.5, wasted: 0.5, animalId: famPet })];
            const [d3, d4, d5, d6] = [await dreg({ kind: 'used', quantity: 50, animalId: famPet }), await dreg({ kind: 'used', quantity: 1 }), await dreg({ kind: 'correction', quantity: -1 }), await dreg({ kind: 'received', quantity: 1 }, desk)];
            const drugReg = await http('GET', `${apiBase}/hospitals/${H}/drug-register`, null, ownerVet.token); let rewrote = true;
            try { sql(`UPDATE clinic_drug_register SET quantity = 99 WHERE hospital_id = '${H}';`); } catch { rewrote = false; }
            check(d1.status === 201 && d2.status === 201 && codeOf(d3) === 'DESK_DRUG_BALANCE' && codeOf(d4) === 'DESK_DRUG_WHO' && codeOf(d5) === 'DESK_VISIT_REASON' && codeOf(d6) === 'DESK_DOCTOR_ONLY' && drugReg.json?.data?.balances?.[0]?.balance === 8 && drugReg.json.data.entries.length === 2 && !rewrote,
              `VPR-071: received ${brief(d1)}, used ${brief(d2)}, more than left ${brief(d3)}, for nobody ${brief(d4)}, corrected without a reason ${brief(d5)}, by the desk ${brief(d6)}, balances ${JSON.stringify(drugReg.json?.data?.balances)}, rewritten in the database: ${rewrote}`);
            // VPR-132: consent is signed at the desk, the owner is told and reads it; only the owner agrees to euthanasia
            const pen = 'data:image/png;base64,' + 'iVBORw0KGgo'.repeat(12); const cons = (body, who = desk) => http('POST', `${apiBase}/hospitals/${H}/consents`, { animalId: famPet, kind: 'surgery', procedure: 'Neutering', statement: 'I agree', signedBy: 'Neighbour', signerIsOwner: false, relation: 'friend', signature: pen, ...body }, who.token);
            const [c1, c2, c3, c4] = [await cons({}), await cons({ signature: '' }), await cons({ kind: 'euthanasia' }), await cons({}, otherVet)];
            const cMine = listOf(await http('GET', `${apiBase}/my/clinic-consents?animal=${famPet}`, null, petOwner.token)); const cTheirs = listOf(await http('GET', `${apiBase}/my/clinic-consents?animal=${famPet}`, null, stranger.token));
            check(c1.status === 201 && codeOf(c2) === 'DESK_CONSENT_DETAILS' && codeOf(c3) === 'DESK_CONSENT_OWNER' && c4.status === 403 && cMine.length === 1 && cMine[0].procedure === 'Neutering' && cTheirs.length === 0, `VPR-132: signed ${brief(c1)}, unsigned ${brief(c2)}, euthanasia by a neighbour ${brief(c3)}, another clinic's vet ${brief(c4)}, the owner reads ${cMine.length}, a stranger ${cTheirs.length}`);
            const exp = await http('GET', `${V}/export?from=${day0.d}&to=${day0.d}`, null, desk.token); const expBad = await http('GET', `${V}/export?from=x&to=y`, null, desk.token);
            const moneyAfter = rows(`SELECT (SELECT COUNT(*) FROM ${S}.payments) AS p, (SELECT COUNT(*) FROM ${S}.invoices) AS i`)[0];
            check(listOf(exp).length >= 2 && codeOf(expBad) === 'DESK_VISIT_RANGE' && JSON.stringify(moneyBefore) === JSON.stringify(moneyAfter), `VPR-108/155: the list to download ${brief(exp)} ${listOf(exp).length}, bad dates ${brief(expBad)}; platform payments and invoices before ${JSON.stringify(moneyBefore)} after ${JSON.stringify(moneyAfter)}`);
            sql(`DELETE FROM appointment_queue WHERE hospital_id = '${H}' AND animal_id = '${famPet}'; UPDATE bookings SET status = 'cancelled' WHERE id IN ('${bkToday}', '${bkTomorrow}', '${bkOther}');`);
            sql(`UPDATE staff_positions SET is_active = false WHERE hospital_id = '${H}' AND user_id = '${desk.id}';`);
          }
          // VPR-205: a walk-in can be found and prescribed for by the clinic's vet; another clinic's vet cannot
          {
            const wk = await http('POST', `${apiBase}/hospitals/${H}/register-walkin`, { patientName: 'Vpry Rx', patientPhone: `9${String(seq++).padStart(9, '0')}`, animalName: `VpryRxDog${stamp}`, animalSpecies: 'Dog', animalGender: 'male' }, ownerVet.token);
            const aid = wk.json?.data?.animalId; const oid = wk.json?.data?.ownerId;
            const patients = await http('GET', `${apiBase}/animals?view=patients&limit=500`, null, ownerVet.token);
            const picker = await http('GET', `${apiBase}/prescriptions/patients?limit=500`, null, ownerVet.token);
            const family = (picker.json?.data?.users || []).find(u => u.id === oid);
            const theirs = await http('GET', `${apiBase}/animals?ownerId=${oid}`, null, ownerVet.token);
            const rx = (token) => http('POST', `${apiBase}/prescriptions`, { animalId: aid, medications: [{ name: 'Test', dosage: '1', frequency: 'daily', duration: '3 days' }], instructions: 'x' }, token);
            const other = await rx(otherVet.token);
            const mine = await rx(ownerVet.token);
            check(wk.status === 200 && JSON.stringify(patients.json).includes(aid) && !!family && !family.email && theirs.status === 200 && theirs.json?.data?.total === 1, `VPR-205: patients/picker/owner list: ${patients.status} family ${JSON.stringify(family)} ${brief(theirs)}`);
            check(mine.status < 300 && other.status === 403, `VPR-205: prescription by the clinic vet ${brief(mine)}; by another vet ${brief(other)}`);
            // the next-visit date asked in the writer is kept for a walk-in too (no consultation carries it), where reminders read it
            const nextDay = rows(`SELECT (CURRENT_DATE + 14)::text AS d`)[0]?.d;
            const rxNext = await http('POST', `${apiBase}/prescriptions`, { animalId: aid, medications: [{ name: 'Test', dosage: '1', frequency: 'daily', duration: '3 days' }], instructions: 'x', followUpDate: nextDay }, ownerVet.token);
            const kept = rows(`SELECT follow_up_date::text AS d FROM ${S}.medical_records WHERE animal_id = '${aid}' AND record_type = 'follow_up'`);
            check(rxNext.status < 300 && kept.length === 1 && kept[0].d === nextDay, `VPR-205: the next-visit date of a walk-in prescription: ${brief(rxNext)}, kept ${JSON.stringify(kept)}`);
            // VPR-057: the desk search says an animal has died
            sql(`UPDATE animals SET status = 'deceased' WHERE id = '${aid}';`);
            const gone = await http('GET', `${apiBase}/workflow/animals/search?q=${encodeURIComponent('VpryRxDog' + stamp)}&hospitalId=${H}`, null, ownerVet.token);
            sql(`UPDATE animals SET status = 'active' WHERE id = '${aid}';`);
            check(JSON.stringify(gone.json).includes('"animal_status":"deceased"'), `VPR-057: the desk search carries the deceased status: ${brief(gone)}`);
            // the second writer: a medical record on the walk-in (the clinic's vet writes it, another vet is refused and nothing is saved)
            const recBody = { animalId: aid, recordType: 'diagnosis', title: `VpryRec${stamp}`, content: 'seen at the clinic' };
            const recOther = await http('POST', `${apiBase}/medical-records`, recBody, otherVet.token);
            const recMine = await http('POST', `${apiBase}/medical-records`, recBody, ownerVet.token);
            const recCount = Number(rows(`SELECT COUNT(*) AS n FROM ${S}.medical_records WHERE animal_id = '${aid}' AND title = 'VpryRec${stamp}'`)[0]?.n);
            check(recMine.status < 300 && recOther.status === 403 && recCount === 1, `VPR-205: medical record by the clinic vet ${brief(recMine)}; by another vet ${brief(recOther)}; rows ${recCount}`);

          }
          // Audit 2026-12-18: a clinic id in the body never adds staff to another clinic; a doctor cannot be made an owner
          {
            const own = await http('POST', `${apiBase}/vet-hospitals`, { name: `Vpry Own ${stamp}`, hospitalType: 'clinic' }, otherVet.token);
            const mineId = own.json?.data?.id || rows(`SELECT id FROM ${S}.vet_hospitals WHERE owner_id = '${otherVet.id}' LIMIT 1`)[0]?.id;
            await http('POST', `${apiBase}/hospitals/${mineId}/staff`, { hospitalId: H, userId: otherVet.id, position: 'nurse' }, otherVet.token);
            const sneaked = Number(rows(`SELECT COUNT(*) AS n FROM ${S}.staff_positions WHERE hospital_id = '${H}' AND user_id = '${otherVet.id}'`)[0]?.n);
            check(!!mineId && sneaked === 0, `H15: a vet put themselves on another clinic's staff: ${sneaked} row(s), own clinic ${brief(own)}`);
            const crown = await http('POST', `${apiBase}/vet-hospitals/${H}/doctors`, { doctorId: otherVet.id, hospitalRole: 'owner' }, ownerVet.token);
            check(crown.json?.error?.code === 'HSP_OWNER_ROLE_FIXED', `H15: a second owner was made: ${brief(crown)}`);
          }
          // H15: a clinic's own id in the address does not open another clinic's services or departments
          {
            const made = await http('POST', `${apiBase}/vet-hospitals`, { name: `VprOther${stamp}`, hospitalType: 'clinic', city: 'Pune' }, otherVet.token);
            const theirs = made.json?.data?.id;
            const svc = await http('POST', `${apiBase}/vet-hospitals/${H}/services`, { serviceName: 'Checkup', category: 'consultation' }, ownerVet.token);
            const dep = await http('POST', `${apiBase}/vet-hospitals/${H}/departments`, { name: `Surgery${stamp}` }, ownerVet.token);
            const sid = svc.json?.data?.id, did = dep.json?.data?.id;
            const edit = await http('PUT', `${apiBase}/vet-hospitals/${theirs}/services/${sid}`, { serviceName: 'Taken' }, otherVet.token);
            const drop = await http('DELETE', `${apiBase}/vet-hospitals/${theirs}/services/${sid}`, null, otherVet.token);
            const dropDep = await http('DELETE', `${apiBase}/vet-hospitals/${theirs}/departments/${did}`, null, otherVet.token);
            const left = rows(`SELECT (SELECT COUNT(*) FROM ${S}.hospital_services WHERE id = '${sid}' AND is_available AND service_name = 'Checkup') AS s, (SELECT COUNT(*) FROM ${S}.hospital_departments WHERE id = '${did}' AND is_active) AS d`)[0];
            check(!!theirs && !!sid && !!did && edit.status === 404 && drop.status === 404 && dropDep.status === 404 && Number(left?.s) === 1 && Number(left?.d) === 1,
              `H15: another clinic's service or department was changed: ${brief(edit)} ${brief(drop)} ${brief(dropDep)}`);
            const card = await http('PUT', `${apiBase}/vet-hospitals/${H}/doctors/${ownerVet.id}`, { hospitalRole: 'owner', title: 'Founder' }, ownerVet.token);
            const demote = await http('PUT', `${apiBase}/vet-hospitals/${H}/doctors/${ownerVet.id}`, { hospitalRole: 'staff' }, ownerVet.token);
            check(card.status === 200 && demote.json?.error?.code === 'HSP_OWNER_STAYS', `VPR-204: owner's own card: ${brief(card)} ${brief(demote)}`);
          }
          // VPR-023: the hours an owner sees are the hours that can be booked
          {
            sql(`INSERT INTO vet_schedules (veterinarian_id, day_of_week, start_time, end_time) VALUES ('${ownerVet.id}', 'tuesday', '09:15', '13:45') ON CONFLICT (veterinarian_id, day_of_week) DO UPDATE SET start_time = '09:15', end_time = '13:45', is_active = true;`);
            const shown = await http('GET', `${apiBase}/vet-profiles/${ownerVet.id}`, null, petOwner.token);
            const tue = (shown.json?.data?.weeklyHours || []).find(h => h.day === 'tuesday');
            check(shown.status === 200 && tue?.start === '09:15' && tue?.end === '13:45', `VPR-023: hours on the profile: ${brief(shown)}`);
          }
          // VPR-206/208/209/210: a clinic invites staff by email with a position; an existing account joins by accepting while signed in
          {
            const tokenOf = (email) => rows(`SELECT invite_token FROM ${S}.hospital_invites WHERE lower(email) = lower('${email}') ORDER BY created_at DESC LIMIT 1`)[0]?.invite_token;
            const mine = await signUp('attachme', 'pet_owner');
            const wrong = await signUp('wrongacct', 'pet_owner');
            // VPR-109..112: Free for one vet; the first invitation starts the trial by itself; a full plan refuses in words; a payment starts the plan
            const P = `${apiBase}/hospitals/${H}/plan`;
            sql(`DELETE FROM clinic_subscriptions WHERE hospital_id = '${H}'; UPDATE hospital_doctors SET is_active = false WHERE hospital_id = '${H}' AND doctor_id <> '${ownerVet.id}'; UPDATE staff_positions SET is_active = false WHERE hospital_id = '${H}'; UPDATE hospital_invites SET status = 'revoked' WHERE hospital_id = '${H}' AND status = 'pending';`);
            const pl0 = await http('GET', P, null, ownerVet.token); const plOther = await http('GET', P, null, otherVet.token);
            check(pl0.json?.data?.plan?.key === 'free' && pl0.json.data.seats === 1 && pl0.json.data.seatsUsed === 1 && pl0.json.data.plans?.length >= 3 && plOther.status === 403, `VPR-109: the plan of a new clinic ${brief(pl0)} ${JSON.stringify(pl0.json?.data).slice(0, 240)}, another vet ${brief(plOther)}`);
            const inv = await http('POST', `${apiBase}/vet-hospitals/${H}/invites`, { email: mine.email, staffPosition: 'receptionist' }, ownerVet.token);
            const pl1 = await http('GET', P, null, ownerVet.token); const clinicPlan = pl1.json?.data?.plan?.id;
            const trialNote = rows(`SELECT COUNT(*) AS n FROM ${S}.notifications WHERE user_id = '${ownerVet.id}' AND metadata::text LIKE '%NOTIF_PLAN_TRIAL_BODY%'`)[0];
            check(pl1.json?.data?.status === 'trial' && pl1.json.data.plan.key === 'clinic' && pl1.json.data.invitesWaiting === 1 && Number(trialNote.n) === 1, `VPR-110: the first invitation starts the trial ${JSON.stringify(pl1.json?.data).slice(0, 300)}, told ${trialNote.n}`);
            const twice = await http('POST', `${P}/trial`, { planId: clinicPlan }, ownerVet.token);
            const seatsTo = (seatLimit, who = admin) => http('PUT', `${apiBase}/admin/clinic-subscriptions/${H}`, { planId: clinicPlan, status: 'trial', seatLimit, endsAt: '2099-01-01' }, who.token);
            const notAdmin = await seatsTo(99, ownerVet); await seatsTo(2);
            const full = await http('POST', `${apiBase}/vet-hospitals/${H}/invites`, { email: `full.${stamp}@example.com`, staffPosition: 'nurse' }, ownerVet.token);
            check(codeOf(twice) === 'DESK_PLAN_TRIAL_USED' && notAdmin.status === 403 && codeOf(full) === 'DESK_PLAN_SEATS' && /Plan tab/.test(msgOf(full)), `VPR-109/110: a second trial ${brief(twice)}, an owner on the admin route ${brief(notAdmin)}, a full plan ${brief(full)}`);
            const askPlan = await http('POST', `${P}/request`, { planId: clinicPlan, cycle: 'annually' }, ownerVet.token);
            const askedList = (await http('GET', `${apiBase}/admin/clinic-subscriptions`, null, admin.token)).json?.data;
            const pays = await http('POST', `${apiBase}/admin/clinic-subscriptions/${H}/payments`, { planId: clinicPlan, cycle: 'annually', amount: 9990, mode: 'upi' }, admin.token);
            const pl2 = (await http('GET', P, null, ownerVet.token)).json?.data; const rev = (await http('GET', `${apiBase}/admin/clinic-subscriptions`, null, admin.token)).json?.data?.revenue;
            check(askPlan.status === 201 && askedList?.clinics?.find(c => c.id === H)?.requestedCycle === 'annually' && pays.status === 201 && pl2?.status === 'active' && !pl2.requested && new Date(pl2.endsAt).getTime() > Date.now() + 360 * 86400000 && rev?.month >= 9990,
              `VPR-112/152/155: asked ${brief(askPlan)}, paid ${brief(pays)}, plan ${JSON.stringify(pl2).slice(0, 200)}, revenue ${JSON.stringify(rev)}`);
            // the admin changes a price and nothing else moves; the clinic sees the new price
            const before = rows(`SELECT is_published, sort_order FROM ${S}.network_subscription_plans WHERE id = '${clinicPlan}'`)[0];
            const reprice = (v) => http('PUT', `${apiBase}/admin/network-subscription-plans/${clinicPlan}`, { price_monthly: v }, admin.token);
            const rp = await reprice(1234); const seen = (await http('GET', P, null, ownerVet.token)).json?.data?.plans?.find(p => p.id === clinicPlan)?.monthly; await reprice(999);
            const after = rows(`SELECT is_published, sort_order FROM ${S}.network_subscription_plans WHERE id = '${clinicPlan}'`)[0];
            check(rp.status === 200 && seen === 1234 && JSON.stringify(before) === JSON.stringify(after), `VPR-191: new price ${brief(rp)}, the clinic sees ${seen}, order and visibility ${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
            // the plan ends: nothing is lost, only new invitations wait
            sql(`UPDATE clinic_subscriptions SET ends_at = NOW() - INTERVAL '1 day' WHERE hospital_id = '${H}';`);
            const pl3 = (await http('GET', P, null, ownerVet.token)).json?.data; const still = await http('GET', `${apiBase}/hospitals/${H}/visits`, null, ownerVet.token);
            const after3 = await http('POST', `${apiBase}/vet-hospitals/${H}/invites`, { email: `ended.${stamp}@example.com`, staffPosition: 'nurse' }, ownerVet.token);
            check(pl3?.status === 'ended' && pl3.plan.key === 'free' && still.status === 200 && codeOf(after3) === 'DESK_PLAN_SEATS', `VPR-111: ended ${JSON.stringify(pl3).slice(0, 160)}, the desk ${brief(still)}, a new invitation ${brief(after3)}`);
            sql(`UPDATE clinic_subscriptions SET ends_at = NULL, seat_limit = 50 WHERE hospital_id = '${H}';`);
            const tok = tokenOf(mine.email);
            const prev = await http('GET', `${apiBase}/vet-hospitals/invites/token/${tok}`, null);
            check(inv.status === 201 && prev.json?.data?.account_kind === undefined && prev.json?.data?.staff_position === 'receptionist', `VPR-206: invite with a position: ${brief(inv)} preview ${brief(prev)}`);
            const stranger = await http('POST', `${apiBase}/vet-hospitals/${H}/invites`, { email: `nobody.${stamp}@example.com`, staffPosition: 'nurse' }, otherVet.token);
            check(stranger.status === 403, `H15: a vet of another clinic invited staff to this clinic: ${brief(stranger)}`);
            const noToken = await http('POST', `${apiBase}/vet-hospitals/invites/accept-as-me`, { token: tok });
            const asWrong = await http('POST', `${apiBase}/vet-hospitals/invites/accept-as-me`, { token: tok }, wrong.token);
            const docRows = (hid, uid) => Number(rows(`SELECT COUNT(*) AS n FROM ${S}.hospital_doctors WHERE hospital_id = '${hid}' AND doctor_id = '${uid}'`)[0]?.n);
            const inviteStatus = (t) => rows(`SELECT status FROM ${S}.hospital_invites WHERE invite_token = '${t}'`)[0]?.status;
            const staffRows = (uid) => Number(rows(`SELECT COUNT(*) AS n FROM ${S}.staff_positions WHERE hospital_id = '${H}' AND user_id = '${uid}' AND is_active`)[0]?.n);
            check([401, 403].includes(noToken.status) && asWrong.json?.error?.code === 'HSP_INVITE_WRONG_ACCOUNT' && staffRows(wrong.id) === 0 && inviteStatus(tok) === 'pending', `VPR-208: accepting as the wrong account: ${brief(noToken)} / ${brief(asWrong)}`);
            const okAccept = await http('POST', `${apiBase}/vet-hospitals/invites/accept-as-me`, { token: tok }, mine.token);
            const roleRow = rows(`SELECT role FROM ${S}.user_roles WHERE user_id = '${mine.id}' AND role = 'hospital_staff'`)[0];
            check(okAccept.status === 200 && staffRows(mine.id) === 1 && !!roleRow && rows(`SELECT role FROM ${S}.users WHERE id = '${mine.id}'`)[0]?.role === 'pet_owner' && inviteStatus(tok) === 'accepted', `VPR-208: signed-in accept: ${brief(okAccept)} role row ${JSON.stringify(roleRow)} role ${rows(`SELECT role FROM ${S}.users WHERE id = '${mine.id}'`)[0]?.role}`);
            const again = await http('POST', `${apiBase}/vet-hospitals/invites/accept-as-me`, { token: tok }, mine.token);
            const relog = await http('POST', `${apiBase}/auth/login`, { email: mine.email, password: 'Password1' });
            const roles = relog.json?.data?.user?.roles || [];
            check(again.status >= 400 && roles.includes('pet_owner') && roles.includes('hospital_staff'), `VPR-210: login keeps the account's own role and adds the desk: ${JSON.stringify(roles)} second accept ${brief(again)}`);
            const q = await http('GET', `${apiBase}/hospitals/${H}/queue`, null, mine.token);
            const cs = await http('GET', `${apiBase}/hospitals/${H}/workflow/cases`, null, mine.token);
            const otherQ = await http('GET', `${apiBase}/hospitals/${rows(`SELECT id FROM ${S}.vet_hospitals WHERE owner_id = '${otherVet.id}' LIMIT 1`)[0]?.id}/queue`, null, mine.token);
            check(q.status === 200 && cs.json?.error?.code === 'HSP_CLINIC_VETS_ONLY' && otherQ.status === 403, `VPR-208: the new staff member's reach: queue ${q.status}, cases ${brief(cs)}, another clinic ${otherQ.status}`);
            const dup = await http('POST', `${apiBase}/vet-hospitals/${H}/invites`, { email: mine.email, staffPosition: 'nurse' }, ownerVet.token);
            check(dup.json?.error?.code === 'HSP_INVITE_ALREADY_STAFF', `VPR-212: inviting someone already on the team: ${brief(dup)}`);
            // a vet position needs a vet account
            const vetInv = await http('POST', `${apiBase}/vet-hospitals/${H}/invites`, { email: wrong.email, staffPosition: 'veterinarian' }, ownerVet.token);
            const vetAs = await http('POST', `${apiBase}/vet-hospitals/invites/accept-as-me`, { token: tokenOf(wrong.email) }, wrong.token);
            check(vetInv.status === 201 && vetAs.json?.error?.code === 'HSP_INVITE_NOT_VET' && staffRows(wrong.id) === 0 && docRows(H, wrong.id) === 0, `VPR-208: a pet owner accepting a vet position: ${brief(vetAs)}`);
            // removing the person takes the desk away and leaves the account as it was
            const posId = rows(`SELECT id FROM ${S}.staff_positions WHERE hospital_id = '${H}' AND user_id = '${mine.id}'`)[0]?.id;
            const gone = await http('DELETE', `${apiBase}/staff-positions/${posId}`, null, ownerVet.token);
            const relog2 = await http('POST', `${apiBase}/auth/login`, { email: mine.email, password: 'Password1' });
            const roles2 = relog2.json?.data?.user?.roles || [];
            check(gone.status < 300 && !roles2.includes('hospital_staff') && roles2.includes('pet_owner') && (await http('GET', `${apiBase}/hospitals/${H}/queue`, null, mine.token)).status === 403, `VPR-211: after removal ${JSON.stringify(roles2)} ${brief(gone)}`);
            // the owner's list never carries a staff invitation's link, and resend works only for this clinic's pending invitations
            const pend = await http('POST', `${apiBase}/vet-hospitals/${H}/invites`, { email: `pending.${stamp}@example.com`, staffPosition: 'technician' }, ownerVet.token);
            const listed2 = await http('GET', `${apiBase}/vet-hospitals/${H}/invites`, null, ownerVet.token);
            const pendId = pend.json?.data?.id;
            const resent = await http('POST', `${apiBase}/vet-hospitals/${H}/invites/${pendId}/resend`, null, ownerVet.token);
            const resentOther = await http('POST', `${apiBase}/vet-hospitals/${rows(`SELECT id FROM ${S}.vet_hospitals WHERE owner_id = '${otherVet.id}' LIMIT 1`)[0]?.id}/invites/${pendId}/resend`, null, otherVet.token);
            check(pend.status === 201 && !JSON.stringify(pend.json).includes('invite_token') && !JSON.stringify(pend.json).includes('accept-invite?token') && !JSON.stringify((listed2.json?.data || []).filter(x => x.id === pendId)).includes('token') && resent.status === 200 && resentOther.status === 404,
              `VPR-212/213: staff invitation links stay in the email: create ${brief(pend)} list ${brief(listed2)} resend ${brief(resent)} other clinic ${brief(resentOther)}`);
            const sentInfo = rows(`SELECT send_count, email_status, last_sent_at IS NOT NULL AS stamped FROM ${S}.hospital_invites WHERE id = '${pendId}'`)[0];
            check(Number(sentInfo?.send_count) === 2 && !!sentInfo?.email_status && sentInfo?.stamped === true, `VPR-206: the invitation records its sends: ${JSON.stringify(sentInfo)}`);
            // a position typed in by id never grants the extra role (the person did not accept anything)
            const typed = await signUp('typedin', 'pet_owner');
            const typedAdd = await http('POST', `${apiBase}/hospitals/${H}/staff`, { userId: typed.id, position: 'receptionist' }, ownerVet.token);
            const typedId = rows(`SELECT id FROM ${S}.staff_positions WHERE hospital_id = '${H}' AND user_id = '${typed.id}'`)[0]?.id;
            if (typedId) await http('PUT', `${apiBase}/staff-positions/${typedId}`, { notes: 'x' }, ownerVet.token);
            const typedRole = rows(`SELECT 1 FROM ${S}.user_roles WHERE user_id = '${typed.id}' AND role = 'hospital_staff'`).length;
            sql(`DELETE FROM staff_positions WHERE hospital_id = '${H}' AND user_id = '${typed.id}';`);
            check(typedAdd.status === 409 && typedRole === 0 && !typedId, `VPR-210/215: an owner typing a person in by id: ${brief(typedAdd)} role rows ${typedRole}, team row ${typedId}`);
            // an email with no account creates a clinic staff account from the invitation
            const freshEmail = `verify.vpr.newstaff.${stamp}@example.com`;
            await http('POST', `${apiBase}/vet-hospitals/${H}/invites`, { email: freshEmail, staffPosition: 'nurse' }, ownerVet.token);
            const ftok = tokenOf(freshEmail);
            const fprev = await http('GET', `${apiBase}/vet-hospitals/invites/token/${ftok}`, null);
            const noTerms = await http('POST', `${apiBase}/vet-hospitals/invites/accept`, { token: ftok, password: 'Password1', firstName: 'Neha' });
            const made = await http('POST', `${apiBase}/vet-hospitals/invites/accept`, { token: ftok, password: 'Password1', firstName: 'Neha', lastName: 'Staff', acceptTerms: true });
            const fl = await http('POST', `${apiBase}/auth/login`, { email: freshEmail, password: 'Password1' });
            const fq = await http('GET', `${apiBase}/hospitals/${H}/queue`, null, fl.json?.data?.token);
            check(fprev.json?.data?.account_kind === undefined && noTerms.json?.error?.code === 'HSP_INVITE_TERMS' && made.status === 200 && fl.json?.data?.user?.role === 'hospital_staff' && fq.status === 200, `VPR-209: a new staff account from the invitation: preview ${brief(fprev)}, no terms ${brief(noTerms)}, created ${brief(made)}, queue ${fq.status}`);
            // VPR-206/212/213/214/217: the other answers an invitation can get - declined, expired, revoked, a bad position, the
            // owner's own address, a paused account, an address typed in capitals - each ends in words and writes nothing
            {
              const tokOf = (email) => rows(`SELECT invite_token FROM ${S}.hospital_invites WHERE lower(email) = lower('${email}') ORDER BY created_at DESC LIMIT 1`)[0]?.invite_token;
              const stOf = (t) => rows(`SELECT status FROM ${S}.hospital_invites WHERE invite_token = '${t}'`)[0]?.status;
              const teamRows = (uid) => Number(rows(`SELECT COUNT(*) AS n FROM ${S}.staff_positions WHERE hospital_id = '${H}' AND user_id = '${uid}' AND is_active`)[0]?.n);
              const farmer = await signUp('invfarmer', 'farmer');
              // declined: works from the link alone, the owner is told, nothing joins, a second answer is refused
              await http('POST', `${apiBase}/vet-hospitals/${H}/invites`, { email: farmer.email, staffPosition: 'technician' }, ownerVet.token);
              const dTok = tokOf(farmer.email);
              const declined = await http('POST', `${apiBase}/vet-hospitals/invites/decline`, { token: dTok });
              const declinedAgain = await http('POST', `${apiBase}/vet-hospitals/invites/decline`, { token: dTok });
              const acceptAfter = await http('POST', `${apiBase}/vet-hospitals/invites/accept-as-me`, { token: dTok }, farmer.token);
              const told = Number(rows(`SELECT COUNT(*) AS n FROM ${S}.notifications WHERE user_id = '${ownerVet.id}' AND title = 'Invitation declined'`)[0]?.n);
              check(declined.status === 200 && stOf(dTok) === 'declined' && !!rows(`SELECT 1 FROM ${S}.hospital_invites WHERE invite_token = '${dTok}' AND decided_at IS NOT NULL`).length
                && declinedAgain.json?.error?.code === 'HSP_INVITE_USED' && acceptAfter.json?.error?.code === 'HSP_INVITE_USED' && teamRows(farmer.id) === 0 && told >= 1,
                `VPR-206: declining: ${brief(declined)}, again ${brief(declinedAgain)}, accept after ${brief(acceptAfter)}, owner told ${told}`);
              // expired: the link says so, the status is closed, nothing joins; resend gives a fresh week and it works
              await http('POST', `${apiBase}/vet-hospitals/${H}/invites`, { email: farmer.email.toUpperCase(), staffPosition: 'technician' }, ownerVet.token);
              const xTok = tokOf(farmer.email);
              const xId = rows(`SELECT id FROM ${S}.hospital_invites WHERE invite_token = '${xTok}'`)[0]?.id;
              sql(`UPDATE hospital_invites SET expires_at = NOW() - INTERVAL '1 day' WHERE invite_token = '${xTok}';`);
              const xPrev = await http('GET', `${apiBase}/vet-hospitals/invites/token/${xTok}`, null);
              const xAcc = await http('POST', `${apiBase}/vet-hospitals/invites/accept-as-me`, { token: xTok }, farmer.token);
              check(xPrev.json?.error?.code === 'HSP_INVITE_EXPIRED' && xAcc.status >= 400 && teamRows(farmer.id) === 0, `VPR-212: an expired invitation: preview ${brief(xPrev)}, accept ${brief(xAcc)}`);
              // revoked by the owner: the link stops working
              await http('POST', `${apiBase}/vet-hospitals/${H}/invites`, { email: farmer.email, staffPosition: 'technician' }, ownerVet.token);
              const rTok = tokOf(farmer.email);
              const rId = rows(`SELECT id FROM ${S}.hospital_invites WHERE invite_token = '${rTok}'`)[0]?.id;
              const revoked = await http('DELETE', `${apiBase}/vet-hospitals/${H}/invites/${rId}`, null, ownerVet.token);
              const rAcc = await http('POST', `${apiBase}/vet-hospitals/invites/accept-as-me`, { token: rTok }, farmer.token);
              check(revoked.status < 300 && stOf(rTok) === 'revoked' && rAcc.json?.error?.code === 'HSP_INVITE_USED' && teamRows(farmer.id) === 0, `VPR-212: a revoked invitation: ${brief(revoked)}, accept ${brief(rAcc)}`);
              // a bad position, and the owner's own address
              const badPos = await http('POST', `${apiBase}/vet-hospitals/${H}/invites`, { email: `badpos.${stamp}@example.com`, staffPosition: 'wizard' }, ownerVet.token);
              const ownEmail = rows(`SELECT email FROM ${S}.users WHERE id = '${ownerVet.id}'`)[0]?.email;
              const own = await http('POST', `${apiBase}/vet-hospitals/${H}/invites`, { email: ownEmail.toUpperCase(), staffPosition: 'nurse' }, ownerVet.token);
              check(badPos.json?.error?.code === 'HSP_INVITE_POSITION' && own.json?.error?.code === 'HSP_INVITE_OWN_EMAIL', `VPR-212: bad position ${brief(badPos)}, owner's own address ${brief(own)}`);
              // a paused account cannot join; an address typed in capitals still matches the right account once it is active again
              await http('POST', `${apiBase}/vet-hospitals/${H}/invites`, { email: farmer.email.toUpperCase(), staffPosition: 'technician' }, ownerVet.token);
              const pTok = tokOf(farmer.email);
              sql(`UPDATE users SET account_status = 'suspended' WHERE id = '${farmer.id}';`);
              const paused = await http('POST', `${apiBase}/vet-hospitals/invites/accept-as-me`, { token: pTok }, farmer.token);
              sql(`UPDATE users SET account_status = 'active' WHERE id = '${farmer.id}';`);
              const pausedRows = teamRows(farmer.id);
              const okFarmer = await http('POST', `${apiBase}/vet-hospitals/invites/accept-as-me`, { token: pTok }, farmer.token);
              const farmerRole = rows(`SELECT role FROM ${S}.users WHERE id = '${farmer.id}'`)[0]?.role;
              check([401, 403, 409].includes(paused.status) && pausedRows === 0 && okFarmer.status === 200 && teamRows(farmer.id) === 1 && farmerRole === 'farmer',
                `VPR-214: a paused account: ${brief(paused)}, rows ${pausedRows}; after it is active again ${brief(okFarmer)}, role ${farmerRole}`);
              // VPR-216/217: the team list says an account is paused (not why), changing a position works for the owner only,
              // the invited person with an account is told in the app, and a hospital in a network is not invited this way
              const listAll = await http('GET', `${apiBase}/hospitals/${H}/staff`, null, ownerVet.token);
              const mineRow = (listAll.json?.data || []).find(x => x.user_id === farmer.id);
              sql(`UPDATE users SET account_status = 'suspended' WHERE id = '${farmer.id}';`);
              const listPaused = await http('GET', `${apiBase}/hospitals/${H}/staff`, null, ownerVet.token);
              sql(`UPDATE users SET account_status = 'active' WHERE id = '${farmer.id}';`);
              const pausedRow = (listPaused.json?.data || []).find(x => x.user_id === farmer.id);
              const mv = await http('PUT', `${apiBase}/staff-positions/${mineRow?.id}`, { position: 'nurse' }, ownerVet.token);
              const mvOther = await http('PUT', `${apiBase}/staff-positions/${mineRow?.id}`, { position: 'receptionist' }, otherVet.token);
              const nowPos = rows(`SELECT position FROM ${S}.staff_positions WHERE id = '${mineRow?.id}'`)[0]?.position;
              check(!!mineRow && mineRow.account_status === 'active' && pausedRow?.account_status === 'suspended' && mv.status < 300 && mvOther.status === 403 && nowPos === 'nurse',
                `VPR-216: team list ${brief(listAll)}, paused ${pausedRow?.account_status}, change position ${brief(mv)}, by another clinic's vet ${brief(mvOther)}, now ${nowPos}`);
              const invited = Number(rows(`SELECT COUNT(*) AS n FROM ${S}.notifications WHERE user_id = '${farmer.id}' AND title = 'You are invited to a clinic' AND metadata->'i18n'->'body'->>'code' = 'NOTIF_CLINIC_INVITED_BODY'`)[0]?.n);
              const joinedNote = Number(rows(`SELECT COUNT(*) AS n FROM ${S}.notifications WHERE user_id = '${farmer.id}' AND title = 'You joined a clinic'`)[0]?.n);
              const ownerNote = Number(rows(`SELECT COUNT(*) AS n FROM ${S}.notifications WHERE user_id = '${ownerVet.id}' AND title = 'Invitation accepted' AND metadata->'i18n'->'body'->>'code' = 'NOTIF_CLINIC_ACCEPTED_BODY'`)[0]?.n);
              check(invited >= 1 && joinedNote >= 1 && ownerNote >= 1, `VPR-217: notices with codes for translation: invitee told ${invited}, joiner told ${joinedNote}, owner told ${ownerNote}`);
              // VPR-214: a paused account is stopped on every request, with a token issued before the pause, and works again after
              sql(`UPDATE users SET account_status = 'frozen' WHERE id = '${farmer.id}';`);
              const frozenCall = await http('GET', `${apiBase}/animals?limit=1`, null, farmer.token);
              const frozenDesk = await http('GET', `${apiBase}/hospitals/${H}/queue`, null, farmer.token);
              sql(`UPDATE users SET account_status = 'active' WHERE id = '${farmer.id}';`);
              const backCall = await http('GET', `${apiBase}/animals?limit=1`, null, farmer.token);
              check(frozenCall.status === 403 && frozenCall.json?.error?.code === 'AU_ACCOUNT_PAUSED' && frozenDesk.status === 403 && backCall.status === 200, `VPR-214: a frozen account: ${brief(frozenCall)}, desk ${brief(frozenDesk)}, after unfreezing ${brief(backCall)}`);
              // VPR-219 / VPR-198: closing an account only archives it. Every request and sign-in is stopped, nothing is deleted, restore returns the status.
              {
                const fEmail = rows(`SELECT email FROM ${S}.users WHERE id = '${farmer.id}'`)[0]?.email;
                const keepCount = () => JSON.stringify(rows(`SELECT (SELECT COUNT(*) FROM ${S}.animals WHERE owner_id = '${farmer.id}') AS animals, (SELECT COUNT(*) FROM ${S}.users) AS users`)[0]);
                const before = keepCount();
                await new Promise(r => setTimeout(r, 1200)); // a token counts as issued before the archive only when it is at least one second older (iat has second precision)

                const noWhyArch = await http('POST', `${apiBase}/admin/users/${farmer.id}/archive`, {}, admin.token);
                const byStranger = await http('POST', `${apiBase}/admin/users/${farmer.id}/archive`, { reason: 'not an admin' }, farmer.token);
                const adminSelf = await http('POST', `${apiBase}/admin/users/${admin.id}/archive`, { reason: 'verify VPR-219 self' }, admin.token);
                const arch = await http('POST', `${apiBase}/admin/users/${farmer.id}/archive`, { reason: 'verify VPR-219 closed by support' }, admin.token);
                const archCall = await http('GET', `${apiBase}/animals?limit=1`, null, farmer.token);
                const archLogin = await http('POST', `${apiBase}/auth/login`, { email: fEmail, password: 'Password1' });
                const archAgain = await http('POST', `${apiBase}/admin/users/${farmer.id}/archive`, { reason: 'again' }, admin.token);
                const listArch = await http('GET', `${apiBase}/admin/users?accountStatus=archived&search=${encodeURIComponent(fEmail)}`, null, admin.token);
                const archRow = rows(`SELECT account_status, is_active, archived_prev_status, archived_by IS NOT NULL AS by_admin FROM ${S}.users WHERE id = '${farmer.id}'`)[0] || {};
                check(noWhyArch.status === 400 && byStranger.status === 403 && adminSelf.status === 400 && arch.status === 200 && archRow.account_status === 'archived' && archRow.is_active === false && archRow.archived_prev_status === 'active' && archRow.by_admin === true,
                  `VPR-219: archive: no reason ${brief(noWhyArch)}, by a non-admin ${brief(byStranger)}, admin on self ${brief(adminSelf)}, archive ${brief(arch)}, row ${JSON.stringify(archRow)}`);
                check(archCall.status === 403 && archCall.json?.error?.code === 'AU_ACCOUNT_ARCHIVED' && archLogin.status === 403 && archLogin.json?.accountStatus === 'archived' && /closed/i.test(archLogin.json?.message || '') && archAgain.status === 409 && archAgain.json?.error?.code === 'ADM_ALREADY_ARCHIVED',
                  `VPR-219: an archived account is stopped on every request and at sign-in: ${brief(archCall)}, sign-in ${brief(archLogin)}, second archive ${brief(archAgain)}`);
                check(listArch.status === 200 && JSON.stringify(listArch.json).includes(fEmail), `VPR-219: the admin list shows the archived account under its own filter: ${brief(listArch)}`);
                check(keepCount() === before, `VPR-219: archiving deleted something: before ${before}, after ${keepCount()}`);
                const conDef = rows(`SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'users_account_status_check' AND conrelid = '${S}.users'::regclass`)[0]?.d || '';
                check(/archived/.test(conDef), `VPR-237: the account_status constraint must allow 'archived' on the deployed schema, got: ${conDef}`);
                const noWhyRes = await http('POST', `${apiBase}/admin/users/${farmer.id}/restore`, {}, admin.token);
                const res = await http('POST', `${apiBase}/admin/users/${farmer.id}/restore`, { reason: 'verify VPR-219 reopened' }, admin.token);
                const resAgain = await http('POST', `${apiBase}/admin/users/${farmer.id}/restore`, { reason: 'again' }, admin.token);
                const oldToken = await http('GET', `${apiBase}/animals?limit=1`, null, farmer.token);
                const newLogin = await http('POST', `${apiBase}/auth/login`, { email: fEmail, password: 'Password1' });
                const hist = await http('GET', `${apiBase}/admin/users/${farmer.id}/status-history`, null, admin.token);
                const histRows = rows(`SELECT to_status FROM ${S}.account_status_history WHERE user_id = '${farmer.id}' ORDER BY created_at, to_status`).map(x => x.to_status);
                check(noWhyRes.status === 400 && res.status === 200 && resAgain.status === 409 && resAgain.json?.error?.code === 'ADM_NOT_ARCHIVED' && oldToken.status === 401 && newLogin.status === 200 && !!newLogin.json?.data?.token,
                  `VPR-219: restore: no reason ${brief(noWhyRes)}, restore ${brief(res)}, second ${brief(resAgain)}, the old session stays ended ${brief(oldToken)}, new sign-in ${brief(newLogin)}`);
                check(hist.status === 200 && histRows.includes('archived') && histRows.includes('active') && keepCount() === before, `VPR-219: status history keeps archive and restore: ${brief(hist)} ${JSON.stringify(histRows)}`);
                // the stored token stays valid for the rest of this section: only this test bypasses the sign-out-everywhere stamp
                sql(`UPDATE users SET sessions_revoked_at = NULL WHERE id = '${farmer.id}';`);
              }
              // VPR-220: a closed account's listing is hidden from everyone else (list and detail), untouched, and back after restore
              {
                const lt = `VpryHide${stamp}`;
                const made = await http('POST', `${apiBase}/marketplace/listings`, { title: lt, description: 'runtime verification', category: 'feed', listingType: 'fixed_price', price: 100, quantity: 1, unit: 'kg', species: 'cattle', contactPhone: '9876543210', state: 'Kerala', district: 'Thrissur', pincode: '680001' }, farmer.token);
                const LID = made.json?.data?.id || made.json?.data?.listing?.id;
                if (check(!!LID, `VPR-220: the seller creating a listing: ${brief(made)}`)) {
                  const seen = async () => {
                    const l = await http('GET', `${apiBase}/marketplace/listings?search=${encodeURIComponent(lt)}`, null, petOwner.token);
                    const d = await http('GET', `${apiBase}/marketplace/listings/${LID}`, null, petOwner.token);
                    return { inList: (l.json?.data?.items || []).some(x => x.id === LID), detail: d.status };
                  };
                  const before = await seen();
                  await http('POST', `${apiBase}/admin/users/${farmer.id}/archive`, { reason: 'verify VPR-220 hide' }, admin.token);
                  const during = await seen();
                  const statusKept = rows(`SELECT status FROM ${S}.marketplace_listings WHERE id = '${LID}'`)[0]?.status;
                  await http('POST', `${apiBase}/admin/users/${farmer.id}/restore`, { reason: 'verify VPR-220 back' }, admin.token);
                  const after = await seen();
                  check(before.inList && before.detail === 200 && !during.inList && during.detail >= 400 && statusKept === 'active' && after.inList && after.detail === 200,
                    `VPR-220: listing visible ${JSON.stringify(before)}, while the seller's account is closed ${JSON.stringify(during)} (status kept ${statusKept}), after restore ${JSON.stringify(after)}`);
                  sql(`UPDATE users SET sessions_revoked_at = NULL WHERE id = '${farmer.id}';`);
                }
              }
              // VPR-221: "Close my account" - the person closes their own account; blockers explain what is open; nothing is deleted
              {
                const closer = await signUp('closer', 'pet_owner');
                const cEmail = closer.email;
                const chk0 = await http('GET', `${apiBase}/auth/account/close-check`, null, closer.token);
                sql(`INSERT INTO wallets (user_id, balance) VALUES ('${closer.id}', 50) ON CONFLICT (user_id) DO UPDATE SET balance = 50;`);
                const chk1 = await http('GET', `${apiBase}/auth/account/close-check`, null, closer.token);
                const wrongPw = await http('POST', `${apiBase}/auth/account/close`, { password: 'Wrong-pass-1' }, closer.token);
                const blockedTry = await http('POST', `${apiBase}/auth/account/close`, { password: 'Password1' }, closer.token);
                const stillActive = rows(`SELECT account_status FROM ${S}.users WHERE id = '${closer.id}'`)[0]?.account_status;
                const exp = await http('GET', `${apiBase}/auth/account/export`, null, closer.token);
                const adminClose = await http('POST', `${apiBase}/auth/account/close`, { password: 'Password1' }, admin.token);
                check(chk0.status === 200 && (chk0.json?.data?.blockers || []).length === 0 && (chk1.json?.data?.blockers || []).some(b => b.kind === 'wallet_balance' && b.link === '/wallet'),
                  `VPR-221: blockers: none at first ${brief(chk0)}, with money in the wallet ${brief(chk1)}`);
                check(wrongPw.status === 400 && wrongPw.json?.error?.code === 'AU_CLOSE_WRONG_PASSWORD' && blockedTry.status === 409 && blockedTry.json?.error?.code === 'AU_CLOSE_BLOCKED' && stillActive === 'active' && adminClose.status === 403 && adminClose.json?.error?.code === 'AU_CLOSE_ADMIN',
                  `VPR-221: wrong password ${brief(wrongPw)}, blocked ${brief(blockedTry)} (status ${stillActive}), admin ${brief(adminClose)}`);
                check(exp.status === 200 && exp.json?.data?.profile?.email === cEmail && !JSON.stringify(exp.json).includes('password_hash'), `VPR-221: download my data: ${brief(exp)}`);
                sql(`UPDATE wallets SET balance = 0 WHERE user_id = '${closer.id}';`);
                const closed = await http('POST', `${apiBase}/auth/account/close`, { password: 'Password1', reason: 'verify VPR-221' }, closer.token);
                const afterCall = await http('GET', `${apiBase}/animals?limit=1`, null, closer.token);
                const afterLogin = await http('POST', `${apiBase}/auth/login`, { email: cEmail, password: 'Password1' });
                const cRow = rows(`SELECT account_status, archived_by IS NULL AS by_self, archive_reason FROM ${S}.users WHERE id = '${closer.id}'`)[0] || {};
                const cWallet = rows(`SELECT balance FROM ${S}.wallets WHERE user_id = '${closer.id}'`)[0];
                check(closed.status === 200 && cRow.account_status === 'archived' && cRow.by_self === true && cRow.archive_reason === 'verify VPR-221' && afterCall.status === 403 && afterCall.json?.error?.code === 'AU_ACCOUNT_ARCHIVED' && afterLogin.status === 403 && !!cWallet,
                  `VPR-221: closing: ${brief(closed)}, row ${JSON.stringify(cRow)}, next request ${brief(afterCall)}, sign-in ${brief(afterLogin)}, wallet kept ${!!cWallet}`);
                const reopened = await http('POST', `${apiBase}/admin/users/${closer.id}/restore`, { reason: 'verify VPR-221 reopened' }, admin.token);
                const reLogin = await http('POST', `${apiBase}/auth/login`, { email: cEmail, password: 'Password1' });
                check(reopened.status === 200 && reLogin.status === 200, `VPR-221: support reopens it: ${brief(reopened)}, sign-in ${brief(reLogin)}`);
              }
              // VPR-227 / VPR-239 / VPR-240: archiving a clinic owner pauses the clinic, a closed account's email or mobile number cannot sign up again, restore reopens the clinic
              {
                const vRow = rows(`SELECT email, phone FROM ${S}.users WHERE id = '${ownerVet.id}'`)[0] || {};
                const ownClinic = () => rows(`SELECT is_active, paused_by_archive FROM ${S}.vet_hospitals WHERE id = '${H}'`)[0] || {};
                const before = ownClinic();
                await http('POST', `${apiBase}/admin/users/${ownerVet.id}/archive`, { reason: 'verify VPR-227 clinic owner' }, admin.token);
                const during = ownClinic();
                const deskDuring = await http('GET', `${apiBase}/hospitals/${H}/queue`, null, ownerVet.token);
                const signEmail = await http('POST', `${apiBase}/auth/register`, { firstName: 'Re', lastName: 'Use', email: vRow.email, phone: `6${String(seq++).padStart(9, '0')}`, password: 'Password1', confirmPassword: 'Password1', role: 'pet_owner', acceptTerms: true });
                const signPhone = await http('POST', `${apiBase}/auth/register`, { firstName: 'Re', lastName: 'Use', email: `vpry-reuse-${stamp}@example.com`, phone: vRow.phone, password: 'Password1', confirmPassword: 'Password1', role: 'pet_owner', acceptTerms: true });
                await http('POST', `${apiBase}/admin/users/${ownerVet.id}/restore`, { reason: 'verify VPR-227 reopened' }, admin.token);
                const after = ownClinic();
                check(before.is_active === true && during.is_active === false && during.paused_by_archive === true && after.is_active === true && after.paused_by_archive === false && deskDuring.status === 403,
                  `VPR-227: the clinic before ${JSON.stringify(before)}, while its owner's account is closed ${JSON.stringify(during)} (desk ${brief(deskDuring)}), after restore ${JSON.stringify(after)}`);
                check(signEmail.status === 409 && signEmail.json?.error?.code === 'AU_ACCOUNT_CLOSED_REUSE' && signPhone.status === 409 && signPhone.json?.error?.code === 'AU_ACCOUNT_CLOSED_REUSE',
                  `VPR-239: signing up again with a closed account's details: email ${brief(signEmail)}, mobile ${brief(signPhone)}`);
                sql(`UPDATE users SET sessions_revoked_at = NULL WHERE id = '${ownerVet.id}';`);
              }
              // VPR-227 / VPR-228: the TEAM of a closed owner loses access at once, is told, and gets back exactly what it had; a person removed before stays removed
              {
                const nurse = await signUp('arcnurse', 'pet_owner');
                const goneNurse = await signUp('arcgone', 'pet_owner');
                sql(`INSERT INTO staff_positions (hospital_id, user_id, position, is_active) VALUES ('${H}', '${nurse.id}', 'nurse', true), ('${H}', '${goneNurse.id}', 'nurse', false);`);
                const fOwner = await signUp('arcfarmer', 'farmer');
                const fMgr = await signUp('arcmanager', 'farmer');
                const fGone = await signUp('arcworker', 'farmer');
                const farm = await http('POST', `${apiBase}/enterprises`, { name: `Verify Archive Farm ${stamp}`, enterpriseType: 'dairy_farm', city: 'Pune' }, fOwner.token);
                const F = farm.json?.data?.id || farm.json?.data?.enterprise?.id;
                check(!!F, `VPR-228: creating the farm: ${brief(farm)}`);
                sql(`INSERT INTO enterprise_members (enterprise_id, user_id, role, is_active) VALUES ('${F}', '${fMgr.id}', 'manager', true), ('${F}', '${fGone.id}', 'worker', false) ON CONFLICT DO NOTHING;`);
                const look = async () => ({
                  desk: (await http('GET', `${apiBase}/hospitals/${H}/queue`, null, nurse.token)).status,
                  farm: (await http('GET', `${apiBase}/enterprises/${F}/members`, null, fMgr.token)).status,
                  removed: rows(`SELECT (SELECT is_active FROM ${S}.staff_positions WHERE hospital_id = '${H}' AND user_id = '${goneNurse.id}') AS nurse, (SELECT is_active FROM ${S}.enterprise_members WHERE enterprise_id = '${F}' AND user_id = '${fGone.id}') AS worker`)[0],
                });
                const t0 = await look();
                for (const u of [ownerVet, fOwner]) await http('POST', `${apiBase}/admin/users/${u.id}/archive`, { reason: 'verify VPR-228 team' }, admin.token);
                const t1 = await look();
                const statsShut = await http('GET', `${apiBase}/admin/dashboard`, null, admin.token);
                for (const u of [ownerVet, fOwner]) await http('POST', `${apiBase}/admin/users/${u.id}/restore`, { reason: 'verify VPR-228 back' }, admin.token);
                const t2 = await look();
                const toldTeam = Number(rows(`SELECT COUNT(DISTINCT user_id || (metadata->'i18n'->'body'->>'code')) AS n FROM ${S}.notifications WHERE user_id IN ('${nurse.id}', '${fMgr.id}') AND metadata->'i18n'->'body'->>'code' IN ('NOTIF_TEAM_PAUSED_BODY', 'NOTIF_TEAM_BACK_BODY')`)[0]?.n);
                check(t0.desk === 200 && t0.farm === 200 && t1.desk === 403 && t1.farm >= 403 && t2.desk === 200 && t2.farm === 200 && [t0, t1, t2].every(t => t.removed.nurse === false && t.removed.worker === false) && toldTeam === 4,
                  `VPR-227/228: team access before ${JSON.stringify(t0)}, while the owners' accounts are closed ${JSON.stringify(t1)}, after restore ${JSON.stringify(t2)}, notices ${toldTeam}/4`);
                check(statsShut.status === 200 && Number(statsShut.json?.data?.archivedUsers ?? statsShut.json?.data?.stats?.archivedUsers) >= 2, `VPR-234: the dashboard counts closed accounts: ${brief(statsShut)}`);
                sql(`UPDATE users SET sessions_revoked_at = NULL WHERE id IN ('${ownerVet.id}', '${fOwner.id}');`);
                // the owner who wants to close the account hands the farm to a manager first, and then may close it
                const blockedBy = await http('GET', `${apiBase}/auth/account/close-check`, null, fOwner.token);
                const hand = await http('POST', `${apiBase}/enterprises/${F}/transfer-ownership`, { userId: fMgr.id }, fOwner.token);
                const freeNow = await http('GET', `${apiBase}/auth/account/close-check`, null, fOwner.token);
                check((blockedBy.json?.data?.blockers || []).length > 0 && hand.status === 200 && (freeNow.json?.data?.blockers || []).length === 0 && rows(`SELECT owner_id FROM ${S}.enterprises WHERE id = '${F}'`)[0]?.owner_id === fMgr.id,
                  `VPR-228: closing with a team ${brief(blockedBy)}, hand-over ${brief(hand)}, closing after it ${brief(freeNow)}`);
                sql(`UPDATE staff_positions SET is_active = false WHERE hospital_id = '${H}' AND user_id = '${nurse.id}';`);
              }
              // VPR-236: sign-in says why in a code every language translates
              {
                const shut = await signUp('statuses', 'pet_owner');
                const seenCodes = {};
                for (const [st, code] of [['frozen', 'AU_SIGNIN_FROZEN'], ['suspended', 'AU_SIGNIN_SUSPENDED'], ['pending_approval', 'AU_SIGNIN_PENDING'], ['archived', 'AU_SIGNIN_CLOSED']]) {
                  sql(`UPDATE users SET account_status = '${st}' WHERE id = '${shut.id}';`);
                  const r = await http('POST', `${apiBase}/auth/login`, { email: shut.email, password: 'Password1' });
                  seenCodes[st] = r.status === 403 && r.json?.error?.code === code ? 'ok' : brief(r);
                }
                check(Object.values(seenCodes).every(x => x === 'ok'), `VPR-236: sign-in refusals: ${JSON.stringify(seenCodes)}`);
              }
              // VPR-222 / VPR-223 / VPR-224 / VPR-225: admin view as and act as - reason + own password, one live session, read-only view, hard denials, stamped writes, append-only log
              {
                const start = (personId, mode, over = {}) => http('POST', `${apiBase}/admin/access/start`, { personId, mode, category: 'asked_by_phone', reason: 'The farmer phoned support and asked for help adding a record', password: 'Password1', ...over }, admin.token);
                const target = petOwner;
                const badPw = await start(target.id, 'act', { password: 'Wrong-pass-1' });
                const shortWhy = await start(target.id, 'act', { reason: 'too short' });
                const onAdmin = await start(admin.id, 'view');
                const onOtherAdmin = await start(rows(`SELECT id FROM ${S}.users WHERE role = 'admin' AND id <> '${admin.id}' LIMIT 1`)[0]?.id || admin.id, 'view');
                const notAdmin = await http('POST', `${apiBase}/admin/access/start`, { personId: target.id, mode: 'view', reason: 'a reason that is long enough', password: 'Password1' }, otherVet.token);
                check(badPw.status === 400 && badPw.json?.error?.code === 'ADM_ACCESS_PASSWORD' && shortWhy.status === 400 && shortWhy.json?.error?.code === 'ADM_ACCESS_REASON' && onAdmin.status === 400 && onOtherAdmin.status >= 400 && notAdmin.status === 403,
                  `VPR-222/224: bad password ${brief(badPw)}, short reason ${brief(shortWhy)}, own account ${brief(onAdmin)}, another admin ${brief(onOtherAdmin)}, by a non-admin ${brief(notAdmin)}`);

                const mine0 = JSON.stringify((await http('GET', `${apiBase}/animals?limit=200`, null, target.token)).json?.data?.items?.map(a => a.id) || []);
                // view as: read-only
                const v = await start(target.id, 'view');
                const vTok = v.json?.data?.token;
                const vRead = await http('GET', `${apiBase}/animals?limit=200`, null, vTok);
                const vWrite = await http('POST', `${apiBase}/animals`, { name: 'ViewAsMustFail', species: 'Dog', gender: 'male' }, vTok);
                const vAdmin = await http('GET', `${apiBase}/admin/users`, null, vTok);
                const vWho = await http('GET', `${apiBase}/access/session`, null, vTok);
                const second = await start(target.id, 'act');
                const vEnd = await http('POST', `${apiBase}/access/end`, {}, vTok);
                const vAfter = await http('GET', `${apiBase}/animals?limit=1`, null, vTok);
                check(v.status === 200 && !!vTok && JSON.stringify(vRead.json?.data?.items?.map(a => a.id) || []) === mine0 && vWrite.status === 403 && vWrite.json?.error?.code === 'AU_VIEW_ONLY' && vAdmin.status === 403 && vWho.status === 200 && vWho.json?.data?.mode === 'view'
                    && second.status === 409 && second.json?.error?.code === 'ADM_ACCESS_OPEN' && vEnd.status === 200 && vAfter.status === 401 && vAfter.json?.error?.code === 'AU_ACCESS_ENDED',
                  `VPR-223: view as: start ${brief(v)}, same list as the person ${JSON.stringify(vRead.json?.data?.items?.map(a => a.id) || []) === mine0}, write ${brief(vWrite)}, admin route ${brief(vAdmin)}, who ${brief(vWho)}, second session ${brief(second)}, end ${brief(vEnd)}, after end ${brief(vAfter)}`);

                // act as: works as the person, stamped, with hard denials, the person is told
                const a = await start(target.id, 'act');
                const aTok = a.json?.data?.token;
                const aMake = await http('POST', `${apiBase}/animals`, { name: `ActAs${stamp}`, species: 'Dog', gender: 'male' }, aTok);
                const madeId = aMake.json?.data?.id || aMake.json?.data?.animal?.id;
                const own = await http('POST', `${apiBase}/animals`, { name: `OwnMade${stamp}`, species: 'Dog', gender: 'male' }, target.token);
                const ownId = own.json?.data?.id || own.json?.data?.animal?.id;
                const stamped = rows(`SELECT table_name, op, admin_id, person_id FROM ${S}.act_as_writes WHERE row_id = '${madeId}'`);
                const ownStamped = rows(`SELECT 1 FROM ${S}.act_as_writes WHERE row_id = '${ownId}'`);
                const denials = [];
                for (const [m, pth, body] of [['PUT', '/auth/profile', { phone: '9000000099' }], ['POST', '/auth/logout-all', {}], ['POST', '/auth/account/close', { password: 'Password1' }], ['POST', '/admin/access/start', { personId: target.id, mode: 'view' }], ['GET', '/admin/users', null], ['POST', '/wallet/withdrawals', { amount: 10 }],
                  // the allow-list (services/actAsPolicy.ts): money, handing things over, accepting for someone, AI
                  ['POST', `/grooming/orders/${uuid()}/confirm-payment`, {}], ['PUT', `/bookings/${uuid()}/cancel`, { reason: 'verify' }], ['POST', `/enterprises/${uuid()}/transfer-ownership`, { userId: uuid() }],
                  ['GET', '/ai-copilot/sessions', null], ['POST', '/ai-copilot/sessions', {}]]) {
                  const r = await http(m, `${apiBase}${pth}`, body, aTok);
                  if (r.status !== 403 || !['AU_ACT_AS_DENIED', 'ADMIN_ONLY', 'FORBIDDEN_ROLE'].includes(r.json?.error?.code)) denials.push(`${m} ${pth} -> ${brief(r)}`);
                }
                const aWeight = await http('POST', `${apiBase}/weight-history`, { animalId: madeId, weight: 11, unit: 'kg' }, aTok);
                const wSeen = listOf(await http('GET', `${apiBase}/weight-history/animal/${madeId}`, null, target.token));
                check(aWeight.status < 300 && wSeen.some(w => w.enteredByAdmin === true && w.enteredBy && w.enteredFor), `VPR-225: a weight support entered says so to the person: ${brief(aWeight)} ${JSON.stringify(wSeen).slice(0, 200)}`);
                const told = Number(rows(`SELECT COUNT(*) AS n FROM ${S}.notifications WHERE user_id = '${target.id}' AND metadata->'i18n'->'body'->>'code' = 'NOTIF_ACCESS_STARTED_BODY'`)[0]?.n);
                check(a.status === 200 && !!madeId && stamped.length === 1 && stamped[0].table_name === 'animals' && stamped[0].admin_id === admin.id && stamped[0].person_id === target.id && ownStamped.length === 0 && denials.length === 0 && told >= 1,
                  `VPR-224/225: act as: start ${brief(a)}, record made ${brief(aMake)}, stamped ${JSON.stringify(stamped)}, the person's own record stamped ${ownStamped.length}, denials not refused: ${denials.join('; ') || 'none'}, person told ${told}`);
                const hist = await http('GET', `${apiBase}/auth/account/access-history`, null, target.token);
                const aEnd = await http('POST', `${apiBase}/access/end`, {}, aTok);
                const endedNote = Number(rows(`SELECT COUNT(*) AS n FROM ${S}.notifications WHERE user_id = '${target.id}' AND metadata->'i18n'->'body'->>'code' = 'NOTIF_ACCESS_ENDED_BODY'`)[0]?.n);
                const log = await http('GET', `${apiBase}/admin/access/sessions?personId=${target.id}`, null, admin.token);
                check(hist.status === 200 && (hist.json?.data || []).some(x => x.mode === 'act' && /Platform support/.test(x.by)) && aEnd.status === 200 && endedNote >= 1 && log.status === 200 && (log.json?.data?.items || []).some(x => x.mode === 'act' && x.writes >= 1 && x.requests >= 1),
                  `VPR-222/231: the person's history ${brief(hist)}, end ${brief(aEnd)}, end notice ${endedNote}, admin log ${brief(log)}`);
                // the log cannot be changed or removed, by anyone with the application's database access
                let cannotChange = 0;
                for (const stmt of [`UPDATE admin_access_events SET path = 'x'`, `DELETE FROM admin_access_events`, `TRUNCATE admin_access_events`, `UPDATE admin_access_sessions SET reason = 'changed'`, `DELETE FROM admin_access_sessions`]) {
                  try { sql(`${stmt};`); } catch { cannotChange++; }
                }
                const chain = rows(`SELECT COUNT(*) FILTER (WHERE row_hash IS NOT NULL AND length(row_hash) = 64)::int AS hashed, COUNT(*)::int AS total FROM ${S}.admin_access_events`)[0] || {};
                check(cannotChange === 5 && chain.total > 0 && chain.hashed === chain.total, `VPR-222: the access log is append-only: ${cannotChange}/5 changes refused, hashed rows ${JSON.stringify(chain)}`);
                // an archived person can be viewed but not acted as
                const gone = await signUp('gone', 'pet_owner');
                await http('POST', `${apiBase}/admin/users/${gone.id}/archive`, { reason: 'verify VPR-223 archived view' }, admin.token);
                const gView = await start(gone.id, 'view');
                const gRead = await http('GET', `${apiBase}/animals?limit=1`, null, gView.json?.data?.token);
                const gAct = await start(gone.id, 'act');
                await http('POST', `${apiBase}/access/end`, {}, gView.json?.data?.token);
                check(gView.status === 200 && gRead.status === 200 && gAct.status === 409 && gAct.json?.error?.code === 'ADM_ACCESS_NOT_ACTIVE', `VPR-223: archived account: view ${brief(gView)} read ${brief(gRead)}, act ${brief(gAct)}`);
                // five wrong passwords lock the start (this is the last use of the admin's access in the run, so the 15 minute lock affects nothing after it)
                let last;
                for (let i = 0; i < 6; i++) last = await http('POST', `${apiBase}/admin/access/start`, { personId: target.id, mode: 'view', reason: 'a reason that is long enough', password: 'Nope-1234' }, admin.token);
                check(last.status === 403 && last.json?.error?.code === 'ADM_ACCESS_LOCKED', `VPR-224: five wrong passwords lock the start: ${brief(last)}`);
              }




              sql(`UPDATE staff_positions SET is_active = false WHERE hospital_id = '${H}' AND user_id = '${farmer.id}';`);
            }
            // leaving: the person closes their own team row; the owner cannot leave; nothing is deleted; a second leave is refused in words
            const ftoken = fl.json?.data?.token;
            const left = await http('POST', `${apiBase}/vet-hospitals/${H}/leave`, null, ftoken);
            const leftAgain = await http('POST', `${apiBase}/vet-hospitals/${H}/leave`, null, ftoken);
            const ownerLeave = await http('POST', `${apiBase}/vet-hospitals/${H}/leave`, null, ownerVet.token);
            const afterQ = await http('GET', `${apiBase}/hospitals/${H}/queue`, null, ftoken);
            const kept = rows(`SELECT COUNT(*) AS n, COUNT(*) FILTER (WHERE is_active) AS a FROM ${S}.staff_positions WHERE hospital_id = '${H}' AND user_id = '${fl.json?.data?.user?.id}'`)[0];
            check(left.status === 200 && leftAgain.json?.error?.code === 'HSP_LEAVE_NONE' && ownerLeave.json?.error?.code === 'HSP_LEAVE_OWNER' && afterQ.status === 403 && Number(kept?.n) === 1 && Number(kept?.a) === 0,
              `VPR-211: leaving the clinic: ${brief(left)} again ${brief(leftAgain)} owner ${brief(ownerLeave)} queue ${afterQ.status} rows ${JSON.stringify(kept)}`);
            const keptMine = rows(`SELECT COUNT(*) AS n, COUNT(*) FILTER (WHERE is_active) AS a FROM ${S}.staff_positions WHERE hospital_id = '${H}' AND user_id = '${mine.id}'`)[0];
            check(Number(keptMine?.n) === 1 && Number(keptMine?.a) === 0, `VPR-211: removing staff closes the row and keeps the history: ${JSON.stringify(keptMine)}`);
            const removedNote = Number(rows(`SELECT COUNT(*) AS n FROM ${S}.notifications WHERE user_id = '${mine.id}' AND title = 'Removed from a clinic team' AND metadata->'i18n'->'body'->>'code' = 'NOTIF_CLINIC_REMOVED_BODY'`)[0]?.n);
            const posCheck = await http('POST', `${apiBase}/vet-hospitals/${H}/invites`, { email: `x.${stamp}@example.com`, staffPosition: 'nurse' }, ownerVet.token);
            let dbRefused = false;
            try { sql(`UPDATE hospital_invites SET staff_position = 'wizard' WHERE id = '${posCheck.json?.data?.id}';`); } catch { dbRefused = true; }
            check(removedNote >= 1 && posCheck.status === 201 && dbRefused, `VPR-211/206: the removed person is told (${removedNote}); the database refuses a position outside the list (${dbRefused})`);
            sql(`UPDATE hospital_invites SET status = 'revoked' WHERE lower(email) = lower('${wrong.email}');`);
            const takenEmail = await http('POST', `${apiBase}/vet-hospitals/${H}/invites`, { email: wrong.email, staffPosition: 'technician' }, ownerVet.token);
            const takenAcc = await http('POST', `${apiBase}/vet-hospitals/invites/accept`, { token: tokenOf(wrong.email), password: 'Password1', firstName: 'X', acceptTerms: true });
            check(takenAcc.json?.error?.code === 'HSP_INVITE_SIGN_IN', `VPR-208: an existing account is never joined with a password at the link: ${brief(takenAcc)} ${brief(takenEmail)}`);
          }
          // VPR-030: the owner sees who can open the animal, ends a clinic visit early, and a stranger learns nothing
          {
            const own = await http('POST', `${apiBase}/animals`, { name: `VprySee${stamp}`, species: 'Dog', gender: 'female' }, petOwner.token);
            const sid = own.json?.data?.id;
            sql(`INSERT INTO hospital_patients (hospital_id, animal_id, source) VALUES ('${H}', '${sid}', 'walk_in');`);
            const see = await http('GET', `${apiBase}/animals/${sid}/access`, null, petOwner.token);
            check(see.status === 200 && see.json?.data?.clinics?.some(c => c.id === H) && see.json?.data?.canStop === true, `VPR-030: who can see: ${brief(see)}`);
            const nosy = await http('GET', `${apiBase}/animals/${sid}/access`, null, ownerVet.token);
            check(nosy.status === 403, `VPR-030: a visiting clinic's vet listed who else can see the animal: ${brief(nosy)}`);
            const stopped = await http('POST', `${apiBase}/animals/${sid}/clinic-visits/${H}/stop`, {}, petOwner.token);
            const after = await http('GET', `${apiBase}/animals/${sid}`, null, ownerVet.token);
            check(stopped.status === 200 && after.status === 403, `VPR-030: stop access: ${brief(stopped)} then the clinic vet got ${brief(after)}`);
          }
          // VPR-026: the clinic reads what it wrote, however long ago, and nothing else
          sql(`UPDATE hospital_patients SET created_at = NOW() - INTERVAL '90 days' WHERE hospital_id = '${H}' AND animal_id = '${walkId}';`);
          const past = await http('GET', `${apiBase}/hospitals/${H}/past-patients`, null, ownerVet.token);
          check(past.status === 200 && past.json?.data?.items?.some(x => x.id === walkId), `VPR-026: past patients: ${brief(past)}`);
          const mineOnly = await http('GET', `${apiBase}/hospitals/${H}/past-patients/${walkId}/records`, null, ownerVet.token);
          const body = JSON.stringify(mineOnly.json?.data || []);
          check(mineOnly.status === 200 && body.includes(`VpryStamp ${stamp} ${ownerVet.id}`) && !body.includes(`VpryStamp ${stamp} ${petOwner.id}`), `VPR-026: the practice's own records only: ${brief(mineOnly)}`);
          const theirs = await http('GET', `${apiBase}/hospitals/${H}/past-patients/${walkId}/records`, null, otherVet.token);
          check(theirs.status === 403, `VPR-026: a vet outside the practice read its records: ${brief(theirs)}`);
          // back inside the visit window: the checks after this one open the walk-in as a current patient
          sql(`UPDATE hospital_patients SET created_at = NOW() WHERE hospital_id = '${H}' AND animal_id = '${walkId}';`);
          }

          {
          // VPR-095/096: a confirmed appointment tomorrow is reminded once, a dead animal never
          const pet = await http('POST', `${apiBase}/animals`, { name: `VpryRemind${stamp}`, species: 'Dog', gender: 'female' }, petOwner.token);
          const petId = pet.json?.data?.id;
          sql(`INSERT INTO bookings (pet_owner_id, veterinarian_id, animal_id, scheduled_date, time_slot_start, time_slot_end, status)
               VALUES ('${petOwner.id}', '${ownerVet.id}', '${petId}', (NOW() AT TIME ZONE app_timezone())::date + 1, '10:30', '11:00', 'confirmed');`);
          const count = () => Number(rows(`SELECT COUNT(*) AS n FROM ${S}.notifications WHERE user_id = '${petOwner.id}' AND metadata->>'reminder' = 'day_before'`)[0]?.n);
          const first = await runJob('services/AppointmentReminderService', 'run');
          await runJob('services/AppointmentReminderService', 'run');
          check(count() === 1, `VPR-095: the day-before reminder was sent ${count()} times (${first.err || first.result})`);
          }

          {
          // VPR-040/041: the family is also found by first name and village, both written exactly
          const village = `Rampur${stamp}`;
          const reg = await http('POST', `${apiBase}/hospitals/${H}/register-walkin`, { patientName: 'Ganga', patientAddress: village, animalName: `VpryVill${stamp}`, animalSpecies: 'Goat', animalDob: '2023-01-10' }, ownerVet.token);
          const by = await http('GET', `${apiBase}/hospitals/${H}/desk/lookup?q=${encodeURIComponent(`ganga, ${village}`)}`, null, ownerVet.token);
          const card = by.json?.data?.find(x => x.name === `VpryVill${stamp}`);
          check(reg.status === 200 && by.status === 200 && card?.ownerVillage === village && !!card.dateOfBirth, `VPR-040/041: name and village: ${brief(reg)} / ${brief(by)}`);
          const half = await http('GET', `${apiBase}/hospitals/${H}/desk/lookup?q=${encodeURIComponent(`gan, ${village}`)}`, null, ownerVet.token);
          check(half.status === 200 && (half.json?.data || []).length === 0, `VPR-040: a part of a name searched: ${brief(half)}`);
          // VPR-044: admin sees the clinic's desk activity; nobody else does
          const seen = await http('GET', `${apiBase}/admin/compliance/desk-activity`, null, admin.token);
          const row = seen.json?.data?.find(x => x.hospitalId === H);
          check(seen.status === 200 && row?.searches > 0 && row.refused > 0 && row.unusual === true, `VPR-044: desk activity: ${brief(seen)}`);
          const notAdmin = await http('GET', `${apiBase}/admin/compliance/desk-activity`, null, ownerVet.token);
          check(notAdmin.status === 403, `VPR-044: a vet read the desk activity: ${brief(notAdmin)}`);
          }

          const homeName = `VpryHome${stamp}`;
          const an = await http('POST', `${apiBase}/animals`, { name: homeName, species: 'Dog', gender: 'female' }, petOwner.token);
          const homeId = an.json?.data?.id;
          check(an.status < 300 && !!homeId, `the pet owner adding an animal: ${brief(an)}`);
          const uidOf = (id) => rows(`SELECT unique_id FROM ${S}.animals WHERE id = '${id}'`)[0]?.unique_id || null;
          const walkUid = walkId ? uidOf(walkId) : null;
          const homeUid = homeId ? uidOf(homeId) : null;
          obs(`walk-in unique_id = '${walkUid}'; owner-added unique_id = '${homeUid}'; the response to the owner carried uniqueId '${an.json?.data?.uniqueId}'`);
          const shortId = /^[1-9]\d{3}-\d{4}$/;
          check(shortId.test(walkUid || '') && shortId.test(homeUid || '') && walkUid !== homeUid, `VPR-004: walk-in and owner-added animals get one easy-to-say ID format, got '${walkUid}' and '${homeUid}'`);
          if (walkUid) {
            const spoken = await http('GET', `${apiBase}/animals/search/by-uid?uid=${encodeURIComponent(walkUid.replace('-', ' '))}`, null, ownerVet.token);
            check(spoken.status === 200, `VPR-004: the ID typed with a space was not found: ${brief(spoken)}`);
          }
          const walkOwner = walkId ? rows(`SELECT u.email, u.role, u.phone IS NOT NULL AS has_phone FROM ${S}.animals a JOIN ${S}.users u ON u.id = a.owner_id WHERE a.id = '${walkId}'`)[0] : null;
          obs(`walk-in owner account: ${JSON.stringify(walkOwner)}`);
          if (walkId) {
            const prof = await http('GET', `${apiBase}/animals/${walkId}`, null, ownerVet.token);
            const recs = await http('GET', `${apiBase}/medical-records?animalId=${walkId}`, null, ownerVet.token);
            const hp = rows(`SELECT source FROM ${S}.hospital_patients WHERE hospital_id = '${H}' AND animal_id = '${walkId}'`)[0];
            check(prof.status === 200, `VPR-004: the clinic's own vet must open the walk-in they registered: ${brief(prof)}`);
            const strangerProf = await http('GET', `${apiBase}/animals/${walkId}`, null, otherVet.token);
            check(strangerProf.status >= 400, `a vet of another practice opened this clinic's walk-in: ${brief(strangerProf)}`);
            sql(`UPDATE hospital_patients SET created_at = NOW() - INTERVAL '31 days' WHERE hospital_id = '${H}' AND animal_id = '${walkId}';`);
            const later = await http('GET', `${apiBase}/animals/${walkId}`, null, ownerVet.token);
            check(later.status >= 400, `31 days after the only visit the clinic vet must no longer open the animal: ${brief(later)}`);
            sql(`UPDATE hospital_patients SET created_at = NOW() WHERE hospital_id = '${H}' AND animal_id = '${walkId}';`);
            obs(`the clinic's own vet opening the walk-in they just registered (hospital_patients source '${hp?.source}'): animal profile -> ${prof.status === 200 ? 'opens' : brief(prof)}; medical records list -> ${recs.status === 200 ? `opens (${listOf(recs).length})` : brief(recs)}`);
          }

          // the same clinic's patient list holds the owner-added animal too (as a booking or a share would), so the search rule is the only difference
          if (homeId) sql(`INSERT INTO hospital_patients (hospital_id, animal_id, source, added_by) VALUES ('${H}', '${homeId}', 'walk_in', '${ownerVet.id}') ON CONFLICT DO NOTHING;`);
          const desk = async (q, tok, withHospital = true) => http('GET', `${apiBase}/workflow/animals/search?q=${encodeURIComponent(q)}${withHospital ? `&hospitalId=${H}` : ''}`, null, tok);
          const found = (r, id) => listOf(r).some(x => x.id === id);
          for (const [label, id, uid, name] of [['walk-in', walkId, walkUid, walkName], ['owner-added (also a clinic patient)', homeId, homeUid, homeName]]) {
            if (!id || !uid) continue;
            const byUid = await desk(uid, ownerVet.token);
            const byName = await desk(name, ownerVet.token);
            const byUidNoH = await desk(uid, ownerVet.token, false);
            const byUidAdmin = await desk(uid, admin.token, false);
            const byCard = await http('GET', `${apiBase}/animals/search/by-uid?uid=${encodeURIComponent(uid)}`, null, ownerVet.token);
            check(byName.status === 200 && found(byName, id), `the clinic desk search by the ${label} animal's NAME did not find it (control): ${brief(byName)} ${listOf(byName).length} result(s)`);
            check(found(byUid, id), `VPR-004: the desk search must find the ${label} animal by its ID card number`);
            obs(`${label} ${uid}: desk search by ID card number (clinic) -> HTTP ${byUid.status} found=${found(byUid, id)}; same without hospitalId -> found=${found(byUidNoH, id)}; admin desk search by ID -> found=${found(byUidAdmin, id)}; desk search by name -> found=${found(byName, id)}; vet ID-card lookup /animals/search/by-uid -> ${byCard.status === 200 && byCard.json?.data?.id === id ? 'found' : brief(byCard)}`);
          }
          if (homeUid) {
            const ownCard = await http('GET', `${apiBase}/animals/search/by-uid?uid=${encodeURIComponent(homeUid)}`, null, petOwner.token);
            const strangerCard = await http('GET', `${apiBase}/animals/search/by-uid?uid=${encodeURIComponent(homeUid)}`, null, stranger.token);
            const unbookedCard = await http('GET', `${apiBase}/animals/search/by-uid?uid=${encodeURIComponent(homeUid)}`, null, otherVet.token);
            check(strangerCard.status >= 400 && unbookedCard.status >= 400, `a stranger / an unbooked vet reached the owner's animal by its ID card: ${brief(strangerCard)} / ${brief(unbookedCard)}`);
            obs(`owner's own ID-card lookup -> ${ownCard.status === 200 ? 'found' : brief(ownCard)}; stranger -> ${brief(strangerCard)}; unbooked vet -> ${brief(unbookedCard)}`);
            const strangerDesk = await desk(homeUid, stranger.token, false);
            const unbookedDesk = await desk(homeName, otherVet.token, false);
            check(strangerDesk.status >= 400 || !found(strangerDesk, homeId), `a stranger found the clinic's patient through the desk search: ${brief(strangerDesk)}`);
            check(!found(unbookedDesk, homeId), 'an unbooked vet of another practice found the clinic\'s patient by name through the desk search');
            obs(`desk search as a stranger -> ${brief(strangerDesk)}; as a vet of another practice (by name) -> ${listOf(unbookedDesk).length} result(s)`);
          }
          const ownList = await http('GET', `${apiBase}/animals?limit=200`, null, petOwner.token);
          const mineHome = listOf(ownList).find(x => x.id === homeId);
          obs(`the owner's animals list (GET /animals) has no search parameter; it returns the animal with uniqueId '${mineHome?.uniqueId}' (any search there is on the phone)`);
          // A walk-in typed with another account's email is refused and nothing is saved: the desk never reaches into it.
          const linkName = `VpryLinked${stamp}`;
          const wk2 = await http('POST', `${apiBase}/hospitals/${H}/register-walkin`, { patientName: 'Someone Else', patientEmail: petOwner.email, animalName: linkName, animalSpecies: 'Cat' }, ownerVet.token);
          check(wk2.status === 409 && wk2.json?.error?.code === 'DESK_EMAIL_IN_USE' && rows(`SELECT 1 FROM ${S}.animals WHERE name = '${linkName}'`).length === 0, `VPR-003: a walk-in typed with an existing account's email: ${brief(wk2)}`);
          check(rows(`SELECT 1 FROM ${S}.notifications WHERE user_id = '${petOwner.id}' AND metadata->>'type' = 'clinic_visit'`).length >= 1, 'VPR-202: the owner was not told that the clinic registered their animal');
          if (walkId) {
            // an old, never-closed queue entry must not keep the animal open
            sql(`UPDATE hospital_patients SET created_at = NOW() - INTERVAL '40 days' WHERE hospital_id = '${H}' AND animal_id = '${walkId}';`);
            sql(`INSERT INTO appointment_queue (hospital_id, animal_id, queue_number, status, checked_in_at) VALUES ('${H}', '${walkId}', 901, 'waiting', NOW() - INTERVAL '35 days');`);
            const stale = await http('GET', `${apiBase}/animals/${walkId}`, null, ownerVet.token);
            check(stale.status >= 400, `VPR-202: a 35-day-old open check-in kept the animal open: ${brief(stale)}`);
            sql(`UPDATE appointment_queue SET checked_in_at = NOW() WHERE hospital_id = '${H}' AND animal_id = '${walkId}';`);
            const open = await http('GET', `${apiBase}/animals/${walkId}`, null, ownerVet.token);
            check(open.status === 200, `VPR-202: during a visit the clinic vet must open the animal: ${brief(open)}`);
            sql(`UPDATE hospital_patients SET source = 'former_owner' WHERE hospital_id = '${H}' AND animal_id = '${walkId}';`);
            const sold = await http('GET', `${apiBase}/animals/${walkId}`, null, ownerVet.token);
            check(sold.status >= 400, `VPR-202: after the animal changed owner the old clinic must not open it: ${brief(sold)}`);
          }
        }

        // ── VPR-014: double vaccination reminders ──

        journey('VPR-014 a farm cow on a vaccine plan with a recorded dose: reminders the owner gets for ONE booster, and the first planned dose on the due list');
        {
          const ec = await http('POST', `${apiBase}/enterprises`, { name: `Verify VPRY Farm ${stamp}`, enterpriseType: 'dairy', city: 'Pune' }, farmer.token);
          let ent = ec.json?.data?.id;
          if (!ent) { ent = uuid(); sql(`INSERT INTO enterprises (id, name, enterprise_type, owner_id) VALUES ('${ent}', 'Verify VPRY Farm', 'dairy', '${farmer.id}');`); obs(`POST /enterprises did not create the farm (${brief(ec)}), created directly`); }
          const flag = rows(`SELECT value FROM ${S}.system_settings WHERE key = 'farm.records.enabled'`)[0]?.value;
          obs(`farm.records.enabled = '${flag}'`);
          const protoList = await http('GET', `${apiBase}/vaccine-protocols?species=Cattle`, null, farmer.token);
          const listed = listOf(protoList);
          const proto = rows(`SELECT id, name, booster_interval_days, COALESCE(series_dose_count, 1) AS series FROM ${S}.vaccine_protocols
            WHERE EXISTS (SELECT 1 FROM unnest(species) s WHERE LOWER(s) = 'cattle') AND booster_interval_days > 0 AND COALESCE(series_dose_count, 1) = 1
            ORDER BY name LIMIT 1`)[0];
          obs(`vaccine plans the farmer's screen lists for Cattle: ${listed.length} (HTTP ${protoList.status}); plan used: ${proto ? `'${proto.name}' booster every ${proto.booster_interval_days} days` : 'NONE'}`);
          if (!check(!!proto, 'no single-dose cattle vaccine plan with a booster in this database (the demo seed should have them)')) throw new Error('no cattle protocol');
          const day = rowsSp(`SELECT app_today()::text AS today, (app_today() + 2)::text AS due, (app_today() + 2 - ${Number(proto.booster_interval_days)})::text AS given`)[0];
          const mkCow = async (nm) => {
            const r = await http('POST', `${apiBase}/animals`, { name: nm, species: 'Cattle', gender: 'female', dateOfBirth: '2021-03-01', enterpriseId: ent }, farmer.token);
            check(r.status < 300 && !!r.json?.data?.id, `the farmer adding cow ${nm} to the farm: ${brief(r)}`);
            return r.json?.data?.id;
          };
          const cowName = `VpryCow${stamp}`;
          const cow = await mkCow(cowName);
          const asg = await http('POST', `${apiBase}/animals/${cow}/vaccine-assignments`, { protocolId: proto.id }, farmer.token);
          check(asg.status === 201, `putting the cow on the vaccine plan: ${brief(asg)}`);
          const sched1 = listOf(await http('GET', `${apiBase}/vaccine-schedule/animal/${cow}`, null, farmer.token));
          const dose1 = sched1.find(r => Number(r.doseNumber) === 1);
          // the farmer records the dose given (D days ago) with the next date the booster is due, as the Add vaccination form does
          const vx = await http('POST', `${apiBase}/vaccinations`, { animalId: cow, vaccineName: proto.name, protocolId: proto.id, dateAdministered: day.given, nextDueDate: day.due }, farmer.token);
          const vid = vx.json?.data?.id;
          check(vx.status < 300 && !!vid, `the farmer recording the dose: ${brief(vx)}`);
          if (dose1 && vid) {
            const adm = await http('PATCH', `${apiBase}/vaccine-schedule/${dose1.id}/administer`, { vaccinationRecordId: vid, administeredAt: day.given }, farmer.token);
            check(adm.status < 300, `marking plan dose 1 as given with that record: ${brief(adm)}`);
          } else check(false, `no plan dose 1 for the cow (schedule ${JSON.stringify(sched1).slice(0, 160)})`);
          const sched2 = rows(`SELECT dose_number, due_date::text AS due, status FROM ${S}.vaccine_schedule WHERE animal_id = '${cow}' ORDER BY dose_number`);
          const vrec = rows(`SELECT next_due_date::text AS next FROM ${S}.vaccination_records WHERE animal_id = '${cow}'`);
          obs(`today ${day.today}; the booster is due ${day.due}: vaccine_schedule rows ${JSON.stringify(sched2)}; vaccination_records next_due_date ${JSON.stringify(vrec)} - two stores hold the same booster`);

          // a second cow: only planned, nothing recorded yet (the FIRST dose)
          const cow2Name = `VpryCowNew${stamp}`;
          const cow2 = await mkCow(cow2Name);
          const asg2 = await http('POST', `${apiBase}/animals/${cow2}/vaccine-assignments`, { protocolId: proto.id }, farmer.token);
          check(asg2.status === 201, `putting the second cow on the plan: ${brief(asg2)}`);
          const sched3 = rows(`SELECT dose_number, due_date::text AS due, status FROM ${S}.vaccine_schedule WHERE animal_id = '${cow2}' ORDER BY dose_number`);

          const dueRes = await http('GET', `${apiBase}/farm-records/due?enterpriseId=${ent}`, null, farmer.token);
          const items = dueRes.json?.data?.items || [];
          check(dueRes.status === 200, `the farm due list: ${brief(dueRes)}`);
          const cowItems = items.filter(i => i.animalId === cow);
          const cow2Items = items.filter(i => i.animalId === cow2);
          obs(`farm due list (Daily records): ${items.length} item(s); recorded-dose cow -> ${JSON.stringify(cowItems.map(i => ({ kind: i.kind, date: i.date, detail: i.detail })))}; planned-only cow (plan dose 1 ${JSON.stringify(sched3)}) -> ${cow2Items.length ? JSON.stringify(cow2Items.map(i => ({ kind: i.kind, date: i.date }))) : 'NOT on the due list'}`);
          // the vet's / passport view of the same plan
          const pass = await http('GET', `${apiBase}/vaccination-passport/animal/${cow2}`, null, farmer.token);
          obs(`the passport for the planned-only cow -> HTTP ${pass.status}, ${(pass.json?.data?.protocols || []).length} plan(s), doses ${JSON.stringify(((pass.json?.data?.protocols || [])[0]?.doses || []).map(d => ({ n: d.doseNumber, due: d.dueDate, s: d.status })))}`);

          const notes = (animalName) => rows(`SELECT type, title, LEFT(message, 140) AS message, metadata->>'type' AS meta_type FROM ${S}.notifications
            WHERE user_id = '${farmer.id}' AND (title ILIKE '%${lit(animalName)}%' OR message ILIKE '%${lit(animalName)}%') ORDER BY created_at`);
          const before = notes(cowName).length;
          const j1 = await runJob('services/VaccineScheduleService', 'runDailyReminderJob');
          check(j1.code === 0, `VaccineScheduleService.runDailyReminderJob failed: ${j1.err || j1.out.slice(-300)}`);
          const afterPlan = notes(cowName);
          const j2 = await runJob('services/FarmDueNotifier', 'run');
          check(j2.code === 0, `FarmDueNotifier.run failed: ${j2.err || j2.out.slice(-300)}`);
          const afterBoth = notes(cowName);
          obs(`notifications the farmer had about ${cowName} before the jobs: ${before}; after VaccineScheduleService.runDailyReminderJob: ${afterPlan.length}; after FarmDueNotifier.run (returned ${j2.result}): ${afterBoth.length}`);
          obs(`the notes for that ONE booster: ${JSON.stringify(afterBoth.map(n => ({ type: n.type, meta: n.meta_type, title: n.title })))}`);
          check(afterBoth.length === 1, `VPR-014: one booster must give the farmer exactly one note, got ${afterBoth.length}: ${JSON.stringify(afterBoth.map(n => n.title))}`);
          check(cow2Items.filter(i => i.kind === 'vaccination_due').length === 1, `VPR-014: the first planned dose must be on the farm due list once, got ${JSON.stringify(cow2Items)}`);
          check(cowItems.filter(i => i.kind === 'vaccination_due').length === 1, `VPR-014: the recorded cow's booster must be on the due list once, got ${JSON.stringify(cowItems)}`);
          const cow2Notes = notes(cow2Name);
          obs(`notes about the planned-only cow ${cow2Name}: ${JSON.stringify(cow2Notes.map(n => ({ type: n.type, meta: n.meta_type, title: n.title })))}`);
          // running both again the same day
          await runJob('services/VaccineScheduleService', 'runDailyReminderJob'); await runJob('services/FarmDueNotifier', 'run');
          obs(`after running both jobs a second time the same day: ${notes(cowName).length} note(s) about ${cowName}`);
          // an old record with NO next date must not hide the first planned dose
          const cow3 = await mkCow(`VpryCowOld${stamp}`);
          await http('POST', `${apiBase}/vaccinations`, { animalId: cow3, vaccineName: proto.name, dateAdministered: rowsSp(`SELECT (app_today() - 400)::text AS d`)[0].d }, farmer.token);
          await http('POST', `${apiBase}/animals/${cow3}/vaccine-assignments`, { protocolId: proto.id }, farmer.token);
          const due3 = (await http('GET', `${apiBase}/farm-records/due?enterpriseId=${ent}`, null, farmer.token)).json?.data?.items || [];
          check(due3.filter(x => x.animalId === cow3 && x.kind === 'vaccination_due').length === 1, `VPR-014: an old record with no next date hid the planned dose: ${JSON.stringify(due3.filter(x => x.animalId === cow3))}`);
          // a recorded booster due in exactly 7 days, no plan: a pet gets one note, a farm cow none from this job
          const petName = `VprySeven${stamp}`;
          const pet7 = (await http('POST', `${apiBase}/animals`, { name: petName, species: 'Dog', gender: 'male' }, petOwner.token)).json?.data?.id;
          const cow7 = await mkCow(`VpryCowSeven${stamp}`);
          const d7 = rowsSp(`SELECT (app_today() + 7)::text AS due, (app_today() - 358)::text AS given`)[0];
          for (const [aid, tok] of [[pet7, petOwner.token], [cow7, farmer.token]]) await http('POST', `${apiBase}/vaccinations`, { animalId: aid, vaccineName: 'Verify Seven Vaccine', dateAdministered: d7.given, nextDueDate: d7.due }, tok);
          const j7 = await runJob('services/VaccineScheduleService', 'runRecordReminderJob');
          check(j7.code === 0, `runRecordReminderJob failed: ${j7.err || j7.out.slice(-300)}`);
          await runJob('services/VaccineScheduleService', 'runDailyReminderJob');
          const about = (uid, name) => rows(`SELECT title FROM ${S}.notifications WHERE user_id = '${uid}' AND message LIKE '%${lit(name)}%'`).length;
          check(about(petOwner.id, petName) === 1, `VPR-014: a pet's booster due in 7 days must give one note, got ${about(petOwner.id, petName)}`);
          check(about(farmer.id, `VpryCowSeven${stamp}`) === 0, `VPR-014: a farm animal is covered by the farm reminder, got ${about(farmer.id, `VpryCowSeven${stamp}`)} extra note(s)`);
          // a dose recorded from the medical records form (the plan dose is never marked) is not then reminded as overdue
          const petR = `VpryGiven${stamp}`;
          const pid = (await http('POST', `${apiBase}/animals`, { name: petR, species: 'Cattle', gender: 'female' }, petOwner.token)).json?.data?.id;
          await http('POST', `${apiBase}/animals/${pid}/vaccine-assignments`, { protocolId: proto.id }, petOwner.token);
          await http('POST', `${apiBase}/vaccinations`, { animalId: pid, vaccineName: proto.name, protocolId: proto.id, dateAdministered: day.today }, petOwner.token);
          await runJob('services/VaccineScheduleService', 'runDailyReminderJob');
          const givenNotes = rows(`SELECT 1 FROM ${S}.notifications WHERE user_id = '${petOwner.id}' AND message LIKE '%${lit(petR)}%'`).length;
          check(givenNotes === 0, `VPR-014: a dose already recorded was reminded again (${givenNotes} note(s))`);
          const dupes = rows(`SELECT COUNT(*)::int AS n FROM (SELECT disease, unnest(species) AS sp FROM ${S}.vaccine_protocols WHERE is_active = true AND disease = 'Rabies') t WHERE sp = 'dog'`)[0]?.n;
          check(dupes <= 1, `VPR-015: ${dupes} active rabies plans for dogs`);
          // stranger / unbooked vet on the farm due list
          const sDue = await http('GET', `${apiBase}/farm-records/due?enterpriseId=${ent}`, null, stranger.token);
          const vDue = await http('GET', `${apiBase}/farm-records/due?enterpriseId=${ent}`, null, otherVet.token);
          check(sDue.status >= 400 && vDue.status >= 400, `a stranger / an unbooked vet read the farm due list: ${brief(sDue)} / ${brief(vDue)}`);
          obs(`farm due list as a stranger -> ${brief(sDue)}; as an unbooked vet -> ${brief(vDue)}`);
        }

        // ── VPR-015: vaccine protocols on a fresh install ──
        journey('VPR-015 vaccine plans on a fresh install (init.sql + migrations) and after the demo seed');
        {
          const pre = globalThis.__vprProtocolsBeforeSeed;
          check(Number(pre) > 0, `VPR-015: a fresh install must hold the starter vaccine plans, got ${pre}`);
          const post = rows(`SELECT COUNT(*)::int AS n,
              COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM unnest(species) s WHERE LOWER(s) = 'dog'))::int AS dog,
              COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM unnest(species) s WHERE LOWER(s) = 'cat'))::int AS cat,
              COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM unnest(species) s WHERE LOWER(s) = 'cattle'))::int AS cattle,
              COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM unnest(species) s WHERE LOWER(s) IN ('chicken','poultry')))::int AS poultry
            FROM ${S}.vaccine_protocols`)[0];
          const seeded = rows(`SELECT COUNT(*)::int AS n FROM ${S}.users WHERE email ILIKE '%@vetcare%' OR email ILIKE '%demo%'`)[0]?.n;
          check(typeof pre === 'number', `the fresh-install count was not captured: ${pre}`);
          obs(`vaccine_protocols after init.sql + every migration, before the server ever booted: ${pre}`);
          obs(`after boot with SEED_ON_STARTUP=true (demo seed + fixDemoPasswords protocol top-up; ${seeded} demo-looking accounts): ${post.n} (dog ${post.dog}, cat ${post.cat}, cattle ${post.cattle}, poultry ${post.poultry}); a production boot without SEED_ON_STARTUP runs neither`);
        }

        // ── VPR-017: what deletion keeps ──
        journey('VPR-017 a client with an animal, a vet prescription, a vaccination and a clinic patient link: app deletions keep records; raw FK cascades (rolled back)');
        {
          const client = await signUp('client', 'pet_owner');
          const an = await http('POST', `${apiBase}/animals`, { name: `VpryKeep${stamp}`, species: 'Dog', gender: 'male' }, client.token);
          const A = an.json?.data?.id;
          if (!check(an.status < 300 && !!A, `the client adding an animal: ${brief(an)}`)) throw new Error('no animal for VPR-017');
          const P = uuid();
          sql(`INSERT INTO prescriptions (id, veterinarian_id, pet_owner_id, animal_id, medications, instructions) VALUES ('${P}', '${ownerVet.id}', '${client.id}', '${A}', '[{"name":"Amoxicillin","dosage":"250 mg"}]'::jsonb, 'twice a day');`);
          const vx = await http('POST', `${apiBase}/vaccinations`, { animalId: A, vaccineName: 'Rabies', dateAdministered: '2026-11-01', nextDueDate: '2027-11-01' }, client.token);
          check(vx.status < 300, `the client recording a vaccination: ${brief(vx)}`);
          sql(`INSERT INTO hospital_patients (hospital_id, animal_id, source, added_by) VALUES ('${H}', '${A}', 'walk_in', '${ownerVet.id}') ON CONFLICT DO NOTHING;`);
          const MR = uuid();
          sql(`INSERT INTO medical_records (id, user_id, animal_id, veterinarian_id, record_type, title, content, created_by) VALUES ('${MR}', '${client.id}', '${A}', '${ownerVet.id}', 'diagnosis', 'Verify VPRY note', 'ear infection', '${ownerVet.id}');`);
          const countSql = `json_build_object(
              'user', (SELECT COUNT(*) FROM users WHERE id = '${client.id}'),
              'animal', (SELECT COUNT(*) FROM animals WHERE id = '${A}'),
              'animal_active', (SELECT is_active FROM animals WHERE id = '${A}'),
              'prescription', (SELECT COUNT(*) FROM prescriptions WHERE id = '${P}'),
              'prescription_animal_id_kept', (SELECT animal_id IS NOT NULL FROM prescriptions WHERE id = '${P}'),
              'vaccinations', (SELECT COUNT(*) FROM vaccination_records WHERE animal_id = '${A}'),
              'hospital_patient', (SELECT COUNT(*) FROM hospital_patients WHERE animal_id = '${A}'),
              'medical_record', (SELECT COUNT(*) FROM medical_records WHERE id = '${MR}'),
              'medical_record_animal_id_kept', (SELECT animal_id IS NOT NULL FROM medical_records WHERE id = '${MR}'),
              'consultations', (SELECT COUNT(*) FROM consultations WHERE animal_id = '${A}'))`;
          const state = () => rows(`SELECT ${countSql.replace(/FROM (users|animals|prescriptions|vaccination_records|hospital_patients|medical_records|consultations)\b/g, `FROM ${S}.$1`)} AS s`)[0]?.s;
          const start = state();
          obs(`starting state: ${JSON.stringify(start)}`);

          // the deployed schema's delete rules for the practice tables (pg_constraint, not init.sql text)
          const fk = rows(`SELECT cl.relname AS tbl, a.attname AS col, rf.relname AS ref, c.confdeltype AS rule
              FROM pg_constraint c JOIN pg_class cl ON cl.oid = c.conrelid JOIN pg_class rf ON rf.oid = c.confrelid
              JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
             WHERE c.contype = 'f' AND c.connamespace = '${S}'::regnamespace AND rf.relname IN ('users', 'animals')
               AND cl.relname IN ('animals','prescriptions','vaccination_records','hospital_patients','consultations','medical_records','vaccine_schedule','bookings','lab_results','weight_history','allergies','animal_vaccine_assignments','prescription_items','medical_record_addenda')
             ORDER BY cl.relname, a.attname`);
          const R = { a: 'NO ACTION', r: 'RESTRICT', c: 'CASCADE', n: 'SET NULL', d: 'SET DEFAULT' };
          obs(`FK delete rules (deployed schema): ${fk.map(f => `${f.tbl}.${f.col}->${f.ref} ${R[f.rule] || f.rule}`).join('; ')}`);
          const all = rows(`SELECT rf.relname AS ref, c.confdeltype AS rule, COUNT(*)::int AS n FROM pg_constraint c JOIN pg_class rf ON rf.oid = c.confrelid
             WHERE c.contype = 'f' AND c.connamespace = '${S}'::regnamespace AND rf.relname IN ('users', 'animals') GROUP BY 1, 2 ORDER BY 1, 2`);
          obs(`all FKs to users/animals by rule: ${all.map(x => `${x.ref} ${R[x.rule] || x.rule}=${x.n}`).join(', ')}`);

          // raw deletions, each rolled back
          const e1 = rolledBack(`DELETE FROM users WHERE id = '${client.id}';`, countSql);
          obs(`ROLLBACK test 1 - raw DELETE FROM users (the client, no consultation): ${e1.ok ? `succeeded, would leave ${JSON.stringify(e1.json)}` : `refused by the database: ${e1.error}`}`);
          // 1b: the same client with only a prescription, a vaccination and a clinic link (no medical record, no consultation)
          const e1b = rolledBack(`DELETE FROM medical_records WHERE id = '${MR}';\nDELETE FROM users WHERE id = '${client.id}';`, countSql);
          obs(`ROLLBACK test 1b - raw DELETE FROM users (the client with only a prescription, a vaccination and a clinic patient link): ${e1b.ok ? `succeeded, would leave ${JSON.stringify(e1b.json)}` : `refused by the database: ${e1b.error}`}`);
          check(!e1b.ok, 'VPR-017: deleting a person who has clinical records must be refused by the database');
          // VPR-006: a clinic's rating follows the reviews of visits booked at it
          const rv = rolledBack(`INSERT INTO bookings (id, pet_owner_id, veterinarian_id, animal_id, hospital_id, scheduled_date, time_slot_start, time_slot_end, status) VALUES ('11111111-2222-4333-8444-555555555501', '${client.id}', '${ownerVet.id}', '${A}', '${H}', CURRENT_DATE, '06:00', '06:30', 'completed');`
            + `\nINSERT INTO consultations (id, user_id, veterinarian_id, animal_id, booking_id) VALUES ('11111111-2222-4333-8444-555555555502', '${client.id}', '${ownerVet.id}', '${A}', '11111111-2222-4333-8444-555555555501');`
            + `\nINSERT INTO reviews (consultation_id, reviewer_id, veterinarian_id, rating) VALUES ('11111111-2222-4333-8444-555555555502', '${client.id}', '${ownerVet.id}', 4);`,
            `SELECT json_build_object('rating', rating, 'total', total_reviews) FROM vet_hospitals WHERE id = '${H}'`);
          check(rv.ok && Number(rv.json?.rating) === 4 && Number(rv.json?.total) === 1, `VPR-006: the clinic rating must follow its visit reviews, got ${JSON.stringify(rv.json || rv.error)}`);
          // VPR-007: an admin changes a clinic's verification only with a reason, which is kept
          const noWhy = await http('PUT', `${apiBase}/vet-hospitals/${H}/verify`, { verified: true }, admin.token);
          check(noWhy.status === 400, `VPR-007: verifying with no reason got HTTP ${noWhy.status}`);
          const why = await http('PUT', `${apiBase}/vet-hospitals/${H}/verify`, { verified: true, reason: 'Registration checked by phone' }, admin.token);
          check(why.status === 200 && rows(`SELECT verification_note FROM ${S}.vet_hospitals WHERE id = '${H}'`)[0]?.verification_note === 'Registration checked by phone', `VPR-007: the reason was not kept: ${brief(why)}`);
          const e2 = rolledBack(`INSERT INTO consultations (user_id, veterinarian_id, animal_id) VALUES ('${client.id}', '${ownerVet.id}', '${A}');\nDELETE FROM users WHERE id = '${client.id}';`, countSql);
          obs(`ROLLBACK test 2 - same, with one consultation for the animal: ${e2.ok ? `succeeded, would leave ${JSON.stringify(e2.json)}` : `refused by the database: ${e2.error}`}`);
          const e3 = rolledBack(`DELETE FROM animals WHERE id = '${A}';`, countSql);
          obs(`ROLLBACK test 3 - raw DELETE FROM animals (no consultation): ${e3.ok ? `succeeded, would leave ${JSON.stringify(e3.json)}` : `refused by the database: ${e3.error}`}`);
          const e4 = rolledBack(`DELETE FROM users WHERE id = '${ownerVet.id}';`, countSql);
          obs(`ROLLBACK test 4 - raw DELETE FROM users (the prescribing vet): ${e4.ok ? `succeeded, would leave ${JSON.stringify(e4.json)}` : `refused by the database: ${e4.error}`}`);
          const afterRb = state();
          check(JSON.stringify(afterRb) === JSON.stringify(start), `a rolled-back test changed the data: before ${JSON.stringify(start)}, after ${JSON.stringify(afterRb)}`);

          // what the app actually exposes
          const noUserDelete = await http('DELETE', `${apiBase}/admin/users/${client.id}`, null, admin.token);
          obs(`DELETE /admin/users/:id as the admin -> ${brief(noUserDelete)} (no hard user delete route in the app)`);
          const strangerDel = await http('DELETE', `${apiBase}/animals/${A}`, null, stranger.token);
          const vetDel = await http('DELETE', `${apiBase}/animals/${A}`, null, ownerVet.token);
          check(strangerDel.status >= 400 && vetDel.status >= 400, `a stranger / the clinic vet could remove the client's animal: ${brief(strangerDel)} / ${brief(vetDel)}`);
          obs(`removing the client's animal as a stranger -> ${brief(strangerDel)}; as the clinic's own vet -> ${brief(vetDel)}`);
          const del = await http('DELETE', `${apiBase}/animals/${A}`, null, client.token);
          check(del.status < 300, `the owner removing their animal: ${brief(del)}`);
          obs(`owner DELETE /animals/:id -> ${brief(del)}; database now ${JSON.stringify(state())}`);
          const deskAfter = await http('GET', `${apiBase}/workflow/animals/search?q=${encodeURIComponent(`VpryKeep${stamp}`)}&hospitalId=${H}`, null, ownerVet.token);
          const ownAfter = await http('GET', `${apiBase}/animals?limit=200`, null, client.token);
          const vetRx = await http('GET', `${apiBase}/prescriptions/me`, null, ownerVet.token);
          const vetRxList = listOf(vetRx);
          obs(`after the owner removed it: clinic desk search still finds it: ${listOf(deskAfter).some(x => x.id === A)}; owner's list still shows it: ${listOf(ownAfter).some(x => x.id === A)}; the vet's own prescriptions list (HTTP ${vetRx.status}) still has the prescription: ${vetRxList.some(x => x.id === P)}`);
          await http('PUT', `${apiBase}/vet-profiles`, { consultationFee: 300 }, ownerVet.token); // bookable
          const moved = await http('POST', `${apiBase}/bookings`, { veterinarianId: ownerVet.id, animalId: A, scheduledDate: '2099-02-16', timeSlotStart: '10:00', timeSlotEnd: '10:30', bookingType: 'video_call', reasonForVisit: 'verify move' }, client.token);
          const movedId = moved.json?.data?.id;
          check(!!movedId, `VPR-196: booking an active vet: ${brief(moved)}`);
          psql('verifydb', `UPDATE ${S}.bookings SET status = 'confirmed' WHERE id = '${movedId}';`); // only a paid booking can be moved
          const mine = await http('GET', `${apiBase}/vet-hospitals/my`, null, ownerVet.token);
          check(mine.status === 200 && !JSON.stringify(mine.json).includes('verificationNote'), `VPR-007: the admin's note reaches the clinic: ${brief(mine)}`);
          // VPR-009: the mark needs a recorded register check, and a changed number loses it
          const vp = () => rows(`SELECT is_verified, license_council FROM ${S}.vet_profiles WHERE user_id = '${ownerVet.id}'`)[0] || {};
          const lic = await http('PUT', `${apiBase}/admin/vet-profiles/${ownerVet.id}`, { licenseNumber: `VPRY-${stamp}`, registerCouncil: 'Tamil Nadu State Veterinary Council' }, admin.token);
          check(lic.status === 200 && vp().is_verified === true && /Tamil Nadu/.test(vp().license_council || ''), `VPR-009: recording the register check did not verify: ${brief(lic)} ${JSON.stringify(vp())}`);
          const own = await http('PUT', `${apiBase}/vet-profiles`, { licenseNumber: `VPRY2-${stamp}` }, ownerVet.token);
          check(own.status < 300 && vp().is_verified === false, `VPR-009: a changed licence number kept the verified mark: ${brief(own)} ${JSON.stringify(vp())}`);
          // VPR-196: a paused vet cannot be booked
          await http('POST', `${apiBase}/admin/users/${ownerVet.id}/suspend`, { reason: 'verify VPR-196' }, admin.token);
          const bk = await http('POST', `${apiBase}/bookings`, { veterinarianId: ownerVet.id, animalId: A, scheduledDate: '2099-01-15', timeSlotStart: '10:00', timeSlotEnd: '10:30', bookingType: 'video_call', reasonForVisit: 'verify' }, client.token);
          check(bk.status === 400 && bk.json?.error?.code === 'BK_VET_NOT_ACTIVE', `VPR-196: a suspended vet was bookable or refused without the message: ${brief(bk)}`);
          const mv = await http('PUT', `${apiBase}/bookings/${movedId}/reschedule`, { scheduledDate: '2099-02-17', timeSlotStart: '10:00', timeSlotEnd: '10:30' }, client.token);
          check(mv.status === 400 && mv.json?.error?.code === 'BK_VET_NOT_ACTIVE', `VPR-196: an appointment was moved onto a suspended vet: ${brief(mv)}`);
          await http('POST', `${apiBase}/admin/users/${ownerVet.id}/reactivate`, {}, admin.token);
          const sus = await http('POST', `${apiBase}/admin/users/${client.id}/suspend`, { reason: 'verify VPR-017 account closed' }, admin.token);
          obs(`admin suspends the client -> ${brief(sus)}; user row ${JSON.stringify(rows(`SELECT account_status, is_active FROM ${S}.users WHERE id = '${client.id}'`)[0])}; database ${JSON.stringify(state())}`);
          const relog = await http('POST', `${apiBase}/auth/login`, { email: client.email, password: 'Password1' });
          obs(`the suspended client signing in -> ${brief(relog)}`);
          const deskAfter2 = await http('GET', `${apiBase}/workflow/animals/search?q=${encodeURIComponent(`VpryKeep${stamp}`)}&hospitalId=${H}`, null, ownerVet.token);
          obs(`after the suspension: the clinic desk search still finds the animal: ${listOf(deskAfter2).some(x => x.id === A)}`);
        }
      } catch (e) { problems.push(`[${current}] PHASE 6y threw: ${String(e.stack || e.message).slice(0, 600)}`); }
      const sqlErrs = serverLog.slice(mark).split('\n')
        .filter(l => /syntax error|does not exist|violates|invalid input syntax|there is no unique|could not determine|DATABASE_ERROR|statusCode":5\d\d/i.test(l))
        .map(l => l.replace(/\x1b\[[0-9;]*m/g, '').slice(0, 520));
      const summary = [...journeys.entries()].map(([name, j]) => `${j.failed ? 'FAIL' : 'pass'}  ${name}  (${j.checks - j.failed}/${j.checks})`);
      log(`\n   PHASE 6y observations:\n     ${observed.join('\n     ')}`);
      if (problems.length || sqlErrs.length) fail(`PHASE 6y: ${problems.length + sqlErrs.length} check(s) failed.`, [...problems, ...sqlErrs]);
      else ok('vet-practice facts recorded (see observations above)');
      log(`\n   PHASE 6y journeys:\n     ${summary.join('\n     ')}`);
    }

    // ── PHASE 6z: which species are used for food (VPR-016). Donkey and rabbit ask for label withdrawal days; horse and dog do not. ──
    if (serverHealthy && port) {
      step('PHASE 6z Food animals: donkey and rabbit ask for withdrawal days, horse and dog do not; an admin must answer for a new species');
      const apiBase = `http://127.0.0.1:${port}/api/v1`;
      const problems = [];
      const check = (c, m) => { if (!c) problems.push(m); };
      const q = (t) => psqlJson('verifydb', t);
      try {
        const flags = Object.fromEntries(q(`SELECT code, is_food_producing FROM ${SCHEMA}.master_species WHERE code IN ('Donkey','Rabbit','Horse','Dog','Cattle')`).map(r => [r.code, r.is_food_producing]));
        check(flags.Donkey === true && flags.Rabbit === true && flags.Cattle === true && flags.Horse === false && flags.Dog === false, `species answers wrong: ${JSON.stringify(flags)}`);
        const stamp = Date.now();
        const email = `verify.vfood.${stamp}@example.com`;
        await http('POST', `${apiBase}/auth/register`, { firstName: 'Vfood', lastName: 'Admin', email, phone: `6${String(stamp % 1000000000).padStart(9, '0')}`, password: 'Password1', confirmPassword: 'Password1', role: 'pet_owner', acceptTerms: true });
        psql('verifydb', `UPDATE ${SCHEMA}.users SET role = 'admin', account_status = 'active', is_active = true WHERE email = '${email}';`);
        const tok = (await http('POST', `${apiBase}/auth/login`, { email, password: 'Password1' })).json?.data?.token;
        const me = q(`SELECT id FROM ${SCHEMA}.users WHERE email = '${email}'`)[0].id;
        for (const [species, food] of [['Donkey', true], ['Rabbit', true], ['Horse', false], ['Dog', false]]) {
          const animal = require('crypto').randomUUID();
          psql('verifydb', `INSERT INTO ${SCHEMA}.animals (id, owner_id, name, species, unique_id) VALUES ('${animal}', '${me}', 'Vfood ${species}', '${species}', 'VF-${species.slice(0, 3)}-${String(stamp).slice(-9)}');`);
          const rx = await http('POST', `${apiBase}/prescriptions`, { petOwnerId: me, animalId: animal, diagnosis: 'Verify', medications: [{ name: 'Verify product', dosage: '1 ml', frequency: 'Daily' }] }, tok);
          if (food) check(rx.status === 400 && /withdrawal|treatment lasts/i.test(rx.json?.message || rx.json?.error?.message || ''), `${species}: a medicine without withdrawal days got HTTP ${rx.status}`);
          else check(rx.status === 201 || rx.status === 200, `${species}: an ordinary prescription got HTTP ${rx.status}`);
        }
        const body = { code: `Vfood${stamp}`, label: 'Verify species' };
        const without = await http('POST', `${apiBase}/admin/master-data/species`, body, tok);
        check(without.status === 400, `a new species with no food answer got HTTP ${without.status}`);
        const withIt = await http('POST', `${apiBase}/admin/master-data/species`, { ...body, isFoodProducing: true }, tok);
        check((withIt.status === 201 || withIt.status === 200) && q(`SELECT is_food_producing FROM ${SCHEMA}.master_species WHERE code = '${body.code}'`)[0]?.is_food_producing === true, `a new food species was not saved as food (HTTP ${withIt.status})`);
        psql('verifydb', `DELETE FROM ${SCHEMA}.master_species WHERE code = '${body.code}';`);
      } catch (e) { problems.push(`PHASE 6z threw: ${String(e.stack || e.message).slice(0, 600)}`); }
      if (problems.length) fail(`PHASE 6z: ${problems.length} check(s) failed.`, problems);
      else ok('food species answers, prescriptions and the admin question behave');
    }

    // ── PHASE 7: the browser ──
    let sweepAccounts = [];
    if (serverHealthy && port) {
      const FRONTEND = path.join(ROOT, 'frontend');
      const distIndex = path.join(FRONTEND, 'dist', 'index.html');

      if (!fs.existsSync(distIndex)) {
        step('PHASE 7  Browser journeys');
        fail('frontend/dist is missing - the server has no SPA to serve.',
          ['Run `npm run build` in frontend/ first (the pre-deploy gate does this as check #2).']);
      } else {
        // The grooming module is dark-launched; switch it on so the browser pass covers the
        // flag-on UI (the groomer role option, the grooming nav section) rather than silently
        // testing a smaller app than production runs.
        try {
          psql('verifydb', `SET search_path TO ${SCHEMA}, public;
            INSERT INTO system_settings (key, value, description)
            VALUES ('grooming.enabled', 'true', 'enabled by runtime-verify PHASE 7')
            ON CONFLICT (key) DO UPDATE SET value = 'true';`);
          // Same for the farm daily-records module: the sweep must see the flag-on screens.
          psql('verifydb', `SET search_path TO ${SCHEMA}, public;
            INSERT INTO system_settings (key, value, description)
            VALUES ('farm.records.enabled', 'true', 'enabled by runtime-verify PHASE 7')
            ON CONFLICT (key) DO UPDATE SET value = 'true';`);
          // And animal nutrition (docs/NUTRITION_PLAN.md): the sweep opens /nutrition and /admin/nutrition flag-on.
          psql('verifydb', `SET search_path TO ${SCHEMA}, public;
            INSERT INTO system_settings (key, value, description)
            VALUES ('nutrition.enabled', 'true', 'enabled by runtime-verify PHASE 7')
            ON CONFLICT (key) DO UPDATE SET value = 'true';`);
        } catch { /* settings table shape differs - the browser pass still runs without it */ }

        // The whole-app sweep (frontend/e2e/app-sweep.spec.ts) signs in as every role. Farmer and
        // pet owner it registers itself; roles that need approval or cannot self-register are
        // prepared here, where the database can be reached, and handed over as SWEEP_ACCOUNTS.
        sweepAccounts = [];
        try {
          const apiBase = `http://127.0.0.1:${port}/api/v1`;
          const stamp = Date.now();
          let seq = (Math.floor(stamp / 1000) % 100000000) + 5000;
          for (const role of ['veterinarian', 'corporate_admin', 'admin']) {
            const email = `sweep.${role.replace(/_/g, '.')}.${stamp}@example.com`;
            const body = {
              firstName: 'Sweep', lastName: role.replace(/_/g, ' '), email, phone: `9${String(seq++).padStart(9, '0')}`,
              password: 'Password1', confirmPassword: 'Password1', role: role === 'admin' ? 'pet_owner' : role, acceptTerms: true,
            };
            if (role === 'veterinarian') body.licenseNumber = 'SWEEP-LIC-1';
            const reg = await http('POST', `${apiBase}/auth/register`, body);
            if (!reg.json?.success) continue; // the sweep skips a role it has no account for, and says so
            const sql = [`UPDATE users SET account_status = 'active', is_active = true WHERE email = '${email}';`];
            if (role === 'admin') {
              sql.push(`UPDATE users SET role = 'admin' WHERE email = '${email}';`);
              sql.push(`DELETE FROM user_roles WHERE user_id = (SELECT id FROM users WHERE email = '${email}');`);
              sql.push(`INSERT INTO user_roles (user_id, role, is_primary) SELECT id, 'admin', true FROM users WHERE email = '${email}';`);
            }
            psql('verifydb', `SET search_path TO ${SCHEMA}, public; ${sql.join(' ')}`);
            sweepAccounts.push({ role, email, password: 'Password1' });
          }
        } catch { /* best effort: the sweep still covers farmer and pet owner */ }

        // VERIFY_E2E_GREP narrows the browser run (e.g. while developing a spec); default is @critical.
        step(`PHASE 7  Browser journeys (${FULL ? 'FULL e2e suite' : 'critical journeys'} vs the real SPA)`);
        // @critical is a handful of journeys; --full is 500+ tests on a single worker and takes well over
        // an hour. Overridable via VERIFY_E2E_TIMEOUT_MS.
        const e2eTimeout = Number(process.env.VERIFY_E2E_TIMEOUT_MS) || (FULL ? 3 * 3600000 : 1800000);
        const e2eStarted = Date.now();
        try {
          // --retries=0: a gate must be deterministic. Retries would hide a genuinely flaky
          // journey behind a green tick, which is how a check stops being trustworthy.
          // Invoke Playwright's CLI through node directly. `npx` needs a shell on Windows
          // (deprecated + unescaped args) and `npx.cmd` is not reliably spawnable - both fail
          // with EMPTY stdout/stderr, which makes a real test failure look like a mystery.
          const cli = path.join(FRONTEND, 'node_modules', '@playwright', 'test', 'cli.js');
          await runAsync(process.execPath, [cli, 'test', ...(process.env.VERIFY_E2E_GREP ? ['--grep', process.env.VERIFY_E2E_GREP] : FULL ? [] : ['--grep', '@critical']), '--reporter', 'list,json', '--retries=0', `--workers=${process.env.VERIFY_E2E_WORKERS || 1}`], {
            cwd: FRONTEND,
            timeout: e2eTimeout,
            env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: path.join(FRONTEND, 'test-results', 'last-run.json'), E2E_BASE_URL: `http://127.0.0.1:${port}`, CI: '1', SWEEP_ACCOUNTS: JSON.stringify(sweepAccounts), NUTRI_FIXTURES: JSON.stringify(globalThis.__nutriFixtures || null) },
          });
          ok('registration, shell render, i18n, password toggle, whole-app sweep');
        } catch (e) {
          const out = `${(e.stdout || '').toString()}\n${(e.stderr || '').toString()}`.trim();
          if (/Executable doesn't exist|playwright install/i.test(out)) {
            fail('Playwright browsers are not installed.',
              ['Install them once with:  cd frontend && npx playwright install chromium']);
          } else {
            const lines = out ? out.split('\n').filter(l => l.trim()).slice(-30)
              : [`(no output captured) ${e.message}`];

            // A browser failure can mean "the app is wrong" OR "the server died underneath it",
            // and those look identical from Playwright's side (navigation timeouts either way).
            // Say which, every time - guessing at this cost several diagnostic cycles.
            let alive = false;
            try {
              const r = await fetch(`http://127.0.0.1:${port}/api/v1/health`);
              alive = r.status === 200;
            } catch { alive = false; }
            lines.push('');
            if (Date.now() - e2eStarted >= e2eTimeout) {
              lines.push(`THE RUN WAS STOPPED at the ${Math.round(e2eTimeout / 60000)}-minute limit: the tests after the last line above NEVER RAN (VERIFY_E2E_TIMEOUT_MS).`);
            }
            lines.push(alive
              ? 'Server was still healthy after the run - this is an app/test failure.'
              : 'SERVER WAS NOT RESPONDING after the run - the failures above are a symptom, not the cause.');
            // Keep the WHOLE server log: the interesting line (a stack trace, an OOM, a fatal)
            // is rarely in the last 20, and DATA_DIR is deleted on teardown.
            try {
              const dump = path.join(os.tmpdir(), 'vetcare-runtime-verify-server.log');
              fs.writeFileSync(dump, serverLog, 'utf8');
              lines.push(`Full server log: ${dump}`);
            } catch { /* best effort */ }
            const fatal = serverLog.split('\n')
              .filter(l => /error|fatal|unhandled|uncaught|heap out of memory|ECONNRESET/i.test(l))
              .slice(-8);
            if (fatal.length) {
              lines.push('Server errors seen:');
              lines.push(...fatal);
            }
            const tail = serverLog.split('\n').filter(Boolean).slice(-8);
            if (tail.length) {
              lines.push('Last server output:');
              lines.push(...tail);
            }
            fail('Browser journeys failed against the real app.', lines);
          }
        }
      }
    }
    // VERIFY_HOLD=1: keep the whole stack alive so a spec can be developed against it by hand
    // instead of paying ~3 minutes of setup per attempt. Release with: touch <tmp>/vetcare-verify-release
    if (process.env.VERIFY_HOLD === '1' && port) {
      const info = path.join(os.tmpdir(), 'vetcare-verify-hold.json');
      const release = path.join(os.tmpdir(), 'vetcare-verify-release');
      try { fs.rmSync(release, { force: true }); } catch { /* none */ }
      fs.writeFileSync(info, JSON.stringify({ port, pgPort: PG_PORT, schema: SCHEMA, sweepAccounts, release }), 'utf8');
      log(`  HOLDING the stack on http://127.0.0.1:${port} - details in ${info}; create ${release} to stop.`);
      const until = Date.now() + 90 * 60_000;
      while (Date.now() < until && !fs.existsSync(release)) await new Promise(r => setTimeout(r, 2000));
    }
    // ── PHASE 8: nothing the app did during the whole run failed in SQL ──
    // Phases 6-7 drive every screen as every role. A query naming a column or table that does not exist
    // is logged by the server and (usually) swallowed or turned into a vague 500, so no assertion above
    // sees it. Read the server's own log: any such error is a defect, whichever screen caused it.
    if (serverHealthy) {
      step('PHASE 8  Server log: no SQL schema errors during the run');
      const clean = l => l.replace(/\x1b\[[0-9;]*m/g, '');
      const SQL_DEFECT = /(column|relation|function|type) "?[\w.\\"()]+"? (of relation "?\w+"? )?does not exist|syntax error at or near|invalid input syntax for type|bind message supplies|operator does not exist|could not determine data type/i;
      const found = new Map();
      for (const raw of serverLog.split('\n')) {
        const l = clean(raw);
        if (!/error|warn/i.test(l.slice(0, 40)) || !SQL_DEFECT.test(l)) continue;
        const msg = (l.match(SQL_DEFECT) || [''])[0];
        const where = (l.match(/"query":"([^"]{0,70})/) || [])[1] || '';
        found.set(`${msg} | ${where}`, (found.get(`${msg} | ${where}`) || 0) + 1);
      }
      if (found.size) {
        fail(`${found.size} SQL schema error(s) were logged by the server during the run.`,
          [...found.entries()].slice(0, 12).map(([k, n]) => `${n}x  ${k}`)
            .concat(['', 'A query names a column/table that does not exist, or binds the wrong parameters.',
              'Find it with the text above; the full log is dumped on a browser failure (see PHASE 7).']));
      } else {
        ok('clean');
      }
    }

  } catch (err) {
    fail('Runtime verification crashed.', [...String(err.stack || err.message).split('\n').slice(0, 12), 'cause: ' + String(err.cause && (err.cause.code || err.cause.message)), '--- last server output ---', ...String(serverLog || '').split('\n').filter(Boolean).slice(-25).map(l => l.slice(0, 300))]);
  } finally {
    stopEverything();
  }

  log('');
  if (failed) {
    log(`${RED}━━━ RUNTIME VERIFICATION FAILED ━━━${RESET}`);
    log(`${YELLOW}These are real failures against a real database - they WILL happen on deploy.${RESET}\n`);
    process.exit(1);
  }
  log(`${GREEN}━━━ RUNTIME VERIFICATION PASSED ━━━${RESET}\n`);
})();

process.on('exit', stopEverything);
process.on('SIGINT', () => { stopEverything(); process.exit(130); });
