import AccountClosureService from '../services/AccountClosureService';
import { vetClientSql } from '../services/vetClientRule';
import { clinicWalkInVisitSql } from '../services/hospitalPatients';
import { Router, Request, Response } from 'express';
import { requireAnimal, requireRecordAccess, requireAnimalRefs, requireNewParentRefs, refuseIfDeceased } from '../middleware/recordAccess';
import AnimalService from '../services/AnimalService';
import AnimalHandoverService from '../services/AnimalHandoverService';
import ClinicDayService from '../services/ClinicDayService';
import { requireConsultationParty, requireSessionParty, requirePrescriptionAuthor, requireOwnSchedule, requireVetSubject, requireLinkedRefs } from '../middleware/partyAccess';
import { authMiddleware, roleMiddleware, validateBody, AuthRequest } from '../middleware/auth';
import { requireAnimalAccess } from '../middleware/hospitalDataIsolation';
import AnimalAccessService from '../services/AnimalAccessService';
import { asyncHandler } from '../utils/errorHandler';
import database from '../utils/database';
import logger from '../utils/logger';
import { emitDataRefresh, emitRoleRefresh } from '../utils/socketIO';
import AuthController from '../controllers/AuthController';
import ConsultationController from '../controllers/ConsultationController';
import MedicalRecordController from '../controllers/MedicalRecordController';
import BookingController from '../controllers/BookingController';
import VideoSessionController from '../controllers/VideoSessionController';
import ScheduleController from '../controllers/ScheduleController';
import PrescriptionController from '../controllers/PrescriptionController';
import CertificateController from '../controllers/CertificateController';
import AnimalController from '../controllers/AnimalController';
import VetProfileController from '../controllers/VetProfileController';
import UserService from '../services/UserService';
import { ensureGroupAccess } from './enterprise-farm.routes';
import {
  registerSchema, loginSchema, refreshTokenSchema, logoutSchema,
  createConsultationSchema, updateConsultationSchema,
  createBookingSchema, rescheduleBookingSchema, cancelBookingSchema,
  createVideoSessionSchema, endVideoSessionSchema, sendVideoMessageSchema,
  createScheduleSchema, updateScheduleSchema,
  createPrescriptionSchema,
  createAnimalSchema, updateAnimalSchema,
  updateVetProfileSchema,
  forgotPasswordSchema, resetPasswordSchema, noteTemplateSchema, registrationEventSchema, changePasswordSchema,
} from '../middleware/validation';
import PasswordChangeService from '../services/auth/PasswordChangeService';
import { endAllSessions } from '../services/auth/endSessions';
import RegistrationFunnelService from '../services/RegistrationFunnelService';
import VetNoteTemplateService from '../services/VetNoteTemplateService';

const router = Router();

// ─── Auth routes ─────────────────────────────────────────────
router.post('/auth/register', validateBody(registerSchema), asyncHandler((req: Request, res: Response) => AuthController.register(req, res)));
// FRM-024: anonymous measuring of the Register page (no personal data; own rate limit in app.ts). Never blocks the person.
router.post('/auth/registration-events', validateBody(registrationEventSchema), asyncHandler(async (req: Request, res: Response) => {
  await RegistrationFunnelService.record(req.body);
  res.status(204).end();
}));
router.post('/auth/login', validateBody(loginSchema), asyncHandler((req: Request, res: Response) => AuthController.login(req, res)));
router.post('/auth/refresh', validateBody(refreshTokenSchema), asyncHandler((req: Request, res: Response) => AuthController.refreshToken(req, res)));
router.post('/auth/logout', validateBody(logoutSchema), asyncHandler((req: Request, res: Response) => AuthController.logout(req, res)));
router.post('/auth/logout-all', authMiddleware, asyncHandler((req: Request, res: Response) => AuthController.logoutAll(req, res)));
router.get('/auth/profile', authMiddleware, asyncHandler((req: Request, res: Response) => AuthController.getProfile(req, res)));
// Change password (CPW-002): the signed-in person's OWN account only - the id is the token's, never one from the request. Every other
// device is signed out; this one gets a fresh sign-in in the reply. An admin acting for someone is refused by the access gate.
router.post('/auth/change-password', authMiddleware, validateBody(changePasswordSchema), asyncHandler(async (req: Request, res: Response) => {
  const { currentPassword, newPassword } = req.body as { currentPassword: string; newPassword: string };
  const data = await PasswordChangeService.change((req as AuthRequest).userId!, currentPassword, newPassword, { ip: req.ip, userAgent: req.get('user-agent') });
  res.json({ success: true, message: 'Your password was changed. You were signed out on every other device.', data });
}));

// ─── Self-service Password Reset (public - no auth required) ─────────────────
//
// Security model:
//   • Raw 32-byte token is sent in the email link (64-char hex, 256-bit entropy)
//   • Only the SHA-256 hash is stored in the DB - a DB leak cannot be used to reset accounts
//   • Tokens expire after 1 hour and are single-use (deleted on successful reset)
//   • Rate-limited: one email per address per 5 minutes (new request silently suppressed)
//   • Email enumeration-safe: always returns HTTP 200 with the same message
//   • Insecure-account guard: frozen/suspended users cannot reset their password
//
router.post('/auth/forgot-password', validateBody(forgotPasswordSchema), asyncHandler(async (req: Request, res: Response) => {
  const crypto = await import('crypto');
  const db = (await import('../utils/database')).default;
  const emailService = (await import('../services/EmailService')).default;
  const { getFrontendUrl } = await import('../config/index');

  const { email } = req.body as { email: string };

  // Always return the same response - prevents email enumeration
  const safeResponse = () => res.json({
    success: true,
    message: 'If an account with that email exists, a password reset link has been sent.',
  });

  // Look up user
  const userResult = await db.query(
    `SELECT id, first_name AS "firstName", email, account_status FROM users WHERE LOWER(email) = LOWER($1)`,
    [email]
  );
  if (userResult.rows.length === 0) return safeResponse();

  const user = userResult.rows[0];

  // Don't allow reset for frozen/suspended accounts
  if (user.account_status === 'frozen' || user.account_status === 'suspended') return safeResponse();

  // Rate-limit: suppress if a valid token was issued in the last 5 minutes
  const recentCheck = await db.query(
    `SELECT id FROM password_reset_tokens WHERE user_id = $1 AND created_at > NOW() - INTERVAL '5 minutes' AND used_at IS NULL`,
    [user.id]
  );
  if (recentCheck.rows.length > 0) return safeResponse();

  // Invalidate any previous unexpired tokens for this user (one active token at a time)
  await db.query(`DELETE FROM password_reset_tokens WHERE user_id = $1`, [user.id]);

  // Generate raw token → hash for storage
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

  await db.query(
    `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
    [user.id, tokenHash, expiresAt]
  );

  const resetUrl = `${getFrontendUrl()}/reset-password?token=${rawToken}`;
  await emailService.sendPasswordReset(user.email, { firstName: user.firstName, resetUrl });

  logger.info('Password reset email dispatched', { userId: user.id });
  return safeResponse();
}));

router.get('/auth/reset-password/validate', asyncHandler(async (req: Request, res: Response) => {
  const crypto = await import('crypto');
  const db = (await import('../utils/database')).default;

  const rawToken = String(req.query.token || '');
  if (!rawToken || rawToken.length !== 64 || !/^[0-9a-f]+$/i.test(rawToken)) {
    return res.json({ success: false, valid: false, reason: 'invalid_token' });
  }

  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const result = await db.query(
    `SELECT id, expires_at, used_at FROM password_reset_tokens WHERE token_hash = $1`,
    [tokenHash]
  );

  if (result.rows.length === 0) return res.json({ success: false, valid: false, reason: 'not_found' });
  const row = result.rows[0];
  if (row.used_at) return res.json({ success: false, valid: false, reason: 'already_used' });
  if (new Date(row.expires_at) < new Date()) return res.json({ success: false, valid: false, reason: 'expired' });

  return res.json({ success: true, valid: true });
}));

router.post('/auth/reset-password', validateBody(resetPasswordSchema), asyncHandler(async (req: Request, res: Response) => {
  const crypto = await import('crypto');
  const bcrypt = await import('bcryptjs');
  const db = (await import('../utils/database')).default;
  const { v4: uuidv4 } = await import('uuid');

  const { token: rawToken, newPassword } = req.body as { token: string; newPassword: string };

  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const result = await db.query(
    `SELECT prt.id, prt.user_id, prt.expires_at, prt.used_at,
            u.email, u.phone, u.first_name AS "firstName", u.account_status
     FROM password_reset_tokens prt
     JOIN users u ON u.id = prt.user_id
     WHERE prt.token_hash = $1`,
    [tokenHash]
  );

  if (result.rows.length === 0) {
    return res.status(400).json({ success: false, message: 'Invalid or expired password reset link.' });
  }

  const row = result.rows[0];

  if (row.used_at) {
    return res.status(400).json({ success: false, message: 'This password reset link has already been used. Please request a new one.' });
  }
  if (new Date(row.expires_at) < new Date()) {
    await db.query(`DELETE FROM password_reset_tokens WHERE id = $1`, [row.id]);
    return res.status(400).json({ success: false, message: 'This password reset link has expired. Please request a new one.' });
  }
  if (row.account_status === 'frozen' || row.account_status === 'suspended') {
    return res.status(403).json({ success: false, message: 'Your account is not eligible for password reset. Please contact support.' });
  }

  const passwordHash = await bcrypt.hash(newPassword, 12);

  // Update password and mark token as used atomically
  await db.query(`UPDATE users SET password_hash = $1, desk_unclaimed = false, updated_at = NOW() WHERE id = $2`, [passwordHash, row.user_id]);
  // Signed out everywhere: refresh tokens too, not only the access-token cut-off (CPW-010).
  await endAllSessions(row.user_id, { dropSockets: true });
  await db.query(`UPDATE password_reset_tokens SET used_at = NOW() WHERE id = $1`, [row.id]);

  // Audit log
  const auditId = uuidv4();
  await db.query(
    `INSERT INTO audit_logs (id, user_id, action, entity_type, entity_id, details, created_at)
     VALUES ($1, $2, 'user.password_reset_self_service', 'user', $3, $4, NOW())`,
    [auditId, row.user_id, row.user_id, JSON.stringify({ email: row.email, method: 'forgot_password_flow' })]
  );

  // The person is told, like after every other password change (CPW-013); it never blocks the reset.
  await PasswordChangeService.tellPasswordChanged({ id: row.user_id, email: row.email, phone: row.phone ?? null }, 'self');
  logger.info('Password reset completed (self-service)', { userId: row.user_id });
  return res.json({ success: true, message: 'Your password has been reset successfully. You can now log in.' });
}));

// Close my account (VPR-221): the person's own account only (the id is never taken from the request). Closing archives; nothing is deleted.
router.get('/auth/account/close-check', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: { blockers: await AccountClosureService.blockers((req as AuthRequest).userId!) } });
}));
router.post('/auth/account/close', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  await AccountClosureService.closeOwn((req as AuthRequest).userId!, String(req.body?.password || ''), req.body?.reason);
  res.json({ success: true, data: { closed: true } });
}));
router.get('/auth/account/export', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  // Streamed section by section (design 4): the first section is read before anything is sent, so a failure there
  // still reaches the person as a normal plain-words error; a later failure ends the file and is logged.
  const sections = AccountClosureService.exportSections((req as AuthRequest).userId!);
  let next = await sections.next();
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.write('{"success":true,"data":{');
  let first = true;
  try {
    while (!next.done) {
      const [key, value] = next.value;
      res.write(`${first ? '' : ','}${JSON.stringify(key)}:${JSON.stringify(value ?? null)}`);
      first = false;
      next = await sections.next();
    }
    res.end('}}');
  } catch (err: any) {
    logger.error('Account export stopped part way', { userId: (req as AuthRequest).userId, error: err?.message });
    res.destroy(err);
  }
}));

router.put('/auth/profile', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as AuthRequest;
  const allowed: Record<string, string> = { firstName: 'first_name', lastName: 'last_name', phone: 'phone', village: 'village', language: 'language', avatar: 'avatar_url' };
  const updates: Record<string, unknown> = {};
  for (const [key, _col] of Object.entries(allowed)) {
    if (req.body[key] !== undefined) updates[key] = req.body[key];
  }
  if (updates.language !== undefined && !['en', 'hi', 'kn', 'ml', 'ta', 'te'].includes(String(updates.language))) delete updates.language;
  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ success: false, message: 'No valid fields to update' });
  }
  if (typeof updates.village === 'string') updates.village = updates.village.trim().slice(0, 120) || null;
  const user = await UserService.updateUser(authReq.userId!, updates);
  res.json({ success: true, data: user });
}));

// ─── Consultation routes ─────────────────────────────────────
router.post('/consultations', authMiddleware, validateBody(createConsultationSchema), asyncHandler(async (req: Request, res: Response) => {
  res.on('finish', () => { if (res.statusCode < 300) { const r = req as AuthRequest; if (r.userId) emitDataRefresh(r.userId, 'consultations'); emitRoleRefresh('admin', 'consultations') } })

  // Payment for a booking-linked consultation is checked inside createConsultation, after the appointment checks.
  await ConsultationController.createConsultation(req, res)
}));
router.get('/consultations', authMiddleware, asyncHandler((req: Request, res: Response) => ConsultationController.listConsultations(req, res)));
router.get('/consultations/animal/:animalId', authMiddleware, requireAnimalAccess('params:animalId', 'consultations'), requireAnimal('params:animalId'), asyncHandler((req: Request, res: Response) => MedicalRecordController.getConsultationsByAnimal(req, res)));
router.get('/consultations/:id', authMiddleware, asyncHandler((req: Request, res: Response) => ConsultationController.getConsultation(req, res)));
// VPR-130: a vet's own consultation note templates (only their own, ever)
router.get('/vet/note-templates', authMiddleware, roleMiddleware(['veterinarian']), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await VetNoteTemplateService.list((req as any).userId) });
}));
router.post('/vet/note-templates', authMiddleware, roleMiddleware(['veterinarian']), validateBody(noteTemplateSchema), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await VetNoteTemplateService.save((req as any).userId, req.body) });
}));
router.delete('/vet/note-templates/:id', authMiddleware, roleMiddleware(['veterinarian']), asyncHandler(async (req: Request, res: Response) => {
  await VetNoteTemplateService.remove((req as any).userId, req.params.id);
  res.json({ success: true });
}));

router.put('/consultations/:id', authMiddleware, requireAnimal('body:animalId'), validateBody(updateConsultationSchema), asyncHandler(async (req: Request, res: Response) => {
  res.on('finish', () => { if (res.statusCode < 300) { const r = req as AuthRequest; if (r.userId) emitDataRefresh(r.userId, 'consultations'); emitRoleRefresh('admin', 'consultations') } })
  await ConsultationController.updateConsultation(req, res)
}));

// ─── Booking routes ──────────────────────────────────────────
router.post('/bookings', authMiddleware, requireAnimal('body:animalId'), refuseIfDeceased(), validateBody(createBookingSchema), asyncHandler(async (req: Request, res: Response) => {
  res.on('finish', () => { if (res.statusCode < 300) { const r = req as AuthRequest; if (r.userId) emitDataRefresh(r.userId, 'bookings'); emitRoleRefresh('admin', 'bookings') } })
  await BookingController.createBooking(req, res)
}));
router.get('/bookings', authMiddleware, asyncHandler((req: Request, res: Response) => BookingController.listBookings(req, res)));
router.put('/bookings/:id/confirm', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.on('finish', () => { if (res.statusCode < 300) { const r = req as AuthRequest; if (r.userId) emitDataRefresh(r.userId, 'bookings'); emitRoleRefresh('admin', 'bookings') } })
  await BookingController.confirmBooking(req, res)
}));
// "I am coming" (VPR-095): the person who booked answers the reminder with one tap; the desk and the doctor see it
router.put('/bookings/:id/coming', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicDayService.iAmComing(req.params.id, (req as AuthRequest).userId!) });
}));
router.put('/bookings/:id/cancel', authMiddleware, validateBody(cancelBookingSchema), asyncHandler(async (req: Request, res: Response) => {
  res.on('finish', () => { if (res.statusCode < 300) { const r = req as AuthRequest; if (r.userId) emitDataRefresh(r.userId, 'bookings'); emitRoleRefresh('admin', 'bookings') } })
  await BookingController.cancelBooking(req, res)
}));
router.put('/bookings/:id/reschedule', authMiddleware, validateBody(rescheduleBookingSchema), asyncHandler(async (req: Request, res: Response) => {
  res.on('finish', () => { if (res.statusCode < 300) { const r = req as AuthRequest; if (r.userId) emitDataRefresh(r.userId, 'bookings'); emitRoleRefresh('admin', 'bookings') } })
  await BookingController.rescheduleBooking(req, res)
}));
router.get('/bookings/:id/action-logs', authMiddleware, asyncHandler((req: Request, res: Response) => BookingController.getBookingActionLogs(req, res)));
router.get('/action-logs/my', authMiddleware, asyncHandler((req: Request, res: Response) => BookingController.getMyActionLogs(req, res)));
router.put('/bookings/:id/no-show', authMiddleware, roleMiddleware(['veterinarian', 'admin']), asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as AuthRequest;
  const booking = await database.query(
    `SELECT id, pet_owner_id as "petOwnerId", veterinarian_id as "veterinarianId", status FROM bookings WHERE id = $1`,
    [req.params.id]
  );
  if (booking.rows.length === 0) return res.status(404).json({ success: false, error: 'Booking not found' });
  const b = booking.rows[0];
  if (authReq.userRole === 'veterinarian' && b.veterinarianId !== authReq.userId) {
    return res.status(403).json({ success: false, message: 'Not your booking', error: { message: 'Not your booking', code: 'BOOKING_NOT_YOURS' } });
  }
  if (!['confirmed', 'pending'].includes(b.status)) {
    return res.status(400).json({ success: false, error: 'Only confirmed or pending bookings can be marked as no-show' });
  }
  await database.query(
    `UPDATE bookings SET status = 'missed', missed_by = 'patient', updated_at = NOW() WHERE id = $1`,
    [req.params.id]
  );
  // §4.3: compensate the doctor for the patient no-show (paid bookings only)
  try {
    const PaymentOrchestrator = (await import('../services/payment/PaymentOrchestrator')).default;
    await PaymentOrchestrator.settleMissedBooking(req.params.id, 'patient');
  } catch { /* non-fatal */ }
  try {
    const NSvc = (await import('../services/NotificationService')).default;
    await NSvc.createNotification(b.petOwnerId, 'booking', 'No-Show Recorded',
      'You were marked as no-show for your appointment. This may affect future bookings.',
      'all', { bookingId: req.params.id });
  } catch { /* non-fatal */ }
  res.json({ success: true, message: 'Booking marked as no-show' });
}));

// ─── Video Session routes ────────────────────────────────────

/** §4.2 rule 4: booking-linked consultations need a completed payment before video (flag-gated). */
async function assertConsultationPaymentOk(consultationId: string | null | undefined, res: Response): Promise<boolean> {
  if (!consultationId) return true;
  try {
    const PaymentModuleConfig = (await import('../services/payment/PaymentModuleConfig')).default;
    if (!(await PaymentModuleConfig.isEnabled())) return true;
    const cRes = await database.query(`SELECT booking_id FROM consultations WHERE id = $1`, [consultationId]);
    const bookingId = cRes.rows[0]?.booking_id;
    if (!bookingId) return true; // direct consultations stay allowed (§4.2)
    const PaymentOrchestrator = (await import('../services/payment/PaymentOrchestrator')).default;
    if (await PaymentOrchestrator.isBookingPaid(bookingId)) return true;
    res.status(402).json({ success: false, error: 'Payment for this booking has not been completed. The video session cannot start until payment is done.' });
    return false;
  } catch (err) {
    logger.warn('Video session payment check failed (non-blocking)', { consultationId, error: err });
    return true;
  }
}

router.post('/video-sessions', authMiddleware, requireConsultationParty('body:consultationId'), validateBody(createVideoSessionSchema), asyncHandler(async (req: Request, res: Response) => {
  if (!(await assertConsultationPaymentOk(req.body.consultationId, res))) return;
  await VideoSessionController.createSession(req, res);
}));
router.get('/video-sessions/:id', authMiddleware, requireSessionParty(), asyncHandler((req: Request, res: Response) => VideoSessionController.getSession(req, res)));
router.get('/video-sessions/consultation/:consultationId', authMiddleware, requireConsultationParty('params:consultationId'), asyncHandler((req: Request, res: Response) => VideoSessionController.getSessionByConsultation(req, res)));
router.put('/video-sessions/:id/start', authMiddleware, requireSessionParty(), asyncHandler((req: Request, res: Response) => VideoSessionController.startSession(req, res)));
router.put('/video-sessions/:id/end', authMiddleware, requireSessionParty(), validateBody(endVideoSessionSchema), asyncHandler((req: Request, res: Response) => VideoSessionController.endSession(req, res)));
router.post('/video-sessions/:id/messages', authMiddleware, requireSessionParty(), validateBody(sendVideoMessageSchema), asyncHandler((req: Request, res: Response) => VideoSessionController.sendMessage(req, res)));
router.get('/video-sessions/:id/messages', authMiddleware, requireSessionParty(), asyncHandler((req: Request, res: Response) => VideoSessionController.getMessages(req, res)));
router.post('/video-sessions/:id/signal', authMiddleware, requireSessionParty(), asyncHandler((req: Request, res: Response) => VideoSessionController.sendSignal(req, res)));
router.get('/video-sessions/:id/signals', authMiddleware, requireSessionParty(), asyncHandler((req: Request, res: Response) => VideoSessionController.getSignals(req, res)));

// ─── Schedule & Availability routes ─────────────────────────
router.post('/schedules', authMiddleware, requireOwnSchedule(), validateBody(createScheduleSchema), asyncHandler((req: Request, res: Response) => ScheduleController.createSchedule(req, res)));
router.get('/schedules/me', authMiddleware, asyncHandler((req: Request, res: Response) => ScheduleController.getSchedules(req, res)));
router.put('/schedules/:id', authMiddleware, validateBody(updateScheduleSchema), asyncHandler((req: Request, res: Response) => ScheduleController.updateSchedule(req, res)));
router.delete('/schedules/:id', authMiddleware, asyncHandler((req: Request, res: Response) => ScheduleController.deleteSchedule(req, res)));
router.get('/availability/search', authMiddleware, asyncHandler((req: Request, res: Response) => ScheduleController.searchByAvailability(req, res)));
router.get('/availability/:vetId/:date', authMiddleware, asyncHandler((req: Request, res: Response) => ScheduleController.getAvailability(req, res)));
router.get('/availability/:vetId/monthly/summary', authMiddleware, asyncHandler((req: Request, res: Response) => ScheduleController.getMonthlyAvailability(req, res)));

// ─── Date Overrides & Time Blocks ───────────────────────────
router.post('/schedules/date-overrides', authMiddleware, requireOwnSchedule(), asyncHandler((req: Request, res: Response) => ScheduleController.createDateOverride(req, res)));
router.post('/schedules/date-overrides/bulk', authMiddleware, requireOwnSchedule(), asyncHandler((req: Request, res: Response) => ScheduleController.bulkCreateDateOverrides(req, res)));
router.get('/schedules/date-overrides/me', authMiddleware, asyncHandler((req: Request, res: Response) => ScheduleController.listDateOverrides(req, res)));
router.get('/schedules/date-overrides/vet/:vetId', authMiddleware, requireOwnSchedule(), asyncHandler((req: Request, res: Response) => ScheduleController.listDateOverrides(req, res)));
router.delete('/schedules/date-overrides/:id', authMiddleware, asyncHandler((req: Request, res: Response) => ScheduleController.deleteDateOverride(req, res)));
router.post('/schedules/blocked-slots', authMiddleware, requireOwnSchedule(), asyncHandler((req: Request, res: Response) => ScheduleController.createBlockedSlot(req, res)));
router.get('/schedules/blocked-slots/me', authMiddleware, asyncHandler((req: Request, res: Response) => ScheduleController.listBlockedSlots(req, res)));
router.get('/schedules/blocked-slots/vet/:vetId', authMiddleware, requireOwnSchedule(), asyncHandler((req: Request, res: Response) => ScheduleController.listBlockedSlots(req, res)));
router.delete('/schedules/blocked-slots/:id', authMiddleware, asyncHandler((req: Request, res: Response) => ScheduleController.deleteBlockedSlot(req, res)));

// ─── Prescription routes ─────────────────────────────────────
router.post('/prescriptions', authMiddleware, requireVetSubject(), refuseIfDeceased(), requireLinkedRefs({ ownConsultationDecidedByService: true }), validateBody(createPrescriptionSchema), asyncHandler(async (req: Request, res: Response) => {
  res.on('finish', () => { if (res.statusCode < 300) { const r = req as AuthRequest; if (r.userId) emitDataRefresh(r.userId, 'prescriptions'); emitRoleRefresh('admin', 'prescriptions') } })
  await PrescriptionController.createPrescription(req, res)
}));
router.get('/prescriptions/patients', authMiddleware, roleMiddleware(['admin', 'veterinarian']), asyncHandler(async (req: Request, res: Response) => {
  // The patient picker of a prescription written outside an appointment. A vet sees only their own clients (H15: it used to
  // hand every vet the name and email of every pet owner and farmer); an admin sees all.
  const limit = Math.min(parseInt(req.query.limit as string) || 200, 500);
  const search = req.query.search as string || '';
  const params: any[] = [];
  const conditions: string[] = ["role IN ('pet_owner', 'farmer')", 'is_active = true'];
  if (search) { params.push(`%${search}%`); conditions.push(`(first_name ILIKE $${params.length} OR last_name ILIKE $${params.length} OR email ILIKE $${params.length})`); }
  const me = req as AuthRequest;
  // A clinic's walk-in families are listed too, without their email address: a visit is not an appointment they made.
  let email = 'email';
  if (me.userRole !== 'admin') {
    params.push(me.userId);
    const client = vetClientSql(`$${params.length}`, 'users.id');
    const visiting = `EXISTS (SELECT 1 FROM animals va WHERE va.owner_id = users.id AND va.is_active = true AND ${clinicWalkInVisitSql(`$${params.length}`, 'va.id')})`;
    conditions.push(`(${client} OR ${visiting})`);
    email = `CASE WHEN ${client} THEN email END AS email`;
    if (search) conditions[2] = `(first_name ILIKE $1 OR last_name ILIKE $1 OR (email ILIKE $1 AND ${client}))`;
  }
  const { rows } = await database.query(
    `SELECT id, first_name as "firstName", last_name as "lastName", ${email}, role FROM users WHERE ${conditions.join(' AND ')} ORDER BY first_name, last_name LIMIT $${params.length + 1}`,
    [...params, limit]
  );
  res.json({ success: true, data: { users: rows } });
}));
router.get('/prescriptions/me', authMiddleware, asyncHandler((req: Request, res: Response) => PrescriptionController.listMyPrescriptions(req, res)));
router.get('/prescriptions/animal/:animalId', authMiddleware, requireAnimalAccess('params:animalId', 'prescriptions'), requireAnimal('params:animalId'), asyncHandler((req: Request, res: Response) => PrescriptionController.listByAnimal(req, res)));
// Group-subject (batch herd/flock) prescriptions. Gated by ensureGroupAccess() so a :groupId
// here can't be a cross-tenant read - the caller must own/member the enterprise that owns the group.
router.get('/prescriptions/group/:groupId', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const groupId = await ensureGroupAccess(req, res); if (!groupId) return;
  await PrescriptionController.listByGroup(req, res);
}));
router.get('/prescriptions/:id', authMiddleware, asyncHandler((req: Request, res: Response) => PrescriptionController.getPrescription(req, res)));
router.get('/prescriptions/consultation/:consultationId', authMiddleware, requireConsultationParty('params:consultationId'), asyncHandler((req: Request, res: Response) => PrescriptionController.listByConsultation(req, res)));
router.put('/prescriptions/:id/deactivate', authMiddleware, requirePrescriptionAuthor(), asyncHandler((req: Request, res: Response) => PrescriptionController.deactivatePrescription(req, res)));

// ─── Veterinary Certificate routes ───────────────────────────
router.post('/certificates', authMiddleware, requireVetSubject(), requireLinkedRefs(), asyncHandler((req: Request, res: Response) => CertificateController.createCertificate(req, res)));
router.get('/certificates/me', authMiddleware, asyncHandler((req: Request, res: Response) => CertificateController.getMyCertificates(req, res)));
router.get('/certificates/animal/:animalId', authMiddleware, requireAnimal('params:animalId'), asyncHandler((req: Request, res: Response) => CertificateController.getCertificatesByAnimal(req, res)));
router.get('/certificates/:id', authMiddleware, asyncHandler((req: Request, res: Response) => CertificateController.getCertificate(req, res)));
router.put('/certificates/:id/issue', authMiddleware, asyncHandler((req: Request, res: Response) => CertificateController.issueCertificate(req, res)));
router.put('/certificates/:id/revoke', authMiddleware, asyncHandler((req: Request, res: Response) => CertificateController.revokeCertificate(req, res)));
router.put('/certificates/:id', authMiddleware, requireVetSubject('vet_certificates'), requireLinkedRefs(), asyncHandler((req: Request, res: Response) => CertificateController.updateCertificate(req, res)));
router.delete('/certificates/:id', authMiddleware, asyncHandler((req: Request, res: Response) => CertificateController.deleteCertificate(req, res)));

// ─── Animal / Pet routes ─────────────────────────────────────
router.post('/animals', authMiddleware, requireAnimalRefs('sireId', 'damId'), validateBody(createAnimalSchema), asyncHandler(async (req: Request, res: Response) => {
  res.on('finish', () => { if (res.statusCode < 300) { const r = req as AuthRequest; if (r.userId) emitDataRefresh(r.userId, 'animals') } })
  await AnimalController.createAnimal(req, res)
}));
router.get('/animals/search/by-uid', authMiddleware, asyncHandler((req: Request, res: Response) => AnimalController.searchByUniqueId(req, res)));
router.get('/animals', authMiddleware, asyncHandler((req: Request, res: Response) => AnimalController.listAnimals(req, res)));
// Access-check endpoint - frontend can call this before showing a "Request Access" button
router.get('/animals/:id/access-check', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as AuthRequest;
  // The platform rule (AnimalAccessService) decides, the same one every animal route uses. The answer is only yes/no for reading and for
  // changing: it never says WHY (a private hospital network, a missing animal) so it cannot be used to find out what exists.
  const user = { userId: authReq.userId!, role: authReq.userRole, roles: authReq.userRoles };
  const [read, write] = await Promise.all([
    AnimalAccessService.check(user, req.params.id, 'read'),
    AnimalAccessService.check(user, req.params.id, 'write'),
  ]);
  res.json({ success: true, data: { allowed: read.allowed, canChange: write.allowed } });
}));
router.get('/animals/:id', authMiddleware, requireAnimalAccess('params:id', 'animal_profile'), requireAnimal('params:id'), asyncHandler((req: Request, res: Response) => AnimalController.getAnimal(req, res)));
router.put('/animals/:id', authMiddleware, requireNewParentRefs('sireId', 'damId'), validateBody(updateAnimalSchema), asyncHandler(async (req: Request, res: Response) => {
  res.on('finish', () => { if (res.statusCode < 300) { const r = req as AuthRequest; if (r.userId) emitDataRefresh(r.userId, 'animals') } })
  await AnimalController.updateAnimal(req, res)
}));
// "It has died" / "that was a mistake" - the owner's own word, on the animal's page (VPR-057)
router.put('/animals/:id/life-status', authMiddleware, requireAnimal('params:id'), asyncHandler(async (req: Request, res: Response) => {
  const r = req as AuthRequest;
  res.json({ success: true, data: await AnimalService.setDied(req.params.id, r.userId!, r.userRole === 'admin', req.body?.died === true, req.body?.date) });
}));
// Handing an animal to a new owner with a one-time code (VPR-056). The owner's routes name the animal gate; the new owner's
// routes take no animal id at all - the code is the proof, and every wrong, used or expired code gets the same answer.
router.get('/animals/:animalId/handover', authMiddleware, requireAnimal('params:animalId'), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await AnimalHandoverService.status(req.params.animalId, (req as AuthRequest).userId!) });
}));
router.post('/animals/:animalId/handover', authMiddleware, requireAnimal('params:animalId'), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await AnimalHandoverService.start(req.params.animalId, (req as AuthRequest).userId!) });
}));
router.delete('/animals/:animalId/handover', authMiddleware, requireAnimal('params:animalId'), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await AnimalHandoverService.cancel(req.params.animalId, (req as AuthRequest).userId!) });
}));
const handoverRoles = (r: AuthRequest): string[] => [r.userRole, ...((r as any).userRoles || [])].filter(Boolean) as string[];
router.post('/animal-handovers/preview', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const r = req as AuthRequest;
  res.json({ success: true, data: await AnimalHandoverService.preview(req.body?.code, r.userId!, handoverRoles(r)) });
}));
router.post('/animal-handovers/accept', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const r = req as AuthRequest;
  const data = await AnimalHandoverService.accept(req.body?.code, r.userId!, handoverRoles(r));
  emitDataRefresh(r.userId!, 'animals');
  res.json({ success: true, data });
}));
router.delete('/animals/:id', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.on('finish', () => { if (res.statusCode < 300) { const r = req as AuthRequest; if (r.userId) emitDataRefresh(r.userId, 'animals') } })
  await AnimalController.deleteAnimal(req, res)
}));

// ─── Vet Profile routes ─────────────────────────────────────
router.get('/vet-profiles/me', authMiddleware, asyncHandler((req: Request, res: Response) => VetProfileController.getMyProfile(req, res)));
router.get('/vet-profiles', authMiddleware, asyncHandler((req: Request, res: Response) => VetProfileController.listVets(req, res)));
router.get('/vet-profiles/:userId', authMiddleware, asyncHandler((req: Request, res: Response) => VetProfileController.getProfile(req, res)));
router.put('/vet-profiles', authMiddleware, validateBody(updateVetProfileSchema), asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as AuthRequest;
  // §17.2: saving payout details re-acknowledges the Doctor Agreement (context payout_setup)
  const touchesPayout = ['payoutAccountNumber', 'payoutIfsc', 'payoutUpi', 'payoutAccountName']
    .some((k) => req.body[k] !== undefined && req.body[k] !== null && String(req.body[k]).trim() !== '');
  await VetProfileController.updateProfile(req, res);
  if (touchesPayout && res.statusCode < 300 && authReq.userId) {
    try {
      const LegalService = (await import('../services/LegalService')).default;
      const userRes = await database.query(`SELECT email FROM users WHERE id = $1`, [authReq.userId]);
      await LegalService.recordAcceptances({
        userId: authReq.userId,
        userEmail: userRes.rows[0]?.email || '',
        docTypes: ['doctor_agreement'],
        context: 'payout_setup',
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });
    } catch (err) {
      logger.warn('payout_setup consent recording failed (non-blocking)', { userId: authReq.userId, error: err });
    }
  }
}));

// ─── Vet Earnings ─────────────────────────────────────────────
router.get('/vet/earnings', authMiddleware, roleMiddleware(['veterinarian', 'admin']), asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as AuthRequest;
  const vetId = authReq.userRole === 'admin' ? ((req.query.vetId as string) || authReq.userId!) : authReq.userId!;
  const daysInput = parseInt(req.query.days as string) || 30;
  const days = Math.min(Math.max(daysInput, 1), 365);
  
  const summary = await database.query(
    `SELECT 
       COUNT(CASE WHEN b.status = 'completed' THEN 1 END)::int as "totalConsultations",
       COALESCE(SUM(CASE WHEN p.status = 'completed' THEN p.amount ELSE 0 END), 0) as "totalEarned",
       COUNT(CASE WHEN b.status = 'cancelled' AND b.cancelled_by = $1::uuid THEN 1 END)::int as "cancelledByMe",
       COUNT(CASE WHEN b.status = 'missed' AND b.missed_by = 'doctor' THEN 1 END)::int as "missed"
     FROM bookings b
     LEFT JOIN payments p ON p.booking_id = b.id
     WHERE b.veterinarian_id = $1
       AND b.created_at >= NOW() - make_interval(days => $2)`,
    [vetId, days]
  );
  
  const daily = await database.query(
    `SELECT DATE_TRUNC('day', p.created_at)::DATE as date,
            SUM(p.amount)::numeric as earned,
            COUNT(*)::int as consultations
     FROM payments p
     JOIN bookings b ON b.id = p.booking_id
     WHERE b.veterinarian_id = $1 AND p.status = 'completed'
       AND p.created_at >= NOW() - make_interval(days => $2)
     GROUP BY DATE_TRUNC('day', p.created_at)
     ORDER BY date ASC`,
    [vetId, days]
  );
  
  const recent = await database.query(
    `SELECT b.id, b.scheduled_date as "date", b.time_slot_start as "time",
            CONCAT(u.first_name, ' ', u.last_name) as "patientOwnerName",
            a.name as "animalName", p.amount, p.status as "paymentStatus", b.status as "bookingStatus"
     FROM bookings b
     LEFT JOIN users u ON u.id = b.pet_owner_id
     LEFT JOIN animals a ON a.id = b.animal_id
     LEFT JOIN payments p ON p.booking_id = b.id
     WHERE b.veterinarian_id = $1
     ORDER BY b.scheduled_date DESC LIMIT 20`,
    [vetId]
  );
  
  res.json({ success: true, data: { summary: summary.rows[0], daily: daily.rows, recent: recent.rows } });
}));


export default router;
