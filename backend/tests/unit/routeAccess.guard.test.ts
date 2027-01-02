import * as fs from 'fs';
import * as path from 'path';

/**
 * HARNESS RULE H15 - no one reaches another person's data (owner rule 2026-11-22).
 *
 * Every route that takes an ANIMAL id (in the path, query or body) or addresses an animal's RECORD by its own id
 * must name its access gate on the route itself:
 *   requireAnimal(...)          - the platform rule (AnimalAccessService) for an animal id
 *   requireRecordAccess(...)    - the record's own animal/group decides, never the request body
 *   roleMiddleware(['admin'])   - admin-only
 *   requirePracticeRecords      - a practice reading ONLY what it wrote (PracticeRecordsService filters by practice_id)
 * A route whose gate lives in its service instead (e.g. the nutrition module's NutritionAccess) is listed in
 * route-access-allowlist.json WITH the reason. That list may only SHRINK: a new route goes through a gate above.
 *
 * Why a static guard: `requireAnimalAccess` alone looked like a gate but only protected hospital-private animals,
 * and ~25 routes leaked or allowed edits to other people's animals for months while every test stayed green.
 * runtime-verify PHASE 6f probes the same endpoints as a stranger against a real server.
 */
const ROUTES = path.join(__dirname, '..', '..', 'src', 'routes');
const ALLOWLIST = path.join(__dirname, 'route-access-allowlist.json');

const RECORD_PATH = /^\/(medical-records|vaccinations|allergies|lab-results|weight-history|vaccine-schedule)\/:\w+/;
const GATES = /requireAnimal\(|requireRecordAccess\(|requireVetSubject\(|roleMiddleware\(\[\s*'admin'\s*\]\)/;

interface RouteDef { file: string; method: string; path: string; key: string; block: string }

// `requirePracticeRecords` checks no animal: it is a gate ONLY for the past-patient reads, whose service returns nothing but
// what that practice wrote. Any other route naming it is still ungated.
const PRACTICE_READS = /^GET \/hospitals\/:hospitalId\/past-patients(\/:animalId\/records)?$/;
const gated = (r: RouteDef) => {
  const head = r.block.split('asyncHandler')[0];
  return GATES.test(head) || (PRACTICE_READS.test(r.key) && /requirePracticeRecords,/.test(head));
};

function routes(): RouteDef[] {
  const out: RouteDef[] = [];
  for (const file of fs.readdirSync(ROUTES).filter(f => f.endsWith('.ts'))) {
    const src = fs.readFileSync(path.join(ROUTES, file), 'utf8');
    const re = /router\.(get|post|put|patch|delete)\(\s*'([^']+)'/g;
    const starts: Array<{ i: number; method: string; p: string }> = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) starts.push({ i: m.index, method: m[1].toUpperCase(), p: m[2] });
    starts.forEach((s, k) => {
      const block = src.slice(s.i, k + 1 < starts.length ? starts[k + 1].i : src.length);
      out.push({ file, method: s.method, path: s.p, key: `${s.method} ${s.p}`, block });
    });
  }
  return out;
}

const takesAnimal = (r: RouteDef) =>
  /:animalId\b/.test(r.path) || /^\/animals\/:id\b/.test(r.path)
  || /req\.(body|query)(\??)\.animalId|\{[^}]*\banimalId\b[^}]*\}\s*=\s*req\.(body|query)|(body|query):animalId/.test(r.block);

describe('H15 - every route that reaches an animal names its access gate', () => {
  const allow: Record<string, string> = JSON.parse(fs.readFileSync(ALLOWLIST, 'utf8'));
  const all = routes();
  const relevant = all.filter(r => takesAnimal(r) || RECORD_PATH.test(r.path));

  it('finds the routes it guards (the scanner itself works)', () => {
    expect(relevant.length).toBeGreaterThan(30);
    expect(relevant.some(r => r.key === 'POST /allergies/:id/mistake')).toBe(true);
  });

  it('has a gate on the route, or an allowlisted service gate with a reason', () => {
    const missing = relevant
      .filter(r => !gated(r) && !allow[r.key])
      .map(r => `${r.key}  (${r.file})`);
    expect(missing).toEqual([]);
  });

  it('record routes are gated by the RECORD, not by an animal id taken from the body', () => {
    const bodyGated = relevant
      .filter(r => RECORD_PATH.test(r.path) && r.method !== 'GET' && !/^\/(medical-records|vaccinations)$/.test(r.path))
      .filter(r => !/requireRecordAccess\(/.test(r.block.split('asyncHandler')[0]) && !allow[r.key])
      .map(r => r.key);
    expect(bodyGated).toEqual([]);
  });

  it('the allowlist only holds routes that still exist and still need it (it may only shrink)', () => {
    const live = new Set(relevant.filter(r => !gated(r)).map(r => r.key));
    const stale = Object.keys(allow).filter(k => !live.has(k));
    expect(stale).toEqual([]);
    for (const reason of Object.values(allow)) expect(reason.length).toBeGreaterThan(15);
  });
});

/**
 * H15, second half (2026-11-26): ids also arrive in the request DATA and are read inside controllers, where the scan above cannot
 * see them. The validation schema says which ids a route accepts, so the guard reads the schemas: a route that accepts a farm id
 * or an animal id in its data names a gate on the route. Found open this way: health records, bookings, consultations and AI chats
 * on other people's animals, and farm "create" routes that checked the farm in the address but saved the farm named in the data.
 */
const VALIDATION = path.join(__dirname, '..', '..', 'src', 'middleware', 'validation');

function schemaFields(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const file of fs.readdirSync(VALIDATION).filter(f => f.endsWith('.ts'))) {
    const src = fs.readFileSync(path.join(VALIDATION, file), 'utf8');
    const re = /export const (\w+Schema)\s*=\s*Joi\.object\(\{([\s\S]*?)\r?\n\}\)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) out[m[1]] = [...m[2].matchAll(/^\s*(\w+)\s*:/gm)].map(x => x[1]);
  }
  return out;
}

describe('H15 - ids carried in the request data are gated on the route', () => {
  const fields = schemaFields();
  const head = (r: RouteDef) => r.block.split('asyncHandler')[0];
  const accepting = (name: string) => routes().filter(r => {
    const schema = /validateBody\((\w+)\)/.exec(head(r))?.[1];
    return !!schema && (fields[schema] || []).includes(name);
  });
  /** Routes whose service decides, each with the reason. May only shrink. */
  const SERVICE_DECIDES: Record<string, string> = {
    'POST /consultations': 'ConsultationController.createConsultation: the booking must be the caller\'s and a typed animal must be one they can work with',
    'POST /bookings': 'the animal is gated by requireAnimal; BookingService requires the booker to be on the farm team (not a viewer) for a farm or herd booking',
    'POST /animals': 'AnimalController.assertPlacementAllowed needs a recording role on the farm and the group',
    'POST /farm-records': 'FarmRecordService resolves the farm from the animal or group and asserts the caller\'s farm role',
    'POST /farm-records/events': 'FarmRecordService resolves the farm from the animal or group and asserts the caller\'s farm role',
    'POST /grooming/orders': 'GroomingOrderService.createOrder refuses an animal the caller does not own',
    'POST /patient-consent': 'consentAndPatientId.createConsent refuses anyone but the animal\'s owner or an admin (fixed 2026-11-26 with owner approval)',
    'POST /network-referrals': 'service decides: current network member, network hospitals only, and the animal must be linked to the network (open item: desk check-in can create that link)',
    'POST /nutrition/foods': 'NutritionService decides through NutritionAccess for the animal',
  };

  it('reads the schemas (the scanner itself works)', () => {
    expect(accepting('enterpriseId').length).toBeGreaterThan(20);
  });

  it('a route that accepts a farm id checks THAT farm', () => {
    const missing = accepting('enterpriseId')
      .filter(r => !/requireFarm\((?:'enterpriseId', '(?:record|manage_farm)')?\)|requireBodyFarm\(\)|requireFarmRecord\(/.test(head(r)) && !SERVICE_DECIDES[r.key])
      .map(r => `${r.key}  (${r.file})`);
    expect(missing).toEqual([]);
  });

  it('a route that accepts an animal id names its animal gate', () => {
    const missing = accepting('animalId')
      .filter(r => !GATES.test(head(r)) && !/requireFarm\((?:'enterpriseId', '(?:record|manage_farm)')?\)|requireBodyFarm\(\)|requireFarmRecord\(/.test(head(r)) && !SERVICE_DECIDES[r.key])
      .map(r => `${r.key}  (${r.file})`);
    expect(missing).toEqual([]);
  });

  it('the farm gates check every id in the data against the farm (the one place this is done)', () => {
    const gate = fs.readFileSync(path.join(ROUTES, '..', 'middleware', 'recordAccess.ts'), 'utf8');
    expect(gate).toContain('findForeignRef');
    expect(gate).toContain('namesAnotherFarm');
  });
});

/**
 * H15, third part (2026-11-26): not every private thing is addressed by an animal or farm id. Video sessions, consultations and
 * prescriptions were open to any signed-in user who had the id, because the scans above did not look at them.
 */
describe('H15 - consultation, session, prescription, certificate and schedule ids are gated on the route', () => {
  const head = (r: RouteDef) => r.block.split('asyncHandler')[0];
  const lacking = (match: (r: RouteDef) => boolean, gate: RegExp) => routes().filter(r => match(r) && !gate.test(head(r))).map(r => r.key + '  (' + r.file + ')');

  it('video sessions: only the two people on the consultation', () => {
    expect(routes().filter(r => r.path.startsWith('/video-sessions')).length).toBeGreaterThan(5);
    expect(lacking(r => r.path.startsWith('/video-sessions'), /requireSessionParty\(|requireConsultationParty\(/)).toEqual([]);
  });

  it('a route addressed by a consultation id checks the caller is on it', () => {
    expect(lacking(r => /:consultationId\b/.test(r.path), /requireConsultationParty\(|roleMiddleware\(\[\s*'admin'\s*\]\)/)).toEqual([]);
  });

  it('prescriptions and certificates: written about a checked subject, stopped by their author', () => {
    expect(lacking(r => r.key === 'POST /prescriptions' || r.key === 'POST /certificates' || r.key === 'PUT /certificates/:id', /requireVetSubject\(/)).toEqual([]);
    expect(lacking(r => r.key === 'PUT /prescriptions/:id/deactivate', /requirePrescriptionAuthor\(/)).toEqual([]);
  });

  it('a schedule is written under the caller\'s own name, and another doctor\'s days off are not readable', () => {
    expect(lacking(r => (r.method === 'POST' && /^\/schedules(\/|$)/.test(r.path)) || /^\/schedules\/.*:vetId/.test(r.path), /requireOwnSchedule\(/)).toEqual([]);
  });

  it('the platform has no holidays of its own', () => {
    expect(routes().filter(r => r.path.startsWith('/holidays')).map(r => r.key)).toEqual([]);
  });
});
