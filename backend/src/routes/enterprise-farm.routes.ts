import { Router, Request, Response } from 'express';
import { requireAnimal, requireRecordAccess, requireBodyFarm } from '../middleware/recordAccess';
import { authMiddleware, validateBody, roleMiddleware } from '../middleware/auth';
import { requireAnimalAccess } from '../middleware/hospitalDataIsolation';
import { asyncHandler } from '../utils/errorHandler';
import database from '../utils/database';
import EnterpriseController from '../controllers/EnterpriseController';
import BatchManagementService from '../services/BatchManagementService';
import FarmAccessService, { NO_ACCESS_MESSAGE } from '../services/FarmAccessService';
import { ForbiddenError } from '../utils/errors';
import {
  createEnterpriseSchema, updateEnterpriseSchema, updateMemberSchema,
  createAnimalGroupSchema, updateAnimalGroupSchema, assignAnimalToGroupSchema,
  createLocationSchema, updateLocationSchema, createMovementSchema,
  createCampaignSchema, updateCampaignSchema,
} from '../middleware/validation';

const router = Router();

// ─── Enterprise / Farm routes ────────────────────────────────
router.post('/enterprises', authMiddleware, validateBody(createEnterpriseSchema), asyncHandler((req: Request, res: Response) => EnterpriseController.createEnterprise(req, res)));
router.get('/enterprises', authMiddleware, asyncHandler((req: Request, res: Response) => EnterpriseController.listEnterprises(req, res)));
router.put('/enterprises/:id', authMiddleware, validateBody(updateEnterpriseSchema), asyncHandler((req: Request, res: Response) => EnterpriseController.updateEnterprise(req, res)));
router.delete('/enterprises/:id', authMiddleware, asyncHandler((req: Request, res: Response) => EnterpriseController.deleteEnterprise(req, res)));
router.get('/enterprises/:id/stats', authMiddleware, asyncHandler((req: Request, res: Response) => EnterpriseController.getEnterpriseStats(req, res)));

// Enterprise Animals
router.get('/enterprises/:enterpriseId/animals', authMiddleware, asyncHandler((req: Request, res: Response) => EnterpriseController.listEnterpriseAnimals(req, res)));

// Enterprise Members
router.get('/enterprises/:id/members', authMiddleware, asyncHandler((req: Request, res: Response) => EnterpriseController.listMembers(req, res)));
router.put('/enterprises/:enterpriseId/members/:userId', authMiddleware, validateBody(updateMemberSchema), asyncHandler((req: Request, res: Response) => EnterpriseController.updateMember(req, res)));
router.post('/enterprises/:id/transfer-ownership', authMiddleware, asyncHandler((req: Request, res: Response) => EnterpriseController.transferOwnership(req, res)));
router.delete('/enterprises/:enterpriseId/members/:userId', authMiddleware, asyncHandler((req: Request, res: Response) => EnterpriseController.removeMember(req, res)));

// Animal Groups
// A vet's own list: the herds and flocks of farms they are on, and single groups they are booked for.
router.get('/vet/animal-groups', authMiddleware, roleMiddleware(['veterinarian']), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await FarmAccessService.listVetGroups((req as any).userId) });
}));
router.post('/animal-groups', authMiddleware, requireBodyFarm(), validateBody(createAnimalGroupSchema), asyncHandler((req: Request, res: Response) => EnterpriseController.createGroup(req, res)));
router.put('/animal-groups/:id', authMiddleware, validateBody(updateAnimalGroupSchema), asyncHandler((req: Request, res: Response) => EnterpriseController.updateGroup(req, res)));
router.delete('/animal-groups/:id', authMiddleware, asyncHandler((req: Request, res: Response) => EnterpriseController.deleteGroup(req, res)));
router.get('/enterprises/:enterpriseId/groups', authMiddleware, asyncHandler((req: Request, res: Response) => EnterpriseController.listGroups(req, res)));
router.post('/animal-groups/:id/assign', authMiddleware, requireAnimal('body:animalId'), validateBody(assignAnimalToGroupSchema), asyncHandler((req: Request, res: Response) => EnterpriseController.assignAnimalToGroup(req, res)));
router.delete('/animal-groups/:id/animals/:animalId', authMiddleware, asyncHandler((req: Request, res: Response) => EnterpriseController.removeAnimalFromGroup(req, res)));

// ─── Batch (flock/herd) management ──────────────────────────────────────────
// A health event has ONE subject - an animal or a group - so a 5,000-bird flock produces one
// record, not 5,000. See docs/BATCH_ANIMAL_MANAGEMENT_PLAN.md.
//
// Every route below is gated by ensureGroupAccess(): the caller must own the enterprise that
// owns the group, be a member of it, or be a platform admin. A group id is a bearer of an
// enterprise's data, so an unguarded :groupId here would be a cross-tenant read exactly like
// the ones the network audits found.
export async function ensureGroupAccess(req: Request, res: Response): Promise<string | null> {
  const authReq = req as any;
  const groupId = req.params.groupId || req.params.id;
  if (!groupId) { res.status(400).json({ success: false, message: 'Group id is required' }); return null; }

  // The group's farm decides: any member may look; changing the head count, cycles or records needs a role
  // that records (a viewer or farm vet only looks). services/FarmAccessService.ts is the one rule.
  // A missing group answers exactly like one that is not yours (only an admin is told it is not there).
  const refuse = (message: string) => { res.status(403).json({ success: false, message, error: { message, code: 'FARM_NO_ACCESS' } }); return null; };
  if (!/^[0-9a-f-]{36}$/i.test(groupId)) return refuse(NO_ACCESS_MESSAGE);
  const g = await database.query(`SELECT enterprise_id FROM animal_groups WHERE id = $1`, [groupId]);
  if (!g.rows.length) {
    if (authReq.userRole !== 'admin') return refuse(NO_ACCESS_MESSAGE);
    res.status(404).json({ success: false, message: 'That group was not found. It may have been removed.' });
    return null;
  }
  // A vet holding an appointment for this group may LOOK at it (not change it) without being on the farm's team.
  if (authReq.method === 'GET' && [authReq.userRole, ...(authReq.userRoles || [])].includes('veterinarian')
    && await FarmAccessService.consultingVetMayRead(authReq.userId, { groupId })) return groupId;
  try {
    const action = authReq.method === 'GET' || authReq.method === 'HEAD' ? 'read' : 'record';
    await FarmAccessService.assert(g.rows[0].enterprise_id, { userId: authReq.userId, role: authReq.userRole }, action);
  } catch (err: any) {
    if (err instanceof ForbiddenError) return refuse(err.message);
    throw err;
  }
  return groupId;
}

router.get('/animal-groups/:groupId/cycles', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const groupId = await ensureGroupAccess(req, res); if (!groupId) return;
  res.json({ success: true, data: await BatchManagementService.listCycles(groupId) });
}));

router.get('/animal-groups/:groupId/cycles/active', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const groupId = await ensureGroupAccess(req, res); if (!groupId) return;
  res.json({ success: true, data: await BatchManagementService.getActiveCycle(groupId) });
}));

router.post('/animal-groups/:groupId/cycles', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const groupId = await ensureGroupAccess(req, res); if (!groupId) return;
  const { name, species, breed, placedCount, startedAt, notes } = req.body;
  const cycle = await BatchManagementService.openCycle({
    groupId, name, species, breed,
    placedCount: Number(placedCount) || 0, startedAt, notes,
    userId: (req as any).userId,
  });
  res.status(201).json({ success: true, data: cycle });
}));

router.post('/group-cycles/:cycleId/close', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as any;
  // The cycle is reached by its own id, so resolve its group first and guard on that.
  const owner = await database.query(
    `SELECT gc.group_id FROM group_cycles gc WHERE gc.id = $1`, [req.params.cycleId]
  );
  if (!owner.rows.length) { res.status(404).json({ success: false, message: 'Cycle not found' }); return; }
  req.params.groupId = owner.rows[0].group_id;
  const groupId = await ensureGroupAccess(req, res); if (!groupId) return;

  const cycle = await BatchManagementService.closeCycle(req.params.cycleId, authReq.userId, req.body?.reason);
  res.json({ success: true, data: cycle });
}));

router.get('/animal-groups/:groupId/population-events', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const groupId = await ensureGroupAccess(req, res); if (!groupId) return;
  const events = await BatchManagementService.listPopulationEvents(groupId, req.query.cycleId as string | undefined);
  res.json({ success: true, data: events });
}));

router.post('/animal-groups/:groupId/population-events', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const groupId = await ensureGroupAccess(req, res); if (!groupId) return;
  const { cycleId, eventType, quantity, eventDate, reason, sourceRef } = req.body;
  const result = await BatchManagementService.recordPopulationEvent({
    groupId, cycleId, eventType, quantity: Number(quantity),
    eventDate, reason, sourceRef, userId: (req as any).userId,
  });
  res.status(201).json({ success: true, data: result });
}));

router.get('/animal-groups/:groupId/reconcile', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const groupId = await ensureGroupAccess(req, res); if (!groupId) return;
  res.json({ success: true, data: await BatchManagementService.reconcile(groupId) });
}));

// Flock health as RATES - mortality %, morbidity %, treatment coverage. "1 record" says
// nothing about a flock of 5,000; these are the numbers a producer manages by.
router.get('/animal-groups/:groupId/health-metrics', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const groupId = await ensureGroupAccess(req, res); if (!groupId) return;
  const metrics = await BatchManagementService.getGroupHealthMetrics(groupId, req.query.cycleId as string | undefined);
  res.json({ success: true, data: metrics });
}));

router.get('/animal-groups/:groupId/withdrawal', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const groupId = await ensureGroupAccess(req, res); if (!groupId) return;
  res.json({ success: true, data: await BatchManagementService.getWithdrawalStatus({ groupId }) });
}));

router.post('/animal-groups/:groupId/promote', authMiddleware, requireAnimal('body:animalId'), asyncHandler(async (req: Request, res: Response) => {
  const groupId = await ensureGroupAccess(req, res); if (!groupId) return;
  const { animalId, cycleId, reason } = req.body;
  if (!animalId) { res.status(400).json({ success: false, message: 'animalId is required' }); return; }
  const result = await BatchManagementService.promoteFromBatch({
    animalId, groupId, cycleId, reason, userId: (req as any).userId,
  });
  res.status(201).json({ success: true, data: result });
}));

// An animal's FULL life story: its own records plus the group records that applied while it was
// a member of that cycle. Composed at read time - nothing is ever copied down.
router.get('/animals/:animalId/lifetime-history', authMiddleware, requireAnimalAccess('params:animalId', 'medical_records'), requireAnimal('params:animalId'), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await BatchManagementService.getAnimalLifetimeHistory(req.params.animalId) });
}));

// Locations
router.post('/locations', authMiddleware, requireBodyFarm(), validateBody(createLocationSchema), asyncHandler((req: Request, res: Response) => EnterpriseController.createLocation(req, res)));
router.put('/locations/:id', authMiddleware, validateBody(updateLocationSchema), asyncHandler((req: Request, res: Response) => EnterpriseController.updateLocation(req, res)));
router.delete('/locations/:id', authMiddleware, asyncHandler((req: Request, res: Response) => EnterpriseController.deleteLocation(req, res)));
router.get('/enterprises/:enterpriseId/locations', authMiddleware, asyncHandler((req: Request, res: Response) => EnterpriseController.listLocations(req, res)));
router.get('/enterprises/:enterpriseId/location-tree', authMiddleware, asyncHandler((req: Request, res: Response) => EnterpriseController.getLocationTree(req, res)));

// Movement Records
router.post('/movements', authMiddleware, requireBodyFarm(), validateBody(createMovementSchema), asyncHandler((req: Request, res: Response) => EnterpriseController.createMovement(req, res)));
router.get('/enterprises/:enterpriseId/movements', authMiddleware, asyncHandler((req: Request, res: Response) => EnterpriseController.listMovements(req, res)));

// Movement approval/rejection (farm owner or manager, or admin) - EnterpriseController.decideMovement
router.patch('/movements/:id/approve', authMiddleware, asyncHandler((req: Request, res: Response) => EnterpriseController.decideMovement(req, res)));

// Treatment Campaigns
router.post('/campaigns', authMiddleware, requireBodyFarm(), validateBody(createCampaignSchema), asyncHandler((req: Request, res: Response) => EnterpriseController.createCampaign(req, res)));
router.put('/campaigns/:id', authMiddleware, validateBody(updateCampaignSchema), asyncHandler((req: Request, res: Response) => EnterpriseController.updateCampaign(req, res)));
router.delete('/campaigns/:id', authMiddleware, asyncHandler((req: Request, res: Response) => EnterpriseController.deleteCampaign(req, res)));
router.get('/enterprises/:enterpriseId/campaigns', authMiddleware, asyncHandler((req: Request, res: Response) => EnterpriseController.listCampaigns(req, res)));


export default router;
