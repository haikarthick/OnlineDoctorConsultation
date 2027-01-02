import { v4 as uuidv4 } from 'uuid';
import { Consultation } from '../models/types';
import database from '../utils/database';
import { DatabaseError, NotFoundError } from '../utils/errors';
import logger from '../utils/logger';

export class ConsultationService {
  async createConsultation(userId: string, veterinarianId: string, data: any): Promise<Consultation> {
    try {
      const consultationId = uuidv4();
      const query = `
        INSERT INTO consultations (id, user_id, veterinarian_id, animal_id, animal_type, symptom_description, status, scheduled_at, booking_id, group_id, created_by, consultation_type, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW(), NOW())
        RETURNING id, user_id as "userId", veterinarian_id as "veterinarianId", animal_id as "animalId", group_id as "groupId",
                  animal_type as "animalType", symptom_description as "symptomDescription", status,
                  scheduled_at as "scheduledAt", booking_id as "bookingId", consultation_type as "consultationType",
                  created_at as "createdAt", updated_at as "updatedAt"
      `;

      const result = await database.query(query, [
        consultationId,
        userId,
        veterinarianId,
        data.animalId || null,
        data.animalType,
        data.symptomDescription,
        'scheduled',
        data.scheduledAt || new Date(),
        data.bookingId || null,
        data.groupId || null,
        data.createdBy || null,
        data.consultationType || 'video'
      ]);

      logger.info('Consultation created', { consultationId, userId, veterinarianId, animalId: data.animalId });
      return result.rows[0];
    } catch (error) {
      throw new DatabaseError('Error creating consultation', { originalError: error });
    }
  }

  async getConsultation(consultationId: string): Promise<Consultation> {
    try {
      const query = `
        SELECT c.id, c.user_id as "userId", c.veterinarian_id as "veterinarianId", c.animal_id as "animalId", c.animal_type as "animalType",
               c.group_id as "groupId",
               c.symptom_description as "symptomDescription", c.status, c.scheduled_at as "scheduledAt",
               c.started_at as "startedAt", c.completed_at as "completedAt", c.diagnosis, c.prescription, c.notes, c.duration,
               c.clinical_notes as "clinicalNotes",
               -- VPR-130: the weight and body condition the vet took in this consultation live in weight_history
               (SELECT wh.weight FROM weight_history wh WHERE wh.source = 'medical_record' AND wh.source_id = c.id ORDER BY wh.recorded_at DESC LIMIT 1) as "consultWeightKg",
               (SELECT wh.body_condition_score FROM weight_history wh WHERE wh.source = 'medical_record' AND wh.source_id = c.id ORDER BY wh.recorded_at DESC LIMIT 1) as "consultBodyCondition",
               c.created_at as "createdAt", c.updated_at as "updatedAt",
               -- When the appointment is about a whole group, the room needs to know which one and how big it is.
               ag.name as "groupName", ag.group_type as "groupType", ag.species as "groupSpecies",
               ag.management_mode as "groupManagementMode", ag.current_count as "groupHeadCount", ag.enterprise_id as "groupEnterpriseId"
        FROM consultations c LEFT JOIN animal_groups ag ON ag.id = c.group_id
        WHERE c.id = $1
      `;

      const result = await database.query(query, [consultationId]);
      if (result.rows.length === 0) {
        throw new NotFoundError('Consultation', consultationId, 'MD_CONSULT_NOT_FOUND');
      }
      return result.rows[0];
    } catch (error) {
      if (error instanceof NotFoundError) {
        throw error;
      }
      throw new DatabaseError('Error fetching consultation', { originalError: error });
    }
  }

  async updateConsultation(consultationId: string, updates: Partial<Consultation>): Promise<Consultation> {
    try {
      const validUpdates: Record<string, any> = {
        status: updates.status,
        started_at: updates.startedAt,
        completed_at: updates.completedAt,
        diagnosis: updates.diagnosis,
        prescription: updates.prescription,
        notes: (updates as any).notes,
        animal_id: (updates as any).animalId,
        duration: updates.duration,
        // VPR-130: S, O (vitals) and P; weight and body condition are kept in weight_history instead
        clinical_notes: (updates as any).clinicalNotes === undefined ? undefined : JSON.stringify({
          subjective: (updates as any).clinicalNotes.subjective || null,
          objective: (updates as any).clinicalNotes.objective || null,
          plan: (updates as any).clinicalNotes.plan || null,
          vitals: (updates as any).clinicalNotes.vitals || {},
        }),
      };

      const fields = Object.entries(validUpdates)
        .filter(([_, value]) => value !== undefined)
        .map(([key], idx) => `${key} = $${idx + 2}`);

      const values = Object.values(validUpdates).filter(v => v !== undefined);

      if (fields.length === 0) {
        return this.getConsultation(consultationId);
      }

      const query = `
        UPDATE consultations SET ${fields.join(', ')}, updated_at = NOW()
        WHERE id = $1
        RETURNING id, user_id as "userId", veterinarian_id as "veterinarianId", animal_id as "animalId",
                  animal_type as "animalType", symptom_description as "symptomDescription", status,
                  scheduled_at as "scheduledAt", started_at as "startedAt", completed_at as "completedAt",
                  diagnosis, prescription, notes, duration, clinical_notes as "clinicalNotes",
                  created_at as "createdAt", updated_at as "updatedAt"
      `;

      const result = await database.query(query, [consultationId, ...values]);
      logger.info('Consultation updated', { consultationId });
      return result.rows[0];
    } catch (error) {
      throw new DatabaseError('Error updating consultation', { originalError: error });
    }
  }

  async listConsultations(userId?: string, veterinarianId?: string, limit: number = 10, offset: number = 0, status?: string, networkId?: string) {
    try {
      let query = `SELECT c.id, c.user_id AS "userId", c.veterinarian_id AS "veterinarianId", c.animal_id AS "animalId", c.animal_type AS "animalType",
                   c.symptom_description AS "symptomDescription", c.status, c.scheduled_at AS "scheduledAt",
                   c.diagnosis, c.notes, c.duration,
                   c.network_id AS "networkId", hn.name AS "networkName",
                   c.created_at AS "createdAt", c.updated_at AS "updatedAt"
                   FROM consultations c
                   LEFT JOIN hospital_networks hn ON hn.id = c.network_id
                   WHERE 1=1`;
      const params: any[] = [];
      let paramCount = 0;

      if (userId) {
        paramCount++;
        query += ` AND c.user_id = $${paramCount}`;
        params.push(userId);
      }

      if (veterinarianId) {
        paramCount++;
        query += ` AND c.veterinarian_id = $${paramCount}`;
        params.push(veterinarianId);
      }

      if (status) {
        paramCount++;
        query += ` AND c.status = $${paramCount}`;
        params.push(status);
      }

      if (networkId === 'none') {
        query += ` AND c.network_id IS NULL`;
      } else if (networkId) {
        paramCount++;
        query += ` AND c.network_id = $${paramCount}`;
        params.push(networkId);
      }

      query += ` ORDER BY c.scheduled_at DESC LIMIT $${paramCount + 1} OFFSET $${paramCount + 2}`;
      params.push(limit, offset);

      const result = await database.query(query, params);
      return result.rows;
    } catch (error) {
      throw new DatabaseError('Error listing consultations', { originalError: error });
    }
  }
}

export default new ConsultationService();
