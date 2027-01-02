import * as fs from 'fs';
import * as path from 'path';

/**
 * Closing an account only ARCHIVES it (owner decision 2026-12-16, VPR-198 / VPR-219): nothing is physically removed.
 * A real delete would cascade into animals, prescriptions and inpatient admissions (VPR-017). No file under backend/src may
 * contain `DELETE FROM users`. The allowlist is empty and may only shrink.
 */
const SRC = path.join(__dirname, '..', '..', 'src');
const ALLOWLIST: string[] = [];

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (/\.(ts|js|sql)$/.test(e.name)) out.push(full);
  }
  return out;
}

describe('no physical user delete (account archive)', () => {
  it('no source file deletes from users', () => {
    const offenders = walk(SRC)
      .filter(f => /delete\s+from\s+(public\.)?users\b/i.test(fs.readFileSync(f, 'utf8')))
      .map(f => path.relative(SRC, f).replace(/\\/g, '/'))
      .filter(f => !ALLOWLIST.includes(f));
    expect(offenders).toEqual([]);
  });
});
