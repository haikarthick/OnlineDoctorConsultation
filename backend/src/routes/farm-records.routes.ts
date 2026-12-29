import { Router, Request, Response, NextFunction } from 'express';
import { authMiddleware, validateBody } from '../middleware/auth';
import { saveFarmRecordSchema, groupEventSchema, feedDraftSchema } from '../middleware/validation';
import FeedDraftService, { isFeedDraftAvailable } from '../services/FeedDraftService';
import { requireBodyFarm, requireAnimal } from '../middleware/recordAccess';
import BreedingService from '../services/BreedingService';
import { asyncHandler } from '../utils/errorHandler';
import { idempotentWrite } from '../utils/idempotentWrite';
import FarmRecordService from '../services/FarmRecordService';
import FarmEventService from '../services/FarmEventService';
import FarmDueService from '../services/FarmDueService';
import { isFarmRecordsEnabled } from '../services/farmRecords/FarmRecordsConfig';
import { CodedError } from '../utils/errors';
import { sendCaughtError } from '../utils/errorHandler';

// ═══════════════════════════════════════════════════════════════════
// Farm daily records (docs/FARM_MANAGEMENT_PLAN.md Phase 4, migration 045).
// Dark-launched behind system setting farm.records.enabled: while it is off every route except
// GET /farm-records/enabled answers 404, as if the module did not exist.
//
// Tenant scoping lives in FarmRecordService (assertFarmAccess: owner, active member or admin; a
// farm the caller has no claim on answers 404). No route here trusts an id it was handed.
// ═══════════════════════════════════════════════════════════════════

const router = Router();
const caller = (req: Request) => ({ userId: (req as any).userId as string, role: (req as any).userRole as string | undefined });

async function farmRecordsEnabled(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try { if (await isFarmRecordsEnabled()) return next(); } catch { /* fall through to 404 */ }
  sendCaughtError(res, new CodedError(404, 'GEN_FEATURE_OFF', 'This part of waytovet is switched off right now. Everything else still works; try again later.'));
}

// The client asks this first so it can hide the Record entry points while the module is dark.
router.get('/farm-records/enabled', authMiddleware, asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: { enabled: await isFarmRecordsEnabled() } });
}));

// "Scan label" / "Speak" on the feed entry (NUT-081): suggests only, writes nothing.
router.get('/farm-records/feed-draft/available', authMiddleware, farmRecordsEnabled, asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: { available: await isFeedDraftAvailable() } });
}));

router.post('/farm-records/feed-draft', authMiddleware, farmRecordsEnabled, validateBody(feedDraftSchema), requireBodyFarm(), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await FeedDraftService.draft(req.body) });
}));

router.get('/farm-records', authMiddleware, farmRecordsEnabled, asyncHandler(async (req: Request, res: Response) => {
  const q = req.query as Record<string, string | undefined>;
  const items = await FarmRecordService.list({
    enterpriseId: q.enterpriseId, animalId: q.animalId, groupId: q.groupId, recordType: q.recordType,
    from: q.from, to: q.to, limit: q.limit ? Number(q.limit) : undefined, wholeFarm: q.wholeFarm,
  }, caller(req));
  res.json({ success: true, data: { items } });
}));

router.get('/farm-records/summary', authMiddleware, farmRecordsEnabled, asyncHandler(async (req: Request, res: Response) => {
  const enterpriseId = String(req.query.enterpriseId || '');
  if (!enterpriseId) return res.status(400).json({ success: false, message: 'enterpriseId is required' });
  res.json({ success: true, data: { items: await FarmRecordService.summary(enterpriseId, Number(req.query.days) || 7, caller(req)) } });
}));

// What is coming up: expected births, vaccinations due, withdrawals ending (recorded dates only).
router.get('/farm-records/due', authMiddleware, farmRecordsEnabled, asyncHandler(async (req: Request, res: Response) => {
  const enterpriseId = String(req.query.enterpriseId || '');
  if (!enterpriseId) return res.status(400).json({ success: false, message: 'enterpriseId is required' });
  res.json({ success: true, data: { items: await FarmDueService.list(enterpriseId, caller(req)) } });
}));

// VPR-137: an animal's breeding history and whether the caller may add a mating / AI or a pregnancy check (vet's consultation room).
router.get('/animals/:animalId/breeding', authMiddleware, farmRecordsEnabled, requireAnimal('params:animalId'), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await BreedingService.forAnimal(req.params.animalId, caller(req)) });
}));

router.post('/farm-records', authMiddleware, farmRecordsEnabled, validateBody(saveFarmRecordSchema), asyncHandler(async (req: Request, res: Response) => {
  const saved = await FarmRecordService.save(req.body, caller(req));
  res.status(saved.replaced ? 200 : 201).json({ success: true, data: saved });
}));

// Events on a batch group (place flock, stock pond, cull, partial sale / harvest, clear-out): they
// change the group's head count, so they are written through the population ledger.
router.post('/farm-records/events', authMiddleware, farmRecordsEnabled, validateBody(groupEventSchema), asyncHandler(async (req: Request, res: Response) => {
  const who = caller(req);
  const { data, replayed } = await idempotentWrite(req, who.userId, () => FarmEventService.recordEvent(req.body, who));
  if (replayed) return res.status(200).json({ success: true, data, replayed: true });
  res.status(201).json({ success: true, data });
}));

router.delete('/farm-records/:id', authMiddleware, farmRecordsEnabled, asyncHandler(async (req: Request, res: Response) => {
  await FarmRecordService.remove(req.params.id, caller(req));
  res.json({ success: true });
}));

export default router;
