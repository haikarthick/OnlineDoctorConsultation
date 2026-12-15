import * as fs from 'fs';
import * as path from 'path';

/**
 * A platform role is not membership. Every route that names a hospital network must prove the caller belongs to THAT
 * network - on the route, in the controller method it calls, or in a service listed below. Added 2026-11-27 after five
 * routes (one leaking patients' owner names and phones) were found checking only the platform role.
 */
const ROUTES = path.join(__dirname, '../../src/routes');
const controller = fs.readFileSync(path.join(__dirname, '../../src/controllers/HospitalNetworkController.ts'), 'utf8').replace(/\r\n/g, '\n');

// Only real gates count. Querying the member table or looking a member up proves nothing unless the route refuses on it,
// so such routes are listed below with the reason.
const ON_ROUTE = /requireNetworkAccess\(|resolveNetworkAccess\(|guardNetworkPharmacy\(|roleMiddleware\(\['admin'\]\)/;

/** Routes whose membership check sits deeper, or that are public by design. Each says why; this list may only shrink. */
const ELSEWHERE: Record<string, string> = {
  'PATCH /hospital-networks/:id/deactivate': 'deactivateNetwork service: only the corporate admin of that network, or a platform admin',
  'GET /hospital-networks/:id/public': 'public profile: approved, active networks only, public columns only',
  'POST /hospital-networks/:id/branch-hospitals': 'createBranchHospital service: current active member, or a platform admin',
  'POST /hospital-networks/:id/leave-requests': 'createLeaveRequest service: active member',
  'GET /hospital-networks/:id/leave-requests': 'refuses unless getNetworkMember finds the caller; others than admin/director see only their own',
  'PATCH /hospital-networks/:id/leave-requests/:requestId': 'refuses unless the caller is a corporate admin or director member; the update also matches network_id',
  'GET /hospital-networks/:id/patient-transfers': 'refuses unless a platform admin or getNetworkMember finds the caller',
  'PUT /hospital-networks/:id/members/:userId': 'refuses unless the caller\'s member role in this network grants editMemberRoles, or a platform admin',
  'POST /hospital-networks/:id/patient-transfers': 'createPatientTransfer service: resolveNetworkAccess(patientTransfers)',
  'POST /hospital-networks/:id/patient-transfers/:transferId/complete': 'completePatientTransfer service: resolveNetworkAccess',
};

function controllerChecks(method: string): boolean {
  const start = controller.search(new RegExp(`\\n  async ${method}\\(`));
  if (start < 0) return false;
  const body = controller.slice(start + 1);
  const end = body.search(/\n  \}\n/);
  return /ensureNetworkAccess\(/.test(body.slice(0, end < 0 ? undefined : end));
}

describe('every hospital-network route proves membership', () => {
  const found: string[] = [];
  const open: string[] = [];
  for (const file of fs.readdirSync(ROUTES).filter((f) => f.endsWith('.ts'))) {
    const src = fs.readFileSync(path.join(ROUTES, file), 'utf8').replace(/\r\n/g, '\n');
    for (const block of src.split(/(?=^router\.(?:get|post|put|patch|delete)\()/m)) {
      const m = block.match(/^router\.(\w+)\(\s*'(\/(?:hospital-networks\/:id|networks\/:networkId)[^']*)'/);
      if (!m) continue;
      const key = `${m[1].toUpperCase()} ${m[2]}`;
      found.push(key);
      const code = block.split(/\n\}\)\)?;\n/)[0];
      const called = [...code.matchAll(/HospitalNetworkController\.(\w+)/g)].map((c) => c[1]);
      if (!ON_ROUTE.test(code) && !called.some(controllerChecks) && !ELSEWHERE[key]) open.push(`${file}: ${key}`);
    }
  }

  it('reads the routes', () => { expect(found.length).toBeGreaterThan(30); });
  it('no route relies on the platform role alone', () => { expect(open).toEqual([]); });
  it('the exceptions all still exist', () => { expect(Object.keys(ELSEWHERE).filter((k) => !found.includes(k))).toEqual([]); });
});
