import database from '../utils/database';
import AnimalAccessService from '../services/AnimalAccessService';
import FarmAccessService from '../services/FarmAccessService';

/**
 * H15 for the ids a request carries IN ITS DATA. Checking the farm in the address is not enough: the services save the farm,
 * animal, group, location ... ids from the request body. Every such id must belong to the farm being written to (an animal may
 * also be one the person can already reach, e.g. their own bull used as a sire). Used by the farm gates in recordAccess.ts, so
 * no route has to remember it.
 */
export const OTHER_FARM_REF_MESSAGE =
  'Something chosen here does not belong to this farm, so nothing was saved. Reload the page, then choose from the lists for this farm.';

interface RefUser { userId: string; role?: string; roles?: string[] }

/** body field -> farm table. `shared: true` = rows with no farm are platform-wide and may be used by any farm. */
const FARM_TABLE_REFS: Record<string, { table: string; shared?: boolean }> = {
  locationId: { table: 'locations' },
  fromLocationId: { table: 'locations' },
  toLocationId: { table: 'locations' },
  parentLocationId: { table: 'locations' },
  groupId: { table: 'animal_groups' },
  groupIds: { table: 'animal_groups' },
  sourceGroupId: { table: 'animal_groups' },
  sensorId: { table: 'iot_sensors' },
  zoneId: { table: 'geofence_zones' },
  batchId: { table: 'product_batches' },
  templateId: { table: 'report_templates', shared: true },
  twinId: { table: 'digital_twins' },
  feedId: { table: 'feed_inventory' },
  ingredientId: { table: 'nutrition_ingredients', shared: true },
  relatedCampaignId: { table: 'treatment_campaigns' },
  relatedMovementId: { table: 'movement_records' },
};

const ANIMAL_REFS = ['animalId', 'animalIds', 'sourceAnimalIds', 'sireId', 'damId'];
const PERSON_REFS = ['assignedTo', 'userId', 'technicianId'];
/** `entityType` + `entityId` pairs (QR codes). */
const ENTITY_TABLES: Record<string, string> = { batch: 'product_batches', product_batch: 'product_batches', group: 'animal_groups', location: 'locations' };

/** The id as Postgres would read it (it also accepts ids without hyphens or in braces), or null when it is not an id at all. */
function asId(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const bare = v.replace(/[{}-]/g, '');
  if (!/^[0-9a-f]{32}$/i.test(bare)) return null;
  return `${bare.slice(0, 8)}-${bare.slice(8, 12)}-${bare.slice(12, 16)}-${bare.slice(16, 20)}-${bare.slice(20)}`.toLowerCase();
}

const ids = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).map(asId).filter((x): x is string => !!x);

const isAdmin = (u: RefUser) => u.role === 'admin' || (u.roles || []).includes('admin');

async function onFarm(table: string, id: string, enterpriseId: string, shared = false): Promise<boolean> {
  const r = await database.query(
    `SELECT 1 FROM ${table} WHERE id = $1 AND (enterprise_id = $2${shared ? ' OR enterprise_id IS NULL' : ''})`, [id, enterpriseId]
  );
  return r.rows.length > 0;
}

/** True when the person may name this animal: it is on the farm, or they can already open it. */
export async function mayNameAnimal(user: RefUser, animalId: string, enterpriseId?: string): Promise<boolean> {
  const id = asId(animalId);
  if (!id) return false;
  const farm = asId(enterpriseId);
  if (farm && await onFarm('animals', id, farm)) return true;
  const a = await AnimalAccessService.check(user, id, 'read');
  return a.found && a.allowed;
}

/** The first body field that points outside this farm, or null when all of them are fine. */
export async function findForeignRef(enterpriseId: string, body: any, user: RefUser): Promise<string | null> {
  if (!body || typeof body !== 'object' || isAdmin(user)) return null;
  for (const [field, ref] of Object.entries(FARM_TABLE_REFS)) {
    for (const id of ids(body[field])) {
      if (!(await onFarm(ref.table, id, enterpriseId, ref.shared))) return field;
    }
  }
  for (const field of ANIMAL_REFS) {
    for (const id of ids(body[field])) {
      if (!(await mayNameAnimal(user, id, enterpriseId))) return field;
    }
  }
  for (const field of PERSON_REFS) {
    for (const id of ids(body[field])) {
      if (id !== user.userId && !(await FarmAccessService.roleOf(enterpriseId, id))) return field;
    }
  }
  const entityId = asId(body.entityId);
  if (entityId && typeof body.entityType === 'string') {
    const type = body.entityType.toLowerCase();
    if (type === 'animal') { if (!(await mayNameAnimal(user, entityId, enterpriseId))) return 'entityId'; }
    else if (ENTITY_TABLES[type] && !(await onFarm(ENTITY_TABLES[type], entityId, enterpriseId))) return 'entityId';
  }
  return null;
}

/** The farm id the request data names, when it is not the farm that was checked. */
export function namesAnotherFarm(body: any, enterpriseId: string): boolean {
  const named = body && typeof body === 'object' ? body.enterpriseId : undefined;
  if (named === undefined || named === null || named === '') return false;
  return asId(named) !== asId(enterpriseId);
}
