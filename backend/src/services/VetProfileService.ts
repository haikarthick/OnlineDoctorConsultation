import UploadedFileService from './UploadedFileService';
import database from '../utils/database';
import { DatabaseError, NotFoundError, ValidationError } from '../utils/errors';

/**
 * Owner decision 2026-12-30 (HP-035): families and farmers see and book only a vet whose registration number an admin
 * has checked (vet_profiles.is_verified, set by the admin licence check). One SQL fragment and one check, used by every
 * list, profile page and booking path, so no screen can show an unchecked vet to the public.
 */
export const VET_CHECKED_SQL = (vp = 'vp') => `${vp}.is_verified = true`;
export const VET_NOT_CHECKED_MESSAGE = "This vet's registration has not been checked by our team yet, so they cannot be booked. Choose another vet; this vet appears in Find a vet once the check is done.";


export interface VetProfile {
  id: string;
  userId: string;
  licenseNumber: string;
  specializations: string[];
  qualifications: string[];
  yearsOfExperience: number;
  bio?: string;
  clinicName?: string;
  clinicAddress?: string;
  consultationFee: number;
  currency: string;
  isVerified: boolean;
  isAvailable: boolean;
  acceptsEmergency: boolean;
  languages: string[];
  rating: number;
  totalReviews: number;
  totalConsultations: number;
  createdAt: Date;
  updatedAt: Date;
  // Joined fields
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
}

export interface VetProfileCreateDTO {
  licenseNumber: string;
  specializations?: string[];
  qualifications?: string[];
  yearsOfExperience?: number;
  bio?: string;
  clinicName?: string;
  clinicAddress?: string;
  consultationFee?: number;
  currency?: string;
  isAvailable?: boolean;
  acceptsEmergency?: boolean;
  languages?: string[];
}

/** Never shown to anyone but the vet and an admin. */
// a vet's own contact details are theirs: families reach a vet through bookings and chat, never by harvesting emails or numbers
const PRIVATE_PROFILE_FIELDS = ['payoutAccountName', 'payoutAccountNumber', 'payoutIfsc', 'payoutUpi', 'gstin', 'email', 'phone'];

export class VetProfileService {
  /** Refuses, in words, a booking or new consultation with a vet whose registration is not checked (HP-035). */
  async assertBookable(vetId: string): Promise<void> {
    const r = await database.query(`SELECT ${VET_CHECKED_SQL('vp')} AS ok FROM vet_profiles vp WHERE vp.user_id = $1`, [vetId]);
    if (!r.rows[0]?.ok) throw new ValidationError(VET_NOT_CHECKED_MESSAGE, undefined, 'BK_VET_NOT_CHECKED');
  }

  /** May this person open the page of a vet whose registration is not checked yet? Only someone already seen by them. */
  async hasSeen(vetId: string, userId: string): Promise<boolean> {
    const r = await database.query(
      `SELECT EXISTS (SELECT 1 FROM bookings WHERE veterinarian_id = $1 AND pet_owner_id = $2)
           OR EXISTS (SELECT 1 FROM consultations WHERE veterinarian_id = $1 AND user_id = $2) AS seen`, [vetId, userId]);
    return !!r.rows[0]?.seen;
  }

  publicView(profile: VetProfile): VetProfile {
    const copy: any = { ...profile };
    for (const field of PRIVATE_PROFILE_FIELDS) delete copy[field];
    return copy;
  }

  async getProfileByUserId(userId: string): Promise<VetProfile> {
    try {
      const query = `
        SELECT vp.id, vp.user_id as "userId", vp.license_number as "licenseNumber",
               vp.specializations, vp.qualifications,
               vp.years_of_experience as "yearsOfExperience", vp.bio,
               vet_clinic_name(vp.user_id, vp.clinic_name) as "clinicName", vet_clinic_address(vp.user_id, vp.clinic_address, vp.clinic_name) as "clinicAddress",
               vp.consultation_fee as "consultationFee", vp.currency,
               vp.is_verified as "isVerified", vp.is_available as "isAvailable",
               vp.license_council as "licenseCouncil", vp.license_checked_at as "licenseCheckedAt",
               vp.accepts_emergency as "acceptsEmergency",
               (SELECT COALESCE(json_agg(json_build_object('day', s.day_of_week, 'start', s.start_time, 'end', s.end_time)
                 ORDER BY array_position(ARRAY['monday','tuesday','wednesday','thursday','friday','saturday','sunday']::text[], s.day_of_week::text)), '[]'::json)
                  FROM vet_schedules s WHERE s.veterinarian_id = vp.user_id AND s.is_active = true) as "weeklyHours",
               vp.languages, vp.rating, vp.total_reviews as "totalReviews",
               vp.total_consultations as "totalConsultations",
               vp.emergency_consultation_fee as "emergencyConsultationFee", vp.gstin,
               vp.payout_account_name as "payoutAccountName",
               vp.payout_account_number as "payoutAccountNumber",
               vp.payout_ifsc as "payoutIfsc", vp.payout_upi as "payoutUpi",
               u.first_name as "firstName", u.last_name as "lastName", u.email, u.phone,
               vp.created_at as "createdAt", vp.updated_at as "updatedAt"
        FROM vet_profiles vp JOIN users u ON u.id = vp.user_id
        WHERE vp.user_id = $1
      `;
      const result = await database.query(query, [userId]);
      if (result.rows.length === 0) throw new NotFoundError('VetProfile', userId, 'MD_VET_NOT_FOUND');
      return result.rows[0];
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      throw new DatabaseError('Error fetching vet profile', { originalError: error });
    }
  }

  async listVets(
    limit: number = 20,
    offset: number = 0,
    filters?: {
      specialization?: string;
      language?: string;
      acceptsEmergency?: boolean;
      minRating?: number;
      maxFee?: number;
      minFee?: number;
      search?: string;
      availableOnly?: boolean;
      sortBy?: string;
      sortOrder?: string;
      certificateType?: string;
      /** admin only: also list vets whose registration is not checked yet */
      includeUnchecked?: boolean;
    }
  ): Promise<{ vets: VetProfile[]; total: number }> {
    try {
      let query = `
        SELECT vp.id, vp.user_id as "userId", vp.license_number as "licenseNumber",
               vp.specializations, vp.qualifications,
               vp.years_of_experience as "yearsOfExperience", vp.bio,
               vet_clinic_name(vp.user_id, vp.clinic_name) as "clinicName", vet_clinic_address(vp.user_id, vp.clinic_address, vp.clinic_name) as "clinicAddress",
               vp.consultation_fee as "consultationFee",
               vp.currency, vp.is_verified as "isVerified",
               vp.is_available as "isAvailable", vp.accepts_emergency as "acceptsEmergency",
               (SELECT COALESCE(json_agg(json_build_object('day', s.day_of_week, 'start', s.start_time, 'end', s.end_time)
                 ORDER BY array_position(ARRAY['monday','tuesday','wednesday','thursday','friday','saturday','sunday']::text[], s.day_of_week::text)), '[]'::json)
                  FROM vet_schedules s WHERE s.veterinarian_id = vp.user_id AND s.is_active = true) as "weeklyHours",
               vp.languages, vp.rating, vp.total_reviews as "totalReviews",
               vp.total_consultations as "totalConsultations",
               COALESCE(vp.certificate_types, '{}') as "certificateTypes",
               u.first_name as "firstName", u.last_name as "lastName",
               vp.created_at as "createdAt", vp.updated_at as "updatedAt"
        FROM vet_profiles vp JOIN users u ON u.id = vp.user_id
        WHERE u.is_active = true AND u.role = 'veterinarian'
      `;
      // role filter: a user who was a vet but later changed role keeps their vet_profiles
      // row; without this they would still surface as a bookable doctor.
      let countWhere = " WHERE u.is_active = true AND u.role = 'veterinarian'";
      if (!filters?.includeUnchecked) {
        query += ` AND ${VET_CHECKED_SQL('vp')}`;
        countWhere += ` AND ${VET_CHECKED_SQL('vp')}`;
      }
      const params: any[] = [];
      const countParams: any[] = [];
      let idx = 0;
      let cIdx = 0;

      if (filters?.specialization) {
        idx++; cIdx++;
        query += ` AND $${idx} = ANY(vp.specializations)`;
        countWhere += ` AND $${cIdx} = ANY(vp.specializations)`;
        params.push(filters.specialization);
        countParams.push(filters.specialization);
      }

      if (filters?.language) {
        idx++; cIdx++;
        query += ` AND $${idx} = ANY(vp.languages)`;
        countWhere += ` AND $${cIdx} = ANY(vp.languages)`;
        params.push(filters.language);
        countParams.push(filters.language);
      }

      if (filters?.acceptsEmergency) {
        query += ` AND vp.accepts_emergency = true`;
        countWhere += ` AND vp.accepts_emergency = true`;
      }

      if (filters?.availableOnly) {
        query += ` AND vp.is_available = true`;
        countWhere += ` AND vp.is_available = true`;
      }

      if (filters?.minRating != null && filters.minRating > 0) {
        idx++; cIdx++;
        query += ` AND vp.rating >= $${idx}`;
        countWhere += ` AND vp.rating >= $${cIdx}`;
        params.push(filters.minRating);
        countParams.push(filters.minRating);
      }

      if (filters?.minFee != null) {
        idx++; cIdx++;
        query += ` AND vp.consultation_fee >= $${idx}`;
        countWhere += ` AND vp.consultation_fee >= $${cIdx}`;
        params.push(filters.minFee);
        countParams.push(filters.minFee);
      }

      if (filters?.maxFee != null) {
        idx++; cIdx++;
        query += ` AND vp.consultation_fee <= $${idx}`;
        countWhere += ` AND vp.consultation_fee <= $${cIdx}`;
        params.push(filters.maxFee);
        countParams.push(filters.maxFee);
      }

      if (filters?.search) {
        idx++; cIdx++;
        const searchClause = ` AND (
          u.first_name ILIKE $${idx} OR u.last_name ILIKE $${idx}
          OR vet_clinic_name(vp.user_id, vp.clinic_name) ILIKE $${idx}
          OR EXISTS (SELECT 1 FROM unnest(vp.specializations) s WHERE s ILIKE $${idx})
          OR EXISTS (SELECT 1 FROM unnest(vp.qualifications) q WHERE q ILIKE $${idx})
        )`;
        query += searchClause;
        countWhere += searchClause.replace(new RegExp(`\\$\\{${idx}\\}`, 'g'), `$${cIdx}`);
        const like = `%${filters.search}%`;
        params.push(like);
        countParams.push(like);
      }

      if (filters?.certificateType) {
        idx++; cIdx++;
        query += ` AND $${idx} = ANY(COALESCE(vp.certificate_types, '{}'))`;
        countWhere += ` AND $${cIdx} = ANY(COALESCE(vp.certificate_types, '{}'))`;
        params.push(filters.certificateType);
        countParams.push(filters.certificateType);
      }

      // Sorting
      const sortMap: Record<string, string> = {
        rating: 'vp.rating', fee_asc: 'vp.consultation_fee', fee_desc: 'vp.consultation_fee',
        experience: 'vp.years_of_experience', consultations: 'vp.total_consultations',
        reviews: 'vp.total_reviews', name: 'u.first_name', newest: 'vp.created_at'
      };
      const sortCol = sortMap[filters?.sortBy || ''] || 'vp.rating';
      const sortDir = (filters?.sortBy === 'fee_asc') ? 'ASC' :
                      (filters?.sortBy === 'name') ? 'ASC' :
                      (filters?.sortOrder === 'asc') ? 'ASC' : 'DESC';
      query += ` ORDER BY ${sortCol} ${sortDir}`;

      const countQuery = `SELECT COUNT(*) as count FROM vet_profiles vp JOIN users u ON u.id = vp.user_id${countWhere}`;

      query += ` LIMIT $${idx + 1} OFFSET $${idx + 2}`;
      params.push(limit, offset);

      const [vetsResult, countResult] = await Promise.all([
        database.query(query, params),
        database.query(countQuery, countParams),
      ]);

      return {
        vets: vetsResult.rows,
        total: parseInt(countResult.rows[0]?.count || '0', 10),
      };
    } catch (error) {
      throw new DatabaseError('Error listing vets', { originalError: error });
    }
  }

  /** An admin checked the registration number on this council's register (VPR-009). */
  async recordRegisterCheck(userId: string, council: string, adminId: string): Promise<VetProfile> {
    await database.query(
      `UPDATE vet_profiles SET is_verified = true, license_council = $2, license_checked_by = $3, license_checked_at = NOW(), updated_at = NOW()
        WHERE user_id = $1 AND COALESCE(license_number, '') <> ''`, [userId, council, adminId]);
    return this.getProfileByUserId(userId);
  }

  async updateProfile(userId: string, updates: Partial<VetProfileCreateDTO>): Promise<VetProfile> {
    try {
      const fieldMap: Record<string, string> = {
        licenseNumber: 'license_number', specializations: 'specializations',
        qualifications: 'qualifications', yearsOfExperience: 'years_of_experience',
        bio: 'bio', clinicName: 'clinic_name', clinicAddress: 'clinic_address',
        consultationFee: 'consultation_fee', currency: 'currency',
        isAvailable: 'is_available', acceptsEmergency: 'accepts_emergency',
        languages: 'languages',
        profileImage: 'profile_image', certificateTypes: 'certificate_types',
        emergencyConsultationFee: 'emergency_consultation_fee', gstin: 'gstin',
        payoutAccountName: 'payout_account_name', payoutAccountNumber: 'payout_account_number',
        payoutIfsc: 'payout_ifsc', payoutUpi: 'payout_upi',
      };

      // Whitelist rule: only mapped keys may reach SQL (never raw request keys)
      const entries = Object.entries(updates).filter(([k, v]) => v !== undefined && fieldMap[k]);
      if (entries.length === 0) return this.getProfileByUserId(userId);

      const sets = entries.map(([key], i) => `${fieldMap[key]} = $${i + 2}`);
      const values = entries.map(([_, v]) => v);
      // A different registration number has not been checked yet, so the verified mark goes (VPR-009).
      const lic = entries.findIndex(([k]) => k === 'licenseNumber');
      if (lic >= 0) sets.push(`is_verified = (is_verified AND license_number IS NOT DISTINCT FROM $${lic + 2}::varchar)`);

      const query = `
        UPDATE vet_profiles SET ${sets.join(', ')}, updated_at = NOW()
        WHERE user_id = $1
        RETURNING id, user_id as "userId", license_number as "licenseNumber",
                  specializations, qualifications,
                  years_of_experience as "yearsOfExperience", bio,
                  clinic_name as "clinicName", clinic_address as "clinicAddress",
                  consultation_fee as "consultationFee",
                  currency, is_verified as "isVerified",
                  is_available as "isAvailable", accepts_emergency as "acceptsEmergency",
                  rating, total_reviews as "totalReviews",
                  total_consultations as "totalConsultations",
                  profile_image as "profileImage", languages,
                  COALESCE(certificate_types, '{}') as "certificateTypes",
                  emergency_consultation_fee as "emergencyConsultationFee", gstin,
                  payout_account_name as "payoutAccountName",
                  payout_account_number as "payoutAccountNumber",
                  payout_ifsc as "payoutIfsc", payout_upi as "payoutUpi",
                  created_at as "createdAt", updated_at as "updatedAt"
      `;
      const photoAfter = (updates as { profileImage?: string | null }).profileImage;
      const photoBefore: string | null = photoAfter === undefined ? null
        : (await database.query('SELECT profile_image FROM vet_profiles WHERE user_id = $1', [userId])).rows[0]?.profile_image || null;
      const result = await database.query(query, [userId, ...values]);
      if (result.rows.length === 0) throw new NotFoundError('VetProfile', userId, 'MD_VET_NOT_FOUND');
      // A replaced or removed profile photo is deleted, once nothing else shows it.
      if (photoBefore && photoBefore !== (photoAfter || '')) await UploadedFileService.release([photoBefore], userId);
      return result.rows[0];
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      throw new DatabaseError('Error updating vet profile', { originalError: error });
    }
  }
}

export default new VetProfileService();
