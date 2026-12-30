import BodyMeasurementService from '../services/BodyMeasurementService';
import { Response } from 'express';
import AnimalAccessService, { ANIMAL_NO_ACCESS_MESSAGE } from '../services/AnimalAccessService';
import { v4 as uuidv4 } from 'uuid';
import { AuthRequest } from '../middleware/auth';
import ConsultationService from '../services/ConsultationService';
import VetProfileService from '../services/VetProfileService';
import database from '../utils/database';
import { ValidationError, NotFoundError, ForbiddenError, CodedError } from '../utils/errors';
import logger from '../utils/logger';
import FarmAccessService, { NO_ACCESS_MESSAGE, roleCan } from '../services/FarmAccessService';
import { vetClientSql, DEAD_BOOKING_STATUSES } from '../services/vetClientRule';
import { VET_ACCESS_DAYS } from '../services/FarmAccessService';

export const NEEDS_APPOINTMENT_MESSAGE =
  'You can open a consultation for another person only from an appointment they made with you. Open it from your appointments list, or ask them to book you.';
export const BOOKING_CLOSED_MESSAGE =
  'This appointment is no longer active, so no consultation was opened. Open the newer appointment from your list, or ask for a new booking.';

export const CONSULTATION_FINISHED_MESSAGE =
  'This consultation is finished, so it cannot be reopened or moved to another animal. For a follow-up, ask for a new appointment.';
export const DOCTOR_CHOICE_MESSAGE =
  "Only the animal's owner or farm team can choose another doctor for it, so nothing was created. Ask the owner to book that doctor.";

/** VPR-131: the booking's kind decides the consultation's kind; no booking is a video consultation, as before. */
export function consultationTypeOf(bookingType?: string | null): string {
  switch (bookingType) {
    case 'video_call': return 'video';
    case 'in_person': case 'phone': case 'chat': case 'farm_visit': case 'herd_consultation': return bookingType;
    default: return 'video';
  }
}

export class ConsultationController {
  /**
   * A booking-linked consultation needs a completed payment while payments are on; while they are off only a failed
   * payment stops it. A problem reading the payment state never blocks the consultation (logged instead).
   */
  private async assertBookingPaid(bookingId: string): Promise<void> {
    let refusal: string | null = null;
    try {
      const PaymentModuleConfig = (await import('../services/payment/PaymentModuleConfig')).default;
      if (await PaymentModuleConfig.isEnabled()) {
        const PaymentOrchestrator = (await import('../services/payment/PaymentOrchestrator')).default;
        if (!(await PaymentOrchestrator.isBookingPaid(bookingId))) {
          refusal = 'Payment for this booking has not been completed. Please complete payment before starting the consultation.';
        }
      } else {
        const last = await database.query('SELECT status FROM payments WHERE booking_id = $1 ORDER BY created_at DESC LIMIT 1', [bookingId]);
        if (last.rows[0]?.status === 'failed') {
          refusal = 'Payment for this booking has failed. Please complete payment before starting the consultation.';
        }
      }
    } catch (payErr) {
      logger.warn('Payment check failed (non-blocking)', { bookingId, error: (payErr as Error).message });
    }
    if (refusal) throw new CodedError(402, 'PY_NOT_COMPLETED', refusal);
  }

  async createConsultation(req: AuthRequest, res: Response): Promise<void> {
    try {
      const { veterinarianId, animalType, symptomDescription, scheduledAt, animalId, bookingId, petOwnerId } = req.body;

      if (!veterinarianId || !animalType || !symptomDescription) {
        throw new ValidationError('Missing required fields', undefined, 'GEN_MISSING');
      }

      // H15: a booking opens a consultation only for the two people on it, and an animal typed into the request must be one
      // the caller can already work with. Checked BEFORE the dedup below, which returns an existing consultation.
      const isAdmin = req.userRole === 'admin';
      let booked: { animal_id: string | null; group_id: string | null; pet_owner_id: string; veterinarian_id: string; status: string; updated_at?: string | Date; booking_type?: string | null } | null = null;
      if (bookingId) {
        const b = await database.query('SELECT animal_id, group_id, pet_owner_id, veterinarian_id, status, updated_at, booking_type FROM bookings WHERE id = $1', [bookingId]);
        const row = b.rows[0];
        if (!isAdmin && (!row || (row.pet_owner_id !== req.userId && row.veterinarian_id !== req.userId))) {
          throw new ForbiddenError('We could not find that appointment among yours, so no consultation was opened. Open it from your appointments list.', 'CONSULT_APPT_NOT_FOUND');
        }
        booked = row || null;
      }

      // WHO the patient and the vet are (this row makes them "vet and client" everywhere else, so it is never taken on trust):
      // with an appointment, the two people on it; without one, the caller is the patient - or a vet naming their own client.
      let patientId = req.userId!;
      let vetId: string = veterinarianId;
      let forClient = false;
      if (booked) {
        patientId = booked.pet_owner_id;
        vetId = booked.veterinarian_id;
      } else if (req.userRole === 'veterinarian' && petOwnerId && petOwnerId !== req.userId) {
        const client = veterinarianId === req.userId
          && (await database.query(`SELECT 1 WHERE ${vetClientSql('$1', '$2')}`, [req.userId, petOwnerId])).rows.length > 0;
        if (!client) throw new ForbiddenError(NEEDS_APPOINTMENT_MESSAGE, 'CONSULT_NEEDS_APPOINTMENT');
        patientId = petOwnerId;
        forClient = true;
      }

      if (animalId && !isAdmin && animalId !== booked?.animal_id) {
        const mine = await AnimalAccessService.check({ userId: req.userId!, role: req.userRole, roles: req.userRoles }, animalId, 'write');
        if (!mine.allowed) throw new ForbiddenError(ANIMAL_NO_ACCESS_MESSAGE, 'ANIMAL_ACCESS_DENIED');
      }
      // Without an appointment, naming a doctor other than yourself hands them the animal.
      if (!booked && animalId && !isAdmin && vetId !== req.userId
        && !(await AnimalAccessService.mayBookFor({ userId: req.userId!, role: req.userRole, roles: req.userRoles }, animalId))) {
        throw new ForbiddenError(DOCTOR_CHOICE_MESSAGE, 'DOCTOR_CHOICE_OWNER_ONLY');
      }
      // HP-035: without an appointment, a family starts a consultation only with a vet whose registration is checked,
      // unless that vet has already seen them (a follow-up with the vet they had keeps working).
      if (!booked && !isAdmin && vetId !== req.userId && !(await VetProfileService.hasSeen(vetId, patientId))) {
        await VetProfileService.assertBookable(vetId);
      }

      // === DEDUP LAYER 1: Booking-level dedup (check both booking link and consultations.booking_id) ===
      if (bookingId) {
        // Check 1a: booking.consultation_id
        try {
          const BookingService = (await import('../services/BookingService')).default;
          const booking = await BookingService.getBooking(bookingId);
          if (booking && booking.consultationId) {
            const existing = await ConsultationService.getConsultation(booking.consultationId);
            logger.info('Returning existing consultation from booking link', { bookingId, consultationId: existing.id });
            return res.status(200).json({ success: true, data: existing }) as any;
          }
        } catch (err) {
          logger.warn('Booking lookup failed during dedup', { bookingId, error: (err as Error).message });
        }

        // Check 1b: consultations.booking_id (catches cases where booking link failed but consultation exists)
        try {
          const dupByBooking = await database.query(
            `SELECT id, user_id as "userId", veterinarian_id as "veterinarianId", animal_type as "animalType",
                    symptom_description as "symptomDescription", status, scheduled_at as "scheduledAt",
                    started_at as "startedAt", completed_at as "completedAt", diagnosis, prescription,
                    booking_id as "bookingId",
                    created_at as "createdAt", updated_at as "updatedAt"
             FROM consultations WHERE booking_id = $1 LIMIT 1`,
            [bookingId]
          );
          if (dupByBooking.rows.length > 0) {
            const existing = dupByBooking.rows[0];
            // Also ensure booking is linked
            try {
              await database.query(
                'UPDATE bookings SET consultation_id = $1, updated_at = NOW() WHERE id = $2 AND consultation_id IS NULL',
                [existing.id, bookingId]
              );
            } catch { /* safe to ignore */ }
            logger.info('Returning existing consultation from booking_id column', { bookingId, consultationId: existing.id });
            return res.status(200).json({ success: true, data: existing }) as any;
          }
        } catch (err) {
          logger.warn('Consultation booking_id dedup check failed', { error: (err as Error).message });
        }
      }

      // A new consultation reopens access, so a dead appointment (or one completed long ago) opens nothing.
      if (booked && !isAdmin && (DEAD_BOOKING_STATUSES.includes(booked.status) || (booked.status === 'completed'
        && !!booked.updated_at && Date.now() - new Date(booked.updated_at).getTime() > VET_ACCESS_DAYS * 86400000))) {
        throw new ForbiddenError(BOOKING_CLOSED_MESSAGE, 'CONSULT_BOOKING_CLOSED');
      }

      // Payment (§4.2 rule 4) is asked only AFTER "is this your appointment" and "is it still open": a stranger learns
      // nothing about someone else's booking, and a closed appointment says it is closed rather than "pay first".
      if (booked && bookingId) await this.assertBookingPaid(bookingId);

      // The subject comes from the booking when there is one (never trust a group id typed into the request), otherwise
      // from the request - and then only for a group the person has a role on.
      let groupId: string | null = null;
      let subjectAnimalId: string | null = animalId || null;
      if (bookingId) {
        if (booked) { groupId = booked.group_id || null; subjectAnimalId = booked.animal_id || subjectAnimalId; }
      } else if (req.body.groupId) {
        const g = await database.query('SELECT enterprise_id FROM animal_groups WHERE id = $1', [req.body.groupId]);
        const role = g.rows[0] ? await FarmAccessService.roleOf(g.rows[0].enterprise_id, patientId) : null;
        if (!role && !isAdmin) throw new ForbiddenError(NO_ACCESS_MESSAGE, 'FARM_NO_ACCESS');
        if (!isAdmin && !forClient && !roleCan(role, 'clinical')) throw new ForbiddenError(NO_ACCESS_MESSAGE, 'FARM_NO_ACCESS');
        // Being someone's vet for one animal does not open their herds: the vet must already be connected to this group.
        if (forClient && !(await FarmAccessService.vetMayPrescribeForGroup(req.userId!, req.body.groupId))) {
          throw new ForbiddenError(NEEDS_APPOINTMENT_MESSAGE, 'CONSULT_NEEDS_APPOINTMENT');
        }
        groupId = req.body.groupId;
      }

      // === DEDUP LAYER 2: Vet+patient active consultation dedup ===
      try {
        const dupCheck = await database.query(
          `SELECT id, user_id as "userId", veterinarian_id as "veterinarianId", animal_type as "animalType",
                  symptom_description as "symptomDescription", status, scheduled_at as "scheduledAt",
                  started_at as "startedAt", completed_at as "completedAt", diagnosis, prescription,
                  booking_id as "bookingId",
                  created_at as "createdAt", updated_at as "updatedAt"
           FROM consultations 
           WHERE veterinarian_id = $1 AND user_id = $2 AND status IN ('scheduled', 'in_progress')
             -- The SAME subject only: an open consultation about one animal must not be handed back for another animal or a group.
             AND animal_id IS NOT DISTINCT FROM $3::uuid AND group_id IS NOT DISTINCT FROM $4::uuid
           ORDER BY created_at DESC LIMIT 1`,
          [vetId, patientId, subjectAnimalId, groupId]
        );
        if (dupCheck.rows.length > 0) {
          const existing = dupCheck.rows[0];
          // When someone other than the vet asks for the consultation the vet had opened alone, it is now their request too.
          if (req.userId !== vetId) {
            await database.query('UPDATE consultations SET created_by = $1 WHERE id = $2 AND created_by = veterinarian_id', [req.userId, existing.id]);
          }
          logger.info('Returning existing active consultation (vet+patient dedup)', { 
            consultationId: existing.id, veterinarianId: vetId, patientId 
          });
          if (bookingId) {
            try {
              await database.query(
                'UPDATE bookings SET consultation_id = $1, updated_at = NOW() WHERE id = $2 AND consultation_id IS NULL',
                [existing.id, bookingId]
              );
              // Also update consultation's booking_id if not set
              if (!existing.bookingId) {
                await database.query('UPDATE consultations SET booking_id = $1 WHERE id = $2', [bookingId, existing.id]);
              }
            } catch { /* safe to ignore */ }
          }
          return res.status(200).json({ success: true, data: existing }) as any;
        }
      } catch (err) {
        logger.warn('Consultation dedup check failed', { error: (err as Error).message });
      }

      // === No existing consultation found - create new one ===
      const consultation = await ConsultationService.createConsultation(
        patientId,
        vetId,
        { animalType, symptomDescription, scheduledAt, animalId: subjectAnimalId, groupId, bookingId, createdBy: req.userId,
          // VPR-131: the consultation is the kind of visit that was booked (a farm visit stays a farm visit in the history)
          consultationType: consultationTypeOf(booked?.booking_type) }
      );

      // Link the booking to this consultation
      if (bookingId) {
        try {
          await database.query(
            'UPDATE bookings SET consultation_id = $1, updated_at = NOW() WHERE id = $2',
            [consultation.id, bookingId]
          );
        } catch { /* linking failed, not critical */ }
      }

      res.status(201).json({
        success: true,
        data: consultation
      });
    } catch (error) {
      throw error;
    }
  }

  async getConsultation(req: AuthRequest, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      const consultation = await ConsultationService.getConsultation(id);

      if (consultation.userId !== req.userId && consultation.veterinarianId !== req.userId && req.userRole !== 'admin') {
        throw new ForbiddenError('You do not have permission to view this consultation', 'CONSULT_VIEW_DENIED');
      }

      res.json({
        success: true,
        data: consultation
      });
    } catch (error) {
      throw error;
    }
  }

  async updateConsultation(req: AuthRequest, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      const consultation = await ConsultationService.getConsultation(id);

      if (consultation.veterinarianId !== req.userId && consultation.userId !== req.userId && req.userRole !== 'admin') {
        throw new ForbiddenError('You do not have permission to update this consultation', 'CONSULT_UPDATE_DENIED');
      }

      // A finished consultation stays finished (reopening it would reopen the vet's access), and the server alone says when
      // it finished: that date starts the vet's after-visit window.
      const changes = { ...req.body };
      if (req.userRole !== 'admin') {
        const finished = consultation.status === 'completed' || consultation.status === 'cancelled';
        if (finished && ((changes.status && changes.status !== consultation.status)
          || (changes.animalId !== undefined && changes.animalId !== (consultation as any).animalId))) {
          throw new ForbiddenError(CONSULTATION_FINISHED_MESSAGE, 'CONSULT_FINISHED');
        }
        delete changes.completedAt;
        // Moving a consultation to another animal is naming who may see that animal: never the consultation's own doctor.
        if (changes.animalId && changes.animalId !== (consultation as any).animalId) {
          const who = { userId: req.userId!, role: req.userRole, roles: req.userRoles };
          const target = await AnimalAccessService.check(who, changes.animalId, 'write');
          if (!target.allowed || (target.via !== 'owner'
            && (req.userId === consultation.veterinarianId || !(await AnimalAccessService.mayBookFor(who, changes.animalId))))) {
            throw new ForbiddenError(DOCTOR_CHOICE_MESSAGE, 'DOCTOR_CHOICE_OWNER_ONLY');
          }
        }
      }
      // VPR-130: the diagnosis and the clinical notes are the consultation's vet's to write (or an admin's), never the owner's.
      if (req.userRole !== 'admin' && req.userId !== consultation.veterinarianId
        && (changes.clinicalNotes !== undefined || changes.diagnosis !== undefined || changes.notes !== undefined || changes.prescription !== undefined)) {
        throw new ForbiddenError('Only the vet of this consultation writes its diagnosis and notes. If something in them looks wrong, tell the vet in the chat.', 'MD_CONSULT_NOTES_VET_ONLY');
      }
      if (changes.status === 'completed' && consultation.status !== 'completed') changes.completedAt = changes.completedAt || new Date();

      const updated = await ConsultationService.updateConsultation(id, changes);
      const cn = changes.clinicalNotes;
      const subjectAnimal = (updated as any).animalId || (consultation as any).animalId;
      if (cn && subjectAnimal && (cn.weightKg !== undefined || cn.bodyConditionScore !== undefined)) {
        // One reading per consultation: saving the notes again corrects it instead of adding a second one.
        await database.query(`DELETE FROM weight_history WHERE source = 'medical_record' AND source_id = $1 AND animal_id = $2`, [id, subjectAnimal]);
        if (cn.weightKg || cn.bodyConditionScore) {
          await BodyMeasurementService.record({
            animalId: subjectAnimal, weight: cn.weightKg || null, unit: 'kg', bodyConditionScore: cn.bodyConditionScore || null,
            source: 'medical_record', sourceId: id, recordedBy: req.userId || null, notes: 'Consultation',
          });
        }
      }
      if (cn) {
        const m = (await database.query(`SELECT weight, body_condition_score FROM weight_history WHERE source = 'medical_record' AND source_id = $1 ORDER BY recorded_at DESC LIMIT 1`, [id])).rows[0];
        (updated as any).clinicalNotes = { ...((updated as any).clinicalNotes || {}), weightKg: m?.weight != null ? Number(m.weight) : null, bodyConditionScore: m?.body_condition_score != null ? Number(m.body_condition_score) : null };
      }

      // When consultation is completed, also update the linked booking status
      if (req.body.status === 'completed') {
        try {
          // Find bookings linked to this consultation and mark them completed
          await database.query(
            `UPDATE bookings SET status = 'completed', updated_at = NOW() WHERE consultation_id = $1 AND status != 'completed'`,
            [id]
          );
          logger.info('Linked booking(s) marked as completed', { consultationId: id });
        } catch (err) {
          logger.warn('Failed to update linked booking status', { consultationId: id, error: (err as Error).message });
        }

        // §6.1: create the doctor's earning ledger entry (clearing) - idempotent
        try {
          const EarningsService = (await import('../services/payment/EarningsService')).default;
          await EarningsService.createEarningOnCompletion(id);
        } catch (earnErr) {
          logger.warn('Earning creation failed (non-blocking)', { consultationId: id, error: earnErr });
        }

        // H2: Auto-create medical record summary when consultation completes
        try {
          const consultResult = await database.query(
            `SELECT c.animal_id, c.user_id, c.veterinarian_id, c.diagnosis, c.notes, c.symptom_description
             FROM consultations c WHERE c.id = $1`,
            [id]
          );
          if (consultResult.rows.length > 0) {
            const c = consultResult.rows[0];
            if (c.animal_id) {
              const existingMR = await database.query(
                `SELECT id FROM medical_records WHERE consultation_id = $1 LIMIT 1`,
                [id]
              );
              if (existingMR.rows.length === 0) {
                const mrId = uuidv4();
                const contentParts: string[] = [];
                if (c.symptom_description) contentParts.push(`Symptoms: ${c.symptom_description}`);
                if (c.diagnosis) contentParts.push(`Diagnosis: ${c.diagnosis}`);
                if (c.notes) contentParts.push(`Notes: ${c.notes}`);
                const content = contentParts.length > 0
                  ? contentParts.join('\n')
                  : `Consultation completed on ${new Date().toLocaleDateString()}`;
                await database.query(
                  `INSERT INTO medical_records
                   (id, user_id, animal_id, veterinarian_id, consultation_id, record_type, title, content, created_at, updated_at)
                   VALUES ($1, $2, $3, $4, $5, 'other', $6, $7, NOW(), NOW())`,
                  [mrId, c.user_id, c.animal_id, c.veterinarian_id, id,
                   `Consultation Summary - ${new Date().toLocaleDateString()}`,
                   content]
                );
                logger.info('Auto-created medical record for completed consultation', { consultationId: id, mrId });
              }
            }
          }
        } catch (mrErr) {
          logger.warn('Auto medical record creation failed (non-blocking)', { consultationId: id, error: mrErr });
        }
      }

      res.json({
        success: true,
        data: updated
      });
    } catch (error) {
      throw error;
    }
  }

  async listConsultations(req: AuthRequest, res: Response): Promise<void> {
    try {
      const limit = Math.min(parseInt(req.query.limit as string) || 10, 100);
      const offset = parseInt(req.query.offset as string) || 0;

      let userId = undefined;
      let veterinarianId = undefined;

      if (req.userRole === 'veterinarian') {
        veterinarianId = req.userId;
      } else {
        userId = req.userId;
      }

      const status = req.query.status as string | undefined;
      const networkId = req.query.networkId as string | undefined;
      const consultations = await ConsultationService.listConsultations(userId, veterinarianId, limit, offset, status, networkId);

      res.json({
        success: true,
        data: consultations
      });
    } catch (error) {
      throw error;
    }
  }
}

export default new ConsultationController();
