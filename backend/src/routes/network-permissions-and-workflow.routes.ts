import { Router, Request, Response } from 'express';
import { requireAnimal, requireRecordAccess, requireFarmRecord, requireOwnChatSession, requireFarm, requireBodyFarm } from '../middleware/recordAccess';
import { authMiddleware, roleMiddleware, validateBody, AuthRequest } from '../middleware/auth';
import { requireNetworkAccess, resolveNetworkAccess } from '../middleware/networkAccess';
import { requireAnimalAccess, requireEnterpriseAccess } from '../middleware/hospitalDataIsolation';
import { asyncHandler } from '../utils/errorHandler';
import database from '../utils/database';
import { emitRoleRefresh } from '../utils/socketIO';
import { uploadAny } from '../middleware/upload';
import NetworkRolePermissionService from '../services/NetworkRolePermissionService';
import MedicalRecordController from '../controllers/MedicalRecordController';
import StaffWorkflowController from '../controllers/StaffWorkflowController';
import Tier2Controller from '../controllers/Tier2Controller';
import Tier3Controller from '../controllers/Tier3Controller';
import BatchShareService from '../services/BatchShareService';
import Tier4Controller from '../controllers/Tier4Controller';
import { CLINIC_DOCTOR_SQL, CLINIC_POSITION_SQL, CLINIC_STAFF_VET_SQL, CLINIC_STANDALONE_SQL } from '../services/ClinicRoleMatrix';
import { sendCaughtError } from '../utils/errorHandler';
import {
  updateNetworkRolePermissionSchema, resetNetworkRolePermissionsSchema,
  createObservationSchema, resolveObservationSchema,
  createBreedingRecordSchema, updateBreedingRecordSchema,
  createFeedSchema, updateFeedSchema, restockFeedSchema,
  createComplianceDocSchema, updateComplianceDocSchema,
  createFinancialRecordSchema, updateFinancialRecordSchema,
  createAlertRuleSchema, updateAlertRuleSchema, toggleAlertRuleSchema,
  createPredictionSchema, resolvePredictionSchema, createOutbreakZoneSchema,
  createGeneticProfileSchema, updateGeneticProfileSchema, createPairRecommendationSchema,
  createSensorSchema, updateSensorSchema, recordSensorReadingSchema,
  createBatchSchema, updateBatchSchema, createTraceabilityEventSchema, shareBatchSchema,
  createTaskSchema, updateTaskSchema, createShiftSchema, updateShiftSchema,
  createReportTemplateSchema, updateReportTemplateSchema, generateReportSchema,
  createChatSessionSchema, sendChatMessageSchema, checkDrugInteractionsSchema, analyzeSymptomsSchema,
  createDigitalTwinSchema, updateDigitalTwinSchema, runSimulationSchema,
} from '../middleware/validation';

const router = Router();

// ─── Network Role Permissions (admin-configurable, per-network) ───────────────
router.get('/admin/network-role-permissions', authMiddleware, roleMiddleware(['admin']), asyncHandler(async (req: Request, res: Response) => {
  const { networkId } = req.query;
  if (!networkId || typeof networkId !== 'string') {
    return res.status(400).json({ success: false, message: 'Choose a network first, then try again.', error: { message: 'Choose a network first, then try again.', code: 'HN_CHOOSE_NETWORK' } });
  }
  const matrix = await NetworkRolePermissionService.getMatrix(networkId);
  const metadata = NetworkRolePermissionService.getMetadata();
  res.json({ success: true, data: { matrix, metadata } });
}));

router.put('/admin/network-role-permissions', authMiddleware, roleMiddleware(['admin']), validateBody(updateNetworkRolePermissionSchema), asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as AuthRequest;
  const { networkId, networkRole, action, isEnabled } = req.body;
  await NetworkRolePermissionService.updatePermission(networkId, networkRole, action, isEnabled, authReq.userId!);
  res.json({ success: true, message: `Network permission '${action}' for '${networkRole}' set to ${isEnabled}` });
}));

router.post('/admin/network-role-permissions/reset', authMiddleware, roleMiddleware(['admin']), validateBody(resetNetworkRolePermissionsSchema), asyncHandler(async (req: Request, res: Response) => {
  const { networkId, networkRole } = req.body;
  await NetworkRolePermissionService.resetToDefaults(networkId, networkRole);
  const matrix = await NetworkRolePermissionService.getMatrix(networkId);
  res.json({ success: true, data: { matrix }, message: networkRole ? `Network permissions reset for ${networkRole}` : 'All network role permissions reset to defaults' });
}));

// ─── Network Custom Roles CRUD ─────────────────────────────────────────────────

// viewNetworkDetails is held by all five network roles, so this preserves the
// previous "any active member" behaviour exactly while picking up the expiry
// check, the admin-configurable matrix and the 404-for-non-members that the
// hand-rolled query did not have.
router.get('/hospital-networks/:id/roles', authMiddleware, requireNetworkAccess('viewNetworkDetails'), asyncHandler(async (req: Request, res: Response) => {
  try {
    const roles = await NetworkRolePermissionService.getNetworkRoles(req.params.id);
    res.json({ success: true, data: roles });
  } catch (err: any) {
    sendCaughtError(res, err);
  }
}));

// BEHAVIOUR CHANGE: the hand-rolled check admitted hospital_director, but the
// permission matrix sets manageRolePermissions=false for that role. Creating a
// custom role IS managing role permissions, so the inline list was granting a
// capability the declared matrix denies. Deferring to the matrix removes that
// escalation; a network that genuinely wants directors to manage roles can now
// grant it there, which the hardcoded list never allowed.
router.post('/hospital-networks/:id/roles', authMiddleware, requireNetworkAccess('manageRolePermissions'), asyncHandler(async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const { roleKey, displayName, description, baseTemplate, icon } = req.body;
    if (!roleKey || !displayName || !baseTemplate) {
      res.status(400).json({ success: false, message: 'Give the role a name and choose the role it starts from.', error: { message: 'Give the role a name and choose the role it starts from.', code: 'HN_ROLE_FIELDS' } }); return;
    }
    const result = await NetworkRolePermissionService.createCustomRole(req.params.id, {
      roleKey, displayName, description, baseTemplate, icon, createdBy: userId,
    });
    res.status(201).json({ success: true, data: result });
  } catch (err: any) {
    res.status(err.message.includes('reserved') || err.message.includes('unique') ? 400 : 500)
       .json({ success: false, error: err.message });
  }
}));

// Same matrix deferral as the create route above - see the note there.
router.put('/hospital-networks/:id/roles/:roleKey', authMiddleware, requireNetworkAccess('manageRolePermissions'), asyncHandler(async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const { displayName, description, baseTemplate, icon } = req.body;
    await NetworkRolePermissionService.updateCustomRole(req.params.id, req.params.roleKey, {
      displayName, description, baseTemplate, icon, updatedBy: userId,
    });
    res.json({ success: true, message: 'Custom role updated' });
  } catch (err: any) {
    sendCaughtError(res, err);
  }
}));

// corporate_admin is the only role with manageRolePermissions, so this matches
// the previous hardcoded list exactly.
router.delete('/hospital-networks/:id/roles/:roleKey', authMiddleware, requireNetworkAccess('manageRolePermissions'), asyncHandler(async (req: Request, res: Response) => {
  try {
    await NetworkRolePermissionService.deactivateCustomRole(req.params.id, req.params.roleKey);
    res.json({ success: true, message: 'Custom role deactivated' });
  } catch (err: any) {
    sendCaughtError(res, err);
  }
}));

// ═══════════════════════════════════════════════════════════════
// ─── Health Analytics ────────────────────────────────
router.get('/enterprises/:enterpriseId/health/dashboard', authMiddleware, asyncHandler((req: Request, res: Response) => Tier2Controller.getHealthDashboard(req, res)));
router.get('/enterprises/:enterpriseId/health/observations', authMiddleware, asyncHandler((req: Request, res: Response) => Tier2Controller.listObservations(req, res)));
router.post('/enterprises/:enterpriseId/health/observations', authMiddleware, requireFarm(), validateBody(createObservationSchema), asyncHandler((req: Request, res: Response) => Tier2Controller.createObservation(req, res)));
router.patch('/health/observations/:id/resolve', authMiddleware, validateBody(resolveObservationSchema), asyncHandler((req: Request, res: Response) => Tier2Controller.resolveObservation(req, res)));

// ─── Enterprise / Herd Medical Management ────────────
// CRITICAL FIX: Added requireEnterpriseAccess to prevent data exposure by arbitrary enterpriseId
router.get('/enterprises/:enterpriseId/medical-records', authMiddleware, requireFarm(), requireEnterpriseAccess(), asyncHandler((req: Request, res: Response) => MedicalRecordController.listEnterpriseRecords(req, res)));
router.get('/enterprises/:enterpriseId/medical-records/stats', authMiddleware, requireFarm(), requireEnterpriseAccess(), asyncHandler((req: Request, res: Response) => MedicalRecordController.getEnterpriseMedicalStats(req, res)));
router.get('/enterprises/:enterpriseId/vaccinations', authMiddleware, requireFarm(), requireEnterpriseAccess(), asyncHandler((req: Request, res: Response) => MedicalRecordController.listEnterpriseVaccinations(req, res)));

// ─── Breeding & Genetics ────────────────────────────
router.get('/enterprises/:enterpriseId/breeding', authMiddleware, asyncHandler((req: Request, res: Response) => Tier2Controller.listBreedingRecords(req, res)));
router.post('/enterprises/:enterpriseId/breeding', authMiddleware, requireFarm(), validateBody(createBreedingRecordSchema), asyncHandler((req: Request, res: Response) => Tier2Controller.createBreedingRecord(req, res)));
router.put('/breeding/:id', authMiddleware, validateBody(updateBreedingRecordSchema), asyncHandler((req: Request, res: Response) => Tier2Controller.updateBreedingRecord(req, res)));
router.get('/enterprises/:enterpriseId/breeding/upcoming-due', authMiddleware, asyncHandler((req: Request, res: Response) => Tier2Controller.getUpcomingDueDates(req, res)));
router.get('/enterprises/:enterpriseId/breeding/stats', authMiddleware, asyncHandler((req: Request, res: Response) => Tier2Controller.getBreedingStats(req, res)));

// ─── Feed & Inventory ───────────────────────────────
router.get('/enterprises/:enterpriseId/feed', authMiddleware, asyncHandler((req: Request, res: Response) => Tier2Controller.listFeeds(req, res)));
router.post('/enterprises/:enterpriseId/feed', authMiddleware, requireFarm(), validateBody(createFeedSchema), asyncHandler((req: Request, res: Response) => Tier2Controller.createFeed(req, res)));
router.put('/feed/:id', authMiddleware, validateBody(updateFeedSchema), asyncHandler((req: Request, res: Response) => Tier2Controller.updateFeed(req, res)));
router.post('/feed/:id/restock', authMiddleware, validateBody(restockFeedSchema), asyncHandler((req: Request, res: Response) => Tier2Controller.restockFeed(req, res)));
// NUT-260: "Checked - looks dry" on a stored-feed mould caution (the item's own farm decides access, never the body).
router.post('/feed/:id/mould-checked', authMiddleware, asyncHandler((req: Request, res: Response) => Tier2Controller.markFeedMouldChecked(req, res)));
router.delete('/feed/:id', authMiddleware, asyncHandler((req: Request, res: Response) => Tier2Controller.deleteFeed(req, res)));
// Feed given is recorded only in Daily records (migration 063, owner rule: one place). Kept so an old screen gets words, not an error code.
router.get('/enterprises/:enterpriseId/feed/library', authMiddleware, asyncHandler((req: Request, res: Response) => Tier2Controller.feedLibrary(req, res)));
router.get('/enterprises/:enterpriseId/feed/analytics', authMiddleware, asyncHandler((req: Request, res: Response) => Tier2Controller.getFeedAnalytics(req, res)));

// ─── Compliance & Regulatory ────────────────────────
router.get('/enterprises/:enterpriseId/compliance', authMiddleware, asyncHandler((req: Request, res: Response) => Tier2Controller.listComplianceDocs(req, res)));
router.post('/enterprises/:enterpriseId/compliance', authMiddleware, requireFarm(), validateBody(createComplianceDocSchema), asyncHandler((req: Request, res: Response) => Tier2Controller.createComplianceDoc(req, res)));
router.put('/compliance/:id', authMiddleware, validateBody(updateComplianceDocSchema), asyncHandler((req: Request, res: Response) => Tier2Controller.updateComplianceDoc(req, res)));
router.patch('/compliance/:id/verify', authMiddleware, asyncHandler((req: Request, res: Response) => Tier2Controller.verifyComplianceDoc(req, res)));
router.delete('/compliance/:id', authMiddleware, asyncHandler((req: Request, res: Response) => Tier2Controller.deleteComplianceDoc(req, res)));
router.get('/enterprises/:enterpriseId/compliance/summary', authMiddleware, asyncHandler((req: Request, res: Response) => Tier2Controller.getComplianceSummary(req, res)));

// ─── Financial Analytics ────────────────────────────
router.get('/enterprises/:enterpriseId/financial', authMiddleware, asyncHandler((req: Request, res: Response) => Tier2Controller.listFinancialRecords(req, res)));
router.post('/enterprises/:enterpriseId/financial', authMiddleware, requireFarm(), validateBody(createFinancialRecordSchema), asyncHandler((req: Request, res: Response) => Tier2Controller.createFinancialRecord(req, res)));
router.put('/financial/:id', authMiddleware, validateBody(updateFinancialRecordSchema), asyncHandler((req: Request, res: Response) => Tier2Controller.updateFinancialRecord(req, res)));
router.delete('/financial/:id', authMiddleware, asyncHandler((req: Request, res: Response) => Tier2Controller.deleteFinancialRecord(req, res)));
router.get('/enterprises/:enterpriseId/financial/dashboard', authMiddleware, asyncHandler((req: Request, res: Response) => Tier2Controller.getFinancialDashboard(req, res)));

// ─── Smart Alerts ───────────────────────────────────
router.get('/enterprises/:enterpriseId/alerts/rules', authMiddleware, asyncHandler((req: Request, res: Response) => Tier2Controller.listAlertRules(req, res)));
router.post('/enterprises/:enterpriseId/alerts/rules', authMiddleware, requireFarm(), validateBody(createAlertRuleSchema), asyncHandler((req: Request, res: Response) => Tier2Controller.createAlertRule(req, res)));
router.put('/alerts/rules/:id', authMiddleware, requireFarmRecord('alert_rules'), validateBody(updateAlertRuleSchema), asyncHandler((req: Request, res: Response) => Tier2Controller.updateAlertRule(req, res)));
router.delete('/alerts/rules/:id', authMiddleware, requireFarmRecord('alert_rules'), asyncHandler((req: Request, res: Response) => Tier2Controller.deleteAlertRule(req, res)));
router.patch('/alerts/rules/:id/toggle', authMiddleware, requireFarmRecord('alert_rules'), validateBody(toggleAlertRuleSchema), asyncHandler((req: Request, res: Response) => Tier2Controller.toggleAlertRule(req, res)));
router.get('/enterprises/:enterpriseId/alerts/events', authMiddleware, asyncHandler((req: Request, res: Response) => Tier2Controller.listAlertEvents(req, res)));
router.patch('/alerts/events/:id/read', authMiddleware, requireFarmRecord('alert_events'), asyncHandler((req: Request, res: Response) => Tier2Controller.markAlertRead(req, res)));
router.patch('/enterprises/:enterpriseId/alerts/events/read-all', authMiddleware, requireFarm(), asyncHandler((req: Request, res: Response) => Tier2Controller.markAllAlertsRead(req, res)));
router.patch('/alerts/events/:id/acknowledge', authMiddleware, requireFarmRecord('alert_events'), asyncHandler((req: Request, res: Response) => Tier2Controller.acknowledgeAlert(req, res)));
router.post('/enterprises/:enterpriseId/alerts/run-checks', authMiddleware, asyncHandler((req: Request, res: Response) => Tier2Controller.runAlertChecks(req, res)));

// ═══════════════════════════════════════════════════════════════

// ─── AI Disease Prediction & Outbreak Mapping ────────
router.get('/enterprises/:enterpriseId/disease-predictions/dashboard', authMiddleware, asyncHandler((req: Request, res: Response) => Tier3Controller.getRiskDashboard(req, res)));
router.get('/enterprises/:enterpriseId/disease-predictions', authMiddleware, asyncHandler((req: Request, res: Response) => Tier3Controller.listPredictions(req, res)));
router.post('/enterprises/:enterpriseId/disease-predictions', authMiddleware, requireFarm(), validateBody(createPredictionSchema), asyncHandler((req: Request, res: Response) => Tier3Controller.createPrediction(req, res)));
router.patch('/disease-predictions/:id/resolve', authMiddleware, requireFarmRecord('disease_predictions'), validateBody(resolvePredictionSchema), asyncHandler((req: Request, res: Response) => Tier3Controller.resolvePrediction(req, res)));
router.get('/enterprises/:enterpriseId/outbreak-zones', authMiddleware, asyncHandler((req: Request, res: Response) => Tier3Controller.listOutbreakZones(req, res)));
router.post('/enterprises/:enterpriseId/outbreak-zones', authMiddleware, requireFarm(), validateBody(createOutbreakZoneSchema), asyncHandler((req: Request, res: Response) => Tier3Controller.createOutbreakZone(req, res)));
router.patch('/outbreak-zones/:id/resolve', authMiddleware, requireFarmRecord('outbreak_zones'), asyncHandler((req: Request, res: Response) => Tier3Controller.resolveOutbreakZone(req, res)));

// ─── Genomic Lineage & Genetic Diversity ────────────
router.get('/enterprises/:enterpriseId/genetic-profiles', authMiddleware, asyncHandler((req: Request, res: Response) => Tier3Controller.listGeneticProfiles(req, res)));
router.post('/enterprises/:enterpriseId/genetic-profiles', authMiddleware, requireFarm(), validateBody(createGeneticProfileSchema), asyncHandler((req: Request, res: Response) => Tier3Controller.createGeneticProfile(req, res)));
router.put('/genetic-profiles/:id', authMiddleware, requireFarmRecord('genetic_profiles'), validateBody(updateGeneticProfileSchema), asyncHandler((req: Request, res: Response) => Tier3Controller.updateGeneticProfile(req, res)));
router.get('/genetic-profiles/:animalId/lineage-tree', authMiddleware, requireAnimal('params:animalId'), asyncHandler((req: Request, res: Response) => Tier3Controller.getLineageTree(req, res)));
router.get('/enterprises/:enterpriseId/lineage-pairs', authMiddleware, asyncHandler((req: Request, res: Response) => Tier3Controller.listPairRecommendations(req, res)));
router.post('/enterprises/:enterpriseId/lineage-pairs', authMiddleware, requireFarm(), validateBody(createPairRecommendationSchema), asyncHandler((req: Request, res: Response) => Tier3Controller.createPairRecommendation(req, res)));
router.get('/enterprises/:enterpriseId/genetic-dashboard', authMiddleware, asyncHandler((req: Request, res: Response) => Tier3Controller.getGeneticDashboard(req, res)));

// ─── IoT Sensor Integration ─────────────────────────
router.get('/enterprises/:enterpriseId/iot/dashboard', authMiddleware, asyncHandler((req: Request, res: Response) => Tier3Controller.getSensorDashboard(req, res)));
router.get('/enterprises/:enterpriseId/iot/sensors', authMiddleware, asyncHandler((req: Request, res: Response) => Tier3Controller.listSensors(req, res)));
router.post('/enterprises/:enterpriseId/iot/sensors', authMiddleware, requireFarm('enterpriseId', 'manage_farm'), validateBody(createSensorSchema), asyncHandler((req: Request, res: Response) => Tier3Controller.createSensor(req, res)));
router.put('/iot/sensors/:id', authMiddleware, requireFarmRecord('iot_sensors', 'id', 'manage_farm'), validateBody(updateSensorSchema), asyncHandler((req: Request, res: Response) => Tier3Controller.updateSensor(req, res)));
router.delete('/iot/sensors/:id', authMiddleware, requireFarmRecord('iot_sensors', 'id', 'manage_farm'), asyncHandler((req: Request, res: Response) => Tier3Controller.deleteSensor(req, res)));
router.post('/enterprises/:enterpriseId/iot/readings', authMiddleware, requireFarm(), validateBody(recordSensorReadingSchema), asyncHandler((req: Request, res: Response) => Tier3Controller.recordSensorReading(req, res)));
router.get('/iot/sensors/:sensorId/readings', authMiddleware, requireFarmRecord('iot_sensors', 'sensorId'), asyncHandler((req: Request, res: Response) => Tier3Controller.listSensorReadings(req, res)));

// ─── Supply Chain & Traceability ─────────────────────
// Supply chain writes need the 'record' right: a farm vet on the team looks only.
router.get('/enterprises/:enterpriseId/supply-chain/dashboard', authMiddleware, asyncHandler((req: Request, res: Response) => Tier3Controller.getSupplyChainDashboard(req, res)));
router.get('/enterprises/:enterpriseId/supply-chain/batches', authMiddleware, asyncHandler((req: Request, res: Response) => Tier3Controller.listBatches(req, res)));
router.post('/enterprises/:enterpriseId/supply-chain/batches', authMiddleware, requireFarm('enterpriseId', 'record'), validateBody(createBatchSchema), asyncHandler((req: Request, res: Response) => Tier3Controller.createBatch(req, res)));
router.put('/supply-chain/batches/:id', authMiddleware, requireFarmRecord('product_batches', 'id', 'record'), validateBody(updateBatchSchema), asyncHandler((req: Request, res: Response) => Tier3Controller.updateBatch(req, res)));
router.get('/enterprises/:enterpriseId/supply-chain/events', authMiddleware, asyncHandler((req: Request, res: Response) => Tier3Controller.listTraceabilityEvents(req, res)));
router.post('/enterprises/:enterpriseId/supply-chain/events', authMiddleware, requireFarm('enterpriseId', 'record'), validateBody(createTraceabilityEventSchema), asyncHandler((req: Request, res: Response) => Tier3Controller.createTraceabilityEvent(req, res)));
router.patch('/supply-chain/events/:id/verify', authMiddleware, requireFarmRecord('traceability_events', 'id', 'record'), asyncHandler((req: Request, res: Response) => Tier3Controller.verifyTraceabilityEvent(req, res)));
router.get('/supply-chain/batches/:batchId/traceability', authMiddleware, requireFarmRecord('product_batches', 'batchId'), asyncHandler((req: Request, res: Response) => Tier3Controller.getBatchTraceability(req, res)));
// Sharing a batch with a buyer (EN-01). Reading the share needs the farm; publishing is owner / manager, in the service.
const actor = (req: Request) => ({ userId: (req as any).userId, role: (req as any).userRole });
router.get('/supply-chain/batches/:batchId/share', authMiddleware, requireFarmRecord('product_batches', 'batchId'), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await BatchShareService.status(req.params.batchId, actor(req)) });
}));
router.post('/supply-chain/batches/:batchId/share', authMiddleware, requireFarmRecord('product_batches', 'batchId'), validateBody(shareBatchSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await BatchShareService.publish(req.params.batchId, { stateCode: req.body.stateCode, districtCode: req.body.districtCode }, actor(req)) });
}));
router.delete('/supply-chain/batches/:batchId/share', authMiddleware, requireFarmRecord('product_batches', 'batchId'), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await BatchShareService.stop(req.params.batchId, actor(req)) });
}));
// The buyer's page: no sign-in (the code is unguessable), built from an allow list, never cached.
router.get('/public/batches/:code', asyncHandler(async (req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: await BatchShareService.publicByCode(req.params.code) });
}));

// ─── Workforce & Task Management ─────────────────────
router.get('/enterprises/:enterpriseId/workforce/dashboard', authMiddleware, asyncHandler((req: Request, res: Response) => Tier3Controller.getWorkforceDashboard(req, res)));
router.get('/enterprises/:enterpriseId/workforce/tasks', authMiddleware, asyncHandler((req: Request, res: Response) => Tier3Controller.listTasks(req, res)));
router.post('/enterprises/:enterpriseId/workforce/tasks', authMiddleware, requireFarm(), validateBody(createTaskSchema), asyncHandler((req: Request, res: Response) => Tier3Controller.createTask(req, res)));
router.put('/workforce/tasks/:id', authMiddleware, requireFarmRecord('workforce_tasks'), validateBody(updateTaskSchema), asyncHandler((req: Request, res: Response) => Tier3Controller.updateTask(req, res)));
router.delete('/workforce/tasks/:id', authMiddleware, requireFarmRecord('workforce_tasks'), asyncHandler((req: Request, res: Response) => Tier3Controller.deleteTask(req, res)));
router.get('/enterprises/:enterpriseId/workforce/shifts', authMiddleware, asyncHandler((req: Request, res: Response) => Tier3Controller.listShifts(req, res)));
router.post('/enterprises/:enterpriseId/workforce/shifts', authMiddleware, requireFarm(), validateBody(createShiftSchema), asyncHandler((req: Request, res: Response) => Tier3Controller.createShift(req, res)));
router.put('/workforce/shifts/:id', authMiddleware, requireFarmRecord('shift_schedules'), validateBody(updateShiftSchema), asyncHandler((req: Request, res: Response) => Tier3Controller.updateShift(req, res)));
router.patch('/workforce/shifts/:id/check-in', authMiddleware, requireFarmRecord('shift_schedules'), asyncHandler((req: Request, res: Response) => Tier3Controller.checkInShift(req, res)));
router.patch('/workforce/shifts/:id/check-out', authMiddleware, requireFarmRecord('shift_schedules'), asyncHandler((req: Request, res: Response) => Tier3Controller.checkOutShift(req, res)));
router.delete('/workforce/shifts/:id', authMiddleware, requireFarmRecord('shift_schedules'), asyncHandler((req: Request, res: Response) => Tier3Controller.deleteShift(req, res)));

// ─── Staff & Workflow Management ─────────────────────
// Animal Search & Medical Summary (for workflow integration)
// Walk-in intake search is for clinical staff only (it used to answer any signed-in user).
// It finds the chosen hospital's OWN patients only. A hospital is named only by someone who works for it (or its network);
// with none named, the search covers the hospitals the person works for. Only a platform admin searches everything.
router.get('/workflow/animals/search', authMiddleware, roleMiddleware(['veterinarian', 'hospital_staff', 'corporate_admin', 'admin']), asyncHandler(async (req: Request, res: Response) => {
  const hospitalId = req.query.hospitalId;
  if (hospitalId !== undefined && hospitalId !== '') {
    if (typeof hospitalId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(hospitalId)) {
      return res.json({ data: [] });
    }
    req.params.hospitalId = hospitalId;
    if (!await checkInpatientNetworkAccess(req, res)) return;
  }
  return StaffWorkflowController.searchAnimals(req, res);
}));
// Owner-approved fix 2026-11-22: this had no check at all - any signed-in user could read any animal's summary.
router.get('/workflow/animals/:animalId/medical-summary', authMiddleware, requireAnimalAccess('params:animalId', 'workflow_summary'), requireAnimal('params:animalId'), asyncHandler((req: Request, res: Response) => StaffWorkflowController.getAnimalMedicalSummary(req, res)));
// Staff Positions
router.get('/hospitals/:hospitalId/staff', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  if (!await checkInpatientNetworkAccess(req, res)) return;
  return StaffWorkflowController.listStaffPositions(req, res);
}));
router.post('/hospitals/:hospitalId/staff', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  if (!await checkInpatientNetworkAccess(req, res)) return;
  if (!await ownerChangesStandaloneTeam(req, res, '$1', req.params.hospitalId)) return;
  if (!await standaloneTeamUsesInvitations(res, req.params.hospitalId)) return;
  return StaffWorkflowController.addStaffPosition(req, res);
}));
router.put('/staff-positions/:id', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  if (!await checkResourceNetworkAccess(req, res, 'staff_positions')) return;
  if (!await ownerChangesStandaloneTeam(req, res, '(SELECT hospital_id FROM staff_positions WHERE id = $1)', req.params.id)) return;
  return StaffWorkflowController.updateStaffPosition(req, res);
}));
router.delete('/staff-positions/:id', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  if (!await checkResourceNetworkAccess(req, res, 'staff_positions')) return;
  if (!await ownerChangesStandaloneTeam(req, res, '(SELECT hospital_id FROM staff_positions WHERE id = $1)', req.params.id)) return;
  return StaffWorkflowController.removeStaffPosition(req, res);
}));
// Appointment Queue
router.get('/hospitals/:hospitalId/queue', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  if (!await checkInpatientNetworkAccess(req, res)) return;
  // the desk sees who is waiting, not what the triage found
  (req as any).hideClinical = await isNotClinicalHere(req, '$1', req.params.hospitalId, true, true);
  return StaffWorkflowController.getQueue(req, res);
}));
router.post('/hospitals/:hospitalId/queue/check-in', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  if (!await checkInpatientNetworkAccess(req, res)) return;
  return StaffWorkflowController.checkInToQueue(req, res);
}));
router.patch('/queue/:id/triage', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  if (!await checkResourceNetworkAccess(req, res, 'appointment_queue')) return;
  if (!await mayDoClinical(req, res, '(SELECT hospital_id FROM appointment_queue WHERE id = $1)', req.params.id, true)) return;
  return StaffWorkflowController.triagePatient(req, res);
}));
router.patch('/queue/:id/status', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  if (!await checkResourceNetworkAccess(req, res, 'appointment_queue')) return;
  if (req.body?.status !== 'no_show' && !await mayDoClinical(req, res, '(SELECT hospital_id FROM appointment_queue WHERE id = $1)', req.params.id, req.body?.status === 'in_triage')) return;
  (req as any).hideClinical = await isNotClinicalHere(req, '(SELECT hospital_id FROM appointment_queue WHERE id = $1)', req.params.id, true, true);
  return StaffWorkflowController.updateQueueStatus(req, res);
}));
router.get('/hospitals/:hospitalId/queue/stats', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  if (!await checkInpatientNetworkAccess(req, res)) return;
  return StaffWorkflowController.getQueueStats(req, res);
}));
// Clinical Workflow
router.get('/hospitals/:hospitalId/workflow/dashboard', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  if (!await checkInpatientNetworkAccess(req, res)) return;
  if (!await mayDoClinical(req, res, '$1', req.params.hospitalId)) return;
  return StaffWorkflowController.getWorkflowDashboard(req, res);
}));
router.get('/hospitals/:hospitalId/workflow/cases', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  if (!await checkInpatientNetworkAccess(req, res)) return;
  if (!await mayDoClinical(req, res, '$1', req.params.hospitalId)) return;
  return StaffWorkflowController.listWorkflowCases(req, res);
}));
router.post('/hospitals/:hospitalId/workflow/cases', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  if (!await checkInpatientNetworkAccess(req, res)) return;
  if (!await mayDoClinical(req, res, '$1', req.params.hospitalId)) return;
  return StaffWorkflowController.createWorkflowCase(req, res);
}));
router.get('/workflow/cases/:id', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  if (!await checkResourceNetworkAccess(req, res, 'workflow_cases')) return;
  if (!await mayDoClinical(req, res, '(SELECT hospital_id FROM workflow_cases WHERE id = $1)', req.params.id)) return;
  return StaffWorkflowController.getWorkflowCaseDetail(req, res);
}));
router.put('/workflow/cases/:id', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  if (!await checkResourceNetworkAccess(req, res, 'workflow_cases')) return;
  if (!await mayDoClinical(req, res, '(SELECT hospital_id FROM workflow_cases WHERE id = $1)', req.params.id)) return;
  return StaffWorkflowController.updateWorkflowCase(req, res);
}));
router.patch('/workflow/cases/:id/transition', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  if (!await checkResourceNetworkAccess(req, res, 'workflow_cases')) return;
  if (!await mayDoClinical(req, res, '(SELECT hospital_id FROM workflow_cases WHERE id = $1)', req.params.id)) return;
  return StaffWorkflowController.transitionWorkflowStage(req, res);
}));
// Referrals
router.get('/vets/search', authMiddleware, asyncHandler((req: Request, res: Response) => StaffWorkflowController.searchVets(req, res)));
router.get('/hospitals/:hospitalId/referrals', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  if (!await checkInpatientNetworkAccess(req, res)) return;
  if (!await mayDoClinical(req, res, '$1', req.params.hospitalId)) return;
  return StaffWorkflowController.listReferrals(req, res);
}));
router.post('/hospitals/:hospitalId/referrals', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  if (!await checkInpatientNetworkAccess(req, res)) return;
  if (!await mayDoClinical(req, res, '$1', req.params.hospitalId)) return;
  return StaffWorkflowController.createReferral(req, res);
}));
router.patch('/referrals/:id/status', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  if (!await checkResourceNetworkAccess(req, res, 'referrals')) return;
  const onIt = await database.query('SELECT 1 FROM referrals WHERE id = $1 AND (from_vet_id = $2 OR to_vet_id = $2)', [req.params.id, (req as any).userId]);
  if (!onIt.rows.length && !await mayDoClinical(req, res, '(SELECT hospital_id FROM referrals WHERE id = $1)', req.params.id)) return;
  return StaffWorkflowController.updateReferralStatus(req, res);
}));
// Inpatient / Boarding
// Network-aware inpatient access helper - membership check delegated to the same
// resolveNetworkAccess() core used by requireNetworkAccess/ensureNetworkAccess (see
// [[feedback-network-hospital-change-approval]]); only the hospital→network resolution
// is specific to this helper. Non-membership responds 404 (not 403) - anti-enumeration,
// consistent with VetHospitalService's getHospital/listDoctors pattern.
/** A hospital outside any network is still not open to everyone: only its own people (owner, doctors, staff) work on its records. */
async function standaloneHospitalPeople(hospitalId: string, userId: string, res: Response): Promise<boolean> {
  const mine = await database.query(
    `SELECT 1 FROM vet_hospitals h WHERE h.id = $1 AND (h.owner_id = $2
        OR EXISTS (SELECT 1 FROM hospital_doctors d WHERE d.hospital_id = h.id AND d.doctor_id = $2 AND d.is_active = true)
        OR EXISTS (SELECT 1 FROM staff_positions s WHERE s.hospital_id = h.id AND s.user_id = $2 AND s.is_active = true))`,
    [hospitalId, userId]);
  if (mine.rows.length) return true;
  // VPR-226 J2: the person IS on this clinic's team, but the owner's account was closed and the clinic paused with it. Say that,
  // not "a hospital you do not work for": their place comes back by itself if the owner's account is restored.
  const paused = await database.query(
    `SELECT h.name FROM vet_hospitals h WHERE h.id = $1 AND h.paused_by_archive = true
        AND EXISTS (SELECT 1 FROM staff_positions s WHERE s.hospital_id = h.id AND s.user_id = $2 AND s.paused_by_archive = true)`,
    [hospitalId, userId]);
  if (paused.rows.length) {
    const closed = `${paused.rows[0].name} is paused because the owner's account is closed, so its desk and records cannot be opened now. Your place on the team comes back by itself if the owner's account is restored.`;
    res.status(403).json({ success: false, code: 'HSP_CLINIC_PAUSED', message: closed, error: { message: closed, code: 'HSP_CLINIC_PAUSED', params: { name: paused.rows[0].name } } });
    return false;
  }
  const message = 'This belongs to a hospital you do not work for, so nothing was shown or changed. Ask the hospital to add you to its team.';
  res.status(403).json({ success: false, message, error: { message, code: 'HOSPITAL_NOT_YOURS' } });
  return false;
}

/**
 * Changing the team of a clinic outside any network is its owner's decision (or the platform admin's): without this any
 * doctor or staff member could add, change or remove anyone. Network hospitals keep their own rule, unchanged.
 */
// Owner-approved 2026-12-18 (VPR-215): at a clinic outside any network a person joins the team only by accepting an
// invitation, never because someone typed their account id. Network hospitals keep their rules unchanged.
async function standaloneTeamUsesInvitations(res: Response, hospitalId: string): Promise<boolean> {
  const standalone = await database.query(
    `SELECT 1 FROM vet_hospitals h WHERE h.id = $1 AND h.branch_network_id IS NULL AND h.is_network_branch IS NOT TRUE
        AND NOT EXISTS (SELECT 1 FROM hospital_network_hospitals j WHERE j.hospital_id = h.id AND j.is_active = true)`, [hospitalId]);
  if (!standalone.rows.length) return true;
  const message = 'A person joins this clinic\'s team by accepting an invitation, so nobody was added. Send an invitation to their email address from Team.';
  res.status(409).json({ success: false, message, error: { message, code: 'HSP_STAFF_USE_INVITE' } });
  return false;
}

async function ownerChangesStandaloneTeam(req: Request, res: Response, hospitalSql: string, id: string): Promise<boolean> {
  if ((req as any).userRole === 'admin') return true;
  const refused = await database.query(
    `SELECT 1 FROM vet_hospitals h WHERE h.id = ${hospitalSql} AND h.owner_id IS DISTINCT FROM $2
        AND h.branch_network_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM hospital_network_hospitals j WHERE j.hospital_id = h.id AND j.is_active = true)`,
    [id, (req as any).userId]);
  if (!refused.rows.length) return true;
  const message = 'Only the owner of this clinic can add, change or remove its staff, so nothing was changed. Ask the clinic owner to do it.';
  res.status(403).json({ success: false, message, error: { message, code: 'HSP_TEAM_OWNER_ONLY' } });
  return false;
}

/**
 * Clinical work at a clinic outside any network belongs to its vets (the owner and its doctors); a nurse on its staff may
 * also triage, record vitals and see the ward. Any other position, and any position added later, is refused. Front-desk
 * work (finding a patient, check-in, the queue, "did not come") stays open to the whole team. Network hospitals keep
 * their own rules, unchanged.
 */
// `reading`: only to read what was written (the queue's triage notes); the owner-vet may open that to the whole team (VPR-035).
// The rule itself is ClinicRoleMatrix (VPR-162).
async function isNotClinicalHere(req: Request, hospitalSql: string, id: string, nurseToo: boolean, reading = false): Promise<boolean> {
  if ((req as any).userRole === 'admin') return false;
  const refused = await database.query(
    `SELECT 1 FROM vet_hospitals h WHERE h.id = ${hospitalSql} AND ${CLINIC_STANDALONE_SQL('h')}
        AND NOT ${CLINIC_DOCTOR_SQL('h', '$2')}
        AND NOT ${CLINIC_STAFF_VET_SQL('h', '$2')}
        AND NOT ($3::boolean AND ${CLINIC_POSITION_SQL('h', '$2', ['nurse'])})
        AND NOT ($4::boolean AND h.staff_read_clinical = true AND ${CLINIC_POSITION_SQL('h', '$2')})`,
    [id, (req as any).userId, nurseToo, reading]);
  return refused.rows.length > 0;
}

async function mayDoClinical(req: Request, res: Response, hospitalSql: string, id: string, nurseToo = false): Promise<boolean> {
  if (!await isNotClinicalHere(req, hospitalSql, id, nurseToo)) return true;
  const message = 'This is for the clinic\'s vets, so nothing was shown or changed. Ask a vet at the clinic to do it.';
  res.status(403).json({ success: false, message, error: { message, code: 'HSP_CLINIC_VETS_ONLY' } });
  return false;
}

async function checkInpatientNetworkAccess(req: Request, res: Response): Promise<boolean> {
  const userId = (req as any).userId;
  const userRole = (req as any).userRole;
  if (userRole === 'admin') return true;
  const hospitalId = req.params.hospitalId;
  const hospitalRes = await database.query(`SELECT branch_network_id FROM vet_hospitals WHERE id = $1`, [hospitalId]);
  const networkId = hospitalRes.rows[0]?.branch_network_id;
  if (!networkId) return standaloneHospitalPeople(hospitalId, userId, res);
  const result = await resolveNetworkAccess(networkId, userId, userRole);
  if (!result.allowed) {
    res.status(404).json({ success: false, message: 'That hospital was not found. Choose a hospital from your list.', error: { message: 'That hospital was not found. Choose a hospital from your list.', code: 'HSP_NOT_FOUND' } });
    return false;
  }
  return true;
}

/**
 * Same network-membership check as checkInpatientNetworkAccess, but for
 * routes keyed by a resource id (queue entry, workflow case, referral,
 * staff position, inpatient admission) rather than :hospitalId directly -
 * resolves the resource's hospital_id first, then checks membership if that
 * hospital is a network branch. Prevents a staffer from one network reading
 * or mutating another network's operational data by id.
 */
async function checkResourceNetworkAccess(req: Request, res: Response, table: string, idParam: string = 'id'): Promise<boolean> {
  const userRole = (req as any).userRole;
  if (userRole === 'admin') return true;
  const userId = (req as any).userId;
  const resourceId = req.params[idParam];
  const resourceRes = await database.query(
    `SELECT hospital_id${table === 'referrals' ? ', from_vet_id, to_vet_id' : ''} FROM ${table} WHERE id = $1`, [resourceId]);
  const hospitalId = resourceRes.rows[0]?.hospital_id;
  if (table === 'referrals') {
    const r = resourceRes.rows[0];
    if (r && (r.from_vet_id === userId || r.to_vet_id === userId)) return true; // the two doctors on it
    if (!hospitalId) { // a referral with no hospital (or no such referral) is only theirs
      const message = 'Only the doctors on this referral can change it, so nothing was changed. Open the referrals sent by you or to you.';
      res.status(403).json({ success: false, message, error: { message, code: 'REFERRAL_NOT_YOURS' } });
      return false;
    }
  }
  if (!hospitalId) return true; // not found here - let the controller 404 normally
  const hospitalRes = await database.query(`SELECT branch_network_id FROM vet_hospitals WHERE id = $1`, [hospitalId]);
  const networkId = hospitalRes.rows[0]?.branch_network_id;
  if (!networkId) {
    if (!['workflow_cases', 'inpatient_admissions', 'appointment_queue', 'staff_positions', 'referrals'].includes(table)) return true;
    return standaloneHospitalPeople(hospitalId, userId, res);
  }
  const result = await resolveNetworkAccess(networkId, userId, userRole);
  if (!result.allowed) {
    res.status(404).json({ success: false, message: 'That item was not found. It may have been removed. Refresh the list.', error: { message: 'That item was not found. It may have been removed. Refresh the list.', code: 'ADM_ITEM_NOT_FOUND' } });
    return false;
  }
  return true;
}

router.get('/hospitals/:hospitalId/inpatient/dashboard', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  if (!await checkInpatientNetworkAccess(req, res)) return;
  if (!await mayDoClinical(req, res, '$1', req.params.hospitalId, true)) return;
  return StaffWorkflowController.getInpatientDashboard(req, res);
}));
router.get('/hospitals/:hospitalId/inpatient', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  if (!await checkInpatientNetworkAccess(req, res)) return;
  if (!await mayDoClinical(req, res, '$1', req.params.hospitalId, true)) return;
  return StaffWorkflowController.listInpatients(req, res);
}));
router.post('/hospitals/:hospitalId/inpatient/admit', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.on('finish', () => { if (res.statusCode < 300) { emitRoleRefresh('veterinarian', 'inpatients'); emitRoleRefresh('hospital_staff', 'inpatients') } })
  if (!await checkInpatientNetworkAccess(req, res)) return;
  if (!await mayDoClinical(req, res, '$1', req.params.hospitalId)) return;
  return StaffWorkflowController.admitPatient(req, res);
}));
router.patch('/inpatient/:id/status', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.on('finish', () => { if (res.statusCode < 300) { emitRoleRefresh('veterinarian', 'inpatients'); emitRoleRefresh('hospital_staff', 'inpatients') } })
  if (!await checkResourceNetworkAccess(req, res, 'inpatient_admissions')) return;
  if (!await mayDoClinical(req, res, '(SELECT hospital_id FROM inpatient_admissions WHERE id = $1)', req.params.id)) return;
  return StaffWorkflowController.updateInpatientStatus(req, res)
}));
router.post('/inpatient/:id/vitals', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  if (!await checkResourceNetworkAccess(req, res, 'inpatient_admissions')) return;
  if (!await mayDoClinical(req, res, '(SELECT hospital_id FROM inpatient_admissions WHERE id = $1)', req.params.id, true)) return;
  return StaffWorkflowController.addVitalsLog(req, res);
}));
router.put('/inpatient/:id', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.on('finish', () => { if (res.statusCode < 300) { emitRoleRefresh('veterinarian', 'inpatients'); emitRoleRefresh('hospital_staff', 'inpatients') } })
  if (!await checkResourceNetworkAccess(req, res, 'inpatient_admissions')) return;
  if (!await mayDoClinical(req, res, '(SELECT hospital_id FROM inpatient_admissions WHERE id = $1)', req.params.id)) return;
  await StaffWorkflowController.updateInpatientDetails(req, res)
}));
router.get('/animals/:animalId/hospital-visits', authMiddleware, requireAnimalAccess('params:animalId', 'hospital_visits'), requireAnimal('params:animalId'), asyncHandler((req: Request, res: Response) => StaffWorkflowController.getAnimalHospitalVisits(req, res)));

// ─── Report Builder & Export Center ──────────────────
router.get('/enterprises/:enterpriseId/reports/templates', authMiddleware, asyncHandler((req: Request, res: Response) => Tier3Controller.listReportTemplates(req, res)));
router.post('/enterprises/:enterpriseId/reports/templates', authMiddleware, requireFarm(), validateBody(createReportTemplateSchema), asyncHandler((req: Request, res: Response) => Tier3Controller.createReportTemplate(req, res)));
router.put('/reports/templates/:id', authMiddleware, requireFarmRecord('report_templates'), validateBody(updateReportTemplateSchema), asyncHandler((req: Request, res: Response) => Tier3Controller.updateReportTemplate(req, res)));
router.delete('/reports/templates/:id', authMiddleware, requireFarmRecord('report_templates'), asyncHandler((req: Request, res: Response) => Tier3Controller.deleteReportTemplate(req, res)));
router.post('/enterprises/:enterpriseId/reports/generate', authMiddleware, requireFarm(), validateBody(generateReportSchema), asyncHandler((req: Request, res: Response) => Tier3Controller.generateReport(req, res)));
router.get('/enterprises/:enterpriseId/reports/generated', authMiddleware, asyncHandler((req: Request, res: Response) => Tier3Controller.listGeneratedReports(req, res)));
router.get('/reports/:id', authMiddleware, requireFarmRecord('generated_reports'), asyncHandler((req: Request, res: Response) => Tier3Controller.getReport(req, res)));
router.delete('/reports/:id', authMiddleware, requireFarmRecord('generated_reports'), asyncHandler((req: Request, res: Response) => Tier3Controller.deleteReport(req, res)));

// ═══════════════════════════════════════════════════════════════

// ─── AI Veterinary Copilot ──────────────────────────
router.get('/ai-copilot/sessions', authMiddleware, asyncHandler((req: Request, res: Response) => Tier4Controller.listChatSessions(req, res)));
router.post('/ai-copilot/sessions', authMiddleware, requireBodyFarm(), requireAnimal('body:animalId'), validateBody(createChatSessionSchema), asyncHandler((req: Request, res: Response) => Tier4Controller.createChatSession(req, res)));
router.get('/ai-copilot/sessions/:id', authMiddleware, requireOwnChatSession(), asyncHandler((req: Request, res: Response) => Tier4Controller.getChatSession(req, res)));
router.delete('/ai-copilot/sessions/:id', authMiddleware, requireOwnChatSession(), asyncHandler((req: Request, res: Response) => Tier4Controller.deleteChatSession(req, res)));
router.get('/ai-copilot/sessions/:sessionId/messages', authMiddleware, requireOwnChatSession('sessionId'), asyncHandler((req: Request, res: Response) => Tier4Controller.listChatMessages(req, res)));
router.post('/ai-copilot/sessions/:sessionId/messages', authMiddleware, requireOwnChatSession('sessionId'), validateBody(sendChatMessageSchema), asyncHandler((req: Request, res: Response) => Tier4Controller.sendChatMessage(req, res)));
router.post('/ai-copilot/drug-interactions', authMiddleware, validateBody(checkDrugInteractionsSchema), asyncHandler((req: Request, res: Response) => Tier4Controller.checkDrugInteractions(req, res)));
router.post('/ai-copilot/symptom-analysis', authMiddleware, validateBody(analyzeSymptomsSchema), asyncHandler((req: Request, res: Response) => Tier4Controller.analyzeSymptoms(req, res)));
router.post('/ai-copilot/analyze-scan', authMiddleware, uploadAny.single('image'), asyncHandler((req: Request, res: Response) => Tier4Controller.analyzeScan(req, res)));

// ─── Digital Twin & Scenario Simulator ──────────────
router.get('/enterprises/:enterpriseId/digital-twins/dashboard', authMiddleware, asyncHandler((req: Request, res: Response) => Tier4Controller.getDigitalTwinDashboard(req, res)));
router.get('/enterprises/:enterpriseId/digital-twins', authMiddleware, asyncHandler((req: Request, res: Response) => Tier4Controller.listDigitalTwins(req, res)));
router.post('/enterprises/:enterpriseId/digital-twins', authMiddleware, requireFarm(), validateBody(createDigitalTwinSchema), asyncHandler((req: Request, res: Response) => Tier4Controller.createDigitalTwin(req, res)));
router.put('/digital-twins/:id', authMiddleware, requireFarmRecord('digital_twins'), validateBody(updateDigitalTwinSchema), asyncHandler((req: Request, res: Response) => Tier4Controller.updateDigitalTwin(req, res)));
router.delete('/digital-twins/:id', authMiddleware, requireFarmRecord('digital_twins'), asyncHandler((req: Request, res: Response) => Tier4Controller.deleteDigitalTwin(req, res)));
router.get('/enterprises/:enterpriseId/simulations', authMiddleware, asyncHandler((req: Request, res: Response) => Tier4Controller.listSimulations(req, res)));
router.post('/enterprises/:enterpriseId/simulations', authMiddleware, requireFarm(), validateBody(runSimulationSchema), asyncHandler((req: Request, res: Response) => Tier4Controller.runSimulation(req, res)));
router.get('/simulations/:id', authMiddleware, requireFarmRecord('simulation_runs'), asyncHandler((req: Request, res: Response) => Tier4Controller.getSimulation(req, res)));
router.delete('/simulations/:id', authMiddleware, requireFarmRecord('simulation_runs'), asyncHandler((req: Request, res: Response) => Tier4Controller.deleteSimulation(req, res)));


export default router;
