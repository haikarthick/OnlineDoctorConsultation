import { Router, Request, Response } from 'express';
import Joi from 'joi';
import { authMiddleware, roleMiddleware, validateBody } from '../middleware/auth';
import { asyncHandler } from '../utils/errorHandler';
import ErasureService from '../services/ErasureService';

/**
 * Legal erasure (VPR-238). The person's own request only: the account id is never taken from the request. The admin queue is
 * admin-only; Admin > Settings > Clinics and privacy decides whether people can ask here and how many days a request waits.
 */
const router = Router();
const uid = (req: Request) => (req as any).userId as string;
const role = (req: Request) => (req as any).userRole as string;

router.get('/auth/account/erasure', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ErasureService.status(uid(req), role(req)) });
}));
router.post('/auth/account/erasure', authMiddleware,
  validateBody(Joi.object({ password: Joi.string().allow('').max(200).required(), reason: Joi.string().trim().allow('').max(500) })),
  asyncHandler(async (req: Request, res: Response) => {
    res.status(201).json({ success: true, data: await ErasureService.request(uid(req), req.body.password, req.body.reason) });
  }));
router.delete('/auth/account/erasure', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ErasureService.withdraw(uid(req)) });
}));

router.get('/admin/erasure-requests', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await ErasureService.adminList() });
}));
router.post('/admin/erasure-requests', authMiddleware, roleMiddleware(['admin']),
  validateBody(Joi.object({ who: Joi.string().trim().max(200).required(), note: Joi.string().trim().allow('').max(1000).required() })),
  asyncHandler(async (req: Request, res: Response) => {
    res.status(201).json({ success: true, data: await ErasureService.adminStart(uid(req), req.body.who, req.body.note) });
  }));
router.post('/admin/erasure-requests/:requestId/erase', authMiddleware, roleMiddleware(['admin']),
  validateBody(Joi.object({ checkedBy: Joi.string().trim().allow('').max(150).required(), reference: Joi.string().trim().allow('').max(200).required(), note: Joi.string().trim().allow('').max(1000) })),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await ErasureService.adminErase(uid(req), req.params.requestId, req.body.checkedBy, req.body.reference, req.body.note) });
  }));
router.post('/admin/erasure-requests/:requestId/refuse', authMiddleware, roleMiddleware(['admin']),
  validateBody(Joi.object({ note: Joi.string().trim().allow('').max(1000).required() })),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await ErasureService.adminRefuse(uid(req), req.params.requestId, req.body.note) });
  }));

export default router;
