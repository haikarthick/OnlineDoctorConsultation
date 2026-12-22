import { Router, Request, Response } from 'express';
import { authMiddleware } from '../middleware/auth';
import { requireClinicDoctor, requireStandaloneDesk } from '../middleware/clinicDesk';
import { asyncHandler } from '../utils/errorHandler';
import { idempotentWrite } from '../utils/idempotentWrite';
import ClinicPapersService from '../services/ClinicPapersService';
import ClinicVisitService from '../services/ClinicVisitService';
import ClinicRoundService from '../services/ClinicRoundService';

/**
 * Receipts, dues and the day's money of a clinic outside a hospital network (docs/modules/vet-practice-ledger.md VPR-060..069, 107).
 * Every clinic route goes through requireStandaloneDesk; the service then works only on THAT clinic's rows and patients.
 * The family reads its own receipts: the owner is the signed-in person, never an id from the request.
 */
const router = Router();
const uid = (req: Request) => (req as any).userId as string;

router.get('/hospitals/:hospitalId/visits', authMiddleware, requireStandaloneDesk, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicVisitService.day(req.params.hospitalId, String(req.query.date || '')) });
}));
// VPR-139: a receipt sent again with the same Idempotency-Key (the phone lost signal and retried) is written once.
router.post('/hospitals/:hospitalId/visits', authMiddleware, requireStandaloneDesk, asyncHandler(async (req: Request, res: Response) => {
  const { data, replayed } = await idempotentWrite(req, uid(req), () => ClinicVisitService.create(req.params.hospitalId, uid(req), req.body));
  res.status(replayed ? 200 : 201).json({ success: true, data, ...(replayed && { replayed: true }) });
}));
// VPR-138: village rounds and vaccination camps (a label on the clinic's own receipts)
router.get('/hospitals/:hospitalId/rounds', authMiddleware, requireStandaloneDesk, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicRoundService.list(req.params.hospitalId) });
}));
router.post('/hospitals/:hospitalId/rounds', authMiddleware, requireStandaloneDesk, asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await ClinicRoundService.start(req.params.hospitalId, uid(req), req.body) });
}));
router.post('/hospitals/:hospitalId/rounds/:roundId/close', authMiddleware, requireStandaloneDesk, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicRoundService.close(req.params.hospitalId, req.params.roundId) });
}));
router.get('/hospitals/:hospitalId/visits/export', authMiddleware, requireStandaloneDesk, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicVisitService.exportRows(req.params.hospitalId, req.query.from, req.query.to) });
}));
router.get('/hospitals/:hospitalId/visits/dues', authMiddleware, requireStandaloneDesk, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicVisitService.dues(req.params.hospitalId) });
}));
router.post('/hospitals/:hospitalId/visits/dues/remind', authMiddleware, requireStandaloneDesk, asyncHandler(async (req: Request, res: Response) => {
  await ClinicVisitService.remindDue(req.params.hospitalId, uid(req), req.body?.ownerId);
  res.json({ success: true });
}));
router.get('/hospitals/:hospitalId/visits/:visitId', authMiddleware, requireStandaloneDesk, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicVisitService.receipt(req.params.visitId, { hospitalId: req.params.hospitalId }) });
}));
router.post('/hospitals/:hospitalId/visits/:visitId/payments', authMiddleware, requireStandaloneDesk, asyncHandler(async (req: Request, res: Response) => {
  const { data, replayed } = await idempotentWrite(req, uid(req), () => ClinicVisitService.addPayment(req.params.hospitalId, req.params.visitId, uid(req), req.body));
  res.status(replayed ? 200 : 201).json({ success: true, data, ...(replayed && { replayed: true }) });
}));
router.post('/hospitals/:hospitalId/visits/:visitId/cancel', authMiddleware, requireStandaloneDesk, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicVisitService.cancel(req.params.hospitalId, req.params.visitId, uid(req), req.body?.reason) });
}));

// The papers a clinic keeps: the controlled-drug register (its doctors only) and signed consent
router.get('/hospitals/:hospitalId/drug-register', authMiddleware, requireStandaloneDesk, requireClinicDoctor, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicPapersService.register(req.params.hospitalId, String(req.query.month || '')) });
}));
router.post('/hospitals/:hospitalId/drug-register', authMiddleware, requireStandaloneDesk, requireClinicDoctor, asyncHandler(async (req: Request, res: Response) => {
  await ClinicPapersService.addEntry(req.params.hospitalId, uid(req), req.body);
  res.status(201).json({ success: true });
}));
router.get('/hospitals/:hospitalId/consents', authMiddleware, requireStandaloneDesk, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicPapersService.consents(req.params.hospitalId, String(req.query.animal || '')) });
}));
router.post('/hospitals/:hospitalId/consents', authMiddleware, requireStandaloneDesk, asyncHandler(async (req: Request, res: Response) => {
  await ClinicPapersService.sign(req.params.hospitalId, uid(req), req.body);
  res.status(201).json({ success: true });
}));
router.get('/my/clinic-consents', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicPapersService.myConsents(uid(req), String(req.query.animal || '')) });
}));

router.get('/my/clinic-receipts', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicVisitService.mine(uid(req), String(req.query.animal || '')) });
}));
router.get('/my/clinic-receipts/:visitId', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicVisitService.receipt(req.params.visitId, { ownerId: uid(req) }) });
}));

export default router;
