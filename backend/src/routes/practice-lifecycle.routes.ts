import { Router, Request, Response } from 'express';
import Joi from 'joi';
import { authMiddleware, roleMiddleware, validateBody } from '../middleware/auth';
import { requireStandaloneOnly, requireClinicOwner } from '../middleware/clinicDesk';
import { asyncHandler } from '../utils/errorHandler';
import PracticeLifecycleService from '../services/PracticeLifecycleService';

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

export default router;
