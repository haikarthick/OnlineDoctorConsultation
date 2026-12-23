import { Router, Request, Response } from 'express';
import Joi from 'joi';
import { authMiddleware, roleMiddleware, validateBody } from '../middleware/auth';
import { requireStandaloneOnly, requireClinicOwner } from '../middleware/clinicDesk';
import { asyncHandler } from '../utils/errorHandler';
import PracticeLifecycleService from '../services/PracticeLifecycleService';
import ClinicSaleService from '../services/ClinicSaleService';

/** A practice over its life (VPR-024, 116, 117): where a vet is working, closing and opening a clinic, its receipts to keep. */
const router = Router();
const uid = (req: Request) => (req as any).userId as string;

router.get('/me/practices', authMiddleware, roleMiddleware(['veterinarian']), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await PracticeLifecycleService.practices(uid(req)) });
}));
router.put('/me/working-practice', authMiddleware, roleMiddleware(['veterinarian']),
  validateBody(Joi.object({ hospitalId: Joi.string().allow(null).required() })), asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await PracticeLifecycleService.choose(uid(req), req.body.hospitalId) });
  }));

router.post('/hospitals/:hospitalId/close', authMiddleware, requireStandaloneOnly, requireClinicOwner,
  validateBody(Joi.object({ reason: Joi.string().trim().allow('').max(500).required() })), asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await PracticeLifecycleService.close(req.params.hospitalId, uid(req), req.body.reason) });
  }));
// a closed clinic refuses new work at its desk gate, so opening it again checks the owner itself
router.post('/hospitals/:hospitalId/reopen', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await PracticeLifecycleService.reopen(req.params.hospitalId, uid(req)) });
}));

// VPR-118: the clinic changes hands - the owner makes a code, a verified vet accepts it, an admin approves (Admin > Settings decides)
const rolesOf = (req: Request): string[] => [(req as any).userRole, ...(((req as any).userRoles as string[]) || [])].filter(Boolean);
router.get('/hospitals/:hospitalId/sale', authMiddleware, requireStandaloneOnly, requireClinicOwner, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicSaleService.status(req.params.hospitalId, uid(req)) });
}));
router.post('/hospitals/:hospitalId/sale', authMiddleware, requireStandaloneOnly, requireClinicOwner, asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await ClinicSaleService.start(req.params.hospitalId, uid(req)) });
}));
router.delete('/hospitals/:hospitalId/sale', authMiddleware, requireStandaloneOnly, requireClinicOwner, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicSaleService.cancel(req.params.hospitalId, uid(req)) });
}));
const codeSchema = Joi.object({ code: Joi.string().trim().max(20).required() });
router.post('/clinic-sales/preview', authMiddleware, validateBody(codeSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicSaleService.preview(req.body.code, uid(req), rolesOf(req)) });
}));
router.post('/clinic-sales/accept', authMiddleware, validateBody(codeSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicSaleService.accept(req.body.code, uid(req), rolesOf(req)) });
}));
router.get('/admin/clinic-sales', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicSaleService.adminList() });
}));
router.post('/admin/clinic-sales/:transferId/decision', authMiddleware, roleMiddleware(['admin']),
  validateBody(Joi.object({ approve: Joi.boolean().required(), note: Joi.string().trim().allow('').max(1000).default('') })), asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await ClinicSaleService.adminDecide(req.params.transferId, uid(req), req.body.approve, req.body.note) });
  }));

export default router;
