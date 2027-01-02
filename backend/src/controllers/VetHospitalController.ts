import database from '../utils/database';
import logger from '../utils/logger';
import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import PracticeTypeService from '../services/PracticeTypeService';
import VetHospitalService from '../services/VetHospitalService';
import BookingService from '../services/BookingService';
import { ValidationError, ForbiddenError, NotFoundError } from '../utils/errors';
import { getFrontendUrl } from '../config';

class VetHospitalController {

  // ─── Hospital CRUD ─────────────────────────────────────────

  async createHospital(req: AuthRequest, res: Response): Promise<void> {
    if (req.userRole !== 'veterinarian' && req.userRole !== 'admin') {
      throw new ForbiddenError('Only veterinarians can create a vet hospital', 'VET_HOSPITAL_CREATE_VET_ONLY');
    }
    const { name, hospitalType } = req.body;
    if (!name || !hospitalType) throw new ValidationError('name and hospitalType are required', undefined, 'GEN_MISSING');
    await PracticeTypeService.assertUsable(hospitalType);
    const hospital = await VetHospitalService.createHospital(req.userId!, req.body);
    res.status(201).json({ success: true, data: hospital });
  }

  async getHospital(req: AuthRequest, res: Response): Promise<void> {
    const hospital = await VetHospitalService.getHospital(req.params.id, req.userId, req.userRole);
    res.json({ success: true, data: hospital });
  }

  async listHospitals(req: AuthRequest, res: Response): Promise<void> {
    const { search, city, hospitalType, specialization,
            hasEmergency, is24Hours, isVerified, limit, offset } = req.query as any;
    const result = await VetHospitalService.listHospitals({
      search, city, hospitalType, specialization,
      hasEmergency: hasEmergency === 'true',
      is24Hours: is24Hours === 'true',
      isVerified: isVerified === 'true' ? true : isVerified === 'false' ? false : undefined,
      limit: parseInt(limit) || 20,
      offset: parseInt(offset) || 0,
      userId: req.userId,
      forAdmin: req.userRole === 'admin',
    });
    res.json({ success: true, data: result });
  }

  async listMyHospitals(req: AuthRequest, res: Response): Promise<void> {
    const hospitals = await VetHospitalService.listHospitalsForVet(req.userId!);
    res.json({ success: true, data: hospitals });
  }

  async updateHospital(req: AuthRequest, res: Response): Promise<void> {
    await this.ensureHospitalAccess(req.params.id, req.userId!, req.userRole!);
    if (req.body?.hospitalType !== undefined) await PracticeTypeService.assertUsable(req.body.hospitalType);
    const hospital = await VetHospitalService.updateHospital(req.params.id, req.body);
    res.json({ success: true, data: hospital });
  }

  async deleteHospital(req: AuthRequest, res: Response): Promise<void> {
    await this.ensureOwnerAccess(req.params.id, req.userId!, req.userRole!);
    await VetHospitalService.deleteHospital(req.params.id);
    res.json({ success: true, message: 'Vet hospital deactivated' });
  }

  async verifyHospital(req: AuthRequest, res: Response): Promise<void> {
    if (req.userRole !== 'admin') throw new ForbiddenError('Admin only', 'ADMIN_ONLY');
    const { verified, reason } = req.body;
    const hospital = await VetHospitalService.verifyHospital(req.params.id, verified !== false, String(reason || '').trim(), req.userId!);
    res.json({ success: true, data: hospital });
  }

  async getHospitalStats(req: AuthRequest, res: Response): Promise<void> {
    await this.ensureHospitalAccess(req.params.id, req.userId!, req.userRole!);
    const stats = await VetHospitalService.getHospitalStats(req.params.id);
    res.json({ success: true, data: stats });
  }

  async getAdminStats(req: AuthRequest, res: Response): Promise<void> {
    if (req.userRole !== 'admin') throw new ForbiddenError('Admin only', 'ADMIN_ONLY');
    const stats = await VetHospitalService.getAdminStats();
    res.json({ success: true, data: stats });
  }

  // ─── Doctor Membership ─────────────────────────────────────

  async listDoctors(req: AuthRequest, res: Response): Promise<void> {
    const doctors = await VetHospitalService.listDoctors(req.params.id, req.userId, req.userRole);
    res.json({ success: true, data: doctors });
  }

  async addDoctor(req: AuthRequest, res: Response): Promise<void> {
    await this.ensureTeamAccess(req.params.id, req.userId!, req.userRole!, req.body?.hospitalRole, req.body?.doctorId);
    const { doctorId, departmentId, hospitalRole, title, employmentType, isPrimaryHospital, consultationFee } = req.body;
    if (!doctorId) throw new ValidationError('doctorId is required', undefined, 'GEN_MISSING');
    const member = await VetHospitalService.addDoctor(req.params.id, {
      doctorId, departmentId, hospitalRole, title, employmentType, isPrimaryHospital, consultationFee
    }, req.userRole);
    res.status(201).json({ success: true, data: member });
  }

  async updateDoctor(req: AuthRequest, res: Response): Promise<void> {
    await this.ensureTeamAccess(req.params.id, req.userId!, req.userRole!, req.body?.hospitalRole, req.params.doctorId);
    const doctor = await VetHospitalService.updateDoctor(req.params.id, req.params.doctorId, req.body);
    res.json({ success: true, data: doctor });
  }

  async removeDoctor(req: AuthRequest, res: Response): Promise<void> {
    await this.ensureOwnerAccess(req.params.id, req.userId!, req.userRole!);
    await VetHospitalService.removeDoctor(req.params.id, req.params.doctorId);
    res.json({ success: true, message: 'Doctor removed from hospital' });
  }

  // ─── Departments ───────────────────────────────────────────

  async listDepartments(req: AuthRequest, res: Response): Promise<void> {
    const departments = await VetHospitalService.listDepartments(req.params.id, req.userId, req.userRole);
    res.json({ success: true, data: departments });
  }

  async createDepartment(req: AuthRequest, res: Response): Promise<void> {
    await this.ensureHospitalAccess(req.params.id, req.userId!, req.userRole!);
    const { name } = req.body;
    if (!name) throw new ValidationError('Department name is required', undefined, 'GEN_MISSING');
    const dept = await VetHospitalService.createDepartment(req.params.id, req.body);
    res.status(201).json({ success: true, data: dept });
  }

  async updateDepartment(req: AuthRequest, res: Response): Promise<void> {
    const dept = await VetHospitalService.listDepartments(req.params.id, req.userId, req.userRole);
    const thisDept = dept.find(d => d.id === req.params.deptId);
    if (!thisDept) throw new NotFoundError('Department not found', undefined, 'HSP_DEPARTMENT_NOT_FOUND');
    await this.ensureHospitalAccess(req.params.id, req.userId!, req.userRole!);
    const updated = await VetHospitalService.updateDepartment(req.params.deptId, req.body);
    res.json({ success: true, data: updated });
  }

  async deleteDepartment(req: AuthRequest, res: Response): Promise<void> {
    await this.ensureHospitalAccess(req.params.id, req.userId!, req.userRole!);
    await VetHospitalService.deleteDepartment(req.params.deptId, req.params.id);
    res.json({ success: true, message: 'Department removed' });
  }

  // ─── Services ─────────────────────────────────────────────

  async listServices(req: AuthRequest, res: Response): Promise<void> {
    const services = await VetHospitalService.listServices(req.params.id, req.userId, req.userRole);
    res.json({ success: true, data: services });
  }

  async addService(req: AuthRequest, res: Response): Promise<void> {
    await this.ensureHospitalAccess(req.params.id, req.userId!, req.userRole!);
    const { serviceName, category } = req.body;
    if (!serviceName || !category) throw new ValidationError('serviceName and category are required', undefined, 'GEN_MISSING');
    const service = await VetHospitalService.addService(req.params.id, req.body);
    res.status(201).json({ success: true, data: service });
  }

  async updateService(req: AuthRequest, res: Response): Promise<void> {
    await this.ensureHospitalAccess(req.params.id, req.userId!, req.userRole!);
    const service = await VetHospitalService.updateService(req.params.serviceId, req.params.id, req.body);
    res.json({ success: true, data: service });
  }

  async deleteService(req: AuthRequest, res: Response): Promise<void> {
    await this.ensureHospitalAccess(req.params.id, req.userId!, req.userRole!);
    await VetHospitalService.deleteService(req.params.serviceId, req.params.id);
    res.json({ success: true, message: 'Service removed' });
  }

  // ─── Hospital Bookings ─────────────────────────────────────

  async listHospitalBookings(req: AuthRequest, res: Response): Promise<void> {
    await this.ensureHospitalAccess(req.params.id, req.userId!, req.userRole!);
    const { limit, offset, status } = req.query as any;
    const result = await BookingService.listHospitalBookings(req.params.id, {
      limit: parseInt(limit) || 20,
      offset: parseInt(offset) || 0,
      status: status || undefined,
    });
    res.json({ success: true, data: result });
  }

  // ─── Doctor Invites ────────────────────────────────────────

  async inviteDoctor(req: AuthRequest, res: Response): Promise<void> {
    await this.ensureTeamAccess(req.params.id, req.userId!, req.userRole!, req.body?.hospitalRole);
    const { email } = req.body;
    if (!email) throw new ValidationError('email is required', undefined, 'GEN_MISSING');
    const invite = await VetHospitalService.inviteDoctor(req.params.id, req.body, req.userId!);
    const frontendUrl = getFrontendUrl();
    const { invite_token, ...safe } = invite;
    const vet = ['veterinarian', 'surgeon'].includes(invite.staff_position);
    res.status(201).json({ success: true, data: { ...safe, ...(vet ? { invite_token } : {}), inviteUrl: vet ? `${frontendUrl}/accept-invite?token=${invite_token}` : undefined } });
  }

  async listInvites(req: AuthRequest, res: Response): Promise<void> {
    await this.ensureTeamAccess(req.params.id, req.userId!, req.userRole!);
    const invites = await VetHospitalService.listInvites(req.params.id);
    const frontendUrl = getFrontendUrl();
    // a vet's invitation keeps its copyable link; a staff invitation is only ever opened from the email sent to that address
    const enriched = invites.map(({ invite_token, ...inv }) => ({ ...inv, ...(['veterinarian', 'surgeon'].includes(inv.staff_position) ? { invite_token } : {}),
      inviteUrl: inv.status === 'pending' && ['veterinarian', 'surgeon'].includes(inv.staff_position) ? `${frontendUrl}/accept-invite?token=${invite_token}` : undefined }));
    res.json({ success: true, data: enriched });
  }

  /** The signed-in person leaves a clinic; the user id comes from the token, never from the address or body. */
  async leaveClinic(req: AuthRequest, res: Response): Promise<void> {
    await VetHospitalService.leaveClinic(req.params.id, req.userId!);
    res.json({ success: true, message: 'You left the clinic' });
  }

  async resendInvite(req: AuthRequest, res: Response): Promise<void> {
    await this.ensureTeamAccess(req.params.id, req.userId!, req.userRole!);
    await VetHospitalService.resendInvite(req.params.id, req.params.inviteId);
    res.json({ success: true, message: 'Invitation sent again' });
  }

  async revokeInvite(req: AuthRequest, res: Response): Promise<void> {
    await this.ensureTeamAccess(req.params.id, req.userId!, req.userRole!);
    await VetHospitalService.revokeInvite(req.params.id, req.params.inviteId);
    res.json({ success: true, message: 'Invite revoked' });
  }

  async getInviteByToken(req: AuthRequest, res: Response): Promise<void> {
    const invite = await VetHospitalService.getInviteByToken(req.params.token);
    // Public route: only what the invitation screen shows - never the token itself, who sent it, or internal ids.
    res.json({ success: true, data: {
      email: invite.email, first_name: invite.first_name, last_name: invite.last_name,
      hospital_role: invite.hospital_role, hospital_name: invite.hospital_name, hospital_city: invite.hospital_city,
      hospital_logo_url: invite.hospital_logo_url, hospital_type: invite.hospital_type,
      expires_at: invite.expires_at, staff_position: invite.staff_position,
    } });
  }

  /** The signed-in person accepts an invitation sent to their own email; the user id comes from the token, never the body. */
  async acceptInviteAsMe(req: AuthRequest, res: Response): Promise<void> {
    const { token } = req.body;
    if (!token || typeof token !== 'string') throw new ValidationError('token is required', undefined, 'GEN_MISSING');
    const result = await VetHospitalService.acceptInviteAsMe(token, req.userId!);
    res.json({ success: true, data: result });
  }

  /** The invited person declines; the link in their email is the proof. */
  async declineInvite(req: AuthRequest, res: Response): Promise<void> {
    const { token } = req.body;
    if (!token || typeof token !== 'string') throw new ValidationError('token is required', undefined, 'GEN_MISSING');
    await VetHospitalService.declineInvite(token);
    res.json({ success: true });
  }

  async acceptInvite(req: AuthRequest, res: Response): Promise<void> {
    const { token, password, licenseNumber, acceptTerms } = req.body;
    if (!token || !password) throw new ValidationError('token and password are required', undefined, 'GEN_MISSING');
    // No password rule here: the service applies the one rule to a new account and checks an existing account's own password (CPW-005).
    if (typeof password !== 'string') throw new ValidationError('token and password are required', undefined, 'GEN_MISSING');
    const { firstName, lastName, phone } = req.body;
    const result = await VetHospitalService.acceptInvite(token, password, typeof licenseNumber === 'string' ? licenseNumber : undefined, acceptTerms === true,
      { firstName: typeof firstName === 'string' ? firstName : undefined, lastName: typeof lastName === 'string' ? lastName : undefined, phone: typeof phone === 'string' ? phone : undefined });
    // A new account records its acceptance of the policies, like self sign-up does (VPR-195).
    if (result.created) {
      try {
        const LegalService = (await import('../services/LegalService')).default;
        const { registrationDocTypesForRole } = await import('../services/LegalService');
        await LegalService.recordAcceptances({
          userId: result.user.id, userEmail: result.user.email, docTypes: registrationDocTypesForRole(result.accountStatus === 'active' ? 'hospital_staff' : 'veterinarian'),
          context: 'invite', ipAddress: req.ip, userAgent: req.headers['user-agent'],
        });
      } catch (consentErr) {
        logger.error('Policy acceptance recording failed at clinic invite', { userId: result.user.id, error: consentErr });
      }
    }
    res.json({ success: true, data: result });
  }

  // ─── Access Guards ─────────────────────────────────────────

  private async ensureHospitalAccess(hospitalId: string, userId: string, userRole: string): Promise<void> {
    if (userRole === 'admin') return;
    const role = await VetHospitalService.getMemberRole(hospitalId, userId);
    if (!role) throw new ForbiddenError('You are not a member of this hospital', 'HOSP_NOT_MEMBER');
    if (!['owner', 'medical_director', 'department_head'].includes(role)) {
      throw new ForbiddenError('Insufficient hospital role', 'ROLE_INSUFFICIENT');
    }
  }

  /**
   * The doctors and invitations of a clinic outside any network are its owner's: a department head could otherwise make
   * anyone an owner, who could then remove the real one. Nobody is made an owner from these screens. Networks: unchanged.
   */
  private async ensureTeamAccess(hospitalId: string, userId: string, userRole: string, newRole?: string, targetId?: string): Promise<void> {
    if (userRole === 'admin') return;
    const { rows } = await database.query(
      `SELECT 1 FROM vet_hospitals h WHERE h.id = $1 AND h.branch_network_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM hospital_network_hospitals j WHERE j.hospital_id = h.id AND j.is_active = true)`, [hospitalId]);
    if (!rows.length) return this.ensureHospitalAccess(hospitalId, userId, userRole);
    await this.ensureOwnerAccess(hospitalId, userId, userRole);
    // the owner keeps that role (saving their own card sends it back); nobody else is given it
    const targetRole = targetId ? await VetHospitalService.getMemberRole(hospitalId, targetId) : null;
    if (targetRole === 'owner' && newRole && newRole !== 'owner') throw new ValidationError('The owner of a clinic keeps the owner role, so nothing was changed.', undefined, 'HSP_OWNER_STAYS');
    if (newRole === 'owner' && targetRole !== 'owner') throw new ValidationError('A clinic has one owner, so this person was not made an owner. Choose another role.', undefined, 'HSP_OWNER_ROLE_FIXED');
  }

  private async ensureOwnerAccess(hospitalId: string, userId: string, userRole: string): Promise<void> {
    if (userRole === 'admin') return;
    const role = await VetHospitalService.getMemberRole(hospitalId, userId);
    if (role !== 'owner') throw new ForbiddenError('Only the hospital owner can perform this action', 'HOSP_OWNER_ONLY');
  }
}

export default new VetHospitalController();
