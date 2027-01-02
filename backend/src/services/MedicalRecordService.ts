import { mineByOwnerSql } from './ownerHistory';
import { v4 as uuidv4 } from 'uuid';
import AnimalService from './AnimalService';
import database from '../utils/database';
import { markEnteredByAdmin } from './actAsStamp';
import { CodedError, DatabaseError, NotFoundError, ValidationError } from '../utils/errors';
import { businessToday } from '../utils/businessDate';

/**
 * U22/U23: a health record says what already happened. A date after today (in the clinic's time zone) is a typing slip
 * that would put the record at the top of the history and move reminders; a next-due date before the day given is too.
 */
export function assertHealthDates(given: unknown, nextDue?: unknown): void {
  const day = (v: unknown) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : '');
  const g = day(given), n = day(nextDue);
  if (g && g > businessToday()) {
    throw new CodedError(400, 'MD_DATE_FUTURE', 'This date is after today, so the record was not saved. Enter the day it actually happened.');
  }
  if (g && n && n < g) {
    throw new CodedError(400, 'MD_NEXT_DUE_BEFORE', 'The next due date is before the day it was given, so the record was not saved. Choose a next due date after that day.');
  }
}
import logger from '../utils/logger';
import VaccineProtocolService from './VaccineProtocolService';
import BodyMeasurementService from './BodyMeasurementService';
import { liveBookingSql, grantingConsultationSql, ownerSinceSql } from './vetClientRule';
import { clinicWalkInVisitSql } from './hospitalPatients';
import { lineWithdrawal, itemFor } from './withdrawal/withdrawalMath';

// ─── Interfaces ─────────────────────────────────────────────
export interface MedicalRecord {
  id: string;
  userId: string;
  animalId?: string;
  consultationId?: string;
  veterinarianId?: string;
  recordType: string;
  recordNumber: string;
  title: string;
  content: string;
  severity: string;
  status: string;
  medications: any[];
  attachments: any[];
  isConfidential: boolean;
  followUpDate?: string;
  tags: string[];
  fileUrl?: string;
  createdBy?: string;
  createdAt: Date;
  updatedAt: Date;
  // Joined fields
  ownerName?: string;
  animalName?: string;
  animalUniqueId?: string;
  ownerUniqueId?: string;
  veterinarianName?: string;
}

export interface MedicalRecordCreateDTO {
  animalId?: string;
  consultationId?: string;
  veterinarianId?: string;
  recordType: string;
  title: string;
  content: string;
  severity?: string;
  medications?: any[];
  attachments?: any[];
  isConfidential?: boolean;
  followUpDate?: string;
  tags?: string[];
  fileUrl?: string;
  userId?: string;
}

export interface VaccinationRecord {
  id: string;
  animalId: string;
  vaccineName: string;
  vaccineType?: string;
  batchNumber?: string;
  manufacturer?: string;
  dateAdministered: string;
  nextDueDate?: string;
  administeredBy?: string;
  siteOfAdministration?: string;
  dosage?: string;
  reactionNotes?: string;
  isValid: boolean;
  certificateNumber?: string;
  createdBy?: string;
  createdAt: Date;
  updatedAt: Date;
  administeredByName?: string;
  animalName?: string;
  animalUniqueId?: string;
}

export interface WeightRecord {
  id: string;
  animalId: string;
  weight: number;
  unit: string;
  recordedAt: string;
  recordedBy?: string;
  notes?: string;
  createdAt: Date;
  recordedByName?: string;
}

export interface AllergyRecord {
  id: string;
  animalId: string;
  allergen: string;
  reaction?: string;
  severity: string;
  identifiedDate?: string;
  isActive: boolean;
  notes?: string;
  reportedBy?: string;
  createdAt: Date;
  updatedAt: Date;
  reportedByName?: string;
}

export interface LabResult {
  id: string;
  animalId: string;
  consultationId?: string;
  medicalRecordId?: string;
  testName: string;
  testCategory?: string;
  testDate: string;
  resultValue?: string;
  normalRange?: string;
  unit?: string;
  status: string;
  interpretation?: string;
  labName?: string;
  orderedBy?: string;
  verifiedBy?: string;
  isAbnormal: boolean;
  attachments: any[];
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
  orderedByName?: string;
  verifiedByName?: string;
  animalName?: string;
  animalUniqueId?: string;
}

export interface MedicalAuditEntry {
  id: string;
  recordId: string;
  recordType: string;
  action: string;
  changedBy?: string;
  changedByName?: string;
  oldValues?: any;
  newValues?: any;
  changeReason?: string;
  ipAddress?: string;
  createdAt: Date;
}

export interface MedicalTimeline {
  id: string;
  type: string;
  title: string;
  description: string;
  date: string;
  severity?: string;
  status?: string;
  createdBy?: string;
  createdByName?: string;
  /** What a prescription or the farm's own treatment holds back (milk / eggs and meat through these dates), from the one withdrawal sum. */
  withdrawal?: { milkUntil: string | null; meatUntil: string | null } | null;
  metadata?: any;
}

// ─── Helpers ────────────────────────────────────────────────
// MEDIUM FIX-8: Atomic record_number generation using UUID instead of COUNT(*)+1
// Previous implementation was race-prone: two concurrent creates could generate same MR-000001
async function generateRecordNumber(): Promise<string> {
  try {
    // Use UUID-based number: faster, atomic, no race conditions
    // Format: MR-<first 8 chars of UUID upper case>
    // Examples: MR-A1B2C3D4, MR-F7E8D9CA
    const uuid = uuidv4().substring(0, 8).toUpperCase();
    return `MR-${uuid}`;
  } catch {
    return `MR-${Date.now().toString(36).toUpperCase()}`;
  }
}

async function generateUniqueId(prefix: string, table: string): Promise<string> {
  try {
    const result = await database.query(`SELECT COUNT(*) as count FROM ${table}`);
    const count = parseInt(result.rows[0]?.count || '0', 10) + 1;
    return `${prefix}-${count.toString().padStart(5, '0')}`;
  } catch {
    return `${prefix}-${Date.now().toString(36).toUpperCase()}`;
  }
}

async function logMedicalAudit(
  recordId: string, recordType: string, action: string,
  changedBy: string | undefined, changedByName: string | undefined,
  oldValues?: any, newValues?: any, changeReason?: string, ipAddress?: string
): Promise<void> {
  try {
    await database.query(`
      INSERT INTO medical_record_audit_log (id, record_id, record_type, action, changed_by, changed_by_name, old_values, new_values, change_reason, ip_address, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())
    `, [
      uuidv4(), recordId, recordType, action,
      changedBy || null, changedByName || null,
      oldValues ? JSON.stringify(oldValues) : null,
      newValues ? JSON.stringify(newValues) : null,
      changeReason || null, ipAddress || null
    ]);
  } catch (err) {
    logger.error('Medical audit log failed', { err, recordId, action });
  }
}

// ─── SQL Fragments ──────────────────────────────────────────
const RECORD_SELECT = `
  mr.id, mr.user_id as "userId", mr.animal_id as "animalId",
  mr.consultation_id as "consultationId", mr.veterinarian_id as "veterinarianId",
  mr.record_type as "recordType", mr.record_number as "recordNumber",
  mr.title, mr.content, mr.severity, mr.status,
  mr.medications, mr.attachments, mr.is_confidential as "isConfidential",
  mr.follow_up_date as "followUpDate", mr.tags, mr.file_url as "fileUrl",
  mr.created_by as "createdBy", mr.created_at as "createdAt", mr.updated_at as "updatedAt",
  COALESCE(ou.first_name || ' ' || ou.last_name, '') as "ownerName",
  COALESCE(ou.unique_id, '') as "ownerUniqueId",
  COALESCE(a.name, '') as "animalName",
  COALESCE(a.unique_id, '') as "animalUniqueId",
  COALESCE(vu.first_name || ' ' || vu.last_name, '') as "veterinarianName",
  -- the practice the record is stamped with (VPR-161 admin view; the two-layer rule)
  mr.practice_id as "practiceId", (SELECT ph.name FROM vet_hospitals ph WHERE ph.id = mr.practice_id) as "practiceName"
`;

const RECORD_FROM = `
  FROM medical_records mr
  LEFT JOIN users ou ON ou.id = mr.user_id
  LEFT JOIN animals a ON a.id = mr.animal_id
  LEFT JOIN users vu ON vu.id = mr.veterinarian_id
`;

// ─── Service ────────────────────────────────────────────────
export /** The latest milk / meat dates among a prescription's lines, or null when nothing is held back (WDR-015). */
function heldBack(lines: Array<{ applies: boolean; milkUntil: string | null; meatUntil: string | null }>): { milkUntil: string | null; meatUntil: string | null } | null {
  const latest = (pick: (l: { milkUntil: string | null; meatUntil: string | null }) => string | null) => lines.map(pick).filter((d): d is string => !!d).sort().pop() || null;
  const milkUntil = latest(l => l.milkUntil); const meatUntil = latest(l => l.meatUntil);
  return milkUntil || meatUntil ? { milkUntil, meatUntil } : null;
}

class MedicalRecordService {

  // ═══ MEDICAL RECORDS CRUD ═════════════════════════════════

  async createRecord(userId: string, data: MedicalRecordCreateDTO, createdBy?: string, createdByName?: string): Promise<MedicalRecord> {
    try {
      const id = uuidv4();
      const recordNumber = await generateRecordNumber();
      // HIGH FIX-6: CRITICAL - never use caller-provided userId, always use authenticated userId
      // Even if controller passes it, service enforces: record belongs to authenticated user
      const targetUserId = userId; // FORCE to authenticated user, ignore data.userId
      assertHealthDates((data as any).eventDate);
      const query = `
        INSERT INTO medical_records (
          id, user_id, animal_id, consultation_id, veterinarian_id,
          record_type, record_number, title, content, severity, status,
          medications, attachments, is_confidential, follow_up_date, tags,
          file_url, created_by,
          group_id, cycle_id, event_date, head_count_treated, affected_count, mortality_count,
          created_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,
                  $19,$20,COALESCE($21::date, app_today()),$22,$23,$24,NOW(),NOW())
        RETURNING id
      `;
      // A record has ONE subject. When a group is given, the cycle defaults to that group's
      // open cycle so the record lands on the population it actually describes - matching a
      // promoted animal's membership window later depends on it.
      const groupId = (data as any).groupId || null;
      let cycleId = (data as any).cycleId || null;
      if (groupId && !cycleId) {
        const active = await database.query(
          `SELECT id FROM group_cycles WHERE group_id = $1 AND status = 'active' LIMIT 1`, [groupId]
        );
        cycleId = active.rows[0]?.id || null;
      }
      await database.query(query, [
        id, targetUserId, data.animalId || null, data.consultationId || null,
        data.veterinarianId || null, data.recordType, recordNumber,
        data.title, data.content, data.severity || 'normal', 'active',
        JSON.stringify(data.medications || []), JSON.stringify(data.attachments || []),
        data.isConfidential || false, data.followUpDate || null,
        data.tags || [], data.fileUrl || null, createdBy || userId,
        groupId, cycleId, (data as any).eventDate || null,
        (data as any).headCountTreated ?? null,
        (data as any).affectedCount ?? null,
        (data as any).mortalityCount ?? null,
      ]);
      await logMedicalAudit(id, 'medical_record', 'CREATE', createdBy || userId, createdByName, null, { recordType: data.recordType, title: data.title });
      logger.info('Medical record created', { id, recordNumber, userId: targetUserId });
      return this.getRecord(id);
    } catch (error) {
      if (error instanceof CodedError) throw error;
      throw new DatabaseError('Error creating medical record', { originalError: error });
    }
  }

  async getRecord(recordId: string): Promise<MedicalRecord> {
    try {
      const query = `SELECT ${RECORD_SELECT} ${RECORD_FROM} WHERE mr.id = $1`;
      const result = await database.query(query, [recordId]);
      if (result.rows.length === 0) throw new NotFoundError('MedicalRecord', recordId, 'MD_RECORD_NOT_FOUND');
      return result.rows[0];
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      throw new DatabaseError('Error fetching medical record', { originalError: error });
    }
  }

  async listRecords(filters: {
    userId?: string; animalId?: string; groupId?: string; recordType?: string;
    status?: string; severity?: string; veterinarianId?: string;
    search?: string; limit?: number; offset?: number; isAdmin?: boolean;
    /** The caller passed the platform's access rule for `animalId`: they see that animal's records, whoever wrote them. */
    animalAccessGranted?: boolean;
  }): Promise<{ records: MedicalRecord[]; total: number }> {
    try {
      const conditions: string[] = [];
      const params: any[] = [];
      let idx = 0;

      if (filters.userId && !filters.isAdmin) {
        // Mine = I am on the record, or it is about an animal that is mine (a vet's record is stored under the vet, and the owner
        // must still see it). With access to one animal, all its records. A confidential record stays with the people on it.
        idx++;
        const onIt = `(mr.user_id = $${idx} OR mr.created_by = $${idx} OR mr.veterinarian_id = $${idx})`;
        const reach = filters.animalAccessGranted && filters.animalId
          ? 'TRUE'
          : `mr.animal_id IN (SELECT own.id FROM animals own WHERE own.owner_id = $${idx})`;
        conditions.push(`(${onIt} OR (${reach} AND mr.is_confidential IS NOT TRUE))`);
        params.push(filters.userId);
      }
      if (filters.animalId) { idx++; conditions.push(`mr.animal_id = $${idx}`); params.push(filters.animalId); }
      if (filters.groupId) { idx++; conditions.push(`mr.group_id = $${idx}`); params.push(filters.groupId); }
      if (filters.recordType) { idx++; conditions.push(`mr.record_type = $${idx}`); params.push(filters.recordType); }
      if (filters.status) { idx++; conditions.push(`mr.status = $${idx}`); params.push(filters.status); }
      if (filters.severity) { idx++; conditions.push(`mr.severity = $${idx}`); params.push(filters.severity); }
      if (filters.veterinarianId) { idx++; conditions.push(`mr.veterinarian_id = $${idx}`); params.push(filters.veterinarianId); }
      if (filters.search) {
        idx++; conditions.push(`(mr.title ILIKE $${idx} OR mr.content ILIKE $${idx} OR mr.record_number ILIKE $${idx} OR a.name ILIKE $${idx})`);
        params.push(`%${filters.search}%`);
      }

      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const limit = Math.min(filters.limit || 20, 100);
      const offset = filters.offset || 0;

      const query = `SELECT ${RECORD_SELECT} ${RECORD_FROM} ${where} ORDER BY mr.created_at DESC LIMIT $${idx + 1} OFFSET $${idx + 2}`;
      const countQuery = `SELECT COUNT(*) as count FROM medical_records mr LEFT JOIN animals a ON a.id = mr.animal_id ${where}`;

      const [recordsResult, countResult] = await Promise.all([
        database.query(query, [...params, limit, offset]),
        database.query(countQuery, params),
      ]);
      await markEnteredByAdmin('medical_records', recordsResult.rows);
      return { records: recordsResult.rows, total: parseInt(countResult.rows[0]?.count || '0', 10) };
    } catch (error) {
      throw new DatabaseError('Error listing medical records', { originalError: error });
    }
  }

  async listNetworkRecords(filters: {
    userId: string;
    animalId?: string; recordType?: string;
    status?: string; severity?: string;
    search?: string; limit?: number; offset?: number;
  }): Promise<{ records: MedicalRecord[]; total: number }> {
    try {
      // Find user's network
      const memberResult = await database.query(
        `SELECT network_id, hospital_id FROM hospital_network_members
         WHERE user_id = $1 AND is_active = true AND (valid_until IS NULL OR valid_until > NOW()) LIMIT 1`,
        [filters.userId]
      );
      if (memberResult.rows.length === 0) {
        return { records: [], total: 0 };
      }
      const { network_id } = memberResult.rows[0];

      const conditions: string[] = [
        'acc.network_id = $1',
        'acc.enrollment_status = \'active\'',
        'acc.is_active = true',
      ];
      const params: any[] = [network_id];
      let idx = 1;

      if (filters.animalId) { idx++; conditions.push(`mr.animal_id = $${idx}`); params.push(filters.animalId); }
      if (filters.recordType) { idx++; conditions.push(`mr.record_type = $${idx}`); params.push(filters.recordType); }
      if (filters.status) { idx++; conditions.push(`mr.status = $${idx}`); params.push(filters.status); }
      if (filters.severity) { idx++; conditions.push(`mr.severity = $${idx}`); params.push(filters.severity); }
      if (filters.search) {
        idx++; conditions.push(`(mr.title ILIKE $${idx} OR mr.content ILIKE $${idx} OR mr.record_number ILIKE $${idx} OR a.name ILIKE $${idx})`);
        params.push(`%${filters.search}%`);
      }

      const where = `WHERE ${conditions.join(' AND ')}`;
      const limit = Math.min(filters.limit || 20, 100);
      const offset = filters.offset || 0;

      const query = `
        SELECT ${RECORD_SELECT}
        ${RECORD_FROM}
        JOIN animal_care_contexts acc ON acc.animal_id = mr.animal_id
        ${where}
        ORDER BY mr.created_at DESC LIMIT $${idx + 1} OFFSET $${idx + 2}
      `;
      const countQuery = `
        SELECT COUNT(*) as count FROM medical_records mr
        LEFT JOIN animals a ON a.id = mr.animal_id
        JOIN animal_care_contexts acc ON acc.animal_id = mr.animal_id
        ${where}
      `;

      const [recordsResult, countResult] = await Promise.all([
        database.query(query, [...params, limit, offset]),
        database.query(countQuery, params),
      ]);
      return { records: recordsResult.rows, total: parseInt(countResult.rows[0]?.count || '0', 10) };
    } catch (error) {
      throw new DatabaseError('Error listing network medical records', { originalError: error });
    }
  }

  async deleteRecord(recordId: string, deletedBy?: string, deletedByName?: string, reason?: string): Promise<void> {
    try {
      const record = await this.getRecord(recordId);
      await database.query(`UPDATE medical_records SET status = 'archived', updated_at = NOW() WHERE id = $1`, [recordId]);
      await logMedicalAudit(recordId, 'medical_record', 'ARCHIVE', deletedBy, deletedByName,
        { status: record.status }, { status: 'archived' }, reason || 'Record archived');
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      throw new DatabaseError('Error archiving medical record', { originalError: error });
    }
  }

  // ═══ VACCINATION RECORDS ══════════════════════════════════

  async createVaccination(animalId: string, data: Partial<VaccinationRecord>, createdBy?: string, createdByName?: string): Promise<VaccinationRecord> {
    try {
      const id = uuidv4();
      const protocolId: string | null = (data as any).protocolId || null;
      // animalId OR groupId - a batch group is one subject, so a flock vaccination is one row.
      const groupId = (data as any).groupId || null;
      const batchExpiry: string | null = /^\d{4}-\d{2}-\d{2}$/.test(String((data as any).batchExpiry || '')) ? (data as any).batchExpiry : null;
      assertHealthDates(data.dateAdministered, data.nextDueDate);
      if (batchExpiry && data.dateAdministered && String(data.dateAdministered).slice(0, 10) > batchExpiry) {
        throw new CodedError(400, 'MD_VACC_BATCH_EXPIRED', 'This batch was already out of date on the day it was given, so the vaccination was not saved. Check the expiry date on the vial; if the date is right, give a dose from another batch.');
      }
      let cycleId = (data as any).cycleId || null;
      if (groupId && !cycleId) {
        const active = await database.query(
          `SELECT id FROM group_cycles WHERE group_id = $1 AND status = 'active' LIMIT 1`, [groupId]
        );
        cycleId = active.rows[0]?.id || null;
      }
      await database.query(`
        INSERT INTO vaccination_records (
          id, animal_id, vaccine_name, vaccine_type, batch_number, manufacturer,
          date_administered, next_due_date, administered_by, site_of_administration,
          dosage, reaction_notes, is_valid, certificate_number, protocol_id, created_by,
          group_id, cycle_id, head_count_treated, batch_expiry, created_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,NOW(),NOW())
      `, [
        id, animalId || null, data.vaccineName, data.vaccineType || null, data.batchNumber || null,
        data.manufacturer || null, data.dateAdministered, data.nextDueDate || null,
        data.administeredBy || createdBy || null, data.siteOfAdministration || null,
        data.dosage || null, data.reactionNotes || null, true,
        data.certificateNumber || null, protocolId, createdBy || null,
        groupId, cycleId, (data as any).headCountTreated ?? null, batchExpiry,
      ]);
      // If a protocol was selected from the master list, auto-assign it to the animal so
      // the vaccination appears on the Vaccination Passport page. The assignProtocolToAnimal
      // call uses ON CONFLICT DO UPDATE - fully idempotent.
      if (protocolId && animalId) {
        try {
          await VaccineProtocolService.assignProtocolToAnimal(
            animalId,
            protocolId,
            createdBy || animalId
          );
        } catch (assignErr: any) {
          logger.warn(`Protocol auto-assign failed for animal ${animalId}: ${assignErr.message}`);
        }
      }
      await logMedicalAudit(id, 'vaccination', 'CREATE', createdBy, createdByName, null, { vaccineName: data.vaccineName, animalId });
      return this.getVaccination(id);
    } catch (error) {
      if (error instanceof CodedError) throw error;
      throw new DatabaseError('Error creating vaccination record', { originalError: error });
    }
  }

  async getVaccination(id: string): Promise<VaccinationRecord> {
    try {
      const query = `
        SELECT vr.id, vr.animal_id as "animalId", vr.vaccine_name as "vaccineName",
               vr.vaccine_type as "vaccineType", vr.batch_number as "batchNumber", vr.batch_expiry::text as "batchExpiry",
               vr.manufacturer, vr.date_administered as "dateAdministered",
               vr.next_due_date as "nextDueDate", vr.administered_by as "administeredBy",
               vr.site_of_administration as "siteOfAdministration", vr.dosage,
               vr.reaction_notes as "reactionNotes", vr.is_valid as "isValid",
               vr.entered_by_mistake_at as "enteredByMistakeAt", vr.entered_by_mistake_by_name as "enteredByMistakeByName",
               vr.entered_by_mistake_reason as "enteredByMistakeReason",
               vr.certificate_number as "certificateNumber",
               vr.created_by as "createdBy", vr.created_at as "createdAt", vr.updated_at as "updatedAt",
               COALESCE(u.first_name || ' ' || u.last_name, '') as "administeredByName",
               COALESCE(a.name, '') as "animalName", COALESCE(a.unique_id, '') as "animalUniqueId"
        FROM vaccination_records vr
        LEFT JOIN users u ON u.id = vr.administered_by
        LEFT JOIN animals a ON a.id = vr.animal_id
        WHERE vr.id = $1
      `;
      const result = await database.query(query, [id]);
      if (result.rows.length === 0) throw new NotFoundError('VaccinationRecord', id, 'MD_RECORD_NOT_FOUND');
      return result.rows[0];
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      throw new DatabaseError('Error fetching vaccination record', { originalError: error });
    }
  }

  async listVaccinations(animalId: string, limit = 50, offset = 0): Promise<{ records: VaccinationRecord[]; total: number }> {
    try {
      const query = `
        SELECT vr.id, vr.animal_id as "animalId", vr.vaccine_name as "vaccineName",
               vr.vaccine_type as "vaccineType", vr.batch_number as "batchNumber", vr.batch_expiry::text as "batchExpiry",
               vr.manufacturer, vr.date_administered as "dateAdministered",
               vr.next_due_date as "nextDueDate", vr.administered_by as "administeredBy",
               vr.dosage, vr.reaction_notes as "reactionNotes",
               vr.is_valid as "isValid", vr.certificate_number as "certificateNumber",
               vr.entered_by_mistake_at as "enteredByMistakeAt", vr.entered_by_mistake_by_name as "enteredByMistakeByName",
               vr.entered_by_mistake_reason as "enteredByMistakeReason",
               vr.created_at as "createdAt", vr.updated_at as "updatedAt",
               COALESCE(u.first_name || ' ' || u.last_name, '') as "administeredByName",
               COALESCE(a.name, '') as "animalName", COALESCE(a.unique_id, '') as "animalUniqueId"
        FROM vaccination_records vr
        LEFT JOIN users u ON u.id = vr.administered_by
        LEFT JOIN animals a ON a.id = vr.animal_id
        WHERE vr.animal_id = $1
        ORDER BY vr.date_administered DESC LIMIT $2 OFFSET $3
      `;
      const countQuery = `SELECT COUNT(*) as count FROM vaccination_records WHERE animal_id = $1`;
      const [data, cnt] = await Promise.all([
        database.query(query, [animalId, limit, offset]),
        database.query(countQuery, [animalId])
      ]);
      return { records: await markEnteredByAdmin('vaccination_records', data.rows), total: parseInt(cnt.rows[0]?.count || '0', 10) };
    } catch (error) {
      throw new DatabaseError('Error listing vaccination records', { originalError: error });
    }
  }

  // ═══ WEIGHT HISTORY ═══════════════════════════════════════

  async addWeight(animalId: string, weight: number, unit: string, recordedBy?: string, notes?: string): Promise<WeightRecord> {
    try {
      // One writer for body measurements (migration 056): it also keeps BOTH cached current-weight columns
      // on the animal in step, which this method used to do for only one of them.
      const saved = await BodyMeasurementService.record({
        animalId, weight, unit: unit || 'kg', notes: notes || null, source: 'medical_record', recordedBy: recordedBy || null,
      });
      const id = saved.id;
      await logMedicalAudit(id, 'weight', 'CREATE', recordedBy, undefined, undefined, { weight, unit, animalId });

      const result = await database.query(`
        SELECT wh.id, wh.animal_id as "animalId", wh.weight, wh.unit,
               wh.recorded_at as "recordedAt", wh.recorded_by as "recordedBy",
               wh.notes, wh.created_at as "createdAt",
               COALESCE(u.first_name || ' ' || u.last_name, '') as "recordedByName"
        FROM weight_history wh LEFT JOIN users u ON u.id = wh.recorded_by WHERE wh.id = $1
      `, [id]);
      return result.rows[0];
    } catch (error) {
      if (error instanceof ValidationError || error instanceof NotFoundError) throw error;
      throw new DatabaseError('Error adding weight record', { originalError: error });
    }
  }

  async listWeightHistory(animalId: string, limit = 50): Promise<WeightRecord[]> {
    try {
      const result = await database.query(`
        SELECT wh.id, wh.animal_id as "animalId", wh.weight, wh.unit,
               wh.recorded_at as "recordedAt", wh.recorded_by as "recordedBy",
               wh.notes, wh.created_at as "createdAt",
               COALESCE(u.first_name || ' ' || u.last_name, '') as "recordedByName"
        FROM weight_history wh LEFT JOIN users u ON u.id = wh.recorded_by
        WHERE wh.animal_id = $1 AND wh.weight IS NOT NULL ORDER BY wh.recorded_at DESC LIMIT $2
      `, [animalId, limit]);
      return await markEnteredByAdmin('weight_history', result.rows);
    } catch (error) {
      throw new DatabaseError('Error listing weight history', { originalError: error });
    }
  }

  // ═══ ALLERGY RECORDS ══════════════════════════════════════

  async createAllergy(animalId: string, data: Partial<AllergyRecord>, createdBy?: string, createdByName?: string): Promise<AllergyRecord> {
    try {
      const id = uuidv4();
      await database.query(`
        INSERT INTO allergy_records (id, animal_id, allergen, reaction, severity, identified_date, is_active, notes, reported_by, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, true, $7, $8, NOW(), NOW())
      `, [id, animalId, data.allergen, data.reaction || null, data.severity || 'mild', data.identifiedDate || null, data.notes || null, createdBy || null]);
      await logMedicalAudit(id, 'allergy', 'CREATE', createdBy, createdByName, null, { allergen: data.allergen, animalId });
      return this.getAllergy(id);
    } catch (error) {
      throw new DatabaseError('Error creating allergy record', { originalError: error });
    }
  }

  async getAllergy(id: string): Promise<AllergyRecord> {
    try {
      const result = await database.query(`
        SELECT ar.id, ar.animal_id as "animalId", ar.allergen, ar.reaction,
               ar.severity, ar.identified_date as "identifiedDate", ar.is_active as "isActive",
               ar.notes, ar.reported_by as "reportedBy",
               ar.entered_by_mistake_at as "enteredByMistakeAt", ar.entered_by_mistake_by_name as "enteredByMistakeByName",
               ar.entered_by_mistake_reason as "enteredByMistakeReason",
               ar.created_at as "createdAt", ar.updated_at as "updatedAt",
               COALESCE(u.first_name || ' ' || u.last_name, '') as "reportedByName"
        FROM allergy_records ar LEFT JOIN users u ON u.id = ar.reported_by WHERE ar.id = $1
      `, [id]);
      if (result.rows.length === 0) throw new NotFoundError('AllergyRecord', id, 'MD_RECORD_NOT_FOUND');
      return result.rows[0];
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      throw new DatabaseError('Error fetching allergy record', { originalError: error });
    }
  }

  async listAllergies(animalId: string): Promise<AllergyRecord[]> {
    try {
      const result = await database.query(`
        SELECT ar.id, ar.animal_id as "animalId", ar.allergen, ar.reaction,
               ar.severity, ar.identified_date as "identifiedDate", ar.is_active as "isActive",
               ar.notes, ar.reported_by as "reportedBy",
               ar.entered_by_mistake_at as "enteredByMistakeAt", ar.entered_by_mistake_by_name as "enteredByMistakeByName",
               ar.entered_by_mistake_reason as "enteredByMistakeReason",
               ar.created_at as "createdAt", ar.updated_at as "updatedAt",
               COALESCE(u.first_name || ' ' || u.last_name, '') as "reportedByName"
        FROM allergy_records ar LEFT JOIN users u ON u.id = ar.reported_by
        WHERE ar.animal_id = $1 ORDER BY ar.is_active DESC, ar.created_at DESC
      `, [animalId]);
      return await markEnteredByAdmin('allergy_records', result.rows);
    } catch (error) {
      throw new DatabaseError('Error listing allergies', { originalError: error });
    }
  }

  // ═══ LAB RESULTS ══════════════════════════════════════════

  async createLabResult(animalId: string, data: Partial<LabResult>, createdBy?: string, createdByName?: string): Promise<LabResult> {
    try {
      assertHealthDates(data.testDate);
      const id = uuidv4();
      await database.query(`
        INSERT INTO lab_results (
          id, animal_id, consultation_id, medical_record_id, test_name, test_category,
          test_date, result_value, normal_range, unit, status, interpretation,
          lab_name, ordered_by, verified_by, is_abnormal, attachments, notes, created_by, created_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,NOW(),NOW())
      `, [
        id, animalId, data.consultationId || null, data.medicalRecordId || null,
        data.testName, data.testCategory || null, data.testDate,
        data.resultValue || null, data.normalRange || null, data.unit || null,
        data.status || 'pending', data.interpretation || null,
        data.labName || null, data.orderedBy || createdBy || null,
        data.verifiedBy || null, data.isAbnormal || false,
        JSON.stringify(data.attachments || []), data.notes || null, createdBy || null
      ]);
      await logMedicalAudit(id, 'lab_result', 'CREATE', createdBy, createdByName, null, { testName: data.testName, animalId });
      return this.getLabResult(id);
    } catch (error) {
      if (error instanceof CodedError) throw error;
      throw new DatabaseError('Error creating lab result', { originalError: error });
    }
  }

  async getLabResult(id: string): Promise<LabResult> {
    try {
      const result = await database.query(`
        SELECT lr.id, lr.animal_id as "animalId", lr.consultation_id as "consultationId",
               lr.medical_record_id as "medicalRecordId", lr.test_name as "testName",
               lr.test_category as "testCategory", lr.test_date as "testDate",
               lr.result_value as "resultValue", lr.normal_range as "normalRange",
               lr.unit, lr.status, lr.interpretation, lr.lab_name as "labName",
               lr.ordered_by as "orderedBy", lr.verified_by as "verifiedBy",
               lr.is_abnormal as "isAbnormal", lr.attachments, lr.notes,
               lr.created_at as "createdAt", lr.updated_at as "updatedAt",
               COALESCE(ou.first_name || ' ' || ou.last_name, '') as "orderedByName",
               COALESCE(vu.first_name || ' ' || vu.last_name, '') as "verifiedByName",
               COALESCE(a.name, '') as "animalName", COALESCE(a.unique_id, '') as "animalUniqueId"
        FROM lab_results lr
        LEFT JOIN users ou ON ou.id = lr.ordered_by
        LEFT JOIN users vu ON vu.id = lr.verified_by
        LEFT JOIN animals a ON a.id = lr.animal_id
        WHERE lr.id = $1
      `, [id]);
      if (result.rows.length === 0) throw new NotFoundError('LabResult', id, 'MD_RECORD_NOT_FOUND');
      return result.rows[0];
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      throw new DatabaseError('Error fetching lab result', { originalError: error });
    }
  }

  async listLabResults(animalId: string, limit = 50, offset = 0): Promise<{ records: LabResult[]; total: number }> {
    try {
      const query = `
        SELECT lr.id, lr.animal_id as "animalId", lr.test_name as "testName",
               lr.test_category as "testCategory", lr.test_date as "testDate",
               lr.result_value as "resultValue", lr.normal_range as "normalRange",
               lr.unit, lr.status, lr.interpretation, lr.lab_name as "labName",
               lr.is_abnormal as "isAbnormal", lr.notes,
               lr.created_at as "createdAt", lr.updated_at as "updatedAt",
               COALESCE(ou.first_name || ' ' || ou.last_name, '') as "orderedByName",
               COALESCE(a.name, '') as "animalName"
        FROM lab_results lr LEFT JOIN users ou ON ou.id = lr.ordered_by LEFT JOIN animals a ON a.id = lr.animal_id
        WHERE lr.animal_id = $1 ORDER BY lr.test_date DESC LIMIT $2 OFFSET $3
      `;
      const countQuery = `SELECT COUNT(*) as count FROM lab_results WHERE animal_id = $1`;
      const [data, cnt] = await Promise.all([
        database.query(query, [animalId, limit, offset]),
        database.query(countQuery, [animalId])
      ]);
      return { records: data.rows, total: parseInt(cnt.rows[0]?.count || '0', 10) };
    } catch (error) {
      throw new DatabaseError('Error listing lab results', { originalError: error });
    }
  }

  async updateLabResult(id: string, updates: Partial<LabResult>, updatedBy?: string, updatedByName?: string): Promise<LabResult> {
    try {
      const fieldMap: Record<string, string> = {
        testName: 'test_name', testCategory: 'test_category', testDate: 'test_date',
        resultValue: 'result_value', normalRange: 'normal_range', unit: 'unit',
        status: 'status', interpretation: 'interpretation', labName: 'lab_name',
        orderedBy: 'ordered_by', verifiedBy: 'verified_by', isAbnormal: 'is_abnormal', notes: 'notes'
      };
      const entries = Object.entries(updates).filter(([k, v]) => v !== undefined && fieldMap[k]);
      if (entries.length === 0) return this.getLabResult(id);
      const sets = entries.map(([k], i) => `${fieldMap[k]} = $${i + 2}`);
      const vals = entries.map(([_, v]) => v);
      // MEDIUM FIX-9: Check rowCount to return 404 instead of 500 for missing records
      const result = await database.query(`UPDATE lab_results SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1`, [id, ...vals]);
      if (result.rowCount === 0) {
        throw new NotFoundError(`Lab result ${id} not found`, undefined, 'MD_RECORD_NOT_FOUND');
      }
      await logMedicalAudit(id, 'lab_result', 'UPDATE', updatedBy, updatedByName, null, updates);
      return this.getLabResult(id);
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      throw new DatabaseError('Error updating lab result', { originalError: error });
    }
  }

  // ═══ TIMELINE ═════════════════════════════════════════════

  async getAnimalTimeline(
    animalId: string,
    limit = 100,
    filters?: { types?: string[]; dateFrom?: string; dateTo?: string }
  ): Promise<MedicalTimeline[]> {
    try {
      const timeline: MedicalTimeline[] = [];
      const typeFilter = filters?.types;
      const shouldInclude = (t: string) => !typeFilter || typeFilter.length === 0 || typeFilter.includes(t);

      const queries: Promise<any>[] = [];
      const queryTypes: string[] = [];

      if (shouldInclude('medical_record')) {
        let dateClause = '';
        const params: any[] = [animalId, limit];
        if (filters?.dateFrom) { params.push(filters.dateFrom); dateClause += ` AND mr.created_at >= $${params.length}`; }
        if (filters?.dateTo) { params.push(filters.dateTo); dateClause += ` AND mr.created_at <= $${params.length}`; }
        queries.push(database.query(`
          SELECT mr.id, mr.record_type as type, mr.title, mr.content as description,
                 mr.created_at as date, mr.severity, mr.status,
                 mr.created_by, COALESCE(u.first_name || ' ' || u.last_name, '') as "createdByName",
                 mr.group_id as "groupId", ag.name as "groupName",
                 mr.head_count_treated as "headCountTreated"
          FROM medical_records mr
          LEFT JOIN users u ON u.id = mr.created_by
          LEFT JOIN animal_groups ag ON ag.id = mr.group_id
          -- An animal's history is its OWN records plus the flock records that applied while it
          -- was a member of that cycle. Composed here rather than copied down, so a 5,000-bird
          -- treatment stays one row while every bird still shows a complete life story.
          WHERE (mr.animal_id = $1
                 OR (mr.group_id IS NOT NULL AND EXISTS (
                       SELECT 1 FROM animal_group_memberships m
                        WHERE m.animal_id = $1 AND m.cycle_id = mr.cycle_id
                          AND mr.event_date BETWEEN m.joined_at AND COALESCE(m.left_at, app_today()))))
            AND mr.status != 'archived'${dateClause} ORDER BY mr.created_at DESC LIMIT $2
        `, params));
        queryTypes.push('medical_record');
      }

      if (shouldInclude('vaccination')) {
        let dateClause = '';
        const params: any[] = [animalId, limit];
        if (filters?.dateFrom) { params.push(filters.dateFrom); dateClause += ` AND vr.date_administered >= $${params.length}`; }
        if (filters?.dateTo) { params.push(filters.dateTo); dateClause += ` AND vr.date_administered <= $${params.length}`; }
        queries.push(database.query(`
          SELECT vr.id, vr.vaccine_name, vr.date_administered as date, vr.next_due_date, vr.is_valid, vr.entered_by_mistake_at,
                 COALESCE(u.first_name || ' ' || u.last_name, '') as "createdByName",
                 vr.group_id as "groupId", ag.name as "groupName",
                 vr.head_count_treated as "headCountTreated"
          FROM vaccination_records vr
          LEFT JOIN users u ON u.id = vr.administered_by
          LEFT JOIN animal_groups ag ON ag.id = vr.group_id
          -- Same membership roll-up as medical records; keyed on date_administered.
          WHERE (vr.animal_id = $1
                 OR (vr.group_id IS NOT NULL AND EXISTS (
                       SELECT 1 FROM animal_group_memberships m
                        WHERE m.animal_id = $1 AND m.cycle_id = vr.cycle_id
                          AND vr.date_administered BETWEEN m.joined_at AND COALESCE(m.left_at, app_today()))))
            ${dateClause} ORDER BY vr.date_administered DESC LIMIT $2
        `, params));
        queryTypes.push('vaccination');
      }

      if (shouldInclude('lab_result')) {
        let dateClause = '';
        const params: any[] = [animalId, limit];
        if (filters?.dateFrom) { params.push(filters.dateFrom); dateClause += ` AND lr.test_date >= $${params.length}`; }
        if (filters?.dateTo) { params.push(filters.dateTo); dateClause += ` AND lr.test_date <= $${params.length}`; }
        queries.push(database.query(`
          SELECT lr.id, lr.test_name, lr.test_date as date, lr.status, lr.is_abnormal,
                 lr.result_value, lr.normal_range,
                 COALESCE(u.first_name || ' ' || u.last_name, '') as "createdByName"
          FROM lab_results lr LEFT JOIN users u ON u.id = lr.ordered_by
          WHERE lr.animal_id = $1${dateClause} ORDER BY lr.test_date DESC LIMIT $2
        `, params));
        queryTypes.push('lab_result');
      }

      if (shouldInclude('prescription')) {
        let dateClause = '';
        const params: any[] = [animalId, limit];
        if (filters?.dateFrom) { params.push(filters.dateFrom); dateClause += ` AND p.created_at >= $${params.length}`; }
        if (filters?.dateTo) { params.push(filters.dateTo); dateClause += ` AND p.created_at <= $${params.length}`; }
        queries.push(database.query(`
          SELECT p.id, p.medications, p.instructions, p.created_at as date, p.is_active,
                 COALESCE(p.course_start_on, ((p.created_at AT TIME ZONE 'UTC') AT TIME ZONE app_timezone())::date)::text AS course_start, p.last_dose_on::text AS last_dose_on,
                 p.milk_hold_cleared_on::text AS milk_cleared_on,
                 (SELECT CASE WHEN ms.produces_milk AND NOT ms.produces_eggs THEN 'milk' WHEN ms.produces_eggs AND NOT ms.produces_milk THEN 'eggs' ELSE 'both' END
                    FROM animals pa LEFT JOIN master_species ms ON ms.code = pa.species WHERE pa.id = p.animal_id) AS produce,
                 COALESCE(u.first_name || ' ' || u.last_name, '') as "createdByName"
          FROM prescriptions p LEFT JOIN users u ON u.id = p.veterinarian_id
          WHERE p.animal_id = $1${dateClause} ORDER BY p.created_at DESC LIMIT $2
        `, params));
        queryTypes.push('prescription');
      }

      // What the farm gave on its own (no vet): a vet reading the history must see it beside the prescriptions.
      if (shouldInclude('prescription') || shouldInclude('self_treatment')) {
        let dateClause = '';
        const params: any[] = [animalId, limit];
        if (filters?.dateFrom) { params.push(filters.dateFrom); dateClause += ` AND s.started_on >= $${params.length}`; }
        if (filters?.dateTo) { params.push(filters.dateTo); dateClause += ` AND s.started_on <= $${params.length}`; }
        queries.push(database.query(`
          SELECT s.id, s.medicine_name, s.treatment_days, s.started_on as date, s.is_active,
                 s.started_on::text AS course_start, s.last_dose_on::text AS last_dose_on, s.withdrawal_milk_days, s.withdrawal_meat_days,
                 s.milk_hold_open AS milk_open, s.milk_hold_cleared_on::text AS milk_cleared_on,
                 (SELECT CASE WHEN ms.produces_milk AND NOT ms.produces_eggs THEN 'milk' WHEN ms.produces_eggs AND NOT ms.produces_milk THEN 'eggs' ELSE 'both' END
                    FROM animals pa LEFT JOIN master_species ms ON ms.code = pa.species WHERE pa.id = s.animal_id) AS produce,
                 COALESCE(u.first_name || ' ' || u.last_name, '') as "createdByName"
          FROM self_treatments s LEFT JOIN users u ON u.id = s.entered_by
          WHERE s.animal_id = $1${dateClause} ORDER BY s.started_on DESC LIMIT $2
        `, params));
        queryTypes.push('self_treatment');
      }

      if (shouldInclude('weight')) {
        let dateClause = '';
        const params: any[] = [animalId, limit];
        if (filters?.dateFrom) { params.push(filters.dateFrom); dateClause += ` AND wh.recorded_at >= $${params.length}`; }
        if (filters?.dateTo) { params.push(filters.dateTo); dateClause += ` AND wh.recorded_at <= $${params.length}`; }
        queries.push(database.query(`
          SELECT wh.id, wh.weight, wh.unit, wh.recorded_at as date, wh.notes,
                 COALESCE(u.first_name || ' ' || u.last_name, '') as "createdByName"
          FROM weight_history wh LEFT JOIN users u ON u.id = wh.recorded_by
          WHERE wh.animal_id = $1 AND wh.weight IS NOT NULL${dateClause} ORDER BY wh.recorded_at DESC LIMIT $2
        `, params));
        queryTypes.push('weight');
      }

      if (shouldInclude('booking')) {
        let dateClause = '';
        const params: any[] = [animalId, limit];
        if (filters?.dateFrom) { params.push(filters.dateFrom); dateClause += ` AND b.scheduled_date >= $${params.length}`; }
        if (filters?.dateTo) { params.push(filters.dateTo); dateClause += ` AND b.scheduled_date <= $${params.length}`; }
        queries.push(database.query(`
          SELECT b.id, b.scheduled_date as date, b.time_slot_start, b.time_slot_end,
                 b.status, b.booking_type, b.reason_for_visit, b.priority,
                 COALESCE(u.first_name || ' ' || u.last_name, '') as "createdByName"
          FROM bookings b LEFT JOIN users u ON u.id = b.veterinarian_id
          WHERE b.animal_id = $1${dateClause} ORDER BY b.scheduled_date DESC LIMIT $2
        `, params));
        queryTypes.push('booking');
      }

      if (shouldInclude('consultation')) {
        let dateClause = '';
        const params: any[] = [animalId, limit];
        if (filters?.dateFrom) { params.push(filters.dateFrom); dateClause += ` AND c.scheduled_at >= $${params.length}`; }
        if (filters?.dateTo) { params.push(filters.dateTo); dateClause += ` AND c.scheduled_at <= $${params.length}`; }
        queries.push(database.query(`
          SELECT c.id, c.status, c.diagnosis, c.symptom_description,
                 c.consultation_type, c.scheduled_at as date, c.started_at, c.completed_at,
                 COALESCE(u.first_name || ' ' || u.last_name, '') as "createdByName"
          FROM consultations c LEFT JOIN users u ON u.id = c.veterinarian_id
          WHERE c.animal_id = $1${dateClause} ORDER BY c.scheduled_at DESC LIMIT $2
        `, params));
        queryTypes.push('consultation');
      }

      if (shouldInclude('allergy')) {
        let dateClause = '';
        const params: any[] = [animalId, limit];
        if (filters?.dateFrom) { params.push(filters.dateFrom); dateClause += ` AND ar.identified_date >= $${params.length}`; }
        if (filters?.dateTo) { params.push(filters.dateTo); dateClause += ` AND ar.identified_date <= $${params.length}`; }
        queries.push(database.query(`
          SELECT ar.id, ar.allergen, ar.reaction, ar.severity, ar.identified_date as date,
                 ar.is_active, ar.entered_by_mistake_at, ar.notes,
                 COALESCE(u.first_name || ' ' || u.last_name, '') as "createdByName"
          FROM allergy_records ar LEFT JOIN users u ON u.id = ar.reported_by
          WHERE ar.animal_id = $1${dateClause} ORDER BY ar.identified_date DESC LIMIT $2
        `, params));
        queryTypes.push('allergy');
      }

      const results = await Promise.all(queries);

      results.forEach((result, idx) => {
        const qType = queryTypes[idx];
        result.rows.forEach((r: any) => {
          switch (qType) {
            case 'medical_record':
              timeline.push({
                id: r.id, type: `record_${r.type}`, title: r.title || r.type,
                description: r.description?.substring(0, 200) || '', date: r.date,
                severity: r.severity, status: r.status, createdBy: r.created_by, createdByName: r.createdByName
              });
              break;
            case 'vaccination':
              timeline.push({
                id: r.id, type: 'vaccination', title: `Vaccination: ${r.vaccine_name}`,
                description: r.next_due_date ? `Next due: ${r.next_due_date}` : 'No follow-up scheduled',
                date: r.date, status: r.entered_by_mistake_at ? 'entered_by_mistake' : (r.is_valid ? 'valid' : 'expired'), createdByName: r.createdByName
              });
              break;
            case 'lab_result':
              timeline.push({
                id: r.id, type: 'lab_result', title: `Lab: ${r.test_name}`,
                description: r.result_value ? `Result: ${r.result_value}${r.normal_range ? ` (Normal: ${r.normal_range})` : ''}` : 'Pending',
                date: r.date, status: r.status, severity: r.is_abnormal ? 'high' : 'normal', createdByName: r.createdByName
              });
              break;
            case 'prescription': {
              const meds = Array.isArray(r.medications) ? r.medications.map((m: any) => m.name).join(', ') : '';
              timeline.push({
                id: r.id, type: 'prescription', title: `Prescription: ${meds || 'Medications'}`,
                description: r.instructions || '', date: r.date,
                status: r.is_active ? 'active' : 'expired', createdByName: r.createdByName,
                // What this prescription holds back, from the one withdrawal sum (WDR-015); nothing for a pet or a diet
                withdrawal: heldBack((Array.isArray(r.medications) ? r.medications : []).map((m: any) => lineWithdrawal(m, String(r.course_start).slice(0, 10), r.last_dose_on ? String(r.last_dose_on).slice(0, 10) : null, r.milk_cleared_on || null))),
                // HP-045: a "not for milking or laying" line says milk, eggs or both by what this animal gives
                ...((Array.isArray(r.medications) ? r.medications : []).some((m: any) => m?.notForMilkOrEggs === true) ? { produce: r.produce || 'both' } : {}),
              });
              break;
            }
            case 'self_treatment':
              timeline.push({
                id: r.id, type: 'self_treatment', title: `Treated by the farm: ${r.medicine_name}`,
                description: `${r.treatment_days} day${Number(r.treatment_days) === 1 ? '' : 's'}`, date: r.date,
                status: r.is_active ? 'active' : 'expired', createdByName: r.createdByName,
                withdrawal: heldBack([(() => { const i = itemFor({ source: 'self', sourceId: String(r.id), medicine: String(r.medicine_name), kind: 'medicine', startedOn: String(r.course_start).slice(0, 10), treatmentDays: Number(r.treatment_days) || 1, lastDoseOn: r.last_dose_on ? String(r.last_dose_on).slice(0, 10) : null, milkDays: Number(r.withdrawal_milk_days) || 0, meatDays: Number(r.withdrawal_meat_days) || 0, milkOpen: r.milk_open === true, milkClearedOn: r.milk_cleared_on ? String(r.milk_cleared_on).slice(0, 10) : null }); return { applies: true, treatmentDays: null, lastDose: i.lastDose, milkDays: 0, meatDays: 0, milkUntil: i.milkUntil, meatUntil: i.meatUntil }; })()]),
                // HP-041: the timeline says milk, eggs or both by what this animal gives (audit 2026-12-30)
                ...(r.milk_open === true ? { produce: r.produce || 'both' } : {}),
              });
              break;
            case 'weight':
              timeline.push({
                id: r.id, type: 'weight', title: `Weight: ${r.weight} ${r.unit}`,
                description: r.notes || '', date: r.date, createdByName: r.createdByName
              });
              break;
            case 'booking':
              timeline.push({
                id: r.id, type: 'booking', title: `Booking: ${r.booking_type || 'Appointment'}`,
                description: r.reason_for_visit || `${r.time_slot_start || ''} - ${r.time_slot_end || ''}`,
                date: r.date, status: r.status, severity: r.priority === 'urgent' ? 'high' : undefined,
                createdByName: r.createdByName
              });
              break;
            case 'consultation':
              timeline.push({
                id: r.id, type: 'consultation', title: `Consultation: ${r.consultation_type || 'General'}`,
                description: r.diagnosis || r.symptom_description || '',
                date: r.date, status: r.status, createdByName: r.createdByName,
                metadata: { startedAt: r.started_at, completedAt: r.completed_at, consultationType: r.consultation_type || null }
              });
              break;
            case 'allergy':
              timeline.push({
                id: r.id, type: 'allergy', title: `Allergy: ${r.allergen}`,
                description: r.reaction || r.notes || '',
                date: r.date, severity: r.severity,
                status: r.entered_by_mistake_at ? 'entered_by_mistake' : (r.is_active ? 'active' : 'resolved'), createdByName: r.createdByName
              });
              break;
          }
        });
      });

      timeline.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      return timeline.slice(0, limit);
    } catch (error) {
      throw new DatabaseError('Error building medical timeline', { originalError: error });
    }
  }

  // ═══ AUDIT LOG ════════════════════════════════════════════

  async getAuditLog(filters: { recordId?: string; recordType?: string; action?: string; limit?: number; offset?: number }): Promise<{ entries: MedicalAuditEntry[]; total: number }> {
    try {
      const conditions: string[] = [];
      const params: any[] = [];
      let idx = 0;
      if (filters.recordId) { idx++; conditions.push(`record_id = $${idx}`); params.push(filters.recordId); }
      if (filters.recordType) { idx++; conditions.push(`record_type = $${idx}`); params.push(filters.recordType); }
      if (filters.action) { idx++; conditions.push(`action = $${idx}`); params.push(filters.action); }

      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const limit = Math.min(filters.limit || 50, 200);
      const offset = filters.offset || 0;

      const [data, cnt] = await Promise.all([
        database.query(`
          SELECT id, record_id as "recordId", record_type as "recordType",
                 action, changed_by as "changedBy", changed_by_name as "changedByName",
                 old_values as "oldValues", new_values as "newValues",
                 change_reason as "changeReason", ip_address as "ipAddress",
                 created_at as "createdAt"
          FROM medical_record_audit_log ${where}
          ORDER BY created_at DESC LIMIT $${idx + 1} OFFSET $${idx + 2}
        `, [...params, limit, offset]),
        database.query(`SELECT COUNT(*) as count FROM medical_record_audit_log ${where}`, params)
      ]);
      return { entries: data.rows, total: parseInt(cnt.rows[0]?.count || '0', 10) };
    } catch (error) {
      throw new DatabaseError('Error fetching medical audit log', { originalError: error });
    }
  }

  // ═══ STATS ════════════════════════════════════════════════

  async getMedicalStats(userId?: string, isAdmin?: boolean, animalId?: string): Promise<any> {
    try {
      // When animalId is provided, filter everything by that animal
      if (animalId) {
        const [records, vaccinations, allergies, labs, upcoming, prescriptions, consultations] = await Promise.all([
          database.query(`SELECT COUNT(*) as count, record_type as type FROM medical_records mr WHERE mr.animal_id = $1 GROUP BY record_type`, [animalId]),
          database.query(`SELECT COUNT(*) as total, COUNT(CASE WHEN next_due_date <= app_today() + INTERVAL '30 days' AND next_due_date >= app_today() THEN 1 END) as upcoming FROM vaccination_records WHERE animal_id = $1 AND entered_by_mistake_at IS NULL`, [animalId]),
          database.query(`SELECT COUNT(*) as total, COUNT(CASE WHEN is_active THEN 1 END) as active FROM allergy_records WHERE animal_id = $1`, [animalId]),
          database.query(`SELECT COUNT(*) as total, COUNT(CASE WHEN status = 'pending' THEN 1 END) as pending FROM lab_results WHERE animal_id = $1`, [animalId]),
          database.query(`SELECT COUNT(*) as count FROM medical_records WHERE animal_id = $1 AND follow_up_date IS NOT NULL AND follow_up_date >= app_today() AND follow_up_date <= app_today() + INTERVAL '7 days'`, [animalId]),
          database.query(`SELECT COUNT(*) as total, COUNT(CASE WHEN is_active THEN 1 END) as active FROM prescriptions WHERE animal_id = $1`, [animalId]),
          database.query(`SELECT COUNT(*) as total, COUNT(CASE WHEN status = 'completed' THEN 1 END) as completed FROM consultations WHERE animal_id = $1`, [animalId]),
        ]);

        const recordsByType: Record<string, number> = {};
        records.rows.forEach((r: any) => { recordsByType[r.type] = parseInt(r.count); });

        return {
          totalRecords: Object.values(recordsByType).reduce((a: number, b: number) => a + b, 0),
          recordsByType,
          vaccinations: { total: parseInt(vaccinations.rows[0]?.total || '0'), upcomingDue: parseInt(vaccinations.rows[0]?.upcoming || '0') },
          allergies: { total: parseInt(allergies.rows[0]?.total || '0'), active: parseInt(allergies.rows[0]?.active || '0') },
          labResults: { total: parseInt(labs.rows[0]?.total || '0'), pending: parseInt(labs.rows[0]?.pending || '0') },
          prescriptions: { total: parseInt(prescriptions.rows[0]?.total || '0'), active: parseInt(prescriptions.rows[0]?.active || '0') },
          consultations: { total: parseInt(consultations.rows[0]?.total || '0'), completed: parseInt(consultations.rows[0]?.completed || '0') },
          upcomingFollowUps: parseInt(upcoming.rows[0]?.count || '0'),
        };
      }

      // CRITICAL FIX: Parameterize all userId filters to prevent SQL injection
      // Previously used string interpolation which allowed SQL injection via userId = "'1' OR '1'='1'"
      const params: any[] = [];
      let paramIdx = 1;

      // Build WHERE clause with parameterized userId
      let userFilter = '';
      let vetAnimalFilter = '';
      let prescriptionFilter = '';
      let consultationFilter = '';

      if (userId && !isAdmin) {
        userFilter = `WHERE ${mineByOwnerSql('mr.user_id', 'mr.created_at', 'mr.animal_id', `$${paramIdx}`)} OR mr.created_by = $${paramIdx} OR mr.veterinarian_id = $${paramIdx}`;
        vetAnimalFilter = `WHERE (a.owner_id = $${paramIdx} OR a.id IN (SELECT c.animal_id FROM consultations c WHERE c.veterinarian_id = $${paramIdx} AND c.animal_id IS NOT NULL AND ${grantingConsultationSql('c')} AND ${ownerSinceSql('c', 'c.animal_id')}) OR a.id IN (SELECT b.animal_id FROM bookings b WHERE b.veterinarian_id = $${paramIdx} AND b.animal_id IS NOT NULL AND ${liveBookingSql('b')} AND ${ownerSinceSql('b', 'b.animal_id')}) OR ${clinicWalkInVisitSql(`$${paramIdx}`, 'a.id')})`;
        prescriptionFilter = `WHERE p.veterinarian_id = $${paramIdx} OR ${mineByOwnerSql('p.pet_owner_id', 'p.created_at', 'p.animal_id', `$${paramIdx}`)}`;
        consultationFilter = `WHERE c.veterinarian_id = $${paramIdx} OR c.user_id = $${paramIdx}`;
        // Every filter above refers to the SAME placeholder ($1), so exactly ONE value is bound. (It used
        // to bind three: Postgres rejects that as 08P01 and Medical records answered 500 for everyone
        // except admins.)
        params.push(userId);
        paramIdx += 1;
      }

      const [records, vaccinations, allergies, labs, upcoming, prescriptions, consultations] = await Promise.all([
        database.query(`SELECT COUNT(*) as count, record_type as type FROM medical_records mr ${userFilter} GROUP BY record_type`, params.slice(0, userFilter ? 1 : 0)),
        database.query(`SELECT COUNT(*) as total, COUNT(CASE WHEN next_due_date <= app_today() + INTERVAL '30 days' AND next_due_date >= app_today() THEN 1 END) as upcoming FROM vaccination_records vr LEFT JOIN animals a ON a.id = vr.animal_id ${vetAnimalFilter}${vetAnimalFilter ? ' AND' : ' WHERE'} vr.entered_by_mistake_at IS NULL`, vetAnimalFilter ? params.slice(0, 1) : []),
        database.query(`SELECT COUNT(*) as total, COUNT(CASE WHEN ar.is_active THEN 1 END) as active FROM allergy_records ar LEFT JOIN animals a ON a.id = ar.animal_id ${vetAnimalFilter}`, vetAnimalFilter ? params.slice(0, 1) : []),
        database.query(`SELECT COUNT(*) as total, COUNT(CASE WHEN lr.status = 'pending' THEN 1 END) as pending FROM lab_results lr LEFT JOIN animals a ON a.id = lr.animal_id ${vetAnimalFilter}`, vetAnimalFilter ? params.slice(0, 1) : []),
        database.query(`SELECT COUNT(*) as count FROM medical_records mr ${userFilter ? userFilter.replace(/^WHERE ([\s\S]*)$/, 'WHERE ($1) AND') : 'WHERE'} follow_up_date IS NOT NULL AND follow_up_date >= app_today() AND follow_up_date <= app_today() + INTERVAL '7 days'`, params.slice(0, userFilter ? 1 : 0)),
        database.query(`SELECT COUNT(*) as total, COUNT(CASE WHEN p.is_active THEN 1 END) as active FROM prescriptions p ${prescriptionFilter}`, prescriptionFilter ? params.slice(0, 1) : []),
        database.query(`SELECT COUNT(*) as total, COUNT(CASE WHEN c.status = 'completed' THEN 1 END) as completed FROM consultations c ${consultationFilter}`, consultationFilter ? params.slice(0, 1) : []),
      ]);

      const recordsByType: Record<string, number> = {};
      records.rows.forEach((r: any) => { recordsByType[r.type] = parseInt(r.count); });

      return {
        totalRecords: Object.values(recordsByType).reduce((a: number, b: number) => a + b, 0),
        recordsByType,
        vaccinations: { total: parseInt(vaccinations.rows[0]?.total || '0'), upcomingDue: parseInt(vaccinations.rows[0]?.upcoming || '0') },
        allergies: { total: parseInt(allergies.rows[0]?.total || '0'), active: parseInt(allergies.rows[0]?.active || '0') },
        labResults: { total: parseInt(labs.rows[0]?.total || '0'), pending: parseInt(labs.rows[0]?.pending || '0') },
        prescriptions: { total: parseInt(prescriptions.rows[0]?.total || '0'), active: parseInt(prescriptions.rows[0]?.active || '0') },
        consultations: { total: parseInt(consultations.rows[0]?.total || '0'), completed: parseInt(consultations.rows[0]?.completed || '0') },
        upcomingFollowUps: parseInt(upcoming.rows[0]?.count || '0'),
      };
    } catch (error) {
      throw new DatabaseError('Error fetching medical stats', { originalError: error });
    }
  }

  // ═══ CONSULTATIONS BY ANIMAL ═══════════════════════════════

  async getConsultationsByAnimal(animalId: string, limit: number = 50, offset: number = 0): Promise<{ consultations: any[]; total: number }> {
    try {
      const query = `
        SELECT c.id, c.booking_id as "bookingId", c.status,
               c.diagnosis, c.notes, c.follow_up_date as "followUpDate",
               c.started_at as "startTime", c.completed_at as "endTime",
               c.scheduled_at as "scheduledAt",
               c.created_at as "createdAt",
               COALESCE(vet.first_name || ' ' || vet.last_name, 'Unknown') as "veterinarianName",
               COALESCE(own.first_name || ' ' || own.last_name, 'Unknown') as "ownerName",
               a.name as "animalName", a.unique_id as "animalUniqueId",
               (SELECT COUNT(*) FROM prescriptions p WHERE p.consultation_id = c.id) as "prescriptionCount"
        FROM consultations c
        LEFT JOIN users vet ON vet.id = c.veterinarian_id
        LEFT JOIN users own ON own.id = c.user_id
        LEFT JOIN animals a ON a.id = c.animal_id
        WHERE c.animal_id = $1
        ORDER BY c.created_at DESC LIMIT $2 OFFSET $3
      `;
      const countQuery = `SELECT COUNT(*) as count FROM consultations WHERE animal_id = $1`;
      const [result, countResult] = await Promise.all([
        database.query(query, [animalId, limit, offset]),
        database.query(countQuery, [animalId]),
      ]);
      return {
        consultations: result.rows,
        total: parseInt(countResult.rows[0]?.count || '0', 10),
      };
    } catch (error) {
      throw new DatabaseError('Error fetching consultations by animal', { originalError: error });
    }
  }

  // ═══ UNIQUE ID HELPERS ════════════════════════════════════

  async ensureUserUniqueId(userId: string, role: string): Promise<string> {
    try {
      const existing = await database.query(`SELECT unique_id FROM users WHERE id = $1`, [userId]);
      if (existing.rows[0]?.unique_id) return existing.rows[0].unique_id;
      const prefix = role === 'veterinarian' ? 'VET' : role === 'admin' ? 'ADM' : 'OWN';
      const uniqueId = await generateUniqueId(prefix, 'users');
      await database.query(`UPDATE users SET unique_id = $1 WHERE id = $2`, [uniqueId, userId]);
      return uniqueId;
    } catch (error) {
      throw new DatabaseError('Error ensuring user unique ID', { originalError: error });
    }
  }

  async ensureAnimalUniqueId(animalId: string): Promise<string> {
    try {
      const existing = await database.query(`SELECT unique_id, species FROM animals WHERE id = $1`, [animalId]);
      if (existing.rows[0]?.unique_id) return existing.rows[0].unique_id;
      const uniqueId = await AnimalService.generateUniqueId(existing.rows[0]?.species || '');
      await database.query(`UPDATE animals SET unique_id = $1 WHERE id = $2`, [uniqueId, animalId]);
      return uniqueId;
    } catch (error) {
      throw new DatabaseError('Error ensuring animal unique ID', { originalError: error });
    }
  }

  // ═══ ENTERPRISE / HERD MEDICAL MANAGEMENT ═════════════════

  /**
   * Get all medical records across an enterprise's animals.
   */
  async listEnterpriseRecords(enterpriseId: string, filters: {
    animalId?: string; groupId?: string; recordType?: string;
    status?: string; severity?: string; search?: string;
    limit?: number; offset?: number;
  } = {}): Promise<{ records: MedicalRecord[]; total: number }> {
    try {
      // A record belongs to the enterprise through its ANIMAL or through its GROUP. An inner
      // JOIN on animals silently dropped every group-subject record - a whole flock's history
      // simply did not appear. Both paths are checked here.
      const conditions: string[] = [`(a.enterprise_id = $1 OR ag_direct.enterprise_id = $1)`];
      const params: any[] = [enterpriseId];
      let idx = 1;

      if (filters.animalId) { idx++; conditions.push(`mr.animal_id = $${idx}`); params.push(filters.animalId); }
      if (filters.groupId) { idx++; conditions.push(`(a.group_id = $${idx} OR mr.group_id = $${idx})`); params.push(filters.groupId); }
      if (filters.recordType) { idx++; conditions.push(`mr.record_type = $${idx}`); params.push(filters.recordType); }
      if (filters.status) { idx++; conditions.push(`mr.status = $${idx}`); params.push(filters.status); }
      if (filters.severity) { idx++; conditions.push(`mr.severity = $${idx}`); params.push(filters.severity); }
      if (filters.search) {
        idx++; conditions.push(`(mr.title ILIKE $${idx} OR mr.content ILIKE $${idx} OR a.name ILIKE $${idx})`);
        params.push(`%${filters.search}%`);
      }

      const where = `WHERE ${conditions.join(' AND ')}`;
      const limit = Math.min(filters.limit || 20, 100);
      const offset = filters.offset || 0;

      const query = `
        SELECT mr.id, mr.user_id as "userId", mr.animal_id as "animalId",
               mr.consultation_id as "consultationId", mr.veterinarian_id as "veterinarianId",
               mr.record_type as "recordType", mr.record_number as "recordNumber",
               mr.title, mr.content, mr.severity, mr.status,
               mr.medications, mr.attachments, mr.is_confidential as "isConfidential",
               mr.follow_up_date as "followUpDate", mr.tags, mr.file_url as "fileUrl",
               mr.created_by as "createdBy", mr.created_at as "createdAt", mr.updated_at as "updatedAt",
               a.name as "animalName", a.species as "animalSpecies", a.breed as "animalBreed",
               a.unique_id as "animalUniqueId",
               COALESCE(ag_direct.name, ag.name) as "groupName",
               mr.group_id as "groupId",
               mr.head_count_treated as "headCountTreated",
               mr.affected_count as "affectedCount",
               mr.mortality_count as "mortalityCount",
               mr.event_date as "eventDate",
               mr.campaign_id as "campaignId",
               COALESCE(vet.first_name || ' ' || vet.last_name, '') as "veterinarianName"
        FROM medical_records mr
        LEFT JOIN animals a ON a.id = mr.animal_id
        LEFT JOIN animal_groups ag ON ag.id = a.group_id
        LEFT JOIN animal_groups ag_direct ON ag_direct.id = mr.group_id
        LEFT JOIN users vet ON vet.id = mr.veterinarian_id
        ${where}
        ORDER BY mr.created_at DESC LIMIT $${idx + 1} OFFSET $${idx + 2}
      `;
      const countQuery = `
        SELECT COUNT(*) as count FROM medical_records mr
        LEFT JOIN animals a ON a.id = mr.animal_id
        LEFT JOIN animal_groups ag_direct ON ag_direct.id = mr.group_id ${where}
      `;

      const [recordsResult, countResult] = await Promise.all([
        database.query(query, [...params, limit, offset]),
        database.query(countQuery, params),
      ]);

      return {
        records: recordsResult.rows,
        total: parseInt(countResult.rows[0]?.count || '0', 10),
      };
    } catch (error) {
      throw new DatabaseError('Error fetching enterprise medical records', { originalError: error });
    }
  }

  /**
   * Get all vaccination records across an enterprise's animals.
   */
  async listEnterpriseVaccinations(enterpriseId: string, filters: {
    animalId?: string; groupId?: string; status?: string;
    overdueOnly?: boolean; upcomingOnly?: boolean;
    limit?: number; offset?: number;
  } = {}): Promise<{ vaccinations: any[]; total: number }> {
    try {
      // Same as listEnterpriseRecords: a vaccination reaches the enterprise via its animal OR
      // its group. Joining only on animals hid every flock vaccination.
      // An entry marked "entered by mistake" is history, not a due date: it leaves this tracker.
      const conditions: string[] = [`(a.enterprise_id = $1 OR ag_direct.enterprise_id = $1)`, `vr.entered_by_mistake_at IS NULL`];
      const params: any[] = [enterpriseId];
      let idx = 1;

      if (filters.animalId) { idx++; conditions.push(`vr.animal_id = $${idx}`); params.push(filters.animalId); }
      if (filters.groupId) { idx++; conditions.push(`(a.group_id = $${idx} OR vr.group_id = $${idx})`); params.push(filters.groupId); }
      if (filters.overdueOnly) { conditions.push(`vr.next_due_date < app_today()`); }
      if (filters.upcomingOnly) { conditions.push(`vr.next_due_date BETWEEN app_today() AND app_today() + INTERVAL '30 days'`); }

      const where = `WHERE ${conditions.join(' AND ')}`;
      const limit = Math.min(filters.limit || 50, 200);
      const offset = filters.offset || 0;

      const query = `
        SELECT vr.id, vr.animal_id as "animalId", vr.vaccine_name as "vaccineName",
               vr.vaccine_type as "vaccineType", vr.batch_number as "batchNumber", vr.batch_expiry::text as "batchExpiry",
               vr.manufacturer, vr.date_administered as "dateAdministered",
               vr.next_due_date as "nextDueDate", vr.administered_by as "administeredBy",
               vr.is_valid as "isValid", vr.dosage, vr.reaction_notes as "reactionNotes",
               vr.created_at as "createdAt",
               a.name as "animalName", a.species as "animalSpecies", a.unique_id as "animalUniqueId",
               -- ag_direct is the group this vaccination is ABOUT; ag is the group its animal
               -- happens to belong to. A flock vaccination has only the former.
               COALESCE(ag_direct.name, ag.name) as "groupName",
               vr.group_id as "groupId",
               vr.head_count_treated as "headCountTreated",
               vr.campaign_id as "campaignId",
               CASE
                 WHEN vr.next_due_date < app_today() THEN 'overdue'
                 WHEN vr.next_due_date <= app_today() + INTERVAL '30 days' THEN 'upcoming'
                 ELSE 'current'
               END as "dueStatus"
        FROM vaccination_records vr
        LEFT JOIN animals a ON a.id = vr.animal_id
        LEFT JOIN animal_groups ag ON ag.id = a.group_id
        LEFT JOIN animal_groups ag_direct ON ag_direct.id = vr.group_id
        ${where}
        ORDER BY vr.next_due_date ASC NULLS LAST, vr.date_administered DESC
        LIMIT $${idx + 1} OFFSET $${idx + 2}
      `;
      const countQuery = `
        SELECT COUNT(*) as count FROM vaccination_records vr
        LEFT JOIN animals a ON a.id = vr.animal_id
        LEFT JOIN animal_groups ag_direct ON ag_direct.id = vr.group_id ${where}
      `;

      const [data, cnt] = await Promise.all([
        database.query(query, [...params, limit, offset]),
        database.query(countQuery, params),
      ]);

      return { vaccinations: data.rows, total: parseInt(cnt.rows[0]?.count || '0', 10) };
    } catch (error) {
      throw new DatabaseError('Error fetching enterprise vaccinations', { originalError: error });
    }
  }

  /**
   * Comprehensive medical stats across an entire enterprise.
   */
  async getEnterpriseMedicalStats(enterpriseId: string): Promise<any> {
    try {
      const [
        totalAnimals, records, vaccinations, allergies, labs,
        upcoming, recentRecords, groupStats
      ] = await Promise.all([
        database.query(
          `SELECT COUNT(*) as total, COUNT(CASE WHEN is_active THEN 1 END) as active FROM animals WHERE enterprise_id = $1`,
          [enterpriseId]
        ),
        database.query(
          `SELECT COUNT(*) as count, mr.record_type as type
           FROM medical_records mr
           LEFT JOIN animals a ON a.id = mr.animal_id
           LEFT JOIN animal_groups agx ON agx.id = mr.group_id
           WHERE (a.enterprise_id = $1 OR agx.enterprise_id = $1) GROUP BY mr.record_type`,
          [enterpriseId]
        ),
        database.query(
          `SELECT COUNT(*) as total,
                  COUNT(CASE WHEN vr.next_due_date < app_today() THEN 1 END) as overdue,
                  COUNT(CASE WHEN vr.next_due_date BETWEEN app_today() AND app_today() + INTERVAL '30 days' THEN 1 END) as upcoming_due,
                  COUNT(CASE WHEN vr.date_administered >= app_today() - INTERVAL '30 days' THEN 1 END) as recent
           FROM vaccination_records vr
           LEFT JOIN animals a ON a.id = vr.animal_id
           LEFT JOIN animal_groups agx ON agx.id = vr.group_id
           WHERE (a.enterprise_id = $1 OR agx.enterprise_id = $1) AND vr.entered_by_mistake_at IS NULL`,
          [enterpriseId]
        ),
        database.query(
          `SELECT COUNT(*) as total, COUNT(CASE WHEN ar.is_active THEN 1 END) as active
           FROM allergy_records ar
           LEFT JOIN animals a ON a.id = ar.animal_id
           LEFT JOIN animal_groups agx ON agx.id = ar.group_id
           WHERE (a.enterprise_id = $1 OR agx.enterprise_id = $1)`,
          [enterpriseId]
        ),
        database.query(
          `SELECT COUNT(*) as total,
                  COUNT(CASE WHEN lr.status = 'pending' THEN 1 END) as pending,
                  COUNT(CASE WHEN lr.status = 'completed' THEN 1 END) as completed
           FROM lab_results lr
           LEFT JOIN animals a ON a.id = lr.animal_id
           LEFT JOIN animal_groups agx ON agx.id = lr.group_id
           WHERE (a.enterprise_id = $1 OR agx.enterprise_id = $1)`,
          [enterpriseId]
        ),
        database.query(
          `SELECT COUNT(*) as count FROM medical_records mr
           LEFT JOIN animals a ON a.id = mr.animal_id
           LEFT JOIN animal_groups agx ON agx.id = mr.group_id
           WHERE (a.enterprise_id = $1 OR agx.enterprise_id = $1)
             AND mr.follow_up_date IS NOT NULL
             AND mr.follow_up_date >= app_today()
             AND mr.follow_up_date <= app_today() + INTERVAL '7 days'`,
          [enterpriseId]
        ),
        database.query(
          `SELECT mr.id, mr.title, mr.record_type as "recordType", mr.severity, mr.status,
                  mr.created_at as "createdAt", a.name as "animalName", a.species as "animalSpecies",
                  agx.name as "groupName", mr.head_count_treated as "headCountTreated"
           FROM medical_records mr LEFT JOIN animals a ON a.id = mr.animal_id
           LEFT JOIN animal_groups agx ON agx.id = mr.group_id
           WHERE (a.enterprise_id = $1 OR agx.enterprise_id = $1)
           ORDER BY mr.created_at DESC LIMIT 10`,
          [enterpriseId]
        ),
        database.query(
          `SELECT ag.id, ag.name, ag.group_type as "groupType", ag.species, ag.management_mode as "managementMode",
                  -- A batch group has no animals rows; its population is the stored headcount.
                  CASE WHEN ag.management_mode = 'batch' THEN ag.current_count
                       ELSE COUNT(DISTINCT a.id) END as "animalCount",
                  -- Records reached through a member animal OR attached to the group itself.
                  COUNT(DISTINCT mr.id) as "recordCount",
                  COUNT(DISTINCT CASE WHEN vr.next_due_date < app_today() THEN vr.id END) as "overdueVaccinations"
           FROM animal_groups ag
           LEFT JOIN animals a ON a.group_id = ag.id AND a.is_active = true
           LEFT JOIN medical_records mr ON mr.animal_id = a.id OR mr.group_id = ag.id
           LEFT JOIN vaccination_records vr ON (vr.animal_id = a.id OR vr.group_id = ag.id) AND vr.entered_by_mistake_at IS NULL
           WHERE ag.enterprise_id = $1 AND ag.is_active = true
           GROUP BY ag.id, ag.name, ag.group_type, ag.species, ag.management_mode, ag.current_count
           ORDER BY ag.name`,
          [enterpriseId]
        ),
      ]);

      const recordsByType: Record<string, number> = {};
      records.rows.forEach((r: any) => { recordsByType[r.type] = parseInt(r.count); });
      const totalRecords = Object.values(recordsByType).reduce((a: number, b: number) => a + b, 0);

      const vaccRow = vaccinations.rows[0] || {};
      const labRow = labs.rows[0] || {};
      const allergyRow = allergies.rows[0] || {};

      return {
        totalAnimals: parseInt(totalAnimals.rows[0]?.total || '0'),
        activeAnimals: parseInt(totalAnimals.rows[0]?.active || '0'),
        totalRecords,
        recordsByType,
        vaccinations: {
          total: parseInt(vaccRow.total || '0'),
          overdue: parseInt(vaccRow.overdue || '0'),
          upcomingDue: parseInt(vaccRow.upcoming_due || '0'),
          recentlyAdministered: parseInt(vaccRow.recent || '0'),
        },
        allergies: {
          total: parseInt(allergyRow.total || '0'),
          active: parseInt(allergyRow.active || '0'),
        },
        labResults: {
          total: parseInt(labRow.total || '0'),
          pending: parseInt(labRow.pending || '0'),
          completed: parseInt(labRow.completed || '0'),
        },
        upcomingFollowUps: parseInt(upcoming.rows[0]?.count || '0'),
        recentRecords: recentRecords.rows,
        groupHealth: groupStats.rows.map((g: any) => ({
          ...g,
          animalCount: parseInt(g.animalCount || '0'),
          recordCount: parseInt(g.recordCount || '0'),
          overdueVaccinations: parseInt(g.overdueVaccinations || '0'),
        })),
      };
    } catch (error) {
      throw new DatabaseError('Error fetching enterprise medical stats', { originalError: error });
    }
  }
}

export default new MedicalRecordService();
