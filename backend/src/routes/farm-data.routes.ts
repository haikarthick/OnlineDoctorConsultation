import { Router, Request, Response } from 'express';
import AntimicrobialService from '../services/AntimicrobialService';
import { authMiddleware, roleMiddleware, validateBody } from '../middleware/auth';
import { requireFarm, requireFarmRecord } from '../middleware/recordAccess';
import { fodderEntrySchema, districtAdviceSchema, districtAdviceUpdateSchema, deviceReadingSchema } from '../middleware/validation';
import { asyncHandler } from '../utils/errorHandler';
import FeedPriceService from '../services/farm/FeedPriceService';
import FarmAdviceService from '../services/farm/FarmAdviceService';
import DeviceService from '../services/farm/DeviceService';
import FeedInventoryService, { cleanBarcode } from '../services/FeedInventoryService';

// ═══════════════════════════════════════════════════════════════════
// EN-04 farm data (migration 090, owner decisions 2026-12-08):
//  - feed prices near you (from other farms' own purchase records in the same district),
//  - feed barcode lookup (a pack is learned on its first scan),
//  - the fodder calendar and outbreak advice an admin writes, and what a farm sees of them,
//  - device keys and the one address a farm's milk meter or feed scale sends to.
// Every farm route names its gate here; the admin routes are admin-only.
// ═══════════════════════════════════════════════════════════════════

const router = Router();
const adminOnly = roleMiddleware(['admin']);
const userId = (req: Request) => (req as any).userId as string;
const id = (v: unknown) => (typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) ? v : null);

// ─── What a farm sees ───
router.get('/enterprises/:enterpriseId/feed-prices', authMiddleware, requireFarm(), asyncHandler(async (req: Request, res: Response) => {
  const raw = String(req.query.ingredientIds || '');
  const ids = [...new Set(raw.split(',').map(s => id(s.trim())).filter(Boolean) as string[])].slice(0, 100);
  res.json({ success: true, data: await FeedPriceService.nearYou(req.params.enterpriseId, ids) });
}));

router.get('/enterprises/:enterpriseId/feed/by-barcode', authMiddleware, requireFarm(), asyncHandler(async (req: Request, res: Response) => {
  const code = cleanBarcode(req.query.code);
  const feed = code ? await FeedInventoryService.findByBarcode(req.params.enterpriseId, code) : null;
  res.json({ success: true, data: { code, feed } });
}));

// VPR-072: the farm's antibiotic use in the last 12 months, for anyone who can read the farm
router.get('/enterprises/:enterpriseId/antibiotics', authMiddleware, requireFarm(), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await AntimicrobialService.farmYear(req.params.enterpriseId) });
}));

router.get('/enterprises/:enterpriseId/fodder-calendar', authMiddleware, requireFarm(), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await FarmAdviceService.fodderForFarm(req.params.enterpriseId) });
}));

router.get('/enterprises/:enterpriseId/district-advice', authMiddleware, requireFarm(), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await FarmAdviceService.adviceForFarm(req.params.enterpriseId) });
}));

// ─── Admin: fodder calendar ───
router.get('/admin/farm-advice/fodder', authMiddleware, adminOnly, asyncHandler(async (req: Request, res: Response) => {
  const stateCode = Number(req.query.stateCode) || undefined;
  res.json({ success: true, data: { items: await FarmAdviceService.listFodder({ stateCode, includeWithdrawn: req.query.all === '1' }) } });
}));
router.post('/admin/farm-advice/fodder', authMiddleware, adminOnly, validateBody(fodderEntrySchema), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await FarmAdviceService.addFodder(req.body, userId(req)) });
}));
router.delete('/admin/farm-advice/fodder/:id', authMiddleware, adminOnly, asyncHandler(async (req: Request, res: Response) => {
  await FarmAdviceService.withdrawFodder(req.params.id, userId(req));
  res.json({ success: true });
}));

// ─── Admin: outbreak advice ───
router.get('/admin/farm-advice/outbreaks', authMiddleware, adminOnly, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: { items: await FarmAdviceService.listAdvice({ includeEnded: req.query.all === '1' }) } });
}));
router.post('/admin/farm-advice/outbreaks', authMiddleware, adminOnly, validateBody(districtAdviceSchema), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await FarmAdviceService.addAdvice(req.body, userId(req)) });
}));
router.put('/admin/farm-advice/outbreaks/:id', authMiddleware, adminOnly, validateBody(districtAdviceUpdateSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await FarmAdviceService.updateAdvice(req.params.id, req.body, userId(req)) });
}));
router.delete('/admin/farm-advice/outbreaks/:id', authMiddleware, adminOnly, asyncHandler(async (req: Request, res: Response) => {
  await FarmAdviceService.withdrawAdvice(req.params.id, userId(req));
  res.json({ success: true });
}));

// ─── Device keys (owner or manager of the device's farm) ───
router.post('/iot/sensors/:id/key', authMiddleware, requireFarmRecord('iot_sensors', 'id', 'manage_farm'), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await DeviceService.issueKey(req.params.id, userId(req)) });
}));
router.post('/iot/sensors/:id/stop', authMiddleware, requireFarmRecord('iot_sensors', 'id', 'manage_farm'), asyncHandler(async (req: Request, res: Response) => {
  await DeviceService.stop(req.params.id);
  res.json({ success: true });
}));

// ─── The address a device sends to. No sign-in: the device's own key decides which device (and so which farm) it is. ───
router.post('/device-readings', validateBody(deviceReadingSchema), asyncHandler(async (req: Request, res: Response) => {
  const key = req.get('x-device-key') || req.body.key;
  res.json({ success: true, data: await DeviceService.intake(key, req.body) });
}));

export default router;
