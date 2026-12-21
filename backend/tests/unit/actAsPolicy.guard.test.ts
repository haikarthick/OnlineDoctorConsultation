import fs from 'fs';
import path from 'path';
import { ACT_AS_ALLOWED, actMayWrite } from '../../src/services/actAsPolicy';

/** Every write route in the app, read from the route files, so the policy is judged against what exists and not against guesses. */
const dir = path.join(__dirname, '../../src/routes');
const routes: Array<{ method: string; path: string }> = [];
for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.ts'))) {
  const src = fs.readFileSync(path.join(dir, f), 'utf8');
  for (const m of src.matchAll(/router\.(post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/g)) routes.push({ method: m[1].toUpperCase(), path: m[2] });
}
const ID = '11111111-2222-4333-8444-555555555555';
const real = (p: string) => p.replace(/:[A-Za-z]+/g, ID);
const allowed = (role: string) => routes.filter(r => actMayWrite(role, r.method, real(r.path))).map(r => `${r.method} ${r.path}`);

describe('actAsPolicy (what an admin may change while acting as someone)', () => {
  it('reads the route table', () => expect(routes.length).toBeGreaterThan(400));

  it('every allowed line is a real route', () => {
    const have = new Set(routes.map(r => `${r.method} ${r.path}`));
    const missing = ACT_AS_ALLOWED.flatMap(r => r.methods.map(m => `${m} ${r.path}`)).filter(x => !have.has(x));
    expect(missing).toEqual([]);
  });

  it('nothing that moves money, changes who someone is, consents for them, hands something over, speaks for them or calls AI', () => {
    const never = /pay|checkout|balance|refund|withdraw|wallet|settle|payout|invoice|cancel|bids?\b|orders|dispens|disputes|transfer|members|invit|accept|decline|consent|share|enroll|refuse|\/stop|password|logout|role|staff|doctors|legal|documents|account|copilot|explain|photo-bcs|feed-draft|analyz|simulat|\breviews?\b|messages|threads|webhook|admin|\/key$|financial|disclaimer|network|clinic-visits/i;
    for (const role of ['pet_owner', 'farmer', 'veterinarian', 'groomer', 'pharmacist', 'hospital_staff']) {
      expect(allowed(role).filter(x => never.test(x))).toEqual([]);
    }
  });

  it('a vet: no clinical act and no record in their name', () => {
    const clinical = /prescri|medical-records|certificate|vaccin|consultation|lab-results|allergies|weight-history|treatments|nutrition|video-session|inpatient|queue|workflow|breeding|health/i;
    expect(allowed('veterinarian').filter(x => clinical.test(x))).toEqual([]);
  });

  it('a farmer can still be helped with the everyday records', () => {
    const a = allowed('farmer');
    for (const r of ['POST /animals', 'POST /farm-records', 'POST /weight-history', 'POST /bookings', 'PUT /marketplace/listings/:id']) expect(a).toContain(r);
  });

  it('an unknown route is refused', () => expect(actMayWrite('farmer', 'POST', '/something-new')).toBe(false));
});
