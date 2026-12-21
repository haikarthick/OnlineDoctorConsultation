/**
 * What an admin may CHANGE while acting as a person (EN-16, VPR-200 / 224). An allow-list on purpose: a route that is not named here is refused, so a
 * new module, a new payment step or a new consent screen is closed to act-as until someone decides otherwise. (The first version was a refusal list of
 * path guesses; it missed grooming payments, booking refunds, farm hand-over, invitations and the AI copilot.)
 *
 * Never add: anything that moves or promises money (checkout, confirm payment, cancel with refund, payouts, bids), identity or passwords, accepting an invitation
 * or a consent for someone, handing over or closing a farm, clinic or account, a review or a chat in the person's name, AI, or a vet's clinical act.
 * `backend/tests/unit/actAsPolicy.guard.test.ts` checks every line against the real route table.
 */
export interface ActRule { methods: string[]; path: string; /** a vet's own legal act: refused when the person is a vet */ notVet?: boolean }

const W = ['POST', 'PUT', 'PATCH', 'DELETE'];

export const ACT_AS_ALLOWED: ActRule[] = [
  { methods: ['PUT'], path: '/auth/profile' }, // phone and email are refused separately
  // animals and what the owner or farmer records about them
  { methods: ['POST'], path: '/animals' },
  { methods: ['PUT'], path: '/animals/:id' },
  { methods: ['PUT'], path: '/animals/:id/life-status' },
  { methods: ['POST'], path: '/animals/bulk-import' },
  { methods: ['POST'], path: '/animals/:animalId/vaccine-assignments', notVet: true },
  { methods: ['POST'], path: '/medical-records', notVet: true },
  { methods: ['POST'], path: '/vaccinations', notVet: true },
  { methods: ['POST'], path: '/vaccinations/:id/mistake', notVet: true },
  { methods: ['POST'], path: '/weight-history', notVet: true },
  { methods: ['POST'], path: '/allergies', notVet: true },
  { methods: ['POST'], path: '/allergies/:id/mistake', notVet: true },
  { methods: ['POST'], path: '/lab-results', notVet: true },
  { methods: ['PATCH'], path: '/nutrition/animals/:animalId/facts', notVet: true },
  { methods: ['POST'], path: '/nutrition/animals/:animalId/feeding', notVet: true },
  { methods: ['DELETE'], path: '/nutrition/feeding/:id', notVet: true },
  { methods: ['POST'], path: '/nutrition/animals/:animalId/measurements', notVet: true },
  { methods: ['POST'], path: '/nutrition/animals/:animalId/plan', notVet: true },
  { methods: ['POST'], path: '/nutrition/animals/:animalId/plan/preview', notVet: true },
  { methods: ['POST'], path: '/nutrition/animals/:animalId/ration', notVet: true },
  { methods: ['POST'], path: '/nutrition/animals/:animalId/ration/preview', notVet: true },
  { methods: ['POST'], path: '/nutrition/groups/:groupId/ration', notVet: true },
  { methods: ['POST'], path: '/nutrition/groups/:groupId/ration/preview', notVet: true },
  { methods: ['POST'], path: '/wellness/reminders' },
  { methods: ['PATCH'], path: '/wellness/reminders/:id/complete' },
  { methods: ['PATCH'], path: '/wellness/reminders/:id/snooze' },
  { methods: ['DELETE'], path: '/wellness/reminders/:id' },
  // appointments: make and move one. Cancelling is refused: it refunds money by itself.
  { methods: ['POST'], path: '/bookings', notVet: true },
  { methods: ['PUT'], path: '/bookings/:id/reschedule' },
  { methods: ['PUT'], path: '/bookings/:id/coming', notVet: true },
  { methods: ['POST'], path: '/schedules' },
  { methods: ['PUT', 'DELETE'], path: '/schedules/:id' },
  { methods: ['POST'], path: '/schedules/blocked-slots' },
  { methods: ['DELETE'], path: '/schedules/blocked-slots/:id' },
  { methods: ['POST'], path: '/schedules/date-overrides' },
  { methods: ['POST'], path: '/schedules/date-overrides/bulk' },
  { methods: ['DELETE'], path: '/schedules/date-overrides/:id' },
  // the farm's own records (not its people, its hand-over, its money book or its consents)
  { methods: ['POST'], path: '/enterprises' },
  { methods: ['PUT'], path: '/enterprises/:id' },
  { methods: ['POST'], path: '/farm-records' },
  { methods: ['DELETE'], path: '/farm-records/:id' },
  { methods: ['POST'], path: '/farm-records/events' },
  { methods: ['POST'], path: '/animal-groups' },
  { methods: ['PUT'], path: '/animal-groups/:id' },
  { methods: ['POST'], path: '/animal-groups/:id/assign' },
  { methods: ['DELETE'], path: '/animal-groups/:id/animals/:animalId' },
  { methods: ['POST'], path: '/animal-groups/:groupId/cycles' },
  { methods: ['POST'], path: '/animal-groups/:groupId/population-events' },
  { methods: ['POST'], path: '/animal-groups/:groupId/promote' },
  { methods: ['POST'], path: '/group-cycles/:cycleId/close' },
  { methods: ['POST'], path: '/locations' },
  { methods: ['PUT', 'DELETE'], path: '/locations/:id' },
  { methods: ['POST'], path: '/movements' },
  { methods: ['POST'], path: '/enterprises/:enterpriseId/treatments', notVet: true },
  { methods: ['PATCH'], path: '/treatments/self/:id/course', notVet: true },
  { methods: ['PATCH'], path: '/treatments/prescriptions/:id/course', notVet: true },
  { methods: ['POST'], path: '/enterprises/:enterpriseId/breeding', notVet: true },
  { methods: ['PUT'], path: '/breeding/:id', notVet: true },
  { methods: ['POST'], path: '/enterprises/:enterpriseId/health/observations', notVet: true },
  { methods: ['POST'], path: '/enterprises/:enterpriseId/feed' },
  { methods: ['PUT'], path: '/feed/:id' },
  { methods: ['POST'], path: '/feed/:id/restock' },
  // listings, and the photos and files the forms above attach
  { methods: ['POST'], path: '/marketplace/listings' },
  { methods: ['PUT', 'DELETE'], path: '/marketplace/listings/:id' },
  { methods: ['POST'], path: '/files/upload' },
  { methods: ['POST'], path: '/files/upload-image' },
  { methods: ['POST'], path: '/files/upload-video' },
  // a groomer's shop window and calendar (not orders' money, not staff)
  { methods: ['PUT'], path: '/grooming/providers/:id' },
  { methods: ['POST'], path: '/grooming/providers/:id/services' },
  { methods: ['PUT', 'DELETE'], path: '/grooming/providers/:id/services/:svcId' },
  { methods: ['POST'], path: '/grooming/providers/:id/locations' },
  { methods: ['DELETE'], path: '/grooming/providers/:id/locations/:locId' },
  { methods: ['PUT'], path: '/grooming/providers/:id/schedules' },
  { methods: ['DELETE'], path: '/grooming/providers/:id/schedules/:scheduleId' },
  { methods: ['PUT'], path: '/grooming/providers/:id/date-overrides' },
  { methods: ['DELETE'], path: '/grooming/providers/:id/date-overrides/:overrideId' },
  { methods: ['POST'], path: '/grooming/providers/:id/blocked-slots' },
  { methods: ['DELETE'], path: '/grooming/providers/:id/blocked-slots/:slotId' },
  // a clinic owner's clinic details (not its team, papers or closing)
  { methods: ['PUT'], path: '/vet-hospitals/:id' },
  { methods: ['POST'], path: '/vet-hospitals/:id/departments' },
  { methods: ['PUT', 'DELETE'], path: '/vet-hospitals/:id/departments/:deptId' },
  { methods: ['POST'], path: '/vet-hospitals/:id/services' },
  { methods: ['PUT', 'DELETE'], path: '/vet-hospitals/:id/services/:serviceId' },
];

/** `/animals/:id` as a pattern. A named word in the same place (`/animals/bulk-import`) is its own route and never matches an id. */
const compiled = ACT_AS_ALLOWED.map(r => ({ ...r, re: new RegExp(`^${r.path.replace(/:[A-Za-z]+/g, '(?:[0-9a-fA-F-]{36}|\\d+)')}/?$`) }));

export function actMayWrite(personRole: string, method: string, path: string): boolean {
  if (!W.includes(method)) return true;
  const rule = compiled.find(r => r.methods.includes(method) && r.re.test(path));
  return !!rule && !(rule.notVet && personRole === 'veterinarian');
}
