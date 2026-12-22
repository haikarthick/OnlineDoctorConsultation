import { Router, Request, Response, NextFunction } from 'express';
import Joi from 'joi';
import { authMiddleware, roleMiddleware, validateBody } from '../middleware/auth';
import { requireClinicOwner, requireStandaloneOnly } from '../middleware/clinicDesk';
import { asyncHandler } from '../utils/errorHandler';
import PublicPagesService, { isPublicPagesEnabled } from '../services/PublicPagesService';
import CertificateCheckService from '../services/CertificateCheckService';

/**
 * Public vet and clinic pages (VPR-121..129, migration 129). The three /public routes need no account and show only what
 * PublicPagesService allows; switched off as a whole by system setting public_pages.enabled (then they answer "no such page").
 * A vet switches their own page; a clinic's owner-vet switches the clinic page; an admin takes a page down with a reason.
 */
const router = Router();
const uid = (req: Request) => (req as any).userId as string;

async function publicOn(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try { if (await isPublicPagesEnabled()) return next(); } catch { /* answer as if there were no page */ }
  res.status(404).json({ success: false, code: 'PUB_PAGE_NOT_FOUND', message: 'There is no public page at this address. It may have been switched off.' });
}
const slugOk = (s: string) => /^[a-z0-9-]{3,100}$/.test(s);

// The certificate check (GR-14): number + check code, no account. Not behind the public-pages switch: a buyer or a border post
// must be able to check a certificate even where vet pages are off. Never cached: a revocation shows at once.
router.get('/public/certificates/:number/check', asyncHandler(async (req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: await CertificateCheckService.check(req.params.number, String(req.query.code || '')) });
}));

router.get('/public/vets/:slug', publicOn, asyncHandler(async (req: Request, res: Response) => {
  if (!slugOk(req.params.slug)) { res.status(404).json({ success: false, code: 'PUB_PAGE_NOT_FOUND', message: 'There is no public page at this address. It may have been switched off.' }); return; }
  res.set('Cache-Control', 'public, max-age=300');
  res.json({ success: true, data: await PublicPagesService.vetPage(req.params.slug) });
}));

router.get('/public/clinics/:slug', publicOn, asyncHandler(async (req: Request, res: Response) => {
  if (!slugOk(req.params.slug)) { res.status(404).json({ success: false, code: 'PUB_PAGE_NOT_FOUND', message: 'There is no public page at this address. It may have been switched off.' }); return; }
  res.set('Cache-Control', 'public, max-age=300');
  res.json({ success: true, data: await PublicPagesService.clinicPage(req.params.slug) });
}));

router.get('/public/vets', publicOn, asyncHandler(async (req: Request, res: Response) => {
  res.set('Cache-Control', 'public, max-age=300');
  res.json({ success: true, data: await PublicPagesService.directory({ city: String(req.query.city || ''), species: String(req.query.species || '') }) });
}));

// ─── The vet's own page switch and districts (tele-vet).
const mineSchema = Joi.object({ on: Joi.boolean(), districts: Joi.array().items(Joi.string().trim().max(60).allow('')).max(20) });
router.get('/me/public-page', authMiddleware, roleMiddleware(['veterinarian']), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await PublicPagesService.mine(uid(req)) });
}));
router.put('/me/public-page', authMiddleware, roleMiddleware(['veterinarian']), validateBody(mineSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await PublicPagesService.setMine(uid(req), req.body) });
}));

// ─── The clinic page switch, for the clinic's owner-vet (a network branch has the network's page instead).
router.get('/hospitals/:hospitalId/public-page', authMiddleware, requireStandaloneOnly, requireClinicOwner, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await PublicPagesService.clinic(req.params.hospitalId) });
}));
router.put('/hospitals/:hospitalId/public-page', authMiddleware, requireStandaloneOnly, requireClinicOwner, validateBody(Joi.object({ on: Joi.boolean().required() })), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await PublicPagesService.setClinic(req.params.hospitalId, req.body.on) });
}));

// ─── Admin (English-only screen): every page and take down / put back with a reason.
const admin = [authMiddleware, roleMiddleware(['admin'])];
router.get('/admin/public-pages', ...admin, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await PublicPagesService.adminList(String(req.query.q || '')) });
}));
const downSchema = Joi.object({ down: Joi.boolean().required(), reason: Joi.string().trim().min(10).max(500).required() });
router.put('/admin/public-pages/:kind/:id', ...admin, validateBody(downSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await PublicPagesService.adminSetDown(req.params.kind, req.params.id, req.body.down, req.body.reason, uid(req)) });
}));

export default router;
