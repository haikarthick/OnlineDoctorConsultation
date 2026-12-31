import WildlifeRule from '../services/WildlifeRule';
import { Router, Request, Response } from 'express';
import ReportableDiseaseService from '../services/ReportableDiseaseService';
import MedicineRuleService from '../services/MedicineRuleService';
import VaccinePlanCheckService from '../services/VaccinePlanCheckService';
import AntimicrobialService from '../services/AntimicrobialService';
import PracticeRecordsService from '../services/PracticeRecordsService';
import logger from '../utils/logger';
import PracticeService from '../services/PracticeService';
import WhoCanSeeService from '../services/WhoCanSeeService';
import { requireAnimal, requireAnimalRefs, requireRecordAccess, refuseIfDeceased } from '../middleware/recordAccess';
import AnimalMergeService from '../services/AnimalMergeService';
import { authMiddleware, roleMiddleware, validateBody, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../utils/errorHandler';
import { ValidationError } from '../utils/errors';
import database from '../utils/database';
import { uploadAny } from '../middleware/upload';
import VetHospitalController from '../controllers/VetHospitalController';
import HospitalDocumentController from '../controllers/HospitalDocumentController';
import PracticeTypeService from '../services/PracticeTypeService';
import VaccineProtocolService from '../services/VaccineProtocolService';
import MasterDataService from '../services/MasterDataService';
import VaccineScheduleService from '../services/VaccineScheduleService';
import AnimalAccessService from '../services/AnimalAccessService';
import FarmAccessService from '../services/FarmAccessService';
import {
  createHospitalSchema, updateHospitalSchema, addHospitalDoctorSchema, updateHospitalDoctorSchema,
  createDepartmentSchema, updateDepartmentSchema,
  createHospitalServiceSchema, updateHospitalServiceSchema, verifyHospitalSchema,
  reviewHospitalDocSchema,
  roleChangeRequestSchema, rejectRoleChangeSchema,
  createMasterSpeciesSchema, updateMasterSpeciesSchema,
  createMasterBreedSchema, updateMasterBreedSchema,
  createMasterAnimalClassSchema, updateMasterAnimalClassSchema,
  createMasterMarketplaceCategorySchema, updateMasterMarketplaceCategorySchema,
  createMasterMarketplaceConditionSchema, updateMasterMarketplaceConditionSchema,
  createMasterDistrictSchema, updateMasterPlaceSchema, createMedicineRuleSchema, updateMedicineRuleSchema, createAntimicrobialSchema, updateAntimicrobialSchema, createReportableDiseaseSchema, updateReportableDiseaseSchema,
  wildlifeNoteSchema, wildlifeOtherNameSchema, wildlifeHoldSchema,
} from '../middleware/validation';
import WildlifeAdminService from '../services/WildlifeAdminService';
import PlacesService from '../services/farm/PlacesService';
import { businessToday } from '../utils/businessDate';
import { requireClinicDoctor, requireStandaloneDesk, requireStandaloneOnly } from '../middleware/clinicDesk';
import ClinicDayService from '../services/ClinicDayService';
import DeskLookupService from '../services/DeskLookupService';
import VetHospitalService from '../services/VetHospitalService';
import { CodedError } from '../utils/errors';

const router = Router();

// ─── Vet Hospital routes ─────────────────────────────────────
router.post('/vet-hospitals', authMiddleware, validateBody(createHospitalSchema), asyncHandler((req: Request, res: Response) => VetHospitalController.createHospital(req, res)));
router.get('/vet-hospitals', authMiddleware, asyncHandler((req: Request, res: Response) => VetHospitalController.listHospitals(req, res)));
router.post('/vet-hospitals/my-practice', authMiddleware, roleMiddleware(['veterinarian']), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await PracticeService.ensureOwn((req as AuthRequest).userId!) });
}));
router.get('/vet-hospitals/my', authMiddleware, asyncHandler((req: Request, res: Response) => VetHospitalController.listMyHospitals(req, res)));
router.get('/vet-hospitals/admin/stats', authMiddleware, asyncHandler((req: Request, res: Response) => VetHospitalController.getAdminStats(req, res)));
// Doctor Invite public routes (must come before :id param)
router.get('/vet-hospitals/invites/token/:token', asyncHandler((req: Request, res: Response) => VetHospitalController.getInviteByToken(req, res)));
router.post('/vet-hospitals/invites/decline', asyncHandler((req: Request, res: Response) => VetHospitalController.declineInvite(req, res)));
router.post('/vet-hospitals/invites/accept', asyncHandler((req: Request, res: Response) => VetHospitalController.acceptInvite(req, res)));
router.post('/vet-hospitals/invites/accept-as-me', authMiddleware, asyncHandler((req: Request, res: Response) => VetHospitalController.acceptInviteAsMe(req, res)));
router.get('/vet-hospitals/:id', authMiddleware, asyncHandler((req: Request, res: Response) => VetHospitalController.getHospital(req, res)));
router.put('/vet-hospitals/:id', authMiddleware, validateBody(updateHospitalSchema), asyncHandler((req: Request, res: Response) => VetHospitalController.updateHospital(req, res)));
router.delete('/vet-hospitals/:id', authMiddleware, asyncHandler((req: Request, res: Response) => VetHospitalController.deleteHospital(req, res)));
router.put('/vet-hospitals/:id/verify', authMiddleware, validateBody(verifyHospitalSchema), asyncHandler((req: Request, res: Response) => VetHospitalController.verifyHospital(req, res)));
router.get('/vet-hospitals/:id/stats', authMiddleware, asyncHandler((req: Request, res: Response) => VetHospitalController.getHospitalStats(req, res)));
// Doctors
router.get('/vet-hospitals/:id/doctors', authMiddleware, asyncHandler((req: Request, res: Response) => VetHospitalController.listDoctors(req, res)));
router.post('/vet-hospitals/:id/doctors', authMiddleware, validateBody(addHospitalDoctorSchema), asyncHandler((req: Request, res: Response) => VetHospitalController.addDoctor(req, res)));
router.put('/vet-hospitals/:id/doctors/:doctorId', authMiddleware, validateBody(updateHospitalDoctorSchema), asyncHandler((req: Request, res: Response) => VetHospitalController.updateDoctor(req, res)));
router.delete('/vet-hospitals/:id/doctors/:doctorId', authMiddleware, asyncHandler((req: Request, res: Response) => VetHospitalController.removeDoctor(req, res)));
// Departments
router.get('/vet-hospitals/:id/departments', authMiddleware, asyncHandler((req: Request, res: Response) => VetHospitalController.listDepartments(req, res)));
router.post('/vet-hospitals/:id/departments', authMiddleware, validateBody(createDepartmentSchema), asyncHandler((req: Request, res: Response) => VetHospitalController.createDepartment(req, res)));
router.put('/vet-hospitals/:id/departments/:deptId', authMiddleware, validateBody(updateDepartmentSchema), asyncHandler((req: Request, res: Response) => VetHospitalController.updateDepartment(req, res)));
router.delete('/vet-hospitals/:id/departments/:deptId', authMiddleware, asyncHandler((req: Request, res: Response) => VetHospitalController.deleteDepartment(req, res)));
// Services
router.get('/vet-hospitals/:id/services', authMiddleware, asyncHandler((req: Request, res: Response) => VetHospitalController.listServices(req, res)));
router.post('/vet-hospitals/:id/services', authMiddleware, validateBody(createHospitalServiceSchema), asyncHandler((req: Request, res: Response) => VetHospitalController.addService(req, res)));
router.put('/vet-hospitals/:id/services/:serviceId', authMiddleware, validateBody(updateHospitalServiceSchema), asyncHandler((req: Request, res: Response) => VetHospitalController.updateService(req, res)));
router.delete('/vet-hospitals/:id/services/:serviceId', authMiddleware, asyncHandler((req: Request, res: Response) => VetHospitalController.deleteService(req, res)));
// Hospital Bookings (appointments at this hospital)
router.get('/vet-hospitals/:id/bookings', authMiddleware, asyncHandler((req: Request, res: Response) => VetHospitalController.listHospitalBookings(req, res)));
// Doctor Invites
router.post('/vet-hospitals/:id/invites', authMiddleware, asyncHandler((req: Request, res: Response) => VetHospitalController.inviteDoctor(req, res)));
router.get('/vet-hospitals/:id/invites', authMiddleware, asyncHandler((req: Request, res: Response) => VetHospitalController.listInvites(req, res)));
router.post('/vet-hospitals/:id/leave', authMiddleware, asyncHandler((req: Request, res: Response) => VetHospitalController.leaveClinic(req, res)));
router.post('/vet-hospitals/:id/invites/:inviteId/resend', authMiddleware, asyncHandler((req: Request, res: Response) => VetHospitalController.resendInvite(req, res)));
router.delete('/vet-hospitals/:id/invites/:inviteId', authMiddleware, asyncHandler((req: Request, res: Response) => VetHospitalController.revokeInvite(req, res)));
// Documents (KYC / Compliance)
router.get('/vet-hospitals/admin/pending', authMiddleware, asyncHandler((req: Request, res: Response) => HospitalDocumentController.listPendingVerification(req, res)));
router.get('/vet-hospitals/:id/documents', authMiddleware, asyncHandler((req: Request, res: Response) => HospitalDocumentController.listDocuments(req, res)));
router.get('/vet-hospitals/:id/documents/:docId/file', authMiddleware, asyncHandler((req: Request, res: Response) => HospitalDocumentController.downloadDocument(req, res)));
router.post('/vet-hospitals/:id/documents', authMiddleware, uploadAny.any(), asyncHandler((req: Request, res: Response) => HospitalDocumentController.uploadDocument(req, res)));
router.put('/vet-hospitals/:id/documents/:docId/review', authMiddleware, validateBody(reviewHospitalDocSchema), asyncHandler((req: Request, res: Response) => HospitalDocumentController.reviewDocument(req, res)));

// ─── Practice types (VPR-021): one master list; anyone may read it (it names no one), only an admin changes it ──
router.get('/practice-types', asyncHandler(async (_req: Request, res: Response) => {
  res.set('Cache-Control', 'public, max-age=300');
  res.json({ success: true, data: await PracticeTypeService.list(true) });
}));
router.put('/admin/practice-types/:key', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as AuthRequest;
  res.json({ success: true, data: await PracticeTypeService.update(req.params.key, req.body || {}, authReq.userId!) });
}));

// ─── Vaccine Protocol routes (admin CRUD) ────────────────────
router.get('/admin/vaccine-protocols', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  const { species, category, country, activeOnly } = req.query as Record<string, string>;
  const protocols = await VaccineProtocolService.listProtocols({
    species, category, country, activeOnly: activeOnly !== 'false',
  });
  const stats = await VaccineProtocolService.getProtocolStats();
  res.json({ success: true, data: { protocols, stats } });
}));

router.post('/admin/vaccine-protocols', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as AuthRequest;
  const protocol = await VaccineProtocolService.createProtocol({
    ...req.body, createdBy: authReq.userId,
  });
  res.status(201).json({ success: true, data: protocol });
}));

router.get('/admin/vaccine-protocols/:id', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const protocol = await VaccineProtocolService.getProtocol(req.params.id);
  if (!protocol) return res.status(404).json({ success: false, message: 'Protocol not found' });
  res.json({ success: true, data: protocol });
}));

router.put('/admin/vaccine-protocols/:id', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as AuthRequest;
  const protocol = await VaccineProtocolService.updateProtocol(req.params.id, req.body, authReq.userId);
  res.json({ success: true, data: protocol });
}));

router.patch('/admin/vaccine-protocols/:id/archive', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  await VaccineProtocolService.archiveProtocol(req.params.id);
  res.json({ success: true, message: 'Protocol archived' });
}));

router.patch('/admin/vaccine-protocols/:id/restore', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  await VaccineProtocolService.restoreProtocol(req.params.id);
  res.json({ success: true, message: 'Protocol restored' });
}));

// Regulatory change tracking
router.get('/admin/vaccine-protocols/:id/changes', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const changes = await VaccineProtocolService.getProtocolChangeHistory(req.params.id);
  res.json({ success: true, data: changes });
}));

router.post('/admin/vaccine-protocols/:id/changes', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as AuthRequest;
  const change = await VaccineProtocolService.addProtocolChange({
    protocolId: req.params.id,
    ...req.body,
    changedBy: authReq.userId,
  });
  res.status(201).json({ success: true, data: change });
}));

// VPR-135: a vet's check of each plan's values (its own path: '/admin/vaccine-protocols/:id' above would catch '/checks')
router.get('/admin/vaccine-plan-checks', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await VaccinePlanCheckService.list() });
}));
router.post('/admin/vaccine-plan-checks/:protocolId', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await VaccinePlanCheckService.record(req.params.protocolId, (req as AuthRequest).userId!, req.body || {}) });
}));

// ─── Vaccine protocols - public read (authenticated) ─────────
router.get('/vaccine-protocols', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const { species, category, country } = req.query as Record<string, string>;
  const protocols = await VaccineProtocolService.listProtocols({ species, category, country, activeOnly: true });
  res.json({ success: true, data: protocols });
}));

// ═══════════════════════════════════════════════════════════════════
// Master Data - species, breeds, animal classes, marketplace categories/conditions.
// Public read (active-only, powers dropdowns) + admin CRUD (archive/restore + delete
// blocked while in use). Mirrors the vaccine-protocols route shape above.
// ═══════════════════════════════════════════════════════════════════

// ─── Public read (no auth - powers dropdowns on both authed pages and the
// unauthenticated PublicMarketplace; mirrors GET /settings/public's convention
// for non-sensitive UI config that must load before/without login) ─────────
router.get('/master-data/species', asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await MasterDataService.listSpecies(true) });
}));
// HP-038: the names that mean protected wildlife, so a record screen can say what to do with a rescued one.
router.get('/master-data/wildlife', asyncHandler(async (_req: Request, res: Response) => {
  // note: the admin's wording per language (Admin > Master Data > Protected wildlife); a missing language uses the screen's own
  res.json({ success: true, data: { names: await WildlifeRule.names(), note: await WildlifeAdminService.publicNote() } });
}));
router.get('/master-data/breeds', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await MasterDataService.listBreeds(req.query.speciesId as string | undefined, true) });
}));
router.get('/master-data/animal-classes', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await MasterDataService.listAnimalClasses(req.query.speciesId as string | undefined, true) });
}));
router.get('/master-data/marketplace/categories', asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await MasterDataService.listMarketplaceCategories(true) });
}));
router.get('/master-data/marketplace/conditions', asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await MasterDataService.listMarketplaceConditions(true) });
}));
// States and districts (official LGD list, migration 090): the one list every place picker uses.
router.get('/master-data/reportable-diseases', authMiddleware, asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await ReportableDiseaseService.list(true) });
}));
router.get('/master-data/places/states', asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await PlacesService.states(true) });
}));
router.get('/master-data/places/districts', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await PlacesService.districts(Number(req.query.stateCode), true) });
}));

// ─── Admin: medicines that must not be used in animals (VPR-070) ───
router.get('/admin/master-data/medicine-rules', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await MedicineRuleService.list() });
}));
router.post('/admin/master-data/medicine-rules', authMiddleware, roleMiddleware(['admin']), validateBody(createMedicineRuleSchema), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await MedicineRuleService.create(req.body, (req as AuthRequest).userId!) });
}));
router.put('/admin/master-data/medicine-rules/:id', authMiddleware, roleMiddleware(['admin']), validateBody(updateMedicineRuleSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await MedicineRuleService.update(req.params.id, req.body, (req as AuthRequest).userId!) });
}));

// ─── Antibiotic classes (VPR-072): every signed-in vet reads the list to see the class of what they prescribe; the admin keeps it ───
router.get('/antimicrobials', authMiddleware, roleMiddleware(['veterinarian', 'admin']), asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: (await AntimicrobialService.list()).filter(a => a.isActive) });
}));
router.get('/animals/:animalId/antibiotics', authMiddleware, requireAnimal('params:animalId'), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await AntimicrobialService.animalYear(req.params.animalId) });
}));
router.get('/hospitals/:hospitalId/antibiotic-use', authMiddleware, requireStandaloneDesk, requireClinicDoctor, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await AntimicrobialService.clinicMonth(req.params.hospitalId, String(req.query.month || '')) });
}));
router.get('/admin/master-data/antimicrobials', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await AntimicrobialService.list() });
}));
router.post('/admin/master-data/antimicrobials', authMiddleware, roleMiddleware(['admin']), validateBody(createAntimicrobialSchema), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await AntimicrobialService.create(req.body, (req as AuthRequest).userId!) });
}));
router.put('/admin/master-data/antimicrobials/:id', authMiddleware, roleMiddleware(['admin']), validateBody(updateAntimicrobialSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await AntimicrobialService.update(req.params.id, req.body, (req as AuthRequest).userId!) });
}));

// ─── Admin: diseases that must be reported (VPR-134) ───
// Admin > Master Data > Protected wildlife (owner 2026-12-31): the record note's wording, which species and breeds the law
// protects, and the other names people type for one. No animal id: master data only.
router.get('/admin/master-data/wildlife', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await WildlifeAdminService.adminView() });
}));
router.put('/admin/master-data/wildlife/note', authMiddleware, roleMiddleware(['admin']), validateBody(wildlifeNoteSchema), asyncHandler(async (req: AuthRequest, res: Response) => {
  await WildlifeAdminService.saveNote(req.body.locale, req.body.title, req.body.body, req.userId!);
  res.json({ success: true });
}));
router.put('/admin/master-data/wildlife/names', authMiddleware, roleMiddleware(['admin']), validateBody(wildlifeOtherNameSchema), asyncHandler(async (req: AuthRequest, res: Response) => {
  await WildlifeAdminService.setOtherName(req.body.name, req.body.reason, req.body.active, req.userId!);
  res.json({ success: true });
}));
router.put('/admin/master-data/wildlife/hold', authMiddleware, roleMiddleware(['admin']), validateBody(wildlifeHoldSchema), asyncHandler(async (req: AuthRequest, res: Response) => {
  const data = await WildlifeAdminService.setHold(req.body.kind, req.body.id, req.body.reason || null, req.body.note || null, req.userId!);
  res.json({ success: true, data });
}));
router.get('/admin/master-data/reportable-diseases', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await ReportableDiseaseService.list(false) });
}));
router.post('/admin/master-data/reportable-diseases', authMiddleware, roleMiddleware(['admin']), validateBody(createReportableDiseaseSchema), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await ReportableDiseaseService.create(req.body, (req as AuthRequest).userId!) });
}));
router.put('/admin/master-data/reportable-diseases/:id', authMiddleware, roleMiddleware(['admin']), validateBody(updateReportableDiseaseSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ReportableDiseaseService.update(req.params.id, req.body, (req as AuthRequest).userId!) });
}));

// ─── Admin: Places (keep the LGD list up to date) ───────────────
router.get('/admin/master-data/places/states', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await PlacesService.states(false) });
}));
router.get('/admin/master-data/places/districts', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await PlacesService.districts(Number(req.query.stateCode), false) });
}));
router.post('/admin/master-data/places/districts', authMiddleware, roleMiddleware(['admin']), validateBody(createMasterDistrictSchema), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await PlacesService.addDistrict(req.body) });
}));
router.put('/admin/master-data/places/:kind/:code', authMiddleware, roleMiddleware(['admin']), validateBody(updateMasterPlaceSchema), asyncHandler(async (req: Request, res: Response) => {
  const kind = req.params.kind === 'states' ? 'state' : req.params.kind === 'districts' ? 'district' : null;
  if (!kind) throw new ValidationError('Choose a state or a district.', undefined, 'PLACE_KIND');
  await PlacesService.updatePlace(kind, Number(req.params.code), req.body);
  res.json({ success: true });
}));
router.patch('/admin/master-data/places/:kind/:code/:op', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  const kind = req.params.kind === 'states' ? 'state' : req.params.kind === 'districts' ? 'district' : null;
  if (!kind || !['archive', 'restore'].includes(req.params.op)) throw new ValidationError('Choose a state or a district.', undefined, 'PLACE_KIND');
  await PlacesService.setActive(kind, Number(req.params.code), req.params.op === 'restore');
  res.json({ success: true });
}));

// ─── Admin CRUD: Species ───────────────────────────────────────
router.get('/admin/master-data/species', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await MasterDataService.listSpecies(false) });
}));
router.post('/admin/master-data/species', authMiddleware, roleMiddleware(['admin']), validateBody(createMasterSpeciesSchema), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await MasterDataService.createSpecies(req.body) });
}));
router.put('/admin/master-data/species/:id', authMiddleware, roleMiddleware(['admin']), validateBody(updateMasterSpeciesSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await MasterDataService.updateSpecies(req.params.id, req.body) });
}));
router.patch('/admin/master-data/species/:id/archive', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  await MasterDataService.archiveSpecies(req.params.id);
  res.json({ success: true, message: 'Species archived' });
}));
router.patch('/admin/master-data/species/:id/restore', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  await MasterDataService.restoreSpecies(req.params.id);
  res.json({ success: true, message: 'Species restored' });
}));
router.delete('/admin/master-data/species/:id', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  await MasterDataService.deleteSpecies(req.params.id);
  res.json({ success: true, message: 'Species deleted' });
}));

// ─── Admin CRUD: Breeds ────────────────────────────────────────
router.get('/admin/master-data/breeds', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await MasterDataService.listBreeds(req.query.speciesId as string | undefined, false) });
}));
router.post('/admin/master-data/breeds', authMiddleware, roleMiddleware(['admin']), validateBody(createMasterBreedSchema), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await MasterDataService.createBreed(req.body) });
}));
router.put('/admin/master-data/breeds/:id', authMiddleware, roleMiddleware(['admin']), validateBody(updateMasterBreedSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await MasterDataService.updateBreed(req.params.id, req.body) });
}));
router.patch('/admin/master-data/breeds/:id/archive', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  await MasterDataService.archiveBreed(req.params.id);
  res.json({ success: true, message: 'Breed archived' });
}));
router.patch('/admin/master-data/breeds/:id/restore', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  await MasterDataService.restoreBreed(req.params.id);
  res.json({ success: true, message: 'Breed restored' });
}));
router.delete('/admin/master-data/breeds/:id', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  await MasterDataService.deleteBreed(req.params.id);
  res.json({ success: true, message: 'Breed deleted' });
}));

// ─── Admin CRUD: Animal Classes ────────────────────────────────
router.get('/admin/master-data/animal-classes', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await MasterDataService.listAnimalClasses(req.query.speciesId as string | undefined, false) });
}));
router.post('/admin/master-data/animal-classes', authMiddleware, roleMiddleware(['admin']), validateBody(createMasterAnimalClassSchema), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await MasterDataService.createAnimalClass(req.body) });
}));
router.put('/admin/master-data/animal-classes/:id', authMiddleware, roleMiddleware(['admin']), validateBody(updateMasterAnimalClassSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await MasterDataService.updateAnimalClass(req.params.id, req.body) });
}));
router.patch('/admin/master-data/animal-classes/:id/archive', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  await MasterDataService.archiveAnimalClass(req.params.id);
  res.json({ success: true, message: 'Animal class archived' });
}));
router.patch('/admin/master-data/animal-classes/:id/restore', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  await MasterDataService.restoreAnimalClass(req.params.id);
  res.json({ success: true, message: 'Animal class restored' });
}));
router.delete('/admin/master-data/animal-classes/:id', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  await MasterDataService.deleteAnimalClass(req.params.id);
  res.json({ success: true, message: 'Animal class deleted' });
}));

// ─── Admin CRUD: Marketplace Categories ────────────────────────
router.get('/admin/master-data/marketplace/categories', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await MasterDataService.listMarketplaceCategories(false) });
}));
router.post('/admin/master-data/marketplace/categories', authMiddleware, roleMiddleware(['admin']), validateBody(createMasterMarketplaceCategorySchema), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await MasterDataService.createMarketplaceCategory(req.body) });
}));
router.put('/admin/master-data/marketplace/categories/:id', authMiddleware, roleMiddleware(['admin']), validateBody(updateMasterMarketplaceCategorySchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await MasterDataService.updateMarketplaceCategory(req.params.id, req.body) });
}));
router.patch('/admin/master-data/marketplace/categories/:id/archive', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  await MasterDataService.archiveMarketplaceCategory(req.params.id);
  res.json({ success: true, message: 'Category archived' });
}));
router.patch('/admin/master-data/marketplace/categories/:id/restore', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  await MasterDataService.restoreMarketplaceCategory(req.params.id);
  res.json({ success: true, message: 'Category restored' });
}));
router.delete('/admin/master-data/marketplace/categories/:id', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  await MasterDataService.deleteMarketplaceCategory(req.params.id);
  res.json({ success: true, message: 'Category deleted' });
}));

// ─── Admin CRUD: Marketplace Conditions ────────────────────────
router.get('/admin/master-data/marketplace/conditions', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await MasterDataService.listMarketplaceConditions(false) });
}));
router.post('/admin/master-data/marketplace/conditions', authMiddleware, roleMiddleware(['admin']), validateBody(createMasterMarketplaceConditionSchema), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await MasterDataService.createMarketplaceCondition(req.body) });
}));
router.put('/admin/master-data/marketplace/conditions/:id', authMiddleware, roleMiddleware(['admin']), validateBody(updateMasterMarketplaceConditionSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await MasterDataService.updateMarketplaceCondition(req.params.id, req.body) });
}));
router.patch('/admin/master-data/marketplace/conditions/:id/archive', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  await MasterDataService.archiveMarketplaceCondition(req.params.id);
  res.json({ success: true, message: 'Condition archived' });
}));
router.patch('/admin/master-data/marketplace/conditions/:id/restore', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  await MasterDataService.restoreMarketplaceCondition(req.params.id);
  res.json({ success: true, message: 'Condition restored' });
}));
router.delete('/admin/master-data/marketplace/conditions/:id', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  await MasterDataService.deleteMarketplaceCondition(req.params.id);
  res.json({ success: true, message: 'Condition deleted' });
}));

// ─── Animal vaccine assignment routes ────────────────────────
router.get('/animals/:animalId/vaccine-assignments', authMiddleware, requireAnimal('params:animalId'), asyncHandler(async (req: Request, res: Response) => {
  const assignments = await VaccineProtocolService.getAnimalAssignments(req.params.animalId);
  res.json({ success: true, data: assignments });
}));

router.post('/animals/:animalId/vaccine-assignments', authMiddleware, requireAnimal('params:animalId'), refuseIfDeceased(), asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as AuthRequest;
  const { protocolId, notes } = req.body;
  if (!protocolId) return res.status(400).json({ success: false, message: 'protocolId required' });
  const chosen = await VaccineProtocolService.getProtocol(protocolId);
  if (chosen?.afterBite) throw new CodedError(409, 'HSP_PLAN_AFTER_BITE', 'This rabies plan starts on the day of a bite. Use "It was bitten" on the animal\'s vaccination plan instead.');
  const assignment = await VaccineProtocolService.assignProtocolToAnimal(
    req.params.animalId, protocolId, authReq.userId!, notes
  );
  // Auto-generate schedule rows
  const animalRes = await database.query(
    `SELECT date_of_birth FROM animals WHERE id = $1`, [req.params.animalId]
  );
  await VaccineScheduleService.generateScheduleForAnimal(
    req.params.animalId, protocolId, animalRes.rows[0]?.date_of_birth ?? null
  );
  res.status(201).json({ success: true, data: assignment });
}));

// Rabies after a bite (VPR-135): the course starts on the bite date, chosen by whether the animal had a valid rabies vaccination
router.post('/animals/:animalId/rabies-after-bite', authMiddleware, requireAnimal('params:animalId'), refuseIfDeceased(), asyncHandler(async (req: Request, res: Response) => {
  const r = req as AuthRequest;
  res.status(201).json({ success: true, data: await VaccineScheduleService.startAfterBite(req.params.animalId, r.userId!, req.body?.biteDate, req.body?.vaccinated === true) });
}));

router.patch('/animals/:animalId/vaccine-assignments/:protocolId/waive', authMiddleware, requireAnimal('params:animalId'), asyncHandler(async (req: Request, res: Response) => {
  // Skipping a plan is a health decision: the reason is required and kept (it shows on the passport).
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 3) throw new ValidationError('Say why this plan is being skipped (for example "not needed on this farm" or "vet advised against it").', undefined, 'HSP_SKIP_REASON');
  await VaccineProtocolService.waiverProtocol(req.params.animalId, req.params.protocolId, reason);
  res.json({ success: true, message: 'Protocol waived' });
}));

// ─── Vaccine schedule routes ─────────────────────────────────
router.get('/vaccine-schedule/animal/:animalId', authMiddleware, requireAnimal('params:animalId'), asyncHandler(async (req: Request, res: Response) => {
  const rows = await VaccineScheduleService.getAnimalSchedule(req.params.animalId);
  res.json({ success: true, data: rows });
}));

router.patch('/vaccine-schedule/:scheduleId/administer', authMiddleware, requireRecordAccess('vaccine_schedule', 'scheduleId'), asyncHandler(async (req: Request, res: Response) => {
  const { vaccinationRecordId, administeredAt } = req.body;
  if (!vaccinationRecordId) return res.status(400).json({ success: false, message: 'vaccinationRecordId required' });
  await VaccineScheduleService.markDoseAdministered(
    req.params.scheduleId, vaccinationRecordId, administeredAt || businessToday()
  );
  res.json({ success: true, message: 'Dose marked administered' });
}));

// ─── Vaccination Passport routes ─────────────────────────────
router.get('/vaccination-passport/animal/:animalId', authMiddleware, requireAnimal('params:animalId'), asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as AuthRequest;
  // Pet owners and farmers may only access their own animal's passport
  if (authReq.userRole !== 'admin' && authReq.userRole !== 'veterinarian') {
    const { rows } = await database.query(
      'SELECT owner_id FROM animals WHERE id = $1',
      [req.params.animalId]
    );
    if (!rows[0]) return res.status(404).json({ success: false, message: 'Animal not found' });
    if (rows[0].owner_id !== authReq.userId) {
      return res.status(403).json({ success: false, message: 'Access denied', error: { message: 'Access denied', code: 'ACCESS_DENIED' } });
    }
  }
  const passport = await VaccineScheduleService.getAnimalPassport(req.params.animalId);
  if (!passport) return res.status(404).json({ success: false, message: 'Animal not found' });
  res.json({ success: true, data: passport });
}));

router.get('/vaccination-passport/compliance-summary', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as AuthRequest;
  const { enterpriseId, species } = req.query as Record<string, string>;
  const isAdmin = authReq.userRole === 'admin';
  // A farm's summary only for its team (or a vet the farm has made its farm vet); otherwise the caller's own
  // animals. A vet used to get EVERY owner's compliance figures here.
  if (!isAdmin && enterpriseId) {
    if (!(await FarmAccessService.can(enterpriseId, { userId: authReq.userId!, role: authReq.userRole }, 'read'))) {
      return res.status(403).json({ success: false, message: "You can see this farm's vaccination summary only if you are on its team. Ask the farm owner to add you.", error: { message: "You can see this farm's vaccination summary only if you are on its team. Ask the farm owner to add you.", code: 'VACC_FARM_TEAM_ONLY' } });
    }
  }
  const ownerId = isAdmin || enterpriseId ? undefined : authReq.userId;
  const data = await VaccineScheduleService.getComplianceSummary({
    enterpriseId: enterpriseId || undefined,
    ownerId,
    species: species || undefined,
  });
  res.json({ success: true, data });
}));

// Group vaccination passport - the passport for a batch herd/flock is the group's, not a bird's.
// Farmers/vets/admins may view any group they can see; pet owners are blocked (groups are farm assets).
router.get('/vaccination-passport/group/:groupId', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as AuthRequest;
  // The farm's team (any farm role) or a vet with an appointment for the group; admin. A vet used to see any group.
  const access = await AnimalAccessService.checkGroup({ userId: authReq.userId!, role: authReq.userRole, roles: authReq.userRoles }, req.params.groupId, 'read');
  if (access.found && !access.allowed) {
    return res.status(403).json({ success: false, message: "You can see this group's vaccinations only if you are on its farm team or have an appointment for it. Ask the farm owner.", error: { message: "You can see this group's vaccinations only if you are on its farm team or have an appointment for it. Ask the farm owner.", code: 'VACC_GROUP_TEAM_ONLY' } });
  }
  const passport = await VaccineProtocolService.getGroupVaccinationPassport(req.params.groupId);
  res.json({ success: true, data: passport });
}));

// ─── Certificate log routes ───────────────────────────────────
router.post('/vaccine-certificate-log', authMiddleware, requireAnimal('body:animalId'), asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as AuthRequest;
  const { animalId, vaccinationRecordId, certificateType, fileName } = req.body;
  if (!animalId) return res.status(400).json({ success: false, message: 'animalId required' });
  const entry = await VaccineProtocolService.logCertificateDownload({
    animalId,
    vaccinationRecordId: vaccinationRecordId ?? null,
    generatedBy: authReq.userId!,
    certificateType: certificateType ?? 'single',
    fileName: fileName ?? null,
  });
  res.status(201).json({ success: true, data: entry });
}));

router.get('/vaccine-certificate-log/animal/:animalId', authMiddleware, requireAnimal('params:animalId'), asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as AuthRequest;
  // Pet owners and farmers may only view certificate logs for their own animals
  if (authReq.userRole !== 'admin' && authReq.userRole !== 'veterinarian') {
    const { rows } = await database.query(
      'SELECT owner_id FROM animals WHERE id = $1',
      [req.params.animalId]
    );
    if (rows[0] && rows[0].owner_id !== authReq.userId) {
      return res.status(403).json({ success: false, message: 'Access denied', error: { message: 'Access denied', code: 'ACCESS_DENIED' } });
    }
  }
  const logs = await VaccineProtocolService.getCertificateLogs(req.params.animalId);
  res.json({ success: true, data: logs });
}));

// ─── Role Change Requests ─────────────────────────────────────
// User submits a role change request
router.post('/role-change-requests', authMiddleware, validateBody(roleChangeRequestSchema), asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as any;
  const { requested_role, reason, profile } = req.body;
  const userId = authReq.userId;
  const currentRole = authReq.userRole;
  if (requested_role === currentRole) {
    return res.status(400).json({ success: false, message: 'Requested role is the same as your current role' });
  }
  const existing = await (await import('../utils/database')).default.query(
    `SELECT id FROM role_change_requests WHERE user_id = $1 AND status = 'pending'`, [userId]
  );
  if (existing.rows.length > 0) {
    return res.status(409).json({ success: false, message: 'You already have a pending role change request' });
  }
  // Store role-specific details (validated by roleChangeRequestSchema) so the admin can
  // review + provision the satellite profile on approval. Empty object for non-vet roles.
  const profilePayload = requested_role === 'veterinarian' && profile ? profile : {};
  const result = await (await import('../utils/database')).default.query(
    `INSERT INTO role_change_requests (user_id, "current_role", requested_role, reason, profile_payload)
     VALUES ($1, $2, $3, $4, $5) RETURNING id, status, created_at`,
    [userId, currentRole, requested_role, reason, JSON.stringify(profilePayload)]
  );
  res.status(201).json({ success: true, data: result.rows[0] });
}));

// User views their own role change requests
router.get('/role-change-requests/my', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as any;
  const result = await (await import('../utils/database')).default.query(
    `SELECT r.id, r."current_role" AS "currentRole", r.requested_role AS "requestedRole",
            r.reason, r.status, r.rejection_reason AS "rejectionReason",
            r.reviewed_at AS "reviewedAt", r.created_at AS "createdAt",
            u.first_name || ' ' || u.last_name AS "reviewedBy"
     FROM role_change_requests r
     LEFT JOIN users u ON u.id = r.reviewed_by
     WHERE r.user_id = $1
     ORDER BY r.created_at DESC`,
    [authReq.userId]
  );
  res.json({ success: true, data: result.rows });
}));

// User cancels their own pending request
router.put('/role-change-requests/:id/cancel', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as any;
  const result = await (await import('../utils/database')).default.query(
    `UPDATE role_change_requests SET status = 'cancelled', updated_at = NOW()
     WHERE id = $1 AND user_id = $2 AND status = 'pending' RETURNING id`,
    [req.params.id, authReq.userId]
  );
  if (result.rows.length === 0) return res.status(404).json({ success: false, message: 'Request not found or already processed' });
  res.json({ success: true });
}));

// Admin lists all role change requests
router.get('/admin/role-change-requests', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  const { status = 'pending' } = req.query;
  const result = await (await import('../utils/database')).default.query(
    `SELECT r.id, r."current_role" AS "currentRole", r.requested_role AS "requestedRole",
            r.reason, r.profile_payload AS "profilePayload", r.created_at AS "createdAt",
            u.first_name || ' ' || u.last_name AS "userName",
            u.email AS "userEmail", u.unique_id AS "uniqueId",
            r.rejection_reason AS "rejectionReason", r.reviewed_at AS "reviewedAt",
            rev.first_name || ' ' || rev.last_name AS "reviewedBy"
     FROM role_change_requests r
     JOIN users u ON u.id = r.user_id
     LEFT JOIN users rev ON rev.id = r.reviewed_by
     WHERE r.status = $1
     ORDER BY r.created_at ASC`,
    [status]
  );
  res.json({ success: true, data: result.rows });
}));

// Admin approves a role change request
router.put('/admin/role-change-requests/:id/approve', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as any;
  const db = (await import('../utils/database')).default;
  const rcrResult = await db.query(
    `SELECT r.*, u.id AS "uid" FROM role_change_requests r JOIN users u ON u.id = r.user_id WHERE r.id = $1`,
    [req.params.id]
  );
  if (rcrResult.rows.length === 0) return res.status(404).json({ success: false, message: 'Request not found' });
  const rcr = rcrResult.rows[0];
  if (rcr.status !== 'pending') return res.status(400).json({ success: false, message: 'Request is no longer pending' });

  // Provision the role's satellite profile in the SAME transaction as the role flip, so a
  // user approved into 'veterinarian' always gets a vet_profiles row and is immediately
  // visible/bookable in Find Doctor (which INNER JOINs vet_profiles). The verified mark needs a recorded register
  // check (mirrors AdminService.approveUser).
  await db.transaction(async (client: any) => {
    await client.query(`UPDATE users SET role = $1, updated_at = NOW() WHERE id = $2`, [rcr.requested_role, rcr.uid]);

    if (rcr.requested_role === 'veterinarian') {
      const p = rcr.profile_payload || {};
      await client.query(
        `INSERT INTO vet_profiles
           (user_id, license_number, specializations, qualifications, years_of_experience,
            clinic_name, consultation_fee, is_verified, is_available)
         VALUES ($1, $2, $3, $4, $5, $6, $7, false, true)
         ON CONFLICT (user_id) DO UPDATE SET
           is_verified         = vet_profiles.is_verified AND (EXCLUDED.license_number = '' OR EXCLUDED.license_number IS NOT DISTINCT FROM vet_profiles.license_number),
           license_number      = COALESCE(NULLIF(EXCLUDED.license_number, ''), vet_profiles.license_number),
           specializations     = CASE WHEN cardinality(EXCLUDED.specializations) > 0 THEN EXCLUDED.specializations ELSE vet_profiles.specializations END,
           qualifications      = CASE WHEN cardinality(EXCLUDED.qualifications) > 0 THEN EXCLUDED.qualifications ELSE vet_profiles.qualifications END,
           years_of_experience = GREATEST(EXCLUDED.years_of_experience, vet_profiles.years_of_experience),
           clinic_name         = COALESCE(NULLIF(EXCLUDED.clinic_name, ''), vet_profiles.clinic_name),
           consultation_fee    = CASE WHEN EXCLUDED.consultation_fee > 0 THEN EXCLUDED.consultation_fee ELSE vet_profiles.consultation_fee END,
           is_available        = true,
           updated_at          = NOW()`,
        [
          rcr.uid,
          (p.licenseNumber || '').toString().trim(),
          Array.isArray(p.specializations) ? p.specializations : [],
          Array.isArray(p.qualifications) ? p.qualifications : [],
          Number(p.yearsOfExperience) || 0,
          (p.clinicName || '').toString().trim(),
          Number(p.consultationFee) || 0,
        ]
      );
      const council = String(req.body?.registerCouncil || '').trim().slice(0, 150);
      if (council) {
        await client.query(
          `UPDATE vet_profiles SET is_verified = true, license_council = $2, license_checked_by = $3, license_checked_at = NOW() WHERE user_id = $1 AND COALESCE(license_number, '') <> ''`,
          [rcr.uid, council, (req as any).userId]);
      }
    }

    await client.query(
      `UPDATE role_change_requests SET status = 'approved', reviewed_by = $1, reviewed_at = NOW(), updated_at = NOW() WHERE id = $2`,
      [authReq.userId, req.params.id]
    );
  });
  if (rcr.requested_role === 'veterinarian') {
    await PracticeService.ensureOwn(rcr.uid).catch((err: any) => logger.error('Practice could not be prepared on role change', { userId: rcr.uid, error: err.message }));
  }
  res.json({ success: true, message: 'Role change approved. User must re-login to receive new permissions.' });
}));

// Admin rejects a role change request
router.put('/admin/role-change-requests/:id/reject', authMiddleware, roleMiddleware(['admin']), validateBody(rejectRoleChangeSchema), asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as any;
  const { rejection_reason } = req.body;
  const db = (await import('../utils/database')).default;
  const rcrResult = await db.query(`SELECT id, status FROM role_change_requests WHERE id = $1`, [req.params.id]);
  if (rcrResult.rows.length === 0) return res.status(404).json({ success: false, message: 'Request not found' });
  if (rcrResult.rows[0].status !== 'pending') return res.status(400).json({ success: false, message: 'Request is no longer pending' });
  await db.query(
    `UPDATE role_change_requests SET status = 'rejected', reviewed_by = $1, reviewed_at = NOW(), rejection_reason = $2, updated_at = NOW() WHERE id = $3`,
    [authReq.userId, rejection_reason, req.params.id]
  );
  res.json({ success: true });
}));


// ─── Clinic desk: find an animal already on the platform (VPR-040..044) ─────
// Layer 1 (VPR-026): the practice gate. A doctor of a standalone clinic, still serving there; the service then returns
// only what THIS clinic wrote, whichever animal is named.
const requirePracticeRecords = asyncHandler(async (req: Request, res: Response, next: any) => {
  const r = await database.query(
    `SELECT 1 FROM hospital_doctors d JOIN vet_hospitals h ON h.id = d.hospital_id
      WHERE d.hospital_id = $1 AND d.doctor_id = $2 AND d.is_active = true AND (d.ends_at IS NULL OR d.ends_at > NOW())
        AND h.is_active = true AND h.is_network_branch IS NOT TRUE
        AND NOT EXISTS (SELECT 1 FROM hospital_network_hospitals j WHERE j.hospital_id = h.id AND j.is_active = true)`,
    [req.params.hospitalId, (req as AuthRequest).userId]);
  if (!r.rows.length) throw new CodedError(403, 'HOSP_NOT_MEMBER', 'You are not a member of this hospital');
  next();
});

router.get('/hospitals/:hospitalId/past-patients', authMiddleware, requirePracticeRecords, asyncHandler(async (req: Request, res: Response) => {
  const data = await PracticeRecordsService.patients(req.params.hospitalId, String(req.query.q || '').slice(0, 100), Number(req.query.page) || 1, (req as AuthRequest).userId!, Number(req.query.quietMonths) || 0);
  res.json({ success: true, data });
}));

router.get('/hospitals/:hospitalId/past-patients/export', authMiddleware, requirePracticeRecords, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await PracticeRecordsService.exportPatients(req.params.hospitalId, (req as AuthRequest).userId!) });
}));

router.get('/hospitals/:hospitalId/past-patients/:animalId/records', authMiddleware, requirePracticeRecords, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await PracticeRecordsService.records(req.params.hospitalId, req.params.animalId, (req as AuthRequest).userId!) });
}));

// VPR-049: the clinic sees two records of one animal and asks the owner; only the owner puts them together. Both animals
// must be in the clinic's care now (the animal gate) and both its patients, of one owner (the service).
router.get('/hospitals/:hospitalId/past-patients/:animalId/twins', authMiddleware, requirePracticeRecords, requireAnimal('params:animalId'), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await AnimalMergeService.clinicTwins(req.params.hospitalId, req.params.animalId) });
}));
router.post('/hospitals/:hospitalId/merge-proposals', authMiddleware, requirePracticeRecords, requireAnimalRefs('animalId', 'otherId'), asyncHandler(async (req: Request, res: Response) => {
  const b = req.body || {};
  res.json({ success: true, data: await AnimalMergeService.propose(req.params.hospitalId, (req as AuthRequest).userId!, String(b.animalId || ''), String(b.otherId || ''), String(b.reason || '')) });
}));

router.get('/hospitals/:hospitalId/desk/lookup', authMiddleware, requireStandaloneOnly, asyncHandler(async (req: Request, res: Response) => {
  const data = await DeskLookupService.lookup(req.params.hospitalId, (req as AuthRequest).userId!, String(req.query.q || ''));
  res.json({ success: true, data });
}));

// The day's appointments for whoever runs the desk (VPR-095)
router.get('/hospitals/:hospitalId/desk/appointments', authMiddleware, requireStandaloneOnly, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicDayService.appointments(req.params.hospitalId, req.query.day === 'tomorrow' ? 'tomorrow' : 'today') });
}));

// A vet's own recheck list (VPR-096): only animals this vet asked to see again; the service takes the vet from the token
router.get('/vet/rechecks', authMiddleware, roleMiddleware(['veterinarian']), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await ClinicDayService.rechecks((req as AuthRequest).userId!) });
}));
// The gate is the service's own list: this vet, this animal, a recheck this vet asked for. The visit may have ended, so requireAnimal would refuse a real one.
router.post('/vet/rechecks/remind', authMiddleware, roleMiddleware(['veterinarian']), asyncHandler(async (req: Request, res: Response) => {
  await ClinicDayService.remindRecheck((req as AuthRequest).userId!, String(req.body?.recheckOf || ''));
  res.json({ success: true });
}));

// VPR-055: the desk adds who the owner is of an emergency animal it registered without one
router.put('/hospitals/:hospitalId/desk/emergency-owners/:ownerId', authMiddleware, requireStandaloneOnly, asyncHandler(async (req: Request, res: Response) => {
  const b = req.body || {};
  const DeskAccountService = (await import('../services/DeskAccountService')).default;
  res.json({ success: true, data: await DeskAccountService.nameUnknownOwner(req.params.hospitalId, req.params.ownerId, { name: String(b.name || '').slice(0, 200), phone: b.phone ? String(b.phone).slice(0, 20) : undefined, email: b.email ? String(b.email).slice(0, 255) : undefined }) });
}));

router.post('/hospitals/:hospitalId/desk/check-in', authMiddleware, requireStandaloneOnly, asyncHandler(async (req: Request, res: Response) => {
  const data = await DeskLookupService.checkIn(req.params.hospitalId, (req as AuthRequest).userId!, req.body?.ticket);
  res.json({ success: true, data });
}));

router.get('/animals/:id/access', authMiddleware, requireAnimal('params:id'), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await WhoCanSeeService.list({ userId: (req as AuthRequest).userId!, role: (req as AuthRequest).userRole, roles: (req as AuthRequest).userRoles }, req.params.id) });
}));

router.post('/animals/:id/clinic-visits/:hospitalId/stop', authMiddleware, requireAnimal('params:id'), asyncHandler(async (req: Request, res: Response) => {
  await WhoCanSeeService.stop({ userId: (req as AuthRequest).userId!, role: (req as AuthRequest).userRole, roles: (req as AuthRequest).userRoles }, req.params.id, req.params.hospitalId);
  res.json({ success: true });
}));

router.post('/animals/:id/clinic-visits/:hospitalId/refuse', authMiddleware, requireAnimal('params:id'), asyncHandler(async (req: Request, res: Response) => {
  await DeskLookupService.refuseVisit(req.params.id, req.params.hospitalId, (req as AuthRequest).userId!);
  res.json({ success: true });
}));

export default router;
