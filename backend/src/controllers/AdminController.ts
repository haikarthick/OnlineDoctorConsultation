import { Request, Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import AdminService from '../services/AdminService';
import AuditService from '../services/AuditService';
import { ForbiddenError, ValidationError } from '../utils/errors';
import database from '../utils/database';
import AccountClosureService from '../services/AccountClosureService';
import RefreshTokenService from '../services/RefreshTokenService';
import AccountStatusService from '../services/AccountStatusService';
import logger from '../utils/logger';

class AdminController {
  // Middleware-level check: all admin routes require admin role
  private assertAdmin(req: Request): AuthRequest {
    const authReq = req as AuthRequest;
    if (authReq.userRole !== 'admin') {
      throw new ForbiddenError('Admin access required', 'ADMIN_ONLY');
    }
    return authReq;
  }

  async getDashboardStats(req: Request, res: Response) {
    this.assertAdmin(req);
    const stats = await AdminService.getDashboardStats();
    res.json({ success: true, data: stats });
  }

  async listUsers(req: Request, res: Response) {
    this.assertAdmin(req);
    const params = {
      limit: parseInt(req.query.limit as string) || 20,
      offset: parseInt(req.query.offset as string) || 0,
      role: req.query.role as string,
      search: req.query.search as string,
      accountStatus: req.query.accountStatus as string | undefined,
      isActive: req.query.isActive !== undefined ? req.query.isActive === 'true' : undefined,
    };
    const result = await AdminService.listAllUsers(params);
    res.json({ success: true, data: result });
  }

  async listPendingUsers(req: Request, res: Response) {
    this.assertAdmin(req);
    const users = await AdminService.listPendingUsers();
    res.json({ success: true, data: users });
  }

  async approveUser(req: Request, res: Response) {
    const authReq = this.assertAdmin(req);
    const user = await AdminService.approveUser(req.params.id, authReq.userId!, typeof req.body?.registerCouncil === 'string' ? req.body.registerCouncil : undefined);
    await AdminService.createAuditLog({
      userId: authReq.userId!, action: 'APPROVE_USER', resource: 'users',
      resourceId: req.params.id, ipAddress: req.ip,
    });
    // Best-effort approval email
    try {
      const EmailService = (await import('../services/EmailService')).default;
      await EmailService.send({
        to: user.email,
        subject: 'Your waytovet registration has been approved',
        html: `<div style="font-family:system-ui,sans-serif;max-width:560px;margin:0 auto;padding:2rem;">
          <h2 style="color:#1e3a5f;">Welcome to waytovet!</h2>
          <p>Dear ${user.firstName},</p>
          <p>We are pleased to inform you that your registration as a <strong>${user.role.replace('_', ' ')}</strong> has been reviewed and approved by our platform team.</p>
          <p>You may now log in and access the platform.</p>
          <p style="color:#888;font-size:.85rem;">If you have any questions, contact us at support@vetcare.com.</p>
        </div>`,
      });
    } catch { /* non-fatal */ }
    res.json({ success: true, data: user });
  }

  async rejectUser(req: Request, res: Response) {
    const authReq = this.assertAdmin(req);
    const { reason } = req.body;
    if (!reason?.trim()) throw new ValidationError('reason is required', undefined, 'ADM_REASON');
    const user = await AdminService.rejectUser(req.params.id, authReq.userId!, reason);
    await AdminService.createAuditLog({
      userId: authReq.userId!, action: 'REJECT_USER', resource: 'users',
      resourceId: req.params.id, details: { reason }, ipAddress: req.ip,
    });
    try {
      const EmailService = (await import('../services/EmailService')).default;
      await EmailService.send({
        to: user.email,
        subject: 'Update regarding your waytovet registration',
        html: `<div style="font-family:system-ui,sans-serif;max-width:560px;margin:0 auto;padding:2rem;">
          <h2 style="color:#1e3a5f;">Registration Update</h2>
          <p>Dear ${user.firstName},</p>
          <p>Thank you for your interest in joining waytovet. After reviewing your registration, we are unable to approve your account at this time.</p>
          ${reason ? `<p><strong>Reason:</strong> ${reason}</p>` : ''}
          <p>If you believe this decision was made in error or wish to provide additional information, please contact us at support@vetcare.com.</p>
        </div>`,
      });
    } catch { /* non-fatal */ }
    res.json({ success: true, data: user });
  }

  async freezeUser(req: Request, res: Response) {
    const authReq = this.assertAdmin(req);
    const { reason } = req.body;
    if (!reason?.trim()) throw new ValidationError('reason is required', undefined, 'ADM_REASON');
    const user = await AdminService.freezeUser(req.params.id, authReq.userId!, reason);
    await AdminService.createAuditLog({
      userId: authReq.userId!, action: 'FREEZE_USER', resource: 'users',
      resourceId: req.params.id, details: { reason }, ipAddress: req.ip,
    });
    try {
      const EmailService = (await import('../services/EmailService')).default;
      await EmailService.send({
        to: user.email,
        subject: 'Important notice regarding your waytovet account',
        html: `<div style="font-family:system-ui,sans-serif;max-width:560px;margin:0 auto;padding:2rem;">
          <h2 style="color:#1e3a5f;">Account Notice</h2>
          <p>Dear ${user.firstName},</p>
          <p>Your account has been temporarily restricted pending further review by our platform team. This measure has been taken to ensure the safety and integrity of the platform.</p>
          <p>If you believe this is an error or would like clarification, please contact us at <a href="mailto:support@vetcare.com">support@vetcare.com</a> - we will be happy to assist you and aim to resolve this at the earliest.</p>
          <p>Please quote your registered email address when contacting support.</p>
          <p style="color:#888;font-size:.85rem;">We apologise for any inconvenience caused.</p>
        </div>`,
      });
    } catch { /* non-fatal */ }
    res.json({ success: true, data: user });
  }

  async archiveUser(req: Request, res: Response) {
    const authReq = this.assertAdmin(req);
    if (req.params.id === authReq.userId) throw new ValidationError('You cannot close your own administrator account.', undefined, 'ADM_CANNOT_ARCHIVE_ADMIN');
    // Design 2.6 / section 8 cases 9-11: an admin may close an account with things still open, but is shown what they are -
    // the same list the person sees, read before the close, and what the close paused (clinics and farms with their people).
    const open = await AccountClosureService.blockers(req.params.id);
    const user = await AccountStatusService.archive(req.params.id, req.body?.reason, authReq.userId!);
    const clinics = (await database.query(
      `SELECT h.name, (SELECT COUNT(*)::int FROM staff_positions s WHERE s.hospital_id = h.id AND s.paused_by_archive = true) AS "staffCount"
         FROM vet_hospitals h WHERE h.owner_id = $1 AND h.paused_by_archive = true ORDER BY h.name`, [req.params.id])).rows;
    const farms = (await database.query(
      `SELECT e.name, (SELECT COUNT(*)::int FROM enterprise_members m WHERE m.enterprise_id = e.id AND m.paused_by_archive = true) AS "teamCount"
         FROM enterprises e WHERE e.owner_id = $1 AND e.paused_by_archive = true ORDER BY e.name`, [req.params.id])).rows;
    await AdminService.createAuditLog({
      userId: authReq.userId!, action: 'ARCHIVE_USER', resource: 'users',
      resourceId: req.params.id, details: { reason: req.body?.reason }, ipAddress: req.ip,
    });
    res.json({ success: true, data: { ...user, affects: { open, clinics, farms } } });
  }

  async restoreUser(req: Request, res: Response) {
    const authReq = this.assertAdmin(req);
    const user = await AccountStatusService.restore(req.params.id, req.body?.reason, authReq.userId!);
    await AdminService.createAuditLog({
      userId: authReq.userId!, action: 'RESTORE_USER', resource: 'users',
      resourceId: req.params.id, details: { reason: req.body?.reason }, ipAddress: req.ip,
    });
    res.json({ success: true, data: user });
  }

  async userStatusHistory(req: Request, res: Response) {
    this.assertAdmin(req);
    res.json({ success: true, data: await AccountStatusService.history(req.params.id) });
  }

  async unfreezeUser(req: Request, res: Response) {
    const authReq = this.assertAdmin(req);
    const user = await AdminService.unfreezeUser(req.params.id, authReq.userId!);
    await AdminService.createAuditLog({
      userId: authReq.userId!, action: 'UNFREEZE_USER', resource: 'users',
      resourceId: req.params.id, ipAddress: req.ip,
    });
    try {
      const EmailService = (await import('../services/EmailService')).default;
      await EmailService.send({
        to: user.email,
        subject: 'Your waytovet account has been restored',
        html: `<div style="font-family:system-ui,sans-serif;max-width:560px;margin:0 auto;padding:2rem;">
          <h2 style="color:#1e3a5f;">Account Restored</h2>
          <p>Dear ${user.firstName},</p>
          <p>We are pleased to inform you that the temporary restriction on your account has been lifted. You may now log in and access the platform as usual.</p>
          <p>If you have any questions, contact us at support@vetcare.com.</p>
        </div>`,
      });
    } catch { /* non-fatal */ }
    res.json({ success: true, data: user });
  }

  async suspendUser(req: Request, res: Response) {
    const authReq = this.assertAdmin(req);
    const { reason } = req.body;
    const user = await AdminService.suspendUser(req.params.id, authReq.userId!, reason);
    await AdminService.createAuditLog({
      userId: authReq.userId!, action: 'SUSPEND_USER', resource: 'users',
      resourceId: req.params.id, details: { reason }, ipAddress: req.ip,
    });
    res.json({ success: true, data: user });
  }

  async reactivateUser(req: Request, res: Response) {
    const authReq = this.assertAdmin(req);
    const user = await AdminService.reactivateUser(req.params.id, authReq.userId!);
    await AdminService.createAuditLog({
      userId: authReq.userId!, action: 'REACTIVATE_USER', resource: 'users',
      resourceId: req.params.id, ipAddress: req.ip,
    });
    res.json({ success: true, data: user });
  }

  async changeUserRole(req: Request, res: Response) {
    const authReq = this.assertAdmin(req);
    const { role, profile } = req.body;
    if (!role) throw new ValidationError('role field is required', undefined, 'GEN_MISSING');

    const user = await AdminService.changeUserRole(req.params.id, role, profile);

    await AdminService.createAuditLog({
      userId: authReq.userId!,
      action: 'CHANGE_USER_ROLE',
      resource: 'users',
      resourceId: req.params.id,
      details: { newRole: role },
      ipAddress: req.ip
    });

    res.json({ success: true, data: user });
  }

  async listConsultations(req: Request, res: Response) {
    this.assertAdmin(req);
    const params = {
      limit: parseInt(req.query.limit as string) || 20,
      offset: parseInt(req.query.offset as string) || 0,
      status: req.query.status as string
    };
    const result = await AdminService.listAllConsultations(params);
    res.json({ success: true, data: result });
  }

  async listPayments(req: Request, res: Response) {
    this.assertAdmin(req);
    const params = {
      limit: parseInt(req.query.limit as string) || 20,
      offset: parseInt(req.query.offset as string) || 0,
      status: req.query.status as string
    };
    const result = await AdminService.listAllPayments(params);
    res.json({ success: true, data: result });
  }

  async processRefund(req: Request, res: Response) {
    const authReq = this.assertAdmin(req);
    const { amount, reason } = req.body;
    if (!amount || !reason) throw new ValidationError('amount and reason are required', undefined, 'GEN_MISSING');

    const payment = await AdminService.processRefund(req.params.id, amount, reason);

    await AdminService.createAuditLog({
      userId: authReq.userId!,
      action: 'PROCESS_REFUND',
      resource: 'payments',
      resourceId: req.params.id,
      details: { amount, reason },
      ipAddress: req.ip
    });

    res.json({ success: true, data: payment });
  }

  async listReviews(req: Request, res: Response) {
    this.assertAdmin(req);
    const params = {
      limit: parseInt(req.query.limit as string) || 20,
      offset: parseInt(req.query.offset as string) || 0,
      status: req.query.status as string
    };
    const result = await AdminService.listAllReviews(params);
    res.json({ success: true, data: result });
  }

  async moderateReview(req: Request, res: Response) {
    const authReq = this.assertAdmin(req);
    const { action } = req.body;
    if (!action || !['approve', 'hide', 'remove', 'flag', 'unflag'].includes(action)) {
      throw new ValidationError('action must be one of: approve, hide, remove, flag, unflag', undefined, 'GEN_MISSING');
    }

    const review = await AdminService.moderateReview(req.params.id, action);

    await AdminService.createAuditLog({
      userId: authReq.userId!,
      action: 'MODERATE_REVIEW',
      resource: 'reviews',
      resourceId: req.params.id,
      details: { moderationAction: action },
      ipAddress: req.ip
    });

    res.json({ success: true, data: review });
  }

  async getSystemSettings(req: Request, res: Response) {
    this.assertAdmin(req);
    const settings = await AdminService.getSystemSettings();
    res.json({ success: true, data: settings });
  }

  async updateSystemSetting(req: Request, res: Response) {
    const authReq = this.assertAdmin(req);
    const { key, value } = req.body;
    if (!key || value === undefined) throw new ValidationError('key and value are required', undefined, 'GEN_MISSING');

    const setting = await AdminService.updateSystemSetting(key, value, authReq.userId!);
    res.json({ success: true, data: setting });
  }

  async getAuditLogs(req: Request, res: Response) {
    this.assertAdmin(req);
    const params = {
      limit: parseInt(req.query.limit as string) || 50,
      offset: parseInt(req.query.offset as string) || 0,
      userId: req.query.userId as string,
      action: req.query.action as string
    };
    const result = await AdminService.getAuditLogs(params);
    res.json({ success: true, data: result });
  }

  // ─── HIPAA Compliance Endpoints ─────────────────────────────

  async getComplianceDashboard(req: Request, res: Response) {
    this.assertAdmin(req);
    const data = await AuditService.getComplianceDashboard();
    res.json({ success: true, data });
  }

  async getPhiAccessLog(req: Request, res: Response) {
    this.assertAdmin(req);
    const limit = parseInt(req.query.limit as string) || 50;
    const offset = parseInt(req.query.offset as string) || 0;
    const filters = {
      userId: req.query.userId as string,
      entityType: req.query.entityType as string,
      startDate: req.query.startDate as string,
      endDate: req.query.endDate as string,
    };
    const data = await AuditService.getPhiAccessLog(limit, offset, filters);
    res.json({ success: true, data });
  }

  async getUserDataSummary(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    // Users can view their own; admins can view anyone's
    const targetUserId = req.params.userId || authReq.userId;
    if (targetUserId !== authReq.userId && authReq.userRole !== 'admin') {
      throw new ForbiddenError('You can only view your own data summary', 'OWN_SUMMARY_ONLY');
    }
    const data = await AuditService.getUserDataSummary(targetUserId!);
    res.json({ success: true, data });
  }

  async revokeUserSessions(req: Request, res: Response) {
    const authReq = this.assertAdmin(req);
    const reason = String(req.body?.reason || '').trim().slice(0, 500);
    if (reason.length < 3) throw new ValidationError('Say why you are signing this person out, in a few words. It is kept in the audit log.', undefined, 'ADM_REASON');
    await AuditService.revokeUserSessions(req.params.userId);
    // The part that actually ends a visit: every access token issued before now stops working, and no refresh token can make a new one.
    await database.query(`UPDATE users SET sessions_revoked_at = NOW() WHERE id = $1`, [req.params.userId]);
    await RefreshTokenService.revokeAllForUser(req.params.userId);
    await AuditService.log(authReq.userId, 'admin.revoke_sessions', 'user', req.params.userId,
      undefined, { reason }, req.ip, req.get('user-agent'));
    res.json({ success: true, message: 'All sessions revoked' });
  }
}

export default new AdminController();
