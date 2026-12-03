import { Request, Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import PrescriptionService from '../services/PrescriptionService';
import WithdrawalService from '../services/withdrawal/WithdrawalService';
import { ForbiddenError, ValidationError } from '../utils/errors';
import database from '../utils/database';

class PrescriptionController {
  async createPrescription(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    if (authReq.userRole !== 'veterinarian' && authReq.userRole !== 'admin') {
      throw new ForbiddenError('Only veterinarians can create prescriptions', 'RX_VET_ONLY');
    }

    const prescription = await PrescriptionService.createPrescription(authReq.userId!, req.body, authReq.userRole);
    res.status(201).json({ success: true, data: prescription });
  }

  async getPrescription(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    const prescription = await PrescriptionService.getPrescription(req.params.id);

    // Allow vet, pet owner, or admin
    if (prescription.veterinarianId !== authReq.userId && 
        prescription.petOwnerId !== authReq.userId && 
        authReq.userRole !== 'admin') {
      throw new ForbiddenError('Not authorized to view this prescription', 'RX_VIEW_DENIED');
    }

    res.json({ success: true, data: prescription });
  }

  async listByConsultation(req: Request, res: Response) {
    const prescriptions = await PrescriptionService.listByConsultation(req.params.consultationId);
    res.json({ success: true, data: prescriptions });
  }

  async listMyPrescriptions(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    const params = {
      limit: parseInt(req.query.limit as string) || 20,
      offset: parseInt(req.query.offset as string) || 0
    };

    let prescriptions;
    if (authReq.userRole === 'veterinarian') {
      prescriptions = await PrescriptionService.listByVeterinarian(authReq.userId!, params);
    } else if (authReq.userRole === 'admin') {
      prescriptions = await PrescriptionService.listAll(params);
    } else {
      prescriptions = await PrescriptionService.listByPetOwner(authReq.userId!, params);
    }
    res.json({ success: true, data: prescriptions });
  }

  async listByAnimal(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    const { animalId } = req.params;
    const params = {
      limit: parseInt(req.query.limit as string) || 50,
      offset: parseInt(req.query.offset as string) || 0
    };

    // Ownership guard: pet_owner and farmer may only view prescriptions for their own animals
    if (authReq.userRole === 'pet_owner' || authReq.userRole === 'farmer') {
      const animalResult = await database.query(
        `SELECT owner_id FROM animals WHERE id = $1`,
        [animalId]
      );
      if (animalResult.rows.length === 0) {
        throw new ForbiddenError('Animal not found', 'ANIMAL_ACCESS_DENIED');
      }
      if (animalResult.rows[0].owner_id !== authReq.userId) {
        throw new ForbiddenError('Not authorized to view prescriptions for this animal', 'RX_VIEW_DENIED');
      }
    }

    const result = await PrescriptionService.listByAnimal(animalId, params);
    res.json({ success: true, data: result });
  }

  async listByGroup(req: Request, res: Response) {
    const { groupId } = req.params;
    const params = {
      limit: parseInt(req.query.limit as string) || 50,
      offset: parseInt(req.query.offset as string) || 0
    };
    const result = await PrescriptionService.listByGroup(groupId, params);
    res.json({ success: true, data: result });
  }

  async deactivatePrescription(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    if (authReq.userRole !== 'veterinarian' && authReq.userRole !== 'admin') {
      throw new ForbiddenError('Only veterinarians can deactivate prescriptions', 'RX_VET_ONLY');
    }

    // A cancel must not silently erase doses already given: the withdrawal service asks "last dose on" first (WDR-019).
    await WithdrawalService.prepareCancel(req.params.id, { lastDoseOn: req.body?.lastDoseOn ?? null, noDoseGiven: req.body?.noDoseGiven === true }, authReq.userId!);
    const prescription = await PrescriptionService.deactivatePrescription(req.params.id);
    res.json({ success: true, data: prescription });
  }
}

export default new PrescriptionController();
