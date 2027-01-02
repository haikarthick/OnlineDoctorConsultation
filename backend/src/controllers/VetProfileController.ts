import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import VetProfileService from '../services/VetProfileService';
import { ForbiddenError, CodedError } from '../utils/errors';

export class VetProfileController {
  async getMyProfile(req: AuthRequest, res: Response): Promise<void> {
    const profile = await VetProfileService.getProfileByUserId(req.userId!);
    res.json({ success: true, data: profile });
  }

  async getProfile(req: AuthRequest, res: Response): Promise<void> {
    const found = await VetProfileService.getProfileByUserId(req.params.userId);
    const own = req.params.userId === req.userId || req.userRole === 'admin';
    // HP-035: a vet whose registration is not checked has no page for the public; a family they already saw keeps it.
    if (!own && !(found as any).isVerified && !(await VetProfileService.hasSeen(req.params.userId, req.userId!))) {
      throw new CodedError(404, 'MD_VET_NOT_CHECKED', "This vet's page is not open yet, because our team has not checked their registration. Choose another vet in Find a vet.");
    }
    const profile = own ? found : VetProfileService.publicView(found);
    res.json({ success: true, data: profile });
  }

  async listVets(req: AuthRequest, res: Response): Promise<void> {
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);
    const offset = parseInt(req.query.offset as string) || 0;
    const filters: any = {};
    if (req.query.specialization) filters.specialization = req.query.specialization;
    if (req.query.language) filters.language = req.query.language;
    if (req.query.acceptsEmergency === 'true') filters.acceptsEmergency = true;
    if (req.query.availableOnly === 'true') filters.availableOnly = true;
    if (req.query.minRating) filters.minRating = parseFloat(req.query.minRating as string);
    if (req.query.minFee) filters.minFee = parseFloat(req.query.minFee as string);
    if (req.query.maxFee) filters.maxFee = parseFloat(req.query.maxFee as string);
    if (req.query.search) filters.search = req.query.search;
    if (req.query.sortBy) filters.sortBy = req.query.sortBy;
    if (req.query.sortOrder) filters.sortOrder = req.query.sortOrder;
    if (req.query.certificateType) filters.certificateType = req.query.certificateType;
    // Only the platform admin sees vets whose registration is not checked yet (HP-035).
    if (req.userRole === 'admin' && req.query.includeUnchecked === 'true') filters.includeUnchecked = true;
    const result = await VetProfileService.listVets(limit, offset, filters);
    res.json({ success: true, data: result });
  }

  async updateProfile(req: AuthRequest, res: Response): Promise<void> {
    if (req.userRole !== 'veterinarian') {
      throw new ForbiddenError('Only veterinarians can update their profile', 'VET_PROFILE_VET_ONLY');
    }
    const profile = await VetProfileService.updateProfile(req.userId!, req.body);
    res.json({ success: true, data: profile });
  }
}

export default new VetProfileController();
