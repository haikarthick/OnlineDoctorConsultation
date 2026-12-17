import { Request, Response } from 'express';
import staffWorkflowService from '../services/StaffWorkflowService';
import logger from '../utils/logger';
import { AppError } from '../utils/errors';

/**
 * A refusal in words (an AppError) goes to the shared error handler, which answers with the plain sentence and its code.
 * Anything else is logged here and answered as the plain "something went wrong" - the raw error text is never sent.
 */
function failDesk(err: any): never {
  if (!(err instanceof AppError)) logger.error('Hospital desk action failed', { error: err?.message });
  throw err;
}

/** A queue row for someone who is not clinical at this clinic: no triage findings, no medication state. */
const withoutClinical = ({ triage_notes, triage_level, medication_status, ...row }: any) => row;

class StaffWorkflowController {

  // ═══════════════════ ANIMAL SEARCH (for workflow) ═══════════════════

  async searchAnimals(req: Request, res: Response) {
    try {
      const query = (req.query.q as string) || '';
      if (query.length < 2) return res.json({ data: [] });
      const hospitalId = (req.query.hospitalId as string) || undefined;
      const authReq = req as any;
      const data = await staffWorkflowService.searchAnimals(query, { userId: authReq.userId, role: authReq.userRole, hospitalId });
      res.json({ data });
    } catch (err: any) { return failDesk(err); }
  }

  async searchVets(req: Request, res: Response) {
    try {
      const query = (req.query.q as string) || '';
      const authReq = req as any;
      const data = await staffWorkflowService.searchVets(query, authReq.userId);
      res.json({ data });
    } catch (err: any) { return failDesk(err); }
  }

  async getAnimalMedicalSummary(req: Request, res: Response) {
    try {
      const data = await staffWorkflowService.getAnimalMedicalSummary(req.params.animalId);
      if (!data.animal) return res.status(404).json({ error: { message: 'Animal not found' } });
      res.json({ data });
    } catch (err: any) { return failDesk(err); }
  }

  // ═══════════════════ STAFF POSITIONS ═══════════════════

  async listStaffPositions(req: Request, res: Response) {
    try {
      const { hospitalId } = req.params;
      const data = await staffWorkflowService.listStaffPositions(hospitalId);
      res.json({ data });
    } catch (err: any) { return failDesk(err); }
  }

  async addStaffPosition(req: Request, res: Response) {
    try {
      const { hospitalId } = req.params;
      // the clinic in the address is the one that was checked: a hospitalId in the body never replaces it
      const data = await staffWorkflowService.addStaffPosition({ ...req.body, hospitalId });
      res.status(201).json({ data });
    } catch (err: any) { return failDesk(err); }
  }

  async updateStaffPosition(req: Request, res: Response) {
    try {
      const data = await staffWorkflowService.updateStaffPosition(req.params.id, req.body);
      if (!data) return res.status(404).json({ error: { message: 'Position not found' } });
      res.json({ data });
    } catch (err: any) { return failDesk(err); }
  }

  async removeStaffPosition(req: Request, res: Response) {
    try {
      await staffWorkflowService.removeStaffPosition(req.params.id);
      res.json({ success: true });
    } catch (err: any) { return failDesk(err); }
  }

  // ═══════════════════ APPOINTMENT QUEUE ═══════════════════

  async getQueue(req: Request, res: Response) {
    try {
      const { hospitalId } = req.params;
      const data = await staffWorkflowService.getQueue(hospitalId, req.query.status as string);
      res.json({ data: (req as any).hideClinical ? data.map(withoutClinical) : data });
    } catch (err: any) { return failDesk(err); }
  }

  async checkInToQueue(req: Request, res: Response) {
    try {
      const { hospitalId } = req.params;
      const data = await staffWorkflowService.checkInToQueue({ ...req.body, hospitalId });
      res.status(201).json({ data });
    } catch (err: any) { return failDesk(err); }
  }

  async triagePatient(req: Request, res: Response) {
    try {
      const authReq = req as any;
      const data = await staffWorkflowService.triagePatient(req.params.id, {
        ...req.body,
        triagedBy: authReq.userId
      });
      if (!data) return res.status(404).json({ error: { message: 'Queue entry not found' } });
      res.json({ data });
    } catch (err: any) { return failDesk(err); }
  }

  async updateQueueStatus(req: Request, res: Response) {
    try {
      const authReq = req as any;
      const data = await staffWorkflowService.updateQueueStatus(req.params.id, req.body.status, authReq.userId);
      if (!data) return res.status(404).json({ error: { message: 'Queue entry not found' } });
      res.json({ data: (req as any).hideClinical && data ? withoutClinical(data) : data });
    } catch (err: any) { return failDesk(err); }
  }

  async getQueueStats(req: Request, res: Response) {
    try {
      const { hospitalId } = req.params;
      const data = await staffWorkflowService.getQueueStats(hospitalId);
      res.json({ data });
    } catch (err: any) { return failDesk(err); }
  }

  // ═══════════════════ WORKFLOW CASES ═══════════════════

  async createWorkflowCase(req: Request, res: Response) {
    try {
      const { hospitalId } = req.params;
      const authReq = req as any;
      const data = await staffWorkflowService.createWorkflowCase({
        ...req.body, hospitalId, createdBy: authReq.userId
      });
      res.status(201).json({ data });
    } catch (err: any) { return failDesk(err); }
  }

  async listWorkflowCases(req: Request, res: Response) {
    try {
      const { hospitalId } = req.params;
      const data = await staffWorkflowService.listWorkflowCases(hospitalId, {
        stage: req.query.stage as string,
        status: req.query.status as string,
        vetId: req.query.vetId as string,
      });
      res.json({ data });
    } catch (err: any) { return failDesk(err); }
  }

  async getWorkflowCaseDetail(req: Request, res: Response) {
    try {
      const data = await staffWorkflowService.getWorkflowCaseDetail(req.params.id);
      if (!data) return res.status(404).json({ error: { message: 'Case not found' } });
      res.json({ data });
    } catch (err: any) { return failDesk(err); }
  }

  async transitionWorkflowStage(req: Request, res: Response) {
    try {
      const authReq = req as any;
      const data = await staffWorkflowService.transitionWorkflowStage(
        req.params.id, req.body.toStage, authReq.userId, req.body.notes
      );
      if (!data) return res.status(404).json({ error: { message: 'Case not found' } });
      res.json({ data });
    } catch (err: any) { return failDesk(err); }
  }

  async updateWorkflowCase(req: Request, res: Response) {
    try {
      const data = await staffWorkflowService.updateWorkflowCase(req.params.id, req.body);
      if (!data) return res.status(404).json({ error: { message: 'Case not found' } });
      res.json({ data });
    } catch (err: any) { return failDesk(err); }
  }

  async getWorkflowDashboard(req: Request, res: Response) {
    try {
      const { hospitalId } = req.params;
      const data = await staffWorkflowService.getWorkflowDashboard(hospitalId);
      res.json({ data });
    } catch (err: any) { return failDesk(err); }
  }

  // ═══════════════════ REFERRALS ═══════════════════

  async createReferral(req: Request, res: Response) {
    try {
      const { hospitalId } = req.params;
      const authReq = req as any;
      const data = await staffWorkflowService.createReferral({
        ...req.body, hospitalId, fromVetId: authReq.userId
      });
      res.status(201).json({ data });
    } catch (err: any) { return failDesk(err); }
  }

  async listReferrals(req: Request, res: Response) {
    try {
      const { hospitalId } = req.params;
      const data = await staffWorkflowService.listReferrals(hospitalId, {
        status: req.query.status as string,
        vetId: req.query.vetId as string,
      });
      res.json({ data });
    } catch (err: any) { return failDesk(err); }
  }

  async updateReferralStatus(req: Request, res: Response) {
    try {
      const data = await staffWorkflowService.updateReferralStatus(
        req.params.id, req.body.status, req.body.responseNotes
      );
      if (!data) return res.status(404).json({ error: { message: 'Referral not found' } });
      res.json({ data });
    } catch (err: any) { return failDesk(err); }
  }

  // ═══════════════════ INPATIENT ADMISSIONS ═══════════════════

  async admitPatient(req: Request, res: Response) {
    try {
      const { hospitalId } = req.params;
      const authReq = req as any;
      const data = await staffWorkflowService.admitPatient({
        ...req.body, hospitalId, admittedBy: authReq.userId
      });
      res.status(201).json({ data });
    } catch (err: any) { return failDesk(err); }
  }

  async listInpatients(req: Request, res: Response) {
    try {
      const { hospitalId } = req.params;
      const data = await staffWorkflowService.listInpatients(hospitalId, req.query.status as string);
      res.json({ data });
    } catch (err: any) { return failDesk(err); }
  }

  async updateInpatientStatus(req: Request, res: Response) {
    try {
      const authReq = req as any;
      const data = await staffWorkflowService.updateInpatientStatus(
        req.params.id, req.body.status, authReq.userId, req.body.notes
      );
      if (!data) return res.status(404).json({ error: { message: 'Admission not found' } });
      res.json({ data });
    } catch (err: any) { return failDesk(err); }
  }

  async addVitalsLog(req: Request, res: Response) {
    try {
      const authReq = req as any;
      const data = await staffWorkflowService.addVitalsLog(req.params.id, {
        ...req.body, recordedBy: authReq.userId
      });
      if (!data) return res.status(404).json({ error: { message: 'Admission not found' } });
      res.json({ data });
    } catch (err: any) { return failDesk(err); }
  }

  async updateInpatientDetails(req: Request, res: Response) {
    try {
      const data = await staffWorkflowService.updateInpatientDetails(req.params.id, req.body);
      if (!data) return res.status(404).json({ error: { message: 'Admission not found' } });
      res.json({ data });
    } catch (err: any) { return failDesk(err); }
  }

  async getInpatientDashboard(req: Request, res: Response) {
    try {
      const { hospitalId } = req.params;
      const data = await staffWorkflowService.getInpatientDashboard(hospitalId);
      res.json({ data });
    } catch (err: any) { return failDesk(err); }
  }

  async getAnimalHospitalVisits(req: Request, res: Response) {
    try {
      const { animalId } = req.params;
      const data = await staffWorkflowService.getAnimalHospitalVisits(animalId);
      res.json({ data });
    } catch (err: any) { return failDesk(err); }
  }
}

export default new StaffWorkflowController();
