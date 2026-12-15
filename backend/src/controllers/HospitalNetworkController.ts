import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import HospitalNetworkService from '../services/HospitalNetworkService';
import NotificationService from '../services/NotificationService';
import { ValidationError, ForbiddenError, NotFoundError } from '../utils/errors';
import { resolveNetworkAccess } from '../middleware/networkAccess';
import database from '../utils/database';
import logger from '../utils/logger';

class HospitalNetworkController {

  // ─── Network CRUD ─────────────────────────────────────────────
  async createNetwork(req: AuthRequest, res: Response): Promise<void> {
    const { name } = req.body;
    if (!name) throw new ValidationError('Network name is required', undefined, 'GEN_MISSING');
    const network = await HospitalNetworkService.createNetwork(req.body, req.userId!);
    res.status(201).json({ success: true, data: network });
  }

  async listNetworks(req: AuthRequest, res: Response): Promise<void> {
    const filters: { isApproved?: boolean; isActive?: boolean; userId?: string; userRole?: string } = {
      userId: req.userId,
      userRole: req.userRole,
    };
    if (req.query.isApproved !== undefined) filters.isApproved = req.query.isApproved === 'true';
    if (req.query.isActive !== undefined) filters.isActive = req.query.isActive === 'true';
    const networks = await HospitalNetworkService.listNetworks(filters);
    res.json({ success: true, data: networks });
  }

  async getNetwork(req: AuthRequest, res: Response): Promise<void> {
    await this.ensureNetworkAccess(req.params.id, req.userId!, req.userRole!);
    const network = await HospitalNetworkService.getNetworkById(req.params.id);
    res.json({ success: true, data: network });
  }

  async updateNetwork(req: AuthRequest, res: Response): Promise<void> {
    await this.ensureNetworkAccess(req.params.id, req.userId!, req.userRole!, 'editNetworkSettings');
    const updated = await HospitalNetworkService.updateNetwork(req.params.id, req.body, req.userId!, req.userRole!);
    await HospitalNetworkService.logAudit({
      networkId: req.params.id,
      actorId: req.userId!,
      action: 'network_updated',
      targetType: 'network',
      targetId: req.params.id,
      newValue: req.body,
      ipAddress: req.ip,
    });
    res.json({ success: true, data: updated });
  }

  async approveNetwork(req: AuthRequest, res: Response): Promise<void> {
    if (req.userRole !== 'admin') throw new ForbiddenError('Only admins can approve hospital networks', 'NET_APPROVE_ADMIN');
    await HospitalNetworkService.approveNetwork(req.params.id, req.userId!);
    // Notify network creator
    try {
      const network = await HospitalNetworkService.getNetworkById(req.params.id);
      if (network?.createdBy) {
        await NotificationService.createNotification(
          network.createdBy, 'network_approved',
          '🎉 Hospital Network Approved',
          `Your hospital network "${network.name}" has been approved and is now active.`,
          'all', { networkId: req.params.id, networkName: network.name }
        );
      }
    } catch (notifErr: any) { logger.warn('Notify network approval failed', { error: notifErr.message }); }
    res.json({ success: true, message: 'Hospital network approved' });
  }

  // Fix 7: Deactivate a network
  async deactivateNetwork(req: AuthRequest, res: Response): Promise<void> {
    const result = await HospitalNetworkService.deactivateNetwork(req.params.id, req.userId!, req.userRole!);
    res.json({ success: true, data: result });
  }

  // ─── Members ──────────────────────────────────────────────────
  async listNetworkMembers(req: AuthRequest, res: Response): Promise<void> {
    // I-9: honor the configurable viewNetworkMembers action (hospital_staff is excluded by default)
    await this.ensureNetworkAccess(req.params.id, req.userId!, req.userRole!, 'viewNetworkMembers');
    const members = await HospitalNetworkService.listNetworkMembers(req.params.id);
    res.json({ success: true, data: members });
  }

  async addNetworkMember(req: AuthRequest, res: Response): Promise<void> {
    await this.ensureNetworkAccess(req.params.id, req.userId!, req.userRole!, 'addRemoveMembers');
    const { userId, networkRole, hospitalId, notes, validUntil } = req.body;
    if (!userId || !networkRole) throw new ValidationError('userId and networkRole are required', undefined, 'GEN_MISSING');
    await HospitalNetworkService.addNetworkMember(req.params.id, userId, networkRole, hospitalId, req.userId!, validUntil);
    // Notify added member
    try {
      await NotificationService.createNotification(
        userId, 'network_member_added',
        '🏥 Added to Hospital Network',
        `You have been added to a hospital network as ${networkRole}. Check your Network Memberships page for details.`,
        'all', { networkId: req.params.id, networkRole }
      );
    } catch (notifErr: any) { logger.warn('Notify member added failed', { error: notifErr.message }); }
    await HospitalNetworkService.logAudit({
      networkId: req.params.id,
      actorId: req.userId!,
      action: 'member_added',
      targetType: 'user',
      targetId: userId,
      newValue: { networkRole },
      ipAddress: req.ip,
    });
    res.status(201).json({ success: true, message: 'Member added to network' });
  }

  async removeNetworkMember(req: AuthRequest, res: Response): Promise<void> {
    await this.ensureNetworkAccess(req.params.id, req.userId!, req.userRole!, 'addRemoveMembers');
    await HospitalNetworkService.removeNetworkMember(req.params.id, req.params.userId);
    // Notify removed member
    try {
      await NotificationService.createNotification(
        req.params.userId, 'network_member_removed',
        'Removed from Hospital Network',
        'You have been removed from a hospital network. Contact the network admin if you believe this is an error.',
        'in_app', { networkId: req.params.id }
      );
    } catch (notifErr: any) { logger.warn('Notify member removed failed', { error: notifErr.message }); }
    await HospitalNetworkService.logAudit({
      networkId: req.params.id,
      actorId: req.userId!,
      action: 'member_removed',
      targetType: 'user',
      targetId: req.params.userId,
      ipAddress: req.ip,
    });
    res.json({ success: true, message: 'Member removed from network' });
  }

  // ─── Hospital Assignment ───────────────────────────────────────
  async listNetworkHospitals(req: AuthRequest, res: Response): Promise<void> {
    await this.ensureNetworkAccess(req.params.id, req.userId!, req.userRole!);
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 20;
    const result = await HospitalNetworkService.listNetworkHospitals(req.params.id, page, limit);
    res.json({ success: true, data: result });
  }

  async assignHospitalToNetwork(req: AuthRequest, res: Response): Promise<void> {
    await this.ensureNetworkAccess(req.params.id, req.userId!, req.userRole!, 'addHospitalToNetwork');
    // A network can only take in a hospital its caller owns (or any hospital for the platform admin), and not one that already belongs to
    // another network. A made-up id and someone else's hospital get the same plain answer.
    const h = await database.query(`SELECT owner_id, branch_network_id FROM vet_hospitals WHERE id = $1`, [req.params.hospitalId]);
    const row = h.rows[0];
    const allowed = !!row && (req.userRole === 'admin' || row.owner_id === req.userId) && (!row.branch_network_id || row.branch_network_id === req.params.id);
    if (!allowed) {
      res.status(403).json({ success: false, message: 'This hospital cannot be added to the network. You can only add a hospital you own that is not already part of another network.', error: { code: 'HN_HOSPITAL_NOT_ATTACHABLE', message: 'This hospital cannot be added to the network. You can only add a hospital you own that is not already part of another network.' } });
      return;
    }
    await HospitalNetworkService.assignHospitalToNetwork(req.params.id, req.params.hospitalId, req.userId!);
    res.status(201).json({ success: true, message: 'Hospital assigned to network' });
  }

  // ─── Dashboard ─────────────────────────────────────────────────
  async getNetworkDashboard(req: AuthRequest, res: Response): Promise<void> {
    await this.ensureNetworkAccess(req.params.id, req.userId!, req.userRole!);
    const dashboard = await HospitalNetworkService.getNetworkDashboard(req.params.id);
    res.json({ success: true, data: dashboard });
  }

  // ─── Audit Log ─────────────────────────────────────────────────
  async getAuditLogs(req: AuthRequest, res: Response): Promise<void> {
    await this.ensureNetworkAccess(req.params.id, req.userId!, req.userRole!, 'viewAuditLogs');
    const filters: any = {};
    if (req.query.page) filters.page = parseInt(req.query.page as string);
    if (req.query.limit) filters.limit = parseInt(req.query.limit as string);
    if (req.query.recordType) filters.recordType = req.query.recordType as string;
    if (req.query.accessGranted !== undefined) filters.accessGranted = req.query.accessGranted === 'true';
    if (req.query.animalId) filters.animalId = req.query.animalId as string;
    const result = await HospitalNetworkService.getAuditLogs(req.params.id, filters);
    res.json({ success: true, data: result });
  }

  // ─── Patient Consent ──────────────────────────────────────────
  async createConsent(req: AuthRequest, res: Response): Promise<void> {
    const { animalId, consentScope } = req.body;
    if (!animalId || !consentScope) throw new ValidationError('animalId and consentScope are required', undefined, 'GEN_MISSING');
    const consent = await HospitalNetworkService.createConsent(req.body, req.userId!, req.userRole === 'admin');
    res.status(201).json({ success: true, data: consent });
  }

  async listConsents(req: AuthRequest, res: Response): Promise<void> {
    const consents = await HospitalNetworkService.listConsents(req.params.animalId, req.userId!);
    res.json({ success: true, data: consents });
  }

  async revokeConsent(req: AuthRequest, res: Response): Promise<void> {
    const reason = req.body.reason || 'Revoked by owner';
    await HospitalNetworkService.revokeConsent(req.params.consentId, req.userId!, reason);
    res.json({ success: true, message: 'Consent revoked' });
  }

  // ─── Network Referrals ────────────────────────────────────────

  async createNetworkReferral(req: AuthRequest, res: Response): Promise<void> {
    const data = { ...req.body, createdBy: req.userId!, createdByRole: req.userRole, fromVetId: req.userId! };
    const referral = await HospitalNetworkService.createNetworkReferral(data);
    // Notify directors of the receiving hospital
    try {
      const refData = req.body;
      if (refData.toHospitalId) {
        const directors = await database.query(
          `SELECT hnm.user_id FROM hospital_network_members hnm
           JOIN vet_hospitals vh ON vh.branch_network_id = hnm.network_id
           WHERE vh.id = $1 AND hnm.network_role IN ('hospital_director', 'corporate_admin') AND hnm.is_active = true
             AND (hnm.valid_until IS NULL OR hnm.valid_until > NOW())`,
          [refData.toHospitalId]
        );
        for (const director of directors.rows) {
          await NotificationService.createNotification(
            director.user_id, 'referral_received',
            '📋 New Patient Referral',
            `A new inter-hospital referral has been received. Please review in the Referrals tab.`,
            'in_app', { networkId: req.body.networkId, referralId: referral.id }
          );
        }
      }
    } catch (notifErr: any) { logger.warn('Notify referral failed', { error: notifErr.message }); }
    res.status(201).json({ success: true, data: referral });
  }

  async updateNetworkReferralStatus(req: AuthRequest, res: Response): Promise<void> {
    const { id } = req.params;
    const { status, responseNotes } = req.body;
    const referral = await HospitalNetworkService.updateNetworkReferralStatus(id, status, req.userId!, responseNotes);
    res.json({ success: true, data: referral });
  }

  async listNetworkReferrals(req: AuthRequest, res: Response): Promise<void> {
    const { networkId, hospitalId, direction, animalId, status, page, limit } = req.query;
    if (!networkId) throw new ValidationError('networkId is required', undefined, 'GEN_MISSING');
    await this.ensureNetworkAccess(networkId as string, req.userId!, req.userRole!, 'interHospitalReferrals');
    const result = await HospitalNetworkService.listNetworkReferrals({
      networkId: networkId as string,
      hospitalId: hospitalId as string | undefined,
      direction: direction as 'incoming' | 'outgoing' | 'all' | undefined,
      animalId: animalId as string | undefined,
      status: status as string | undefined,
      page: page ? parseInt(page as string, 10) : 1,
      limit: limit ? parseInt(limit as string, 10) : 20,
    });
    res.json({ success: true, ...result });
  }

  // ─── Corporate Dashboard ───────────────────────────────────────
  async getCorporateDashboard(req: AuthRequest, res: Response): Promise<void> {
    const userId = req.userId!;
    const stats = await HospitalNetworkService.getCorporateDashboardStats(userId);
    res.json({ success: true, data: stats });
  }

  // ─── Branch Hospitals ─────────────────────────────────────────
  async createBranchHospital(req: AuthRequest, res: Response): Promise<void> {
    const networkId = req.params.id;
    const userId = req.userId!;
    const hospital = await HospitalNetworkService.createBranchHospital(networkId, req.body, userId);
    res.status(201).json({ success: true, data: hospital, message: 'Branch hospital created successfully' });
  }

  // ─── Helper ───────────────────────────────────────────────────
  private async ensureNetworkAccess(
    networkId: string,
    userId: string,
    userRole: string,
    actionOrRoles?: string | string[]
  ): Promise<void> {
    // Delegates the membership + action-matrix check to the same core resolveNetworkAccess()
    // used by the requireNetworkAccess middleware and the resource-id-keyed checks in
    // routes/index.ts, rather than re-querying hospital_network_members independently here.
    // Non-membership throws NotFoundError (404) - an unauthorized caller should not be able
    // to confirm a network exists just by probing ids.
    if (userRole === 'admin') return;

    if (Array.isArray(actionOrRoles)) {
      // Legacy path: some callers still pass a hardcoded role list instead of a matrix action.
      const result = await resolveNetworkAccess(networkId, userId, userRole);
      if (!result.allowed) throw new NotFoundError('Network', networkId, 'HSP_NETWORK_NOT_FOUND');
      if (!actionOrRoles.includes(result.networkRole)) {
        throw new ForbiddenError('Insufficient role for this action', 'ROLE_INSUFFICIENT');
      }
      return;
    }

    const result = await resolveNetworkAccess(networkId, userId, userRole, actionOrRoles);
    if (!result.allowed) {
      if (result.reason === 'not_member') throw new NotFoundError('Network', networkId, 'HSP_NETWORK_NOT_FOUND');
      throw new ForbiddenError('Insufficient role for this action', 'ROLE_INSUFFICIENT');
    }
  }
}

export default new HospitalNetworkController();
