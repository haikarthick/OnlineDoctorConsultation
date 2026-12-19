import { Router, Request, Response } from 'express';
import { authMiddleware, roleMiddleware, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../utils/errorHandler';
import database from '../utils/database';
import AccessSessionService from '../services/AccessSessionService';
import { ForbiddenError, ValidationError } from '../utils/errors';

/**
 * Admin "view as" and "act as" (EN-16). Starting and the log are admin only. While a session is open, the tab holds an access token whose
 * `req.userId` is the PERSON (so every H15 gate sees the person) and `req.actor` names the admin; those two routes below need only that.
 */
const router = Router();

router.post('/admin/access/start', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as AuthRequest;
  if (authReq.actor) throw new ForbiddenError('An access session cannot open another one.', 'AU_ACT_AS_DENIED');
  const b = req.body || {};
  const out = await AccessSessionService.start({
    adminId: authReq.userId!, personId: String(b.personId || ''), mode: b.mode, category: String(b.category || 'other'),
    reason: String(b.reason || ''), password: String(b.password || ''), informedByPhone: b.informedByPhone === true,
    ip: req.ip, userAgent: req.headers['user-agent'] as string | undefined,
  });
  res.json({ success: true, data: out });
}));

router.get('/admin/access/sessions', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  const q = req.query;
  res.json({ success: true, data: await AccessSessionService.list({
    personId: q.personId as string | undefined, adminId: q.adminId as string | undefined,
    limit: Number(q.limit) || undefined, offset: Number(q.offset) || undefined }) });
}));

router.post('/admin/access/sessions/:id/end', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  await AccessSessionService.end(req.params.id, 'ended_by_admin');
  res.json({ success: true, data: { ended: true } });
}));

// The tab that holds an access token asks who is acting and ends the session.
router.get('/access/session', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as AuthRequest;
  if (!authReq.actor) throw new ValidationError('No admin access session is open in this window.', undefined, 'ADM_ACCESS_NO_ACTOR');
  const r = await database.query(
    `SELECT s.id, s.mode, s.expires_at AS "expiresAt", s.reason_category AS "reasonCategory", a.first_name AS "adminFirstName",
            p.id AS "personId", p.first_name AS "personFirstName", p.last_name AS "personLastName", p.role AS "personRole"
       FROM admin_access_sessions s JOIN users a ON a.id = s.admin_id JOIN users p ON p.id = s.person_id WHERE s.id = $1`, [authReq.actor.sessionId]);
  res.json({ success: true, data: r.rows[0] });
}));

router.post('/access/end', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as AuthRequest;
  if (!authReq.actor) throw new ValidationError('No admin access session is open in this window.', undefined, 'ADM_ACCESS_NO_ACTOR');
  await AccessSessionService.end(authReq.actor.sessionId, 'ended_by_admin');
  res.json({ success: true, data: { ended: true } });
}));

// A person sees when support opened their account (date, kind, reason category, who by first name).
router.get('/auth/account/access-history', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await AccessSessionService.historyForPerson((req as AuthRequest).userId!) });
}));

export default router;
