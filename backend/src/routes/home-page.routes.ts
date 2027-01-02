import { Router, Request, Response } from 'express';
import Joi from 'joi';
import { authMiddleware, roleMiddleware, validateBody } from '../middleware/auth';
import { asyncHandler } from '../utils/errorHandler';
import { brandSettings, homeOptions } from '../services/AdminOptions';
import HomePageService from '../services/HomePageService';

/**
 * The public home page (owner 2026-12-29, docs/modules/home-page-ledger.md) and Admin > Home page and brand.
 * GET /public/home needs no account and sends only what HomePageService allows; the admin routes are admin-only.
 */
const router = Router();
const uid = (req: Request) => (req as any).userId as string;
const admin = [authMiddleware, roleMiddleware(['admin'])];

router.get('/public/home', asyncHandler(async (_req: Request, res: Response) => {
  res.set('Cache-Control', 'public, max-age=60');
  res.json({ success: true, data: await HomePageService.publicHome() });
}));

const changesSchema = Joi.object({
  changes: Joi.object().pattern(Joi.string().max(100), Joi.alternatives(Joi.string().allow('').max(300), Joi.boolean(), Joi.number())).min(1).required(),
});
router.get('/admin/brand-settings', ...admin, asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await brandSettings.adminView() });
}));
router.put('/admin/brand-settings', ...admin, validateBody(changesSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await brandSettings.adminSave(req.body.changes, uid(req)) });
}));
router.get('/admin/home-options', ...admin, asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await homeOptions.adminView() });
}));
router.put('/admin/home-options', ...admin, validateBody(changesSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await homeOptions.adminSave(req.body.changes, uid(req)) });
}));
router.get('/admin/home-live-counts', ...admin, asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await HomePageService.adminLiveCounts() });
}));

const testimonialSchema = (create: boolean) => Joi.object({
  quote: create ? Joi.string().trim().min(10).max(600).required() : Joi.string().trim().min(10).max(600),
  personName: create ? Joi.string().trim().min(2).max(120).required() : Joi.string().trim().min(2).max(120),
  personRole: Joi.string().trim().max(120).allow('', null),
  place: Joi.string().trim().max(120).allow('', null),
  language: Joi.string().valid('en', 'hi', 'kn', 'ml', 'ta', 'te'),
  consentConfirmed: Joi.boolean(),
  consentNote: Joi.string().trim().max(500).allow('', null),
  published: Joi.boolean(),
  sortOrder: Joi.number().integer().min(0).max(999),
});
const idOk = (id: string) => /^[0-9a-f-]{36}$/i.test(id);
const gone = (res: Response) => res.status(404).json({ success: false, code: 'ADM_ITEM_NOT_FOUND', message: 'This testimonial is no longer there. It may have been removed; reload the list.' });

router.get('/admin/home-testimonials', ...admin, asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await HomePageService.listTestimonials() });
}));
router.post('/admin/home-testimonials', ...admin, validateBody(testimonialSchema(true)), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await HomePageService.createTestimonial(req.body, uid(req)) });
}));
router.put('/admin/home-testimonials/:id', ...admin, validateBody(testimonialSchema(false)), asyncHandler(async (req: Request, res: Response) => {
  if (!idOk(req.params.id)) { gone(res); return; }
  res.json({ success: true, data: await HomePageService.updateTestimonial(req.params.id, req.body, uid(req)) });
}));
router.delete('/admin/home-testimonials/:id', ...admin, asyncHandler(async (req: Request, res: Response) => {
  if (!idOk(req.params.id)) { gone(res); return; }
  await HomePageService.deleteTestimonial(req.params.id, uid(req));
  res.json({ success: true, data: { removed: true } });
}));

export default router;
