import { Router, Request, Response } from 'express';
import Joi from 'joi';
import { authMiddleware, roleMiddleware, validateBody } from '../middleware/auth';
import { asyncHandler } from '../utils/errorHandler';
import { featureSwitches, groomingRules, learnRules } from '../services/AdminOptions';

/**
 * Admin > Settings > Features and Grooming rules (owner 2026-12-27): every feature on by default, every one of them and the
 * grooming money rules changeable later by an admin. The service checks every value; these routes only pass them on.
 */
const router = Router();
const uid = (req: Request) => (req as any).userId as string;
const admin = [authMiddleware, roleMiddleware(['admin'])];
const changesSchema = Joi.object({
  changes: Joi.object().pattern(Joi.string().max(100), Joi.alternatives(Joi.string().allow('').max(40), Joi.boolean(), Joi.number())).min(1).required(),
});

router.get('/admin/feature-switches', ...admin, asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await featureSwitches.adminView() });
}));
router.put('/admin/feature-switches', ...admin, validateBody(changesSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await featureSwitches.adminSave(req.body.changes, uid(req)) });
}));

router.get('/admin/grooming-rules', ...admin, asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await groomingRules.adminView() });
}));
router.put('/admin/grooming-rules', ...admin, validateBody(changesSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await groomingRules.adminSave(req.body.changes, uid(req)) });
}));

router.get('/admin/learn-rules', ...admin, asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await learnRules.adminView() });
}));
router.put('/admin/learn-rules', ...admin, validateBody(changesSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await learnRules.adminSave(req.body.changes, uid(req)) });
}));

export default router;
