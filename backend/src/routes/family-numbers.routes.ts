import { Router, Request, Response } from 'express';
import Joi from 'joi';
import { authMiddleware, roleMiddleware, validateBody } from '../middleware/auth';
import { requireStandaloneOnly } from '../middleware/clinicDesk';
import { asyncHandler } from '../utils/errorHandler';
import ContactPhoneService from '../services/ContactPhoneService';
import OwnerMergeService from '../services/OwnerMergeService';

/**
 * The family number (VPR-045..052): a person's other contact numbers. The signed-in person manages their own; a clinic desk
 * adds one only for a family it registered that has not set up its own account (ContactPhoneService decides).
 */
const router = Router();
const uid = (req: Request) => (req as any).userId as string;
const phoneBody = Joi.object({ phone: Joi.string().trim().min(6).max(20).required(), label: Joi.string().trim().allow('', null).max(40) });

router.get('/me/contact-phones', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ContactPhoneService.list(uid(req)) });
}));
router.post('/me/contact-phones', authMiddleware, validateBody(phoneBody), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await ContactPhoneService.add(uid(req), req.body.phone, req.body.label || null, uid(req)) });
}));
router.delete('/me/contact-phones/:id', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  await ContactPhoneService.remove(uid(req), req.params.id);
  res.json({ success: true });
}));

router.get('/hospitals/:hospitalId/desk/owners/:ownerId/contact-phones', authMiddleware, requireStandaloneOnly, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ContactPhoneService.deskList(req.params.hospitalId, req.params.ownerId) });
}));
router.post('/hospitals/:hospitalId/desk/owners/:ownerId/contact-phones', authMiddleware, requireStandaloneOnly, validateBody(phoneBody), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await ContactPhoneService.deskAdd(req.params.hospitalId, req.params.ownerId, req.body.phone, req.body.label || null, uid(req)) });
}));

router.put('/hospitals/:hospitalId/desk/owners/:ownerId/main-number', authMiddleware, requireStandaloneOnly,
  validateBody(Joi.object({ phone: Joi.string().trim().min(6).max(20).required() })), asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await ContactPhoneService.deskSetMain(req.params.hospitalId, req.params.ownerId, req.body.phone) });
  }));

// VPR-050: the family joins its other account by signing in to it here; VPR-157: support joins two accounts with a reason
router.post('/me/merge-account', authMiddleware, roleMiddleware(['pet_owner', 'farmer']),
  validateBody(Joi.object({ identifier: Joi.string().trim().min(3).max(255).required(), password: Joi.string().min(1).max(200).required() })),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await OwnerMergeService.mergeBySignIn(uid(req), req.body.identifier, req.body.password) });
  }));
router.post('/admin/users/merge', authMiddleware, roleMiddleware(['admin']),
  validateBody(Joi.object({ keepId: Joi.string().required(), dropId: Joi.string().required(), reason: Joi.string().trim().allow('').max(1000).required() })),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await OwnerMergeService.mergeByAdmin(uid(req), req.body.keepId, req.body.dropId, req.body.reason) });
  }));

export default router;
