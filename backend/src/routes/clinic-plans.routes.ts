import { Router, Request, Response } from 'express';
import Joi from 'joi';
import { authMiddleware, roleMiddleware, validateBody } from '../middleware/auth';
import { requireClinicOwner, requireStandaloneOnly } from '../middleware/clinicDesk';
import { asyncHandler } from '../utils/errorHandler';
import database from '../utils/database';
import ClinicPlanService from '../services/ClinicPlanService';
import { practiceRule } from '../services/PracticeRules';
import WhatsAppService from '../services/whatsapp/WhatsAppService';
import { applyWhatsAppChanges, WA_PROVIDERS, whatsAppAdminView } from '../services/whatsapp/WhatsAppConfig';
import { registrationText, WA_LANGUAGES, WA_TEMPLATES } from '../services/whatsapp/templates';
import { normalizePhone } from '../services/sms/phone';

/** Plans of clinics outside a hospital network (VPR-109..112) and the admin's WhatsApp settings (VPR-098, 154). */
const router = Router();
const uid = (req: Request) => (req as any).userId as string;
const admin = [authMiddleware, roleMiddleware(['admin'])];

// VPR-035: the owner-vet lets the whole team READ the vets' and nurse's notes on the queue (default off); writing stays with the vets.
router.get('/hospitals/:hospitalId/staff-notes', authMiddleware, requireStandaloneOnly, requireClinicOwner, asyncHandler(async (req: Request, res: Response) => {
  const r = await database.query(`SELECT staff_read_clinical AS allow FROM vet_hospitals WHERE id = $1`, [req.params.hospitalId]);
  res.json({ success: true, data: { allow: !!r.rows[0]?.allow } });
}));
router.put('/hospitals/:hospitalId/staff-notes', authMiddleware, requireStandaloneOnly, requireClinicOwner, validateBody(Joi.object({ allow: Joi.boolean().required() })), asyncHandler(async (req: Request, res: Response) => {
  await database.query(`UPDATE vet_hospitals SET staff_read_clinical = $2, updated_at = NOW() WHERE id = $1`, [req.params.hospitalId, req.body.allow]);
  await database.query(
    `INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, 'clinic_staff_notes', 'clinic', 'vet_hospital', $2, $3)`,
    [uid(req), req.params.hospitalId, JSON.stringify({ allow: req.body.allow })]);
  res.json({ success: true, data: { allow: req.body.allow } });
}));

router.get('/hospitals/:hospitalId/plan', authMiddleware, requireStandaloneOnly, requireClinicOwner, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicPlanService.view(req.params.hospitalId) });
}));
router.post('/hospitals/:hospitalId/plan/trial', authMiddleware, requireStandaloneOnly, requireClinicOwner, asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await ClinicPlanService.startTrial(req.params.hospitalId, req.body?.planId) });
}));
router.post('/hospitals/:hospitalId/plan/request', authMiddleware, requireStandaloneOnly, requireClinicOwner, asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await ClinicPlanService.ask(req.params.hospitalId, req.body?.planId, req.body?.cycle) });
}));
// VPR-112: the owner pays in the app (the amount is worked out on the server, never taken from here)
router.get('/hospitals/:hospitalId/plan/quote', authMiddleware, requireStandaloneOnly, requireClinicOwner, asyncHandler(async (req: Request, res: Response) => {
  const q = await ClinicPlanService.quote(req.params.hospitalId, req.query.planId, req.query.cycle);
  res.json({ success: true, data: { planId: q.plan.id, cycle: q.cycle, price: q.price, creditUsed: q.creditUsed, taxPercent: q.taxPercent, taxAmount: q.taxAmount, amount: q.amount } });
}));
const checkoutSchema = Joi.object({ planId: Joi.string().uuid().required(), cycle: Joi.string().valid('monthly', 'annually').required() });
router.post('/hospitals/:hospitalId/plan/checkout', authMiddleware, requireStandaloneOnly, requireClinicOwner, validateBody(checkoutSchema), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await ClinicPlanService.checkout(req.params.hospitalId, uid(req), req.body.planId, req.body.cycle) });
}));
const confirmSchema = Joi.object({ gatewayOrderId: Joi.string().max(255).allow('', null), gatewayPaymentId: Joi.string().max(255).allow('', null), gatewaySignature: Joi.string().max(512).allow('', null) });
router.post('/hospitals/:hospitalId/plan/checkout/:checkoutId/confirm', authMiddleware, requireStandaloneOnly, requireClinicOwner, validateBody(confirmSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicPlanService.confirm(req.params.hospitalId, req.params.checkoutId, req.body) });
}));
router.get('/hospitals/:hospitalId/plan/invoices/:invoiceId', authMiddleware, requireStandaloneOnly, requireClinicOwner, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicPlanService.invoice(req.params.hospitalId, req.params.invoiceId) });
}));

// Admin > Settings > Clinics and privacy: the practice options the owner asked to change later (docs/modules/practice-defaults-2026-12-23.md)
router.get('/admin/practice-rules', ...admin, asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await practiceRule.adminView() });
}));
router.put('/admin/practice-rules', ...admin, validateBody(Joi.object({ changes: Joi.object().pattern(Joi.string().max(100), Joi.alternatives(Joi.string().allow('').max(40), Joi.boolean(), Joi.number())).min(1).required() })),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await practiceRule.adminSave(req.body.changes, uid(req)) });
  }));

const setSchema = Joi.object({
  planId: Joi.string().uuid().allow(null), status: Joi.string().valid('free', 'trial', 'active').required(), billingCycle: Joi.string().valid('monthly', 'annually', 'none').default('none'),
  endsAt: Joi.date().allow(null), seatLimit: Joi.number().integer().min(1).max(10000).allow(null), adminNotes: Joi.string().max(2000).allow('', null),
});
const paymentSchema = Joi.object({
  planId: Joi.string().uuid().required(), cycle: Joi.string().valid('monthly', 'annually').required(), amount: Joi.number().min(0).max(9999999).required(),
  mode: Joi.string().valid('upi', 'bank', 'card', 'cash', 'other').required(), reference: Joi.string().max(120).allow('', null), useCredit: Joi.boolean().default(false),
});
router.get('/admin/clinic-subscriptions', ...admin, asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicPlanService.adminList() });
}));
router.put('/admin/clinic-subscriptions/:hospitalId', ...admin, validateBody(setSchema), asyncHandler(async (req: Request, res: Response) => {
  await ClinicPlanService.adminSet(req.params.hospitalId, req.body, uid(req));
  res.json({ success: true });
}));
router.post('/admin/clinic-subscriptions/:hospitalId/payments', ...admin, validateBody(paymentSchema), asyncHandler(async (req: Request, res: Response) => {
  await ClinicPlanService.adminPayment(req.params.hospitalId, req.body, uid(req));
  res.status(201).json({ success: true });
}));

// Admin -> SMS Settings -> WhatsApp. Secrets are accepted here and never sent back.
const changesSchema = Joi.object({
  changes: Joi.object().pattern(Joi.string().pattern(/^whatsapp\./).max(100), Joi.alternatives(Joi.string().allow('').max(2000), Joi.valid(null))).required(),
});
router.get('/admin/whatsapp-settings', ...admin, asyncHandler(async (_req: Request, res: Response) => {
  const log = await database.query(
    `SELECT w.to_masked AS "to", w.template, w.provider, w.status, w.error, w.created_at AS "createdAt", h.name AS clinic FROM whatsapp_log w LEFT JOIN vet_hospitals h ON h.id = w.hospital_id ORDER BY w.created_at DESC LIMIT 50`);
  const month = await database.query(
    `SELECT w.status, COUNT(*)::int AS count FROM whatsapp_log w WHERE date_trunc('month', app_date(w.created_at)::timestamp) = date_trunc('month', app_today()::timestamp) GROUP BY w.status`);
  res.json({ success: true, data: {
    settings: await whatsAppAdminView(), log: log.rows, month: Object.fromEntries(month.rows.map((r: any) => [r.status, r.count])),
    templates: Object.entries(WA_TEMPLATES).map(([key, t]) => ({ key, about: t.about, blanks: t.params, texts: Object.fromEntries(WA_LANGUAGES.map(l => [l, registrationText(key, l)])) })),
  } });
}));
router.put('/admin/whatsapp-settings', ...admin, validateBody(changesSchema), asyncHandler(async (req: Request, res: Response) => {
  const provider = req.body.changes['whatsapp.provider'];
  if (provider !== undefined && !(WA_PROVIDERS as readonly string[]).includes(provider)) {
    return res.status(400).json({ success: false, message: `The provider must be one of: ${WA_PROVIDERS.join(', ')}.` });
  }
  await applyWhatsAppChanges(req.body.changes, uid(req));
  res.json({ success: true });
}));
router.post('/admin/whatsapp-settings/test', ...admin, validateBody(Joi.object({ to: Joi.string().max(30).required(), template: Joi.string().valid(...Object.keys(WA_TEMPLATES)).required() })), asyncHandler(async (req: Request, res: Response) => {
  if (!normalizePhone(req.body.to)) return res.status(400).json({ success: false, message: 'Enter a valid mobile number, for example 98765 43210.' });
  const sample = { name: 'Ganga', vet: 'Sample', date: '01-01-2027', time: '10:00', vaccine: 'Rabies', due: 100, clinic: 'Sample Clinic' };
  res.json({ success: true, data: await WhatsAppService.send(req.body.to, req.body.template, sample, 'en') });
}));

export default router;
