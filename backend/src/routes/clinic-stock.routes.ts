import { Router, Request, Response } from 'express';
import { authMiddleware, roleMiddleware } from '../middleware/auth';
import { requireStandaloneDesk } from '../middleware/clinicDesk';
import { asyncHandler } from '../utils/errorHandler';
import ClinicStockService from '../services/ClinicStockService';

/**
 * The medicine shelf of a clinic outside a hospital network (docs/modules/vet-practice-ledger.md VPR-080..090).
 * Every route goes through requireStandaloneDesk; the service then reads and writes only THAT clinic's rows. A network pharmacy never comes here.
 */
const router = Router();
const uid = (req: Request) => (req as any).userId as string;

router.get('/hospitals/:hospitalId/stock', authMiddleware, requireStandaloneDesk, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicStockService.list(req.params.hospitalId) });
}));
router.post('/hospitals/:hospitalId/stock', authMiddleware, requireStandaloneDesk, asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: { id: await ClinicStockService.addItem(req.params.hospitalId, uid(req), req.body) } });
}));
router.get('/hospitals/:hospitalId/stock/for-animal', authMiddleware, requireStandaloneDesk, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicStockService.forAnimal(req.params.hospitalId, String(req.query.animal || '')) });
}));
router.put('/hospitals/:hospitalId/stock/:itemId', authMiddleware, requireStandaloneDesk, asyncHandler(async (req: Request, res: Response) => {
  await ClinicStockService.changeItem(req.params.hospitalId, req.params.itemId, req.body);
  res.json({ success: true });
}));
router.post('/hospitals/:hospitalId/stock/:itemId/receive', authMiddleware, requireStandaloneDesk, asyncHandler(async (req: Request, res: Response) => {
  await ClinicStockService.receive(req.params.hospitalId, req.params.itemId, uid(req), req.body);
  res.status(201).json({ success: true });
}));
router.post('/hospitals/:hospitalId/stock/:itemId/adjust', authMiddleware, requireStandaloneDesk, asyncHandler(async (req: Request, res: Response) => {
  await ClinicStockService.adjust(req.params.hospitalId, req.params.itemId, uid(req), req.body);
  res.status(201).json({ success: true });
}));
router.post('/hospitals/:hospitalId/stock/:itemId/batches/:batchId/open', authMiddleware, requireStandaloneDesk, asyncHandler(async (req: Request, res: Response) => {
  await ClinicStockService.openBatch(req.params.hospitalId, req.params.itemId, req.params.batchId);
  res.json({ success: true });
}));
router.post('/hospitals/:hospitalId/stock/:itemId/remove', authMiddleware, requireStandaloneDesk, asyncHandler(async (req: Request, res: Response) => {
  await ClinicStockService.removeItem(req.params.hospitalId, req.params.itemId);
  res.json({ success: true });
}));
router.get('/hospitals/:hospitalId/stock/:itemId/history', authMiddleware, requireStandaloneDesk, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicStockService.history(req.params.hospitalId, req.params.itemId) });
}));

// the vet's own view: vaccines on the shelves of the clinics they work at (the vet is the signed-in person, never an id from the request)
router.get('/my/clinic-vaccines', authMiddleware, roleMiddleware(['veterinarian']), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicStockService.myVaccines(uid(req)) });
}));

export default router;
