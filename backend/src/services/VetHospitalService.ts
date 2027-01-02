import DeskAccountService from './DeskAccountService';
import { recordClinicVisit, recordHospitalPatient, notifyOwnerOfClinicVisit, refusedThisClinic } from './hospitalPatients';
import { v4 as uuidv4 } from 'uuid';
import database from '../utils/database';
import { DatabaseError, NotFoundError, ForbiddenError, ConflictError, ValidationError, AppError } from '../utils/errors';
import logger from '../utils/logger';
import HospitalDocumentService from './HospitalDocumentService';
import AnimalService from './AnimalService';
import { VET_CHECKED_SQL } from './VetProfileService';
import { assertNewPassword } from './auth/passwordPolicy';
import PasswordChangeService from './auth/PasswordChangeService';

export const VET_NOT_A_VET_MESSAGE = 'This person does not have a vet account, so they cannot be added as a doctor. Choose a vet from the list, or invite them by e-mail so they can register as a vet. Nothing was changed.';
export const VET_NOT_CHECKED_FOR_CLINIC_MESSAGE = "This vet's registration has not been checked by our team yet, so they cannot be added to your clinic. Ask them to add their veterinary council registration number in Settings; once our team has checked it, they appear in this list. Nothing was changed.";

// ─── Interfaces ─────────────────────────────────────────────

export interface VetHospital {
  id: string;
  /** admin list only (VPR-151) */
  plan?: { name: string | null; status: string };
  documents?: { required: number; approved: number; waiting: number };
  name: string;
  tagline?: string;
  hospitalType: string;
  registrationNumber?: string;
  accreditationBody?: string;
  accreditationNumber?: string;
  accreditationExpiry?: Date;
  description?: string;
  address?: string;
  city?: string;
  state?: string;
  country: string;
  postalCode?: string;
  gpsLatitude?: number;
  gpsLongitude?: number;
  phone?: string;
  emergencyPhone?: string;
  email?: string;
  website?: string;
  logoUrl?: string;
  coverImageUrl?: string;
  establishedYear?: number;
  totalBeds: number;
  icuBeds: number;
  is24Hours: boolean;
  hasEmergency: boolean;
  hasAmbulance: boolean;
  hasPharmacy: boolean;
  hasLab: boolean;
  hasImaging: boolean;
  hasSurgery: boolean;
  hasIcu: boolean;
  specializations: string[];
  facilities: string[];
  acceptedSpecies: string[];
  operatingHours: any;
  ownerId: string;
  isVerified: boolean;
  isActive: boolean;
  verificationStatus: string;
  verificationNote?: string | null;
  drugLicenseExpiry?: string | null;
  tradeLicenseExpiry?: string | null;
  registrationRenewalDate?: string | null;
  rating: number;
  totalReviews: number;
  totalConsultations: number;
  createdAt: Date;
  updatedAt: Date;
  // computed
  ownerName?: string;
  doctorCount?: number;
  departmentCount?: number;
  isNetworkBranch?: boolean;
  branchNetworkId?: string | null;
}

export interface HospitalDepartment {
  id: string;
  hospitalId: string;
  name: string;
  code?: string;
  description?: string;
  specializations: string[];
  floorNumber?: string;
  roomNumbers?: string;
  headDoctorId?: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  // joined
  headDoctorName?: string;
  doctorCount?: number;
}

export interface HospitalDoctor {
  id: string;
  hospitalId: string;
  doctorId: string;
  departmentId?: string;
  hospitalRole: string;
  title?: string;
  employmentType: string;
  isPrimaryHospital: boolean;
  consultationFee?: number;
  isAcceptingPatients: boolean;
  joinedAt: Date;
  endsAt?: Date;
  isActive: boolean;
  // joined
  doctorName?: string;
  doctorEmail?: string;
  departmentName?: string;
  specializations?: string[];
  profileImage?: string;
  licenseNumber?: string;
  yearsOfExperience?: number;
  vetProfileRating?: number;
  registrationChecked?: boolean;
}

export interface HospitalService {
  id: string;
  hospitalId: string;
  serviceName: string;
  category: string;
  description?: string;
  priceMin?: number;
  priceMax?: number;
  currency: string;
  durationMinutes?: number;
  requiresAppointment: boolean;
  isAvailable: boolean;
  createdAt: Date;
}

// ─── DTOs ───────────────────────────────────────────────────

export interface CreateHospitalDTO {
  name: string;
  tagline?: string;
  hospitalType: string;
  registrationNumber?: string;
  accreditationBody?: string;
  accreditationNumber?: string;
  accreditationExpiry?: string;
  description?: string;
  address?: string;
  city?: string;
  state?: string;
  country?: string;
  postalCode?: string;
  gpsLatitude?: number;
  gpsLongitude?: number;
  phone?: string;
  emergencyPhone?: string;
  email?: string;
  website?: string;
  logoUrl?: string;
  coverImageUrl?: string;
  establishedYear?: number;
  totalBeds?: number;
  icuBeds?: number;
  is24Hours?: boolean;
  hasEmergency?: boolean;
  hasAmbulance?: boolean;
  hasPharmacy?: boolean;
  hasLab?: boolean;
  hasImaging?: boolean;
  hasSurgery?: boolean;
  hasIcu?: boolean;
  specializations?: string[];
  facilities?: string[];
  acceptedSpecies?: string[];
  operatingHours?: any;
}

// ─── VetHospitalService ─────────────────────────────────────

/** The positions a clinic can invite for (the staff_positions list). A vet position joins as a doctor; any other is clinic staff. */
export const STAFF_POSITIONS = ['veterinarian', 'surgeon', 'nurse', 'technician', 'receptionist', 'intern', 'radiologist', 'lab_tech', 'anesthesiologist', 'pharmacist', 'admin_staff']
/** A position as a sentence code, so notices and the invitation email name it in the reader's language. */
const POSITION_CODES: Record<string, string> = {
  veterinarian: 'NOTIF_POSITION_VETERINARIAN',
  surgeon: 'NOTIF_POSITION_SURGEON',
  nurse: 'NOTIF_POSITION_NURSE',
  technician: 'NOTIF_POSITION_TECHNICIAN',
  receptionist: 'NOTIF_POSITION_RECEPTIONIST',
  intern: 'NOTIF_POSITION_INTERN',
  radiologist: 'NOTIF_POSITION_RADIOLOGIST',
  lab_tech: 'NOTIF_POSITION_LAB_TECH',
  anesthesiologist: 'NOTIF_POSITION_ANESTHESIOLOGIST',
  pharmacist: 'NOTIF_POSITION_PHARMACIST',
  admin_staff: 'NOTIF_POSITION_ADMIN_STAFF',
};
export const positionCode = (position: string | null | undefined): string => POSITION_CODES[position || 'veterinarian'] || String(position).replace(/_/g, ' ');

export const VET_POSITIONS = ['veterinarian', 'surgeon']

export class VetHospitalService {

  // ─── Schema Setup ─────────────────────────────────────────
  async ensureTables(): Promise<void> {
    try {
      await database.query(`
        CREATE TABLE IF NOT EXISTS vet_hospitals (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          name VARCHAR(255) NOT NULL,
          hospital_type VARCHAR(50) NOT NULL DEFAULT 'multi_specialty'
            CHECK (hospital_type IN (
              'multi_specialty','specialty','clinic','emergency_center',
              'mobile_vet','research','teaching','other'
            )),
          tagline VARCHAR(500),
          registration_number VARCHAR(100),
          accreditation_body VARCHAR(100),
          accreditation_number VARCHAR(100),
          accreditation_expiry DATE,
          description TEXT,
          address TEXT,
          city VARCHAR(100),
          state VARCHAR(100),
          country VARCHAR(100) DEFAULT 'IN',
          postal_code VARCHAR(20),
          gps_latitude DECIMAL(10,7),
          gps_longitude DECIMAL(10,7),
          phone VARCHAR(30),
          emergency_phone VARCHAR(30),
          email VARCHAR(255),
          website VARCHAR(500),
          logo_url VARCHAR(500),
          cover_image_url VARCHAR(500),
          established_year INTEGER,
          total_beds INTEGER DEFAULT 0,
          icu_beds INTEGER DEFAULT 0,
          is_24_hours BOOLEAN DEFAULT false,
          has_emergency BOOLEAN DEFAULT false,
          has_ambulance BOOLEAN DEFAULT false,
          has_pharmacy BOOLEAN DEFAULT false,
          has_lab BOOLEAN DEFAULT false,
          has_imaging BOOLEAN DEFAULT false,
          has_surgery BOOLEAN DEFAULT false,
          has_icu BOOLEAN DEFAULT false,
          specializations TEXT[] DEFAULT '{}',
          facilities TEXT[] DEFAULT '{}',
          accepted_species TEXT[] DEFAULT '{}',
          operating_hours JSONB DEFAULT '{}',
          owner_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
          is_verified BOOLEAN DEFAULT false,
          is_active BOOLEAN DEFAULT true,
          rating DECIMAL(3,2) DEFAULT 0,
          total_reviews INTEGER DEFAULT 0,
          total_consultations INTEGER DEFAULT 0,
          metadata JSONB DEFAULT '{}',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS hospital_departments (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          hospital_id UUID NOT NULL REFERENCES vet_hospitals(id) ON DELETE CASCADE,
          name VARCHAR(255) NOT NULL,
          code VARCHAR(20),
          description TEXT,
          specializations TEXT[] DEFAULT '{}',
          floor_number VARCHAR(20),
          room_numbers VARCHAR(100),
          head_doctor_id UUID REFERENCES users(id) ON DELETE SET NULL,
          is_active BOOLEAN DEFAULT true,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(hospital_id, name)
        );

        CREATE TABLE IF NOT EXISTS hospital_doctors (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          hospital_id UUID NOT NULL REFERENCES vet_hospitals(id) ON DELETE CASCADE,
          doctor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          department_id UUID REFERENCES hospital_departments(id) ON DELETE SET NULL,
          hospital_role VARCHAR(50) NOT NULL DEFAULT 'doctor'
            CHECK (hospital_role IN (
              'owner','medical_director','department_head',
              'consultant','resident','intern','staff','visiting'
            )),
          title VARCHAR(100),
          employment_type VARCHAR(30) DEFAULT 'full_time'
            CHECK (employment_type IN ('full_time','part_time','contract','visiting','honorary')),
          is_primary_hospital BOOLEAN DEFAULT false,
          consultation_fee DECIMAL(10,2),
          is_accepting_patients BOOLEAN DEFAULT true,
          joined_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          ends_at TIMESTAMP,
          is_active BOOLEAN DEFAULT true,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(hospital_id, doctor_id)
        );

        CREATE TABLE IF NOT EXISTS hospital_services (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          hospital_id UUID NOT NULL REFERENCES vet_hospitals(id) ON DELETE CASCADE,
          service_name VARCHAR(255) NOT NULL,
          category VARCHAR(100) NOT NULL DEFAULT 'consultation'
            CHECK (category IN (
              'consultation','diagnostics','surgery','vaccination',
              'dental','grooming','boarding','emergency',
              'rehabilitation','nutrition','reproduction','other'
            )),
          description TEXT,
          price_min DECIMAL(10,2),
          price_max DECIMAL(10,2),
          currency VARCHAR(10) DEFAULT 'INR',
          duration_minutes INTEGER,
          requires_appointment BOOLEAN DEFAULT true,
          is_available BOOLEAN DEFAULT true,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_vet_hospitals_owner ON vet_hospitals(owner_id);
        CREATE INDEX IF NOT EXISTS idx_vet_hospitals_city ON vet_hospitals(city);
        CREATE INDEX IF NOT EXISTS idx_vet_hospitals_active ON vet_hospitals(is_active);
        CREATE INDEX IF NOT EXISTS idx_hospital_doctors_hospital ON hospital_doctors(hospital_id);
        CREATE INDEX IF NOT EXISTS idx_hospital_doctors_doctor ON hospital_doctors(doctor_id);
        CREATE INDEX IF NOT EXISTS idx_hospital_departments_hospital ON hospital_departments(hospital_id);
      `);

      // Add hospital_id FK to bookings (links bookings to hospitals)
      await database.query(`
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS hospital_id UUID REFERENCES vet_hospitals(id) ON DELETE SET NULL;
        CREATE INDEX IF NOT EXISTS idx_bookings_hospital ON bookings(hospital_id) WHERE hospital_id IS NOT NULL;
      `);

      // Bootstrap document tables / columns
      await HospitalDocumentService.ensureTables();

      // Hospital invites table
      await database.query(`
        CREATE TABLE IF NOT EXISTS hospital_invites (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          hospital_id UUID NOT NULL REFERENCES vet_hospitals(id) ON DELETE CASCADE,
          email VARCHAR(255) NOT NULL,
          first_name VARCHAR(100),
          last_name VARCHAR(100),
          phone VARCHAR(20),
          invite_token VARCHAR(128) NOT NULL UNIQUE,
          hospital_role VARCHAR(50) DEFAULT 'staff',
          department_id UUID REFERENCES hospital_departments(id) ON DELETE SET NULL,
          staff_position VARCHAR(50) NOT NULL DEFAULT 'veterinarian',
          accepted_by UUID REFERENCES users(id) ON DELETE SET NULL,
          status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending','accepted','expired','revoked','declined')),
          decided_at TIMESTAMPTZ,
          invited_by UUID REFERENCES users(id) ON DELETE SET NULL,
          expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '7 days'),
          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_hospital_invites_token ON hospital_invites(invite_token);
        CREATE INDEX IF NOT EXISTS idx_hospital_invites_hospital ON hospital_invites(hospital_id);
        ALTER TABLE hospital_invites ADD COLUMN IF NOT EXISTS staff_position VARCHAR(50) NOT NULL DEFAULT 'veterinarian';
        ALTER TABLE hospital_invites ADD COLUMN IF NOT EXISTS accepted_by UUID REFERENCES users(id) ON DELETE SET NULL;
        ALTER TABLE hospital_invites ADD COLUMN IF NOT EXISTS decided_at TIMESTAMPTZ;
        ALTER TABLE hospital_invites ADD COLUMN IF NOT EXISTS last_sent_at TIMESTAMPTZ;
        ALTER TABLE hospital_invites ADD COLUMN IF NOT EXISTS send_count INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE hospital_invites ADD COLUMN IF NOT EXISTS email_status VARCHAR(20);
        ALTER TABLE hospital_invites DROP CONSTRAINT IF EXISTS hospital_invites_staff_position_check;
        ALTER TABLE hospital_invites ADD CONSTRAINT hospital_invites_staff_position_check CHECK (staff_position IN ('veterinarian','surgeon','nurse','technician','receptionist','intern','radiologist','lab_tech','anesthesiologist','pharmacist','admin_staff'));
        ALTER TABLE hospital_invites DROP CONSTRAINT IF EXISTS hospital_invites_status_check;
        ALTER TABLE hospital_invites ADD CONSTRAINT hospital_invites_status_check CHECK (status IN ('pending','accepted','expired','revoked','declined'));
      `);

      logger.info('VetHospital tables ensured');
    } catch (error: any) {
      logger.error('Failed to ensure VetHospital tables', { error: error.message });
      throw error;
    }
  }

  // ─── Hospital CRUD ─────────────────────────────────────────

  async createHospital(ownerId: string, data: CreateHospitalDTO): Promise<VetHospital> {
    // Every vet has exactly ONE own practice (IV-D2), made when they were approved. A clinic they then set up by hand IS that practice while nobody has
    // filled it in yet (it has no town), so its details go there instead of leaving an empty twin beside it.
    const unfilled = await database.query(
      `SELECT id FROM vet_hospitals WHERE owner_id = $1 AND is_active = true AND metadata->>'ownPractice' = 'true' AND COALESCE(city, '') = '' LIMIT 1`, [ownerId]);
    if (unfilled?.rows?.[0]) return this.updateHospital(unfilled.rows[0].id, data);
    try {
      const id = uuidv4();
      const result = await database.query(
        `INSERT INTO vet_hospitals (
          id, name, tagline, hospital_type, registration_number, accreditation_body,
          accreditation_number, accreditation_expiry, description, address, city,
          state, country, postal_code, gps_latitude, gps_longitude,
          phone, emergency_phone, email, website, logo_url, cover_image_url,
          established_year, total_beds, icu_beds,
          is_24_hours, has_emergency, has_ambulance, has_pharmacy, has_lab,
          has_imaging, has_surgery, has_icu,
          specializations, facilities, accepted_species, operating_hours, owner_id
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,
          $22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36,$37,$38
        ) RETURNING *`,
        [
          id, data.name, data.tagline || null, data.hospitalType || 'multi_specialty',
          data.registrationNumber, data.accreditationBody, data.accreditationNumber,
          data.accreditationExpiry || null, data.description,
          data.address, data.city, data.state, data.country || 'IN',
          data.postalCode, data.gpsLatitude, data.gpsLongitude,
          data.phone, data.emergencyPhone, data.email, data.website,
          data.logoUrl, data.coverImageUrl, data.establishedYear,
          data.totalBeds || 0, data.icuBeds || 0,
          data.is24Hours || false, data.hasEmergency || false,
          data.hasAmbulance || false, data.hasPharmacy || false,
          data.hasLab || false, data.hasImaging || false,
          data.hasSurgery || false, data.hasIcu || false,
          data.specializations || [], data.facilities || [],
          data.acceptedSpecies || [], data.operatingHours || {},
          ownerId
        ]
      );

      // Auto-add owner as hospital doctor with owner role
      await database.query(
        `INSERT INTO hospital_doctors (id, hospital_id, doctor_id, hospital_role, is_primary_hospital)
         VALUES ($1,$2,$3,'owner',true)`,
        [uuidv4(), id, ownerId]
      );

      logger.info(`Vet hospital created: ${data.name}`, { hospitalId: id, ownerId });
      return this.mapHospitalRow(result.rows[0]);
    } catch (error: any) {
      if (error.code === '23505') throw new DatabaseError('A hospital with this registration number already exists');
      logger.error('Failed to create vet hospital', { error: error.message });
      throw new DatabaseError('Failed to create vet hospital');
    }
  }

  /**
   * Network-branch hospitals are independent SaaS tenants with zero
   * integration into the platform's patient marketplace - only their own
   * network members (or platform admin) may resolve them by id. Non-branch
   * (standalone) hospitals are unaffected. Returns NotFoundError rather than
   * ForbiddenError so an unauthorized caller can't confirm the hospital
   * even exists.
   */
  private async isNetworkMemberOfHospital(userId: string, hospitalId: string): Promise<boolean> {
    const result = await database.query(
      `SELECT 1 FROM hospital_network_members hnm
       JOIN hospital_network_hospitals hnh ON hnh.network_id = hnm.network_id
       WHERE hnm.user_id = $1 AND hnh.hospital_id = $2 AND hnm.is_active = true
         AND (hnm.valid_until IS NULL OR hnm.valid_until > NOW())
       LIMIT 1`,
      [userId, hospitalId]
    );
    return result.rows.length > 0;
  }

  async getHospital(id: string, requestingUserId?: string, requestingUserRole?: string): Promise<VetHospital> {
    const result = await database.query(
      `SELECT h.*,
              u.first_name || ' ' || u.last_name AS owner_name,
              (SELECT COUNT(*) FROM hospital_doctors WHERE hospital_id = h.id AND is_active = true) AS doctor_count,
              (SELECT COUNT(*) FROM hospital_departments WHERE hospital_id = h.id AND is_active = true) AS department_count
       FROM vet_hospitals h
       JOIN users u ON h.owner_id = u.id
       WHERE h.id = $1`,
      [id]
    );
    if (!result.rows[0]) throw new NotFoundError('Vet hospital', id, 'HSP_NOT_FOUND');
    const hospital = this.mapHospitalRow(result.rows[0], requestingUserRole === 'admin');
    if (hospital.isNetworkBranch && requestingUserRole !== 'admin') {
      const isMember = requestingUserId ? await this.isNetworkMemberOfHospital(requestingUserId, id) : false;
      if (!isMember) throw new NotFoundError('Vet hospital', id, 'HSP_NOT_FOUND');
    }
    return hospital;
  }

  async listHospitals(filters: {
    search?: string; city?: string; hospitalType?: string; specialization?: string;
    hasEmergency?: boolean; is24Hours?: boolean; isVerified?: boolean;
    limit?: number; offset?: number; userId?: string; forAdmin?: boolean;
  }): Promise<{ hospitals: VetHospital[]; total: number }> {
    const { search, city, hospitalType, specialization, hasEmergency, is24Hours, isVerified, userId } = filters;
    const limit = Math.min(filters.limit || 20, 100);
    const offset = filters.offset || 0;

    // Check if the requesting user is a network member - if so, show only their network's hospitals
    let networkHospitalIds: string[] | null = null;
    if (userId) {
      const memberCheck = await database.query(
        `SELECT hnm.network_id, hnh.hospital_id
         FROM hospital_network_members hnm
         JOIN hospital_network_hospitals hnh ON hnh.network_id = hnm.network_id
         WHERE hnm.user_id = $1 AND hnm.is_active = true
           AND (hnm.valid_until IS NULL OR hnm.valid_until > NOW())`,
        [userId]
      );
      if (memberCheck.rows.length > 0) {
        networkHospitalIds = memberCheck.rows.map((r: any) => r.hospital_id);
      }
    }

    const conditions: string[] = ['h.is_active = true'];
    // A vet's own practice appears to others only once it says where it is.
    if (!filters.forAdmin) conditions.push(`NOT (COALESCE(h.metadata->>'ownPractice', '') = 'true' AND COALESCE(h.city, '') = '' AND COALESCE(h.address, '') = '')`);
    if (networkHospitalIds && networkHospitalIds.length > 0) {
      // Network member: show ONLY their network's branch hospitals
      conditions.push(`h.id = ANY($1::uuid[])`);
    } else {
      // Non-network user: show only public (non-branch) hospitals
      conditions.push('(h.is_network_branch = false OR h.is_network_branch IS NULL)');
    }
    const params: any[] = networkHospitalIds && networkHospitalIds.length > 0 ? [networkHospitalIds] : [];
    let idx = params.length + 1;
    if (search) { conditions.push(`(h.name ILIKE $${idx} OR h.description ILIKE $${idx} OR h.city ILIKE $${idx})`); params.push(`%${search}%`); idx++; }
    if (city) { conditions.push(`h.city ILIKE $${idx}`); params.push(`%${city}%`); idx++; }
    if (hospitalType) { conditions.push(`h.hospital_type = $${idx}`); params.push(hospitalType); idx++; }
    if (specialization) { conditions.push(`$${idx} = ANY(h.specializations)`); params.push(specialization); idx++; }
    if (hasEmergency) { conditions.push(`h.has_emergency = true`); }
    if (is24Hours) { conditions.push(`h.is_24_hours = true`); }
    if (isVerified === true) { conditions.push(`h.is_verified = true`); }
    if (isVerified === false) { conditions.push(`h.is_verified IS NOT TRUE`); }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const countResult = await database.query(`SELECT COUNT(*) FROM vet_hospitals h ${where}`, params);
    const rows = await database.query(
      `SELECT h.*,
              u.first_name || ' ' || u.last_name AS owner_name,
              (SELECT COUNT(*) FROM hospital_doctors WHERE hospital_id = h.id AND is_active = true) AS doctor_count,
              (SELECT COUNT(*) FROM hospital_departments WHERE hospital_id = h.id AND is_active = true) AS department_count${filters.forAdmin ? `,
              -- VPR-151: for the admin list, the plan and the documents this kind of practice is asked for (practice_types, VPR-021)
              (SELECT COALESCE(sp.name, cs.status) FROM clinic_subscriptions cs LEFT JOIN network_subscription_plans sp ON sp.id = cs.plan_id
                WHERE cs.hospital_id = h.id) AS plan_name,
              (SELECT cs.status FROM clinic_subscriptions cs WHERE cs.hospital_id = h.id) AS plan_status,
              (SELECT cardinality(pt.required_documents) FROM practice_types pt WHERE pt.key = h.hospital_type) AS docs_required,
              (SELECT COUNT(*) FROM hospital_documents d JOIN practice_types pt ON pt.key = h.hospital_type
                WHERE d.hospital_id = h.id AND d.status = 'approved' AND d.doc_type = ANY(pt.required_documents)) AS docs_approved,
              (SELECT COUNT(*) FROM hospital_documents d WHERE d.hospital_id = h.id AND d.status = 'pending_review') AS docs_waiting` : ''}
       FROM vet_hospitals h
       JOIN users u ON h.owner_id = u.id
       ${where}
       ORDER BY h.is_verified DESC, h.rating DESC, h.name ASC
       LIMIT $${idx} OFFSET $${idx + 1}`,
      [...params, limit, offset]
    );
    return {
      hospitals: rows.rows.map((r: any) => this.mapHospitalRow(r, filters.forAdmin)),
      total: parseInt(countResult.rows[0].count),
    };
  }

  async listHospitalsForVet(vetId: string): Promise<VetHospital[]> {
    // Union: hospitals where user is a doctor OR a network member (staff) OR has a staff_position.
    // IMPORTANT: branch_network_id is derived via COALESCE(h.branch_network_id, hnm.network_id)
    // so that network staff always see the correct networkId even when the hospital row's
    // branch_network_id column was not set (e.g., hospitals enrolled without createBranchHospital).
    const result = await database.query(
      `SELECT DISTINCT ON (h.id) h.*,
              u.first_name || ' ' || u.last_name AS owner_name,
              COALESCE(hd.hospital_role, sp.position, hnm.network_role, 'staff') AS hospital_role,
              COALESCE(hd.title, sp.department, '') AS title,
              COALESCE(hd.is_primary_hospital, false) AS is_primary_hospital,
              (hd.id IS NOT NULL) AS is_doctor,
              (sp.position IN ('veterinarian', 'surgeon') AND EXISTS (SELECT 1 FROM users su WHERE su.id = $1 AND su.role = 'veterinarian')) AS is_staff_vet,
              (SELECT COUNT(*) FROM hospital_doctors WHERE hospital_id = h.id AND is_active = true) AS doctor_count,
              (SELECT COUNT(*) FROM hospital_departments WHERE hospital_id = h.id AND is_active = true) AS department_count,
              COALESCE(h.branch_network_id, hnm.network_id) AS branch_network_id,
              (h.is_network_branch = true OR hnm.id IS NOT NULL) AS is_network_branch,
              (EXISTS (SELECT 1 FROM clinic_visits cv WHERE cv.hospital_id = h.id) OR EXISTS (SELECT 1 FROM clinic_drug_register cr WHERE cr.hospital_id = h.id)
                OR EXISTS (SELECT 1 FROM hospital_pharmacies hp WHERE hp.practice_id = h.id)) AS clinic_history
       FROM vet_hospitals h
       JOIN users u ON h.owner_id = u.id
       LEFT JOIN hospital_doctors hd ON hd.hospital_id = h.id AND hd.doctor_id = $1 AND hd.is_active = true
       LEFT JOIN staff_positions sp ON sp.hospital_id = h.id AND sp.user_id = $1 AND sp.is_active = true
       LEFT JOIN hospital_network_members hnm ON hnm.hospital_id = h.id AND hnm.user_id = $1 AND hnm.is_active = true
         AND (hnm.valid_until IS NULL OR hnm.valid_until > NOW())
       WHERE (h.is_active = true OR (h.closed_at IS NOT NULL AND h.owner_id = $1))
         AND (hd.id IS NOT NULL OR sp.id IS NOT NULL OR hnm.id IS NOT NULL OR (h.closed_at IS NOT NULL AND h.owner_id = $1))
       ORDER BY h.id, hd.is_primary_hospital DESC NULLS LAST, h.name ASC`,
      [vetId]
    );
    // Whether the cases and referrals screens are this person's: the same rule the routes enforce (mayDoClinical).
    return result.rows.map((r: any) => ({
      ...this.mapHospitalRow(r),
      gstin: r.owner_id === vetId ? r.gstin || '' : undefined, // the clinic's tax number is its owner's to see
      gstRegistered: !!r.gstin, // whether receipts may carry GST; the number itself stays with the owner
      clinical: r.owner_id === vetId || r.is_doctor === true || r.is_network_branch === true || r.is_staff_vet === true,
      nurse: r.hospital_role === 'nurse',
      clinicHistory: r.clinic_history === true, // the clinic's own receipts, papers or stock exist: kept readable if it joins a network (VPR-115)
      closedAt: r.closed_at || null, // VPR-117: a closed clinic, read-only for its owner
      closedReason: r.owner_id === vetId ? r.closed_reason || null : undefined,
    }));
  }

  async updateHospital(id: string, data: Partial<CreateHospitalDTO>): Promise<VetHospital> {
    const fields: string[] = [];
    const params: any[] = [];
    let idx = 1;
    const map: Record<string, string> = {
      name: 'name', tagline: 'tagline', hospitalType: 'hospital_type', registrationNumber: 'registration_number',
      accreditationBody: 'accreditation_body', accreditationNumber: 'accreditation_number',
      accreditationExpiry: 'accreditation_expiry', description: 'description',
      address: 'address', city: 'city', state: 'state', country: 'country',
      postalCode: 'postal_code', gpsLatitude: 'gps_latitude', gpsLongitude: 'gps_longitude',
      phone: 'phone', emergencyPhone: 'emergency_phone', email: 'email',
      website: 'website', gstin: 'gstin', logoUrl: 'logo_url', coverImageUrl: 'cover_image_url',
      establishedYear: 'established_year', totalBeds: 'total_beds', icuBeds: 'icu_beds',
      is24Hours: 'is_24_hours', hasEmergency: 'has_emergency', hasAmbulance: 'has_ambulance',
      hasPharmacy: 'has_pharmacy', hasLab: 'has_lab', hasImaging: 'has_imaging',
      hasSurgery: 'has_surgery', hasIcu: 'has_icu',
      specializations: 'specializations', facilities: 'facilities',
      acceptedSpecies: 'accepted_species', operatingHours: 'operating_hours',
    };
    for (const [key, col] of Object.entries(map)) {
      if ((data as any)[key] !== undefined) {
        fields.push(`${col} = $${idx}`);
        params.push((data as any)[key]);
        idx++;
      }
    }
    if (!fields.length) throw new DatabaseError('No fields to update');
    fields.push(`updated_at = NOW()`);
    params.push(id);
    const result = await database.query(
      `UPDATE vet_hospitals SET ${fields.join(', ')} WHERE id = $${idx} RETURNING *`,
      params
    );
    if (!result.rows[0]) throw new NotFoundError('Vet hospital not found', undefined, 'HSP_NOT_FOUND');
    return this.mapHospitalRow(result.rows[0]);
  }

  async deleteHospital(id: string): Promise<void> {
    await database.query(`UPDATE vet_hospitals SET is_active = false, updated_at = NOW() WHERE id = $1`, [id]);
  }

  /** An admin's override of the clinic's verified mark (documents normally decide it). The reason is kept (VPR-007). */
  async verifyHospital(id: string, verified: boolean, reason: string, adminId: string): Promise<VetHospital> {
    const result = await database.query(
      `UPDATE vet_hospitals SET is_verified = $1, verification_note = $3, verification_set_by = $4, verification_set_at = NOW(),
              updated_at = NOW() WHERE id = $2 RETURNING *`,
      [verified, id, reason, adminId]
    );
    if (!result.rows[0]) throw new NotFoundError('Vet hospital not found', undefined, 'HSP_NOT_FOUND');
    return this.mapHospitalRow(result.rows[0], true);
  }

  // ─── Membership Management ─────────────────────────────────

  async getMemberRole(hospitalId: string, userId: string): Promise<string | null> {
    const result = await database.query(
      `SELECT hospital_role FROM hospital_doctors WHERE hospital_id = $1 AND doctor_id = $2 AND is_active = true`,
      [hospitalId, userId]
    );
    return result.rows[0]?.hospital_role || null;
  }

  async isAdminOrOwner(hospitalId: string, userId: string, userRole: string): Promise<boolean> {
    if (userRole === 'admin') return true;
    const role = await this.getMemberRole(hospitalId, userId);
    return role === 'owner' || role === 'medical_director';
  }

  async addDoctor(hospitalId: string, data: {
    doctorId: string; departmentId?: string; hospitalRole?: string; title?: string;
    employmentType?: string; isPrimaryHospital?: boolean; consultationFee?: number;
  }, requestingRole?: string): Promise<HospitalDoctor> {
    // Verify doctor is a veterinarian
    const vet = await database.query(
      `SELECT u.role, COALESCE(${VET_CHECKED_SQL('vp')}, false) AS checked
         FROM users u LEFT JOIN vet_profiles vp ON vp.user_id = u.id
        WHERE u.id = $1 AND u.role = 'veterinarian'`, [data.doctorId]);
    if (!vet.rows[0]) throw new ValidationError(VET_NOT_A_VET_MESSAGE, undefined, 'HSP_NOT_A_VET');
    // HP-043 (owner 2026-12-30): a clinic adds only vets whose registration our team has checked; the admin may add any.
    // Network hospitals are change-protected and keep their own rule (owner approval needed), so this is clinics only.
    if (requestingRole !== 'admin' && !vet.rows[0].checked) {
      const h = await database.query(`SELECT COALESCE(is_network_branch, false) AS net FROM vet_hospitals WHERE id = $1`, [hospitalId]);
      if (h.rows[0]?.net) return this.insertDoctor(hospitalId, data);
      throw new ValidationError(VET_NOT_CHECKED_FOR_CLINIC_MESSAGE, undefined, 'HSP_VET_NOT_CHECKED');
    }
    return this.insertDoctor(hospitalId, data);
  }

  private async insertDoctor(hospitalId: string, data: {
    doctorId: string; departmentId?: string; hospitalRole?: string; title?: string;
    employmentType?: string; isPrimaryHospital?: boolean; consultationFee?: number;
  }): Promise<HospitalDoctor> {
    const id = uuidv4();
    const result = await database.query(
      `INSERT INTO hospital_doctors (id, hospital_id, doctor_id, department_id, hospital_role, title,
         employment_type, is_primary_hospital, consultation_fee)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (hospital_id, doctor_id) DO UPDATE
         SET hospital_role = EXCLUDED.hospital_role, title = EXCLUDED.title,
             employment_type = EXCLUDED.employment_type, is_active = true,
             consultation_fee = EXCLUDED.consultation_fee, updated_at = NOW()
       RETURNING *`,
      [id, hospitalId, data.doctorId, data.departmentId || null,
       data.hospitalRole || 'doctor', data.title,
       data.employmentType || 'full_time', data.isPrimaryHospital || false,
       data.consultationFee || null]
    );
    return this.mapDoctorRow(result.rows[0]);
  }

  async removeDoctor(hospitalId: string, doctorId: string): Promise<void> {
    await database.query(
      `UPDATE hospital_doctors SET is_active = false, updated_at = NOW()
       WHERE hospital_id = $1 AND doctor_id = $2`,
      [hospitalId, doctorId]
    );
    // VPR-116: at a clinic outside a network, their open work goes to the clinic (no-op for a network hospital)
    await (await import('./PracticeLifecycleService')).default.handOver(hospitalId, doctorId);
  }

  async updateDoctor(hospitalId: string, doctorId: string, data: {
    hospitalRole?: string; title?: string; departmentId?: string;
    employmentType?: string; isPrimaryHospital?: boolean;
    consultationFee?: number; isAcceptingPatients?: boolean;
  }): Promise<HospitalDoctor> {
    const fields: string[] = [];
    const params: any[] = [];
    let idx = 1;
    if (data.hospitalRole !== undefined) { fields.push(`hospital_role = $${idx}`); params.push(data.hospitalRole); idx++; }
    if (data.title !== undefined) { fields.push(`title = $${idx}`); params.push(data.title); idx++; }
    if (data.departmentId !== undefined) { fields.push(`department_id = $${idx}`); params.push(data.departmentId || null); idx++; }
    if (data.employmentType !== undefined) { fields.push(`employment_type = $${idx}`); params.push(data.employmentType); idx++; }
    if (data.isPrimaryHospital !== undefined) { fields.push(`is_primary_hospital = $${idx}`); params.push(data.isPrimaryHospital); idx++; }
    if (data.consultationFee !== undefined) { fields.push(`consultation_fee = $${idx}`); params.push(data.consultationFee); idx++; }
    if (data.isAcceptingPatients !== undefined) { fields.push(`is_accepting_patients = $${idx}`); params.push(data.isAcceptingPatients); idx++; }
    if (!fields.length) throw new DatabaseError('No fields to update');
    fields.push(`updated_at = NOW()`);
    params.push(hospitalId, doctorId);
    const result = await database.query(
      `UPDATE hospital_doctors SET ${fields.join(', ')} WHERE hospital_id = $${idx} AND doctor_id = $${idx + 1} RETURNING *`,
      params
    );
    if (!result.rows[0]) throw new NotFoundError('Doctor not found in hospital', undefined, 'HSP_DOCTOR_NOT_FOUND');
    return this.mapDoctorRow(result.rows[0]);
  }

  async listDoctors(hospitalId: string, requestingUserId?: string, requestingUserRole?: string): Promise<HospitalDoctor[]> {
    if (requestingUserRole !== 'admin') {
      const hospRes = await database.query(`SELECT is_network_branch FROM vet_hospitals WHERE id = $1`, [hospitalId]);
      if (!hospRes.rows[0]) throw new NotFoundError('Vet hospital', hospitalId, 'HSP_NOT_FOUND');
      if (hospRes.rows[0].is_network_branch) {
        const isMember = requestingUserId ? await this.isNetworkMemberOfHospital(requestingUserId, hospitalId) : false;
        if (!isMember) throw new NotFoundError('Vet hospital', hospitalId, 'HSP_NOT_FOUND');
      }
    }
    const result = await database.query(
      `SELECT hd.*,
              u.first_name || ' ' || u.last_name AS doctor_name,
              u.email AS doctor_email,
              u.avatar_url AS profile_image,
              vp.specializations, vp.license_number, vp.years_of_experience,
              vp.rating AS vet_profile_rating, COALESCE(${VET_CHECKED_SQL('vp')}, false) AS registration_checked,
              dept.name AS department_name
       FROM hospital_doctors hd
       JOIN users u ON hd.doctor_id = u.id
       LEFT JOIN vet_profiles vp ON vp.user_id = hd.doctor_id
       LEFT JOIN hospital_departments dept ON hd.department_id = dept.id
       WHERE hd.hospital_id = $1 AND hd.is_active = true
         -- a doctor waiting for approval or paused is shown only to the clinic's owner and admin (VPR-196)
         AND ((u.is_active = true AND COALESCE(u.account_status, 'active') = 'active')
           OR $2::boolean
           OR EXISTS (SELECT 1 FROM vet_hospitals own WHERE own.id = $1 AND own.owner_id = $3::uuid))
       ORDER BY
         CASE hd.hospital_role
           WHEN 'owner' THEN 1 WHEN 'medical_director' THEN 2
           WHEN 'department_head' THEN 3 WHEN 'consultant' THEN 4
           ELSE 5 END, u.first_name`,
      [hospitalId, requestingUserRole === 'admin', requestingUserId || null]
    );
    return result.rows.map((r: any) => this.mapDoctorRow(r));
  }

  async getHospitalForDoctor(doctorId: string): Promise<VetHospital | null> {
    const result = await database.query(
      `SELECT h.*, u.first_name || ' ' || u.last_name AS owner_name,
              hd.hospital_role
       FROM vet_hospitals h
       JOIN users u ON h.owner_id = u.id
       JOIN hospital_doctors hd ON hd.hospital_id = h.id AND hd.doctor_id = $1 AND hd.is_active = true
       WHERE h.is_active = true AND hd.is_primary_hospital = true
       LIMIT 1`,
      [doctorId]
    );
    if (!result.rows[0]) return null;
    return this.mapHospitalRow(result.rows[0]);
  }

  // ─── Departments ───────────────────────────────────────────

  async createDepartment(hospitalId: string, data: {
    name: string; code?: string; description?: string; specializations?: string[];
    floorNumber?: string; roomNumbers?: string; headDoctorId?: string;
  }): Promise<HospitalDepartment> {
    const id = uuidv4();
    const result = await database.query(
      `INSERT INTO hospital_departments (id, hospital_id, name, code, description, specializations, floor_number, room_numbers, head_doctor_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [id, hospitalId, data.name, data.code, data.description,
       data.specializations || [], data.floorNumber, data.roomNumbers, data.headDoctorId || null]
    );
    return this.mapDeptRow(result.rows[0]);
  }

  async listDepartments(hospitalId: string, requestingUserId?: string, requestingUserRole?: string): Promise<HospitalDepartment[]> {
    if (requestingUserRole !== 'admin') {
      const hospRes = await database.query(`SELECT is_network_branch FROM vet_hospitals WHERE id = $1`, [hospitalId]);
      if (!hospRes.rows[0]) throw new NotFoundError('Vet hospital', hospitalId, 'HSP_NOT_FOUND');
      if (hospRes.rows[0].is_network_branch) {
        const isMember = requestingUserId ? await this.isNetworkMemberOfHospital(requestingUserId, hospitalId) : false;
        if (!isMember) throw new NotFoundError('Vet hospital', hospitalId, 'HSP_NOT_FOUND');
      }
    }
    const result = await database.query(
      `SELECT dept.*,
              u.first_name || ' ' || u.last_name AS head_doctor_name,
              (SELECT COUNT(*) FROM hospital_doctors WHERE department_id = dept.id AND is_active = true) AS doctor_count
       FROM hospital_departments dept
       LEFT JOIN users u ON dept.head_doctor_id = u.id
       WHERE dept.hospital_id = $1 AND dept.is_active = true
       ORDER BY dept.name`,
      [hospitalId]
    );
    return result.rows.map((r: any) => this.mapDeptRow(r));
  }

  async updateDepartment(id: string, data: Partial<{
    name: string; code: string; description: string; specializations: string[];
    floorNumber: string; roomNumbers: string; headDoctorId: string;
  }>): Promise<HospitalDepartment> {
    const fields: string[] = [];
    const params: any[] = [];
    let idx = 1;
    if (data.name !== undefined) { fields.push(`name = $${idx}`); params.push(data.name); idx++; }
    if (data.code !== undefined) { fields.push(`code = $${idx}`); params.push(data.code); idx++; }
    if (data.description !== undefined) { fields.push(`description = $${idx}`); params.push(data.description); idx++; }
    if (data.specializations !== undefined) { fields.push(`specializations = $${idx}`); params.push(data.specializations); idx++; }
    if (data.floorNumber !== undefined) { fields.push(`floor_number = $${idx}`); params.push(data.floorNumber); idx++; }
    if (data.roomNumbers !== undefined) { fields.push(`room_numbers = $${idx}`); params.push(data.roomNumbers); idx++; }
    if (data.headDoctorId !== undefined) { fields.push(`head_doctor_id = $${idx}`); params.push(data.headDoctorId || null); idx++; }
    if (!fields.length) throw new DatabaseError('No fields to update');
    fields.push(`updated_at = NOW()`);
    params.push(id);
    const result = await database.query(
      `UPDATE hospital_departments SET ${fields.join(', ')} WHERE id = $${idx} RETURNING *`, params
    );
    if (!result.rows[0]) throw new NotFoundError('Department not found', undefined, 'HSP_DEPARTMENT_NOT_FOUND');
    return this.mapDeptRow(result.rows[0]);
  }

  async deleteDepartment(id: string, hospitalId: string): Promise<void> {
    const gone = await database.query(`UPDATE hospital_departments SET is_active = false, updated_at = NOW() WHERE id = $1 AND hospital_id = $2 RETURNING id`, [id, hospitalId]);
    if (!gone.rows[0]) throw new NotFoundError('Department not found', undefined, 'HSP_DEPARTMENT_NOT_FOUND');
  }

  // ─── Services ─────────────────────────────────────────────

  async addService(hospitalId: string, data: {
    serviceName: string; category: string; description?: string;
    priceMin?: number; priceMax?: number; currency?: string;
    durationMinutes?: number; requiresAppointment?: boolean;
  }): Promise<HospitalService> {
    const id = uuidv4();
    const result = await database.query(
      `INSERT INTO hospital_services (id, hospital_id, service_name, category, description, price_min, price_max, currency, duration_minutes, requires_appointment)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [id, hospitalId, data.serviceName, data.category, data.description,
       data.priceMin || null, data.priceMax || null, data.currency || 'INR',
       data.durationMinutes || null, data.requiresAppointment !== false]
    );
    return this.mapServiceRow(result.rows[0]);
  }

  async listServices(hospitalId: string, requestingUserId?: string, requestingUserRole?: string): Promise<HospitalService[]> {
    if (requestingUserRole !== 'admin') {
      const hospRes = await database.query(`SELECT is_network_branch FROM vet_hospitals WHERE id = $1`, [hospitalId]);
      if (!hospRes.rows[0]) throw new NotFoundError('Vet hospital', hospitalId, 'HSP_NOT_FOUND');
      if (hospRes.rows[0].is_network_branch) {
        const isMember = requestingUserId ? await this.isNetworkMemberOfHospital(requestingUserId, hospitalId) : false;
        if (!isMember) throw new NotFoundError('Vet hospital', hospitalId, 'HSP_NOT_FOUND');
      }
    }
    const result = await database.query(
      `SELECT * FROM hospital_services WHERE hospital_id = $1 AND is_available = true ORDER BY category, service_name`,
      [hospitalId]
    );
    return result.rows.map((r: any) => this.mapServiceRow(r));
  }

  async updateService(id: string, hospitalId: string, data: Partial<{
    serviceName: string; category: string; description: string;
    priceMin: number; priceMax: number; currency: string;
    durationMinutes: number; requiresAppointment: boolean; isAvailable: boolean;
  }>): Promise<HospitalService> {
    const fields: string[] = [];
    const params: any[] = [];
    let idx = 1;
    const map: Record<string, string> = {
      serviceName: 'service_name', category: 'category', description: 'description',
      priceMin: 'price_min', priceMax: 'price_max', currency: 'currency',
      durationMinutes: 'duration_minutes', requiresAppointment: 'requires_appointment',
      isAvailable: 'is_available',
    };
    for (const [key, col] of Object.entries(map)) {
      if ((data as any)[key] !== undefined) { fields.push(`${col} = $${idx}`); params.push((data as any)[key]); idx++; }
    }
    if (!fields.length) throw new DatabaseError('No fields to update');
    params.push(id, hospitalId);
    const result = await database.query(
      `UPDATE hospital_services SET ${fields.join(', ')} WHERE id = $${idx} AND hospital_id = $${idx + 1} RETURNING *`, params
    );
    if (!result.rows[0]) throw new NotFoundError('Service not found', undefined, 'HSP_SERVICE_NOT_FOUND');
    return this.mapServiceRow(result.rows[0]);
  }

  async deleteService(id: string, hospitalId: string): Promise<void> {
    const gone = await database.query(`UPDATE hospital_services SET is_available = false WHERE id = $1 AND hospital_id = $2 RETURNING id`, [id, hospitalId]);
    if (!gone.rows[0]) throw new NotFoundError('Service not found', undefined, 'HSP_SERVICE_NOT_FOUND');
  }

  // ─── Stats ────────────────────────────────────────────────

  async getHospitalStats(hospitalId: string): Promise<any> {
    const [doctors, depts, services] = await Promise.all([
      database.query(`SELECT hospital_role, COUNT(*) as count FROM hospital_doctors WHERE hospital_id = $1 AND is_active = true GROUP BY hospital_role`, [hospitalId]),
      database.query(`SELECT COUNT(*) as count FROM hospital_departments WHERE hospital_id = $1 AND is_active = true`, [hospitalId]),
      database.query(`SELECT category, COUNT(*) as count FROM hospital_services WHERE hospital_id = $1 AND is_available = true GROUP BY category`, [hospitalId]),
    ]);
    return {
      totalDoctors: doctors.rows.reduce((s: number, r: any) => s + parseInt(r.count), 0),
      doctorsByRole: doctors.rows.reduce((acc: any, r: any) => { acc[r.hospital_role] = parseInt(r.count); return acc; }, {}),
      totalDepartments: parseInt(depts.rows[0]?.count || '0'),
      servicesByCategory: services.rows.reduce((acc: any, r: any) => { acc[r.category] = parseInt(r.count); return acc; }, {}),
      totalServices: services.rows.reduce((s: number, r: any) => s + parseInt(r.count), 0),
    };
  }

  async getAdminStats(): Promise<any> {
    const result = await database.query(`
      SELECT
        COUNT(*) FILTER (WHERE is_active = true) as total,
        COUNT(*) FILTER (WHERE is_verified = true AND is_active = true) as verified,
        COUNT(*) FILTER (WHERE is_active = true AND created_at > NOW() - INTERVAL '30 days') as new_this_month,
        ROUND(AVG(rating) FILTER (WHERE is_active = true AND rating > 0), 2) as avg_rating,
        COUNT(*) FILTER (WHERE hospital_type = 'multi_specialty' AND is_active = true) as multi_specialty,
        COUNT(*) FILTER (WHERE hospital_type = 'emergency_center' AND is_active = true) as emergency_centers
      FROM vet_hospitals
    `);
    return result.rows[0];
  }

  // ─── Row Mappers ───────────────────────────────────────────

  private mapHospitalRow(row: any, forAdmin = false): VetHospital {
    return {
      id: row.id, name: row.name, tagline: row.tagline, hospitalType: row.hospital_type,
      registrationNumber: row.registration_number, accreditationBody: row.accreditation_body,
      accreditationNumber: row.accreditation_number, accreditationExpiry: row.accreditation_expiry,
      description: row.description, address: row.address, city: row.city,
      state: row.state, country: row.country, postalCode: row.postal_code,
      gpsLatitude: row.gps_latitude ? parseFloat(row.gps_latitude) : undefined,
      gpsLongitude: row.gps_longitude ? parseFloat(row.gps_longitude) : undefined,
      phone: row.phone, emergencyPhone: row.emergency_phone, email: row.email,
      website: row.website, logoUrl: row.logo_url, coverImageUrl: row.cover_image_url,
      establishedYear: row.established_year,
      totalBeds: parseInt(row.total_beds) || 0, icuBeds: parseInt(row.icu_beds) || 0,
      is24Hours: row.is_24_hours, hasEmergency: row.has_emergency,
      hasAmbulance: row.has_ambulance, hasPharmacy: row.has_pharmacy,
      hasLab: row.has_lab, hasImaging: row.has_imaging,
      hasSurgery: row.has_surgery, hasIcu: row.has_icu,
      specializations: row.specializations || [], facilities: row.facilities || [],
      acceptedSpecies: row.accepted_species || [], operatingHours: row.operating_hours || {},
      ownerId: row.owner_id, isVerified: row.is_verified, isActive: row.is_active,
      verificationStatus: row.verification_status || 'pending_documents',
      ...(forAdmin ? { verificationNote: row.verification_note ?? null } : {}),
      ...(forAdmin && row.docs_required !== undefined ? {
        plan: { name: row.plan_name || null, status: row.plan_status || 'free' },
        documents: { required: Number(row.docs_required) || 0, approved: Number(row.docs_approved) || 0, waiting: Number(row.docs_waiting) || 0 },
      } : {}),
      drugLicenseExpiry: row.drug_license_expiry || null,
      tradeLicenseExpiry: row.trade_license_expiry || null,
      registrationRenewalDate: row.registration_renewal_date || null,
      rating: parseFloat(row.rating) || 0, totalReviews: parseInt(row.total_reviews) || 0,
      totalConsultations: parseInt(row.total_consultations) || 0,
      createdAt: row.created_at, updatedAt: row.updated_at,
      ownerName: row.owner_name,
      doctorCount: row.doctor_count !== undefined ? parseInt(row.doctor_count) : undefined,
      departmentCount: row.department_count !== undefined ? parseInt(row.department_count) : undefined,
      isNetworkBranch: row.is_network_branch || false,
      branchNetworkId: row.branch_network_id || null,
    };
  }

  private mapDoctorRow(row: any): HospitalDoctor {
    return {
      id: row.id, hospitalId: row.hospital_id, doctorId: row.doctor_id,
      departmentId: row.department_id, hospitalRole: row.hospital_role,
      title: row.title, employmentType: row.employment_type,
      isPrimaryHospital: row.is_primary_hospital,
      consultationFee: row.consultation_fee ? parseFloat(row.consultation_fee) : undefined,
      isAcceptingPatients: row.is_accepting_patients,
      joinedAt: row.joined_at, endsAt: row.ends_at, isActive: row.is_active,
      doctorName: row.doctor_name, doctorEmail: row.doctor_email,
      departmentName: row.department_name, specializations: row.specializations,
      profileImage: row.profile_image, licenseNumber: row.license_number,
      yearsOfExperience: row.years_of_experience,
      vetProfileRating: row.vet_profile_rating ? parseFloat(row.vet_profile_rating) : undefined,
      registrationChecked: row.registration_checked === undefined ? undefined : !!row.registration_checked,
    };
  }

  private mapDeptRow(row: any): HospitalDepartment {
    return {
      id: row.id, hospitalId: row.hospital_id, name: row.name, code: row.code,
      description: row.description, specializations: row.specializations || [],
      floorNumber: row.floor_number, roomNumbers: row.room_numbers,
      headDoctorId: row.head_doctor_id, isActive: row.is_active,
      createdAt: row.created_at, updatedAt: row.updated_at,
      headDoctorName: row.head_doctor_name,
      doctorCount: row.doctor_count !== undefined ? parseInt(row.doctor_count) : undefined,
    };
  }

  private mapServiceRow(row: any): HospitalService {
    return {
      id: row.id, hospitalId: row.hospital_id, serviceName: row.service_name,
      category: row.category, description: row.description,
      priceMin: row.price_min ? parseFloat(row.price_min) : undefined,
      priceMax: row.price_max ? parseFloat(row.price_max) : undefined,
      currency: row.currency, durationMinutes: row.duration_minutes,
      requiresAppointment: row.requires_appointment,
      isAvailable: row.is_available, createdAt: row.created_at,
    };
  }

  // ─── Doctor Invites ────────────────────────────────────────

  async inviteDoctor(hospitalId: string, data: {
    email: string; firstName?: string; lastName?: string; phone?: string;
    hospitalRole?: string; departmentId?: string; staffPosition?: string;
  }, invitedBy: string): Promise<any> {
    const position = data.staffPosition || 'veterinarian';
    if (!STAFF_POSITIONS.includes(position)) {
      throw new ValidationError('That position is not one a clinic can invite for, so no invitation was sent. Choose one from the list.', undefined, 'HSP_INVITE_POSITION');
    }
    const own = await database.query(`SELECT 1 FROM vet_hospitals h JOIN users u ON u.id = h.owner_id WHERE h.id = $1 AND LOWER(u.email) = $2`, [hospitalId, data.email.toLowerCase()]);
    if (own.rows.length) {
      throw new ConflictError('That is the email address of the clinic owner, who is already on the team, so no invitation was sent. Invite the other person\'s email address instead.', undefined, 'HSP_INVITE_OWN_EMAIL');
    }
    if (!VET_POSITIONS.includes(position)) {
      // staff who are not vets belong to a clinic that runs on its own; a network hires through its own staff invitations
      const network = await database.query(
        `SELECT 1 FROM vet_hospitals h WHERE h.id = $1 AND (h.branch_network_id IS NOT NULL OR h.is_network_branch IS TRUE
            OR EXISTS (SELECT 1 FROM hospital_network_hospitals j WHERE j.hospital_id = h.id AND j.is_active = true))`, [hospitalId]);
      if (network.rows.length) {
        throw new ValidationError('Staff of a hospital in a network are invited from the network\'s own staff invitations, so no invitation was sent from here.', undefined, 'HSP_INVITE_STANDALONE_ONLY');
      }
      const already = await database.query(
        `SELECT 1 FROM users u JOIN staff_positions sp ON sp.user_id = u.id
          WHERE LOWER(u.email) = $1 AND sp.hospital_id = $2 AND sp.is_active = true`, [data.email.toLowerCase(), hospitalId]);
      if (already.rows.length) {
        throw new ConflictError('This person is already on the team of this clinic, so no new invitation was sent. To move them to another position, use the position list on the Team screen.', undefined, 'HSP_INVITE_ALREADY_STAFF');
      }
    }
    // Check if there's already a pending invite for this email+hospital
    const existing = await database.query(
      `SELECT id FROM hospital_invites WHERE hospital_id = $1 AND LOWER(email) = $2 AND status = 'pending' AND expires_at > NOW()`,
      [hospitalId, data.email.toLowerCase()]
    );
    if (existing.rows.length > 0) {
      throw new ConflictError('An active invite already exists for this email', undefined, 'INV_WAITING');
    }

    // Check if user already exists and is already linked to this hospital
    const existingUser = await database.query(
      `SELECT u.id FROM users u JOIN hospital_doctors hd ON hd.doctor_id = u.id
       WHERE LOWER(u.email) = $1 AND hd.hospital_id = $2 AND hd.is_active = true`,
      [data.email.toLowerCase(), hospitalId]
    );
    if (existingUser.rows.length > 0) {
      throw new ConflictError('This user is already a doctor at this hospital', undefined, 'HSP_ALREADY_DOCTOR');
    }

    const { default: ClinicPlanService } = await import('./ClinicPlanService');
    await ClinicPlanService.assertSeat(hospitalId);

    const token = uuidv4() + '-' + uuidv4(); // long unique token
    const result = await database.query(
      `INSERT INTO hospital_invites (hospital_id, email, first_name, last_name, phone, invite_token, hospital_role, department_id, invited_by, staff_position)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING *`,
      [hospitalId, data.email.toLowerCase(), data.firstName || null, data.lastName || null,
       data.phone || null, token, data.hospitalRole || 'staff', data.departmentId || null, invitedBy, position]
    );

    await this.sendInviteEmail(hospitalId, data.email, position, token, result.rows[0].id);
    // a person who already has an account also sees it in the app (no second email: the invitation email is the one)
    const invitee = await database.query(`SELECT id FROM users WHERE LOWER(email) = $1 LIMIT 1`, [data.email.toLowerCase()]);
    if (invitee?.rows?.[0]) {
      const h = await this.getHospital(hospitalId).catch(() => null);
      const posI = position.replace(/_/g, ' ');
      await this.tellPerson(invitee.rows[0].id, 'You are invited to a clinic', `${h?.name || 'A clinic'} invited you to join its team as ${posI}. Open the link in the email to answer.`, ['NOTIF_CLINIC_INVITED_TITLE', 'NOTIF_CLINIC_INVITED_BODY'], { clinic: h?.name || '', position: positionCode(position) }, hospitalId, false);
    }

    const fresh = await database.query(`SELECT * FROM hospital_invites WHERE id = $1`, [result.rows[0].id]);
    return fresh?.rows?.[0] || result.rows[0];
  }

  /** The invitation email (best effort: the owner can send it again from the list). The link is only ever sent to the invited address. */
  private async sendInviteEmail(hospitalId: string, email: string, position: string, token: string, inviteId: string): Promise<void> {
    let outcome = 'sent';
    try {
      const hospital = await this.getHospital(hospitalId);
      const EmailService = (await import('./EmailService')).default;
      const { inviteEmail } = await import('./notificationEmail');
      const frontendUrl = (await import('../config')).getFrontendUrl();
      // the person's own language when they have an account; otherwise the inviter's, with English under it
      const lang = await database.query(
        `SELECT (SELECT language FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1) AS theirs,
                (SELECT u.language FROM hospital_invites i JOIN users u ON u.id = i.invited_by WHERE i.id = $2) AS inviter`, [email, inviteId]);
      const theirs = lang?.rows?.[0]?.theirs;
      const mail = inviteEmail(theirs ? [theirs] : [lang?.rows?.[0]?.inviter || 'en', 'en'], { clinic: hospital.name, position: positionCode(position) }, `${frontendUrl}/accept-invite?token=${token}`);
      const sent = await EmailService.send({ to: email, ...mail });
      if (sent?.mode === 'skipped') outcome = 'skipped';
      logger.info(`Invite email sent to ${email}`);
    } catch (err) {
      outcome = 'failed';
      logger.warn('Failed to send invite email - send it again from the invitations list', { email, error: (err as any).message });
    }
    try {
      await database.query(`UPDATE hospital_invites SET last_sent_at = NOW(), send_count = send_count + 1, email_status = $2 WHERE id = $1`, [inviteId, outcome]);
    } catch (err) { logger.warn('Could not record the invitation send', { inviteId, error: (err as any).message }); }
  }

  /**
   * A person leaves a clinic that runs on its own (VPR-211). Nothing is deleted: the team row is closed, the history stays,
   * and a later invitation opens it again. The owner cannot leave their own clinic; a hospital in a network is left through
   * the network's own team settings.
   */
  async leaveClinic(hospitalId: string, userId: string): Promise<void> {
    const h = await database.query(
      `SELECT h.owner_id, (h.branch_network_id IS NOT NULL OR h.is_network_branch IS TRUE
          OR EXISTS (SELECT 1 FROM hospital_network_hospitals j WHERE j.hospital_id = h.id AND j.is_active = true)) AS in_network
         FROM vet_hospitals h WHERE h.id = $1`, [hospitalId]);
    const row = h.rows[0];
    if (!row) throw new NotFoundError('Clinic not found', undefined, 'HSP_LEAVE_NONE');
    if (row.owner_id === userId) throw new ConflictError('You own this clinic, so you cannot leave it. Ask the platform team if you want to close or hand over the clinic.', undefined, 'HSP_LEAVE_OWNER');
    if (row.in_network) throw new ConflictError('This hospital is part of a network, so its team is changed from the network\'s own team settings. Nothing was changed.', undefined, 'HSP_LEAVE_NETWORK');
    const staff = await database.query(`UPDATE staff_positions SET is_active = false, updated_at = NOW() WHERE hospital_id = $1 AND user_id = $2 AND is_active = true RETURNING id`, [hospitalId, userId]);
    const doc = await database.query(`UPDATE hospital_doctors SET is_active = false, updated_at = NOW() WHERE hospital_id = $1 AND doctor_id = $2 AND is_active = true RETURNING id`, [hospitalId, userId]);
    if (!staff.rows.length && !doc.rows.length) throw new NotFoundError('You are not on the team of this clinic, so nothing was changed.', undefined, 'HSP_LEAVE_NONE');
    await (await import('./ClinicTeamService')).default.syncRole(userId);
    await (await import('./PracticeLifecycleService')).default.handOver(hospitalId, userId); // VPR-116
    const who = await database.query(`SELECT first_name, last_name FROM users WHERE id = $1`, [userId]);
    const leaver = [who.rows[0]?.first_name, who.rows[0]?.last_name].filter(Boolean).join(' ') || 'A team member';
    await this.notifyClinicOwner(hospitalId, 'Team member left', `${leaver} left your clinic's team.`, ['NOTIF_CLINIC_LEFT_TITLE', 'NOTIF_CLINIC_LEFT_BODY'], { name: leaver });
  }

  /** Tell a person something happened to the clinic team, in their own language (best effort; never blocks the action). */
  async tellPerson(userId: string, titleEn: string, messageEn: string, code: [string, string], params: Record<string, string>, hospitalId: string, email = true): Promise<void> {
    try {
      const NotificationService = (await import('./NotificationService')).default;
      await NotificationService.createNotification(userId, 'system', titleEn, messageEn, 'in_app', {
        hospitalId, email, i18n: { title: { code: code[0], params }, body: { code: code[1], params } },
      });
    } catch (err) {
      logger.warn('Could not send a clinic team notice', { userId, error: (err as any).message });
    }
  }

  /** Tell the clinic owner something happened to their team. */
  async notifyClinicOwner(hospitalId: string, titleEn: string, messageEn: string, code: [string, string], params: Record<string, string>): Promise<void> {
    let ownerId: string | undefined;
    try { ownerId = (await database.query(`SELECT owner_id FROM vet_hospitals WHERE id = $1`, [hospitalId]))?.rows?.[0]?.owner_id; } catch { /* the notice is best effort */ }
    if (ownerId) await this.tellPerson(ownerId, titleEn, messageEn, code, params, hospitalId);
  }

  /** The invited person says no. The link is the proof, so it works without signing in; nothing else changes. */
  async declineInvite(token: string): Promise<void> {
    const invite = await this.getInviteByToken(token);
    const r = await database.query(
      `UPDATE hospital_invites SET status = 'declined', decided_at = NOW(), updated_at = NOW() WHERE id = $1 AND status = 'pending' RETURNING id`, [invite.id]);
    if (!r.rows.length) throw new ConflictError('This invitation has already been answered', undefined, 'HSP_INVITE_USED');
    const pos = String(invite.staff_position).replace(/_/g, ' ');
    await this.notifyClinicOwner(invite.hospital_id, 'Invitation declined',
      `${invite.email} declined the invitation to join ${invite.hospital_name} as ${pos}.`, ['NOTIF_CLINIC_DECLINED_TITLE', 'NOTIF_CLINIC_DECLINED_BODY'], { email: invite.email, clinic: invite.hospital_name, position: positionCode(invite.staff_position) });
  }

  async resendInvite(hospitalId: string, inviteId: string): Promise<void> {
    const r = await database.query(
      `UPDATE hospital_invites SET expires_at = NOW() + INTERVAL '7 days', updated_at = NOW()
        WHERE id = $1 AND hospital_id = $2 AND status = 'pending' RETURNING id, email, invite_token, staff_position, hospital_role`, [inviteId, hospitalId]);
    if (!r.rows[0]) throw new NotFoundError('Invite not found or already processed', undefined, 'INV_NOT_FOUND');
    await this.sendInviteEmail(hospitalId, r.rows[0].email, r.rows[0].staff_position || 'veterinarian', r.rows[0].invite_token, r.rows[0].id);
  }

  async listInvites(hospitalId: string): Promise<any[]> {
    const result = await database.query(
      `SELECT hi.*, u.first_name || ' ' || u.last_name as invited_by_name
       FROM hospital_invites hi
       LEFT JOIN users u ON u.id = hi.invited_by
       WHERE hi.hospital_id = $1
       ORDER BY hi.created_at DESC`,
      [hospitalId]
    );
    return result.rows;
  }

  async revokeInvite(hospitalId: string, inviteId: string): Promise<void> {
    const result = await database.query(
      `UPDATE hospital_invites SET status = 'revoked', decided_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND hospital_id = $2 AND status = 'pending'`,
      [inviteId, hospitalId]
    );
    if (result.rowCount === 0) throw new NotFoundError('Invite not found or already processed', undefined, 'INV_NOT_FOUND');
  }

  async getInviteByToken(token: string): Promise<any> {
    const result = await database.query(
      `SELECT hi.*, vh.name as hospital_name, vh.city as hospital_city,
              vh.logo_url as hospital_logo_url, vh.hospital_type
       FROM hospital_invites hi
       JOIN vet_hospitals vh ON vh.id = hi.hospital_id
       WHERE hi.invite_token = $1`,
      [token]
    );
    if (result.rows.length === 0) throw new NotFoundError('Invalid invitation link', undefined, 'HSP_INVITE_INVALID');
    const invite = result.rows[0];
    if (invite.status !== 'pending') throw new ConflictError(`This invitation has already been ${invite.status}`, undefined, 'HSP_INVITE_USED');
    if (new Date(invite.expires_at) < new Date()) {
      await database.query(`UPDATE hospital_invites SET status = 'expired' WHERE id = $1`, [invite.id]);
      throw new ConflictError('This invitation has expired', undefined, 'HSP_INVITE_EXPIRED');
    }
    invite.staff_position = invite.staff_position || 'veterinarian';
    // What kind of account the invited email already has, so the screen asks for the right thing (VPR-001):
    // 'none' = create one, 'vet' = sign in with the existing password, 'other' = refused before anything is typed.
    const account = await database.query(`SELECT role FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1`, [invite.email]);
    // a staff position (not a vet) attaches to whatever account the email has: 'attach' = sign in and accept
    invite.account_kind = !account.rows[0] ? 'none'
      : !VET_POSITIONS.includes(invite.staff_position) ? 'attach'
      : account.rows[0].role === 'veterinarian' ? 'vet' : 'other';
    return invite;
  }

  /**
   * Accept a clinic invitation (VPR-001, owner rule: an invitation never changes who someone is).
   * - The email already belongs to a veterinarian: they prove it is them with their own password and join; nothing else changes.
   * - The email belongs to another kind of account (pet owner, farmer, admin...): refused, nothing written. A role change goes
   *   through the reviewed role-change request, never through an invitation link.
   * - A new person: created as a veterinarian WAITING FOR APPROVAL, with the registration number they give, exactly like
   *   self sign-up (UserService.createUser: veterinarian = pending_approval). They can sign in once an admin has checked it.
   */
  async acceptInvite(token: string, password: string, licenseNumber?: string, acceptTerms?: boolean, person?: { firstName?: string; lastName?: string; phone?: string }): Promise<{ user: any; hospital: any; pendingApproval: boolean; created: boolean; accountStatus: string }> {
    const invite = await this.getInviteByToken(token);
    const bcrypt = await import('bcryptjs');
    if (!VET_POSITIONS.includes(invite.staff_position)) return this.acceptStaffInviteNewAccount(invite, password, acceptTerms, person);

    const existingUser = await database.query(
      `SELECT id, role, password_hash, account_status FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1`, [invite.email]);
    let userId: string;
    let pendingApproval: boolean;
    let newAccount: { passwordHash: string; license: string } | null = null;
    let accountStatus = 'pending_approval';

    if (existingUser.rows.length > 0) {
      const u = existingUser.rows[0];
      if (u.role !== 'veterinarian') {
        throw new ConflictError(
          'This invitation is for a veterinarian, but this email already belongs to a different kind of account, so nothing was changed. If you are a veterinarian, ask for a role change in Settings, Role & Account Type (an admin checks your registration), then open this invitation again. Otherwise ask the clinic to invite another email.',
          undefined, 'HSP_INVITE_NOT_VET');
      }
      // The one password check with the one lockout (CPW-029), counted on that account.
      await PasswordChangeService.checkOwnPassword(u.id, password, 'clinic_join', {
        message: 'That is not the password of your existing waytovet account, so you have not joined yet. Enter the password you sign in with, or use Forgot password on the sign-in page.',
        code: 'HSP_INVITE_PASSWORD_WRONG' }, {}, { password_hash: u.password_hash });
      userId = u.id;
      pendingApproval = u.account_status === 'pending_approval';
      accountStatus = u.account_status || 'active';
    } else {
      const license = String(licenseNumber || '').trim();
      if (license.length < 3) {
        throw new ValidationError(
          'Enter your veterinary registration number, so an admin can check it before your account opens.',
          undefined, 'HSP_INVITE_LICENCE_REQUIRED');
      }
      if (acceptTerms !== true) {
        throw new ValidationError('Please accept the Terms of Service and Privacy Policy to continue.', undefined, 'HSP_INVITE_TERMS');
      }
      assertNewPassword(password); // a new account: the one password rule (CPW-005)
      newAccount = { passwordHash: await bcrypt.hash(password, 12), license: license.slice(0, 100) };
      userId = uuidv4();
      pendingApproval = true;
    }

    // All or nothing: the new account (if any), the clinic link and the invite's "accepted" mark are one transaction, so a
    // failure never leaves a vet without the clinic or an invite that can be used twice.
    await database.transaction(async (client: any) => {
      if (newAccount) {
        await client.query(
          `INSERT INTO users (id, email, first_name, last_name, phone, password_hash, role, is_active, account_status)
           VALUES ($1, $2, $3, $4, $5, $6, 'veterinarian', false, 'pending_approval')`,
          [userId, invite.email, invite.first_name || 'Doctor', invite.last_name || '', invite.phone || '', newAccount.passwordHash]
        );
        await client.query(
          `INSERT INTO vet_profiles (user_id, license_number, specializations, years_of_experience, consultation_fee)
           VALUES ($1, $2, '{}', 0, 0)
           ON CONFLICT (user_id) DO NOTHING`,
          [userId, newAccount.license]
        );
      }
      // Claim the invite first: a second accept of the same link (two taps, two tabs) finds it no longer pending.
      const claimed = await client.query(
        `UPDATE hospital_invites SET status = 'accepted', updated_at = NOW() WHERE id = $1 AND status = 'pending' RETURNING id`,
        [invite.id]
      );
      if (!claimed.rows.length) throw new ConflictError('This invitation has already been accepted', undefined, 'HSP_INVITE_USED');
      await client.query(
        `INSERT INTO hospital_doctors (id, hospital_id, doctor_id, department_id, hospital_role, employment_type)
         VALUES ($1, $2, $3, $4, $5, 'full_time')
         ON CONFLICT (hospital_id, doctor_id) DO UPDATE
           SET hospital_role = EXCLUDED.hospital_role, is_active = true, updated_at = NOW()`,
        [uuidv4(), invite.hospital_id, userId, invite.department_id || null, invite.hospital_role || 'staff']
      );
    });

    const hospital = await this.getHospital(invite.hospital_id);
    return { user: { id: userId, email: invite.email }, hospital, pendingApproval, created: !!newAccount, accountStatus };
  }

  /**
   * A staff invitation (receptionist, nurse...) for an email with no account yet: the link proves the email, so the person
   * creates their account here (clinic staff, active at once - there is no registration number to check). An email that
   * already has an account is never handled here: it signs in and accepts, so its password is never asked at a link.
   */
  private async acceptStaffInviteNewAccount(invite: any, password: string, acceptTerms?: boolean, person?: { firstName?: string; lastName?: string; phone?: string }) {
    if (invite.account_kind !== 'none') {
      throw new ConflictError('This email already has a waytovet account. Sign in with it, then open this invitation again and press Accept.', undefined, 'HSP_INVITE_SIGN_IN');
    }
    const firstName = String(person?.firstName || invite.first_name || '').trim().slice(0, 100);
    if (!firstName) throw new ValidationError('Enter your first name, so the clinic knows who joined.', undefined, 'HSP_INVITE_NAME');
    if (acceptTerms !== true) throw new ValidationError('Please accept the Terms of Service and Privacy Policy to continue.', undefined, 'HSP_INVITE_TERMS');
    const lastName = String(person?.lastName || invite.last_name || '').trim().slice(0, 100);
    const phone = String(person?.phone || invite.phone || '').trim().slice(0, 20);
    const phoneE164 = await (await import('./UserService')).default.phoneForStorage(phone);
    assertNewPassword(password); // the one password rule (CPW-005)
    const bcrypt = await import('bcryptjs');
    const passwordHash = await bcrypt.hash(password, 12);
    const userId = uuidv4();
    await database.transaction(async (client: any) => {
      await client.query(
        `INSERT INTO users (id, email, first_name, last_name, phone, password_hash, role, is_active, account_status, phone_e164)
         VALUES ($1, $2, $3, $4, $5, $6, 'hospital_staff', true, 'active', $7)`,
        [userId, invite.email, firstName, lastName, phone, passwordHash, phoneE164]);
      const claimed = await client.query(
        `UPDATE hospital_invites SET status = 'accepted', accepted_by = $2, decided_at = NOW(), updated_at = NOW() WHERE id = $1 AND status = 'pending' RETURNING id`, [invite.id, userId]);
      if (!claimed.rows.length) throw new ConflictError('This invitation has already been accepted', undefined, 'HSP_INVITE_USED');
      await client.query(
        `INSERT INTO staff_positions (id, hospital_id, user_id, position) VALUES ($1, $2, $3, $4)
         ON CONFLICT (hospital_id, user_id) DO UPDATE SET position = EXCLUDED.position, is_active = true, updated_at = NOW()`,
        [uuidv4(), invite.hospital_id, userId, invite.staff_position]);
    });
    const hospital = await this.getHospital(invite.hospital_id);
    return { user: { id: userId, email: invite.email }, hospital, pendingApproval: false, created: true, accountStatus: 'active' };
  }

  /**
   * The signed-in person accepts an invitation sent to their own email (owner decision 2026-12-18, option A): clinic staff
   * access is attached to THIS account next to the role it already has. Nothing about the person changes - not their role,
   * phone, password or animals - and the clinic never sees their own animals through this. A vet position needs a vet account.
   */
  async acceptInviteAsMe(token: string, userId: string): Promise<{ hospital: any; position: string; roles: string[] }> {
    const invite = await this.getInviteByToken(token);
    const me = await database.query(`SELECT id, email, role, account_status, is_active FROM users WHERE id = $1`, [userId]);
    const u = me.rows[0];
    if (!u || String(u.email).toLowerCase() !== String(invite.email).toLowerCase()) {
      throw new ForbiddenError('This invitation was sent to a different email address than the one you are signed in with, so nothing was changed. Sign in with the invited email, or ask the clinic to invite the email you use.', 'HSP_INVITE_WRONG_ACCOUNT');
    }
    if (u.is_active === false || (u.account_status && u.account_status !== 'active')) {
      throw new ConflictError('Your account is not active right now, so you could not join the clinic. Contact support to open it, then accept again.', undefined, 'HSP_INVITE_ACCOUNT_PAUSED');
    }
    const vetPosition = VET_POSITIONS.includes(invite.staff_position);
    if (vetPosition && u.role !== 'veterinarian') {
      throw new ConflictError(
        'This invitation is for a veterinarian, but this account is not a veterinarian account, so nothing was changed. If you are a veterinarian, ask for a role change in Settings, Role & Account Type (an admin checks your registration), then open this invitation again.',
        undefined, 'HSP_INVITE_NOT_VET');
    }
    await database.transaction(async (client: any) => {
      const claimed = await client.query(
        `UPDATE hospital_invites SET status = 'accepted', accepted_by = $2, decided_at = NOW(), updated_at = NOW() WHERE id = $1 AND status = 'pending' RETURNING id`, [invite.id, userId]);
      if (!claimed.rows.length) throw new ConflictError('This invitation has already been accepted', undefined, 'HSP_INVITE_USED');
      if (vetPosition) {
        await client.query(
          `INSERT INTO hospital_doctors (id, hospital_id, doctor_id, department_id, hospital_role, employment_type)
           VALUES ($1, $2, $3, $4, $5, 'full_time')
           ON CONFLICT (hospital_id, doctor_id) DO UPDATE SET hospital_role = EXCLUDED.hospital_role, is_active = true, updated_at = NOW()`,
          [uuidv4(), invite.hospital_id, userId, invite.department_id || null, invite.hospital_role || 'staff']);
      } else {
        await client.query(
          `INSERT INTO staff_positions (id, hospital_id, user_id, position) VALUES ($1, $2, $3, $4)
           ON CONFLICT (hospital_id, user_id) DO UPDATE SET position = EXCLUDED.position, is_active = true, updated_at = NOW()`,
          [uuidv4(), invite.hospital_id, userId, invite.staff_position]);
      }
    });
    const ClinicTeamService = (await import('./ClinicTeamService')).default;
    await ClinicTeamService.syncRole(userId);
    const roles = await database.query(`SELECT role FROM user_roles WHERE user_id = $1`, [userId]);
    const posA = String(invite.staff_position).replace(/_/g, ' ');
    await this.notifyClinicOwner(invite.hospital_id, 'Invitation accepted', `${invite.email} accepted the invitation and joined your clinic's team as ${posA}.`, ['NOTIF_CLINIC_ACCEPTED_TITLE', 'NOTIF_CLINIC_ACCEPTED_BODY'], { email: invite.email, position: positionCode(invite.staff_position) });
    await this.tellPerson(userId, 'You joined a clinic', `You joined ${invite.hospital_name} as ${posA}. You can leave it any time in Settings, Clinics I work at.`, ['NOTIF_CLINIC_JOINED_TITLE', 'NOTIF_CLINIC_JOINED_BODY'], { clinic: invite.hospital_name, position: positionCode(invite.staff_position) }, invite.hospital_id, false);
    return { hospital: await this.getHospital(invite.hospital_id), position: invite.staff_position,
      roles: [...new Set<string>([u.role, ...roles.rows.map((r: any) => r.role)])] };
  }

  // Walk-in registration for standalone (non-network) hospitals.
  // Creates a placeholder user account and animal record without needing a network context.
  async registerWalkInStandalone(data: {
    hospitalId: string; registeredBy: string;
    patientName: string; patientPhone?: string; patientEmail?: string; patientAddress?: string;
    animalName: string; animalSpecies: string; animalBreed?: string;
    animalGender?: string; animalClass?: string; animalDob?: string; animalWeight?: number;
    animalColor?: string; animalMicrochipId?: string; animalRegistrationNumber?: string;
    animalIsNeutered?: boolean | null; animalMedicalNotes?: string; animalAvatarUrl?: string;
    animalInsuranceProvider?: string; animalInsurancePolicyNumber?: string; animalInsuranceExpiry?: string;
    animalEarTagId?: string;
    /** Emergency, owner not reachable (VPR-055): the owner's name may be left out and added later at the desk. */
    emergency?: boolean;
  }): Promise<{ ownerId: string; animalId: string }> {
    try {
      // Only a family this clinic's own desk registered is matched by what is typed (VPR-002, 003).
      let ownerId: string | null = await DeskAccountService.findAtClinic(data.hospitalId, data.patientPhone, data.patientEmail);
      if (!ownerId && data.patientEmail) await DeskAccountService.assertDeskEmail(data.hospitalId, data.registeredBy, data.patientEmail);

      if (!ownerId) {
        const crypto = await import('crypto');
        const bcrypt = await import('bcryptjs');
        const placeholderPassword = crypto.randomBytes(32).toString('hex');
        const placeholderEmailSuffix = crypto.randomBytes(8).toString('hex');
        const passwordHash = await bcrypt.hash(placeholderPassword, 10);
        const nameParts = (data.patientName || '').trim().split(/\s+/).filter(Boolean);
        // an emergency owner nobody could name yet is stored without a name; every screen says "owner not known yet"
        const unknown = !!data.emergency && nameParts.length === 0 && !data.patientPhone && !data.patientEmail;
        const firstName = nameParts[0] || (unknown ? '' : 'Walk-In');
        const lastName = nameParts.slice(1).join(' ');
        const placeholderEmail = data.patientEmail || `walkin-${placeholderEmailSuffix}@placeholder.local`;
        // A new person keeping a farm animal is a farmer; the species' master data says which it is (VPR-005). An
        // existing account keeps its role. Horses and pets stay with pet_owner.
        const kind = await database.query(`SELECT farm_segment FROM master_species WHERE lower(code) = lower($1) LIMIT 1`, [data.animalSpecies]);
        const ownerRole = ['pet', 'equine'].includes(kind.rows[0]?.farm_segment ?? 'pet') ? 'pet_owner' : 'farmer';
        const userRes = await database.query(
          `INSERT INTO users (first_name, last_name, email, phone, password_hash, role, is_active, desk_unclaimed, desk_hospital_id, village, desk_owner_unknown)
           VALUES ($1, $2, $3, $4, $5, $6, true, true, $7, $8, $9)
           ON CONFLICT (email) DO UPDATE SET first_name = EXCLUDED.first_name
           RETURNING id`,
          [firstName, lastName, placeholderEmail, data.patientPhone || null, passwordHash, ownerRole, data.hospitalId, data.patientAddress?.trim().slice(0, 120) || null, unknown]
        );
        ownerId = userRes.rows[0].id;
        if (data.patientEmail) await DeskAccountService.sendClaimLink({ id: ownerId!, email: data.patientEmail, firstName });
      }

      // An animal of the same kind and name this family already has is that animal, not a second record. It is reused
      // only where this clinic already holds it; otherwise the desk finds it by number, which tells the family.
      const known = await database.query(
        `SELECT a.id, hp.source FROM animals a LEFT JOIN hospital_patients hp ON hp.animal_id = a.id AND hp.hospital_id = $1
          WHERE a.owner_id = $2 AND a.is_active = true AND lower(a.species) = lower($3) AND lower(trim(a.name)) = lower(trim($4))`,
        [data.hospitalId, ownerId, data.animalSpecies, data.animalName]);
      if (known?.rows?.length) {
        const mine = known.rows.find((r: any) => r.source && r.source !== 'former_owner');
        if ((await Promise.all(known.rows.map((r: any) => refusedThisClinic(data.hospitalId, r.id)))).some(Boolean)) {
          throw new ForbiddenError('The owner said they did not visit this clinic. Ask them to book an appointment or share the animal in the app.', 'DESK_OWNER_REFUSED');
        }
        if (!mine) {
          throw new ConflictError('This family already has this animal on waytovet. Find it with "Already registered" using their number, then check it in.', undefined, 'DESK_USE_SEARCH');
        }
        await recordClinicVisit(data.hospitalId, mine.id, data.registeredBy || null);
        await notifyOwnerOfClinicVisit(data.hospitalId, mine.id);
        return { ownerId: ownerId!, animalId: mine.id };
      }

      // Create the animal record
      const animalUniqueId = await AnimalService.generateUniqueId(data.animalSpecies); // one ID format for every animal (VPR-004)
      const animalRes = await database.query(
        `INSERT INTO animals
           (name, species, breed, owner_id, unique_id, is_active,
            gender, date_of_birth, weight, color, microchip_id, registration_number,
            is_neutered, medical_notes, avatar_url,
            insurance_provider, insurance_policy_number, insurance_expiry,
            ear_tag_id, animal_class)
         VALUES ($1, $2, $3, $4, $5, true, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
         RETURNING id`,
        [
          data.animalName, data.animalSpecies, data.animalBreed || null, ownerId!, animalUniqueId,
          data.animalGender || null,
          data.animalDob || null,
          data.animalWeight ?? null,
          data.animalColor || null,
          data.animalMicrochipId || null,
          data.animalRegistrationNumber || null,
          data.animalIsNeutered ?? null,
          data.animalMedicalNotes || null,
          data.animalAvatarUrl || null,
          data.animalInsuranceProvider || null,
          data.animalInsurancePolicyNumber || null,
          data.animalInsuranceExpiry || null,
          data.animalEarTagId || null,
          data.animalClass || null,
        ]
      );
      const animalId = animalRes.rows[0].id;
      // The hospital registered this animal itself: it stays this hospital's patient (desk search, check-in, admission).
      await recordHospitalPatient(data.hospitalId, animalId, data.registeredBy || null, 'walk_in');
      // A farm animal of a family the desk registered goes on their farm, so their farm screens have it (VPR-005).
      // The animal is already saved: a failure here must not look like the registration failed.
      await DeskAccountService.placeOnFarm(ownerId!, animalId, data.animalSpecies)
        .catch((err: any) => logger.error('Desk animal could not be placed on a farm', { animalId, error: err.message }));
      await notifyOwnerOfClinicVisit(data.hospitalId, animalId);

      logger.info('Walk-in patient registered (standalone)', { animalId, hospitalId: data.hospitalId });
      return { ownerId: ownerId!, animalId };
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      throw new Error(`Walk-in registration failed: ${err.message}`);
    }
  }
}

export default new VetHospitalService();
