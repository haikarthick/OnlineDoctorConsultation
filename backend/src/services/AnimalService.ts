import { newAnimalId, animalIdTerm } from '../utils/animalId';
import { v4 as uuidv4 } from 'uuid';
import database from '../utils/database';
import WildlifeRule from './WildlifeRule';
import { DatabaseError, NotFoundError, ValidationError, CodedError } from '../utils/errors';
import FarmProfileService from './FarmProfileService';
import BodyMeasurementService from './BodyMeasurementService';
import { ANIMAL_BREEDING_STATUSES } from '../utils/breedingStatus';
import logger from '../utils/logger';
import { liveBookingSql, grantingConsultationSql, ownerSinceSql } from './vetClientRule';
import { clinicWalkInVisitSql } from './hospitalPatients';

export interface Animal {
  id: string;
  ownerId: string;
  uniqueId?: string;
  name: string;
  species: string;
  breed?: string;
  dateOfBirth?: string;
  gender?: string;
  weight?: number;
  color?: string;
  microchipId?: string;
  earTagId?: string;
  registrationNumber?: string;
  isNeutered?: boolean | null;
  insuranceProvider?: string;
  insurancePolicyNumber?: string;
  insuranceExpiry?: string;
  medicalNotes?: string;
  animalClass?: string;
  sireId?: string;
  damId?: string;
  sireName?: string;
  damName?: string;
  breedingStatus?: string;
  lastBreedingDate?: string;
  expectedDueDate?: string;
  /** Production facts a vet needs to dose and advise (migration 044). */
  avgDailyMilkLitres?: number | null;
  parity?: number | null;
  lastBirthDate?: string | null;
  dryOffDate?: string | null;
  birthWeight?: number | null;
  /** Owned facts the nutrition module asks for when missing (migration 056). */
  activityLevel?: string | null;
  housing?: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface AnimalCreateDTO {
  name: string;
  species: string;
  breed?: string;
  dateOfBirth?: string;
  gender?: string;
  weight?: number;
  color?: string;
  microchipId?: string;
  earTagId?: string;
  registrationNumber?: string;
  isNeutered?: boolean | null;
  insuranceProvider?: string;
  insurancePolicyNumber?: string;
  insuranceExpiry?: string;
  medicalNotes?: string;
  enterpriseId?: string;
  groupId?: string;
  animalClass?: string;
  sireId?: string;
  damId?: string;
  breedingStatus?: string;
  lastBreedingDate?: string;
  expectedDueDate?: string;
  avgDailyMilkLitres?: number | null;
  parity?: number | null;
  lastBirthDate?: string | null;
  dryOffDate?: string | null;
  birthWeight?: number | null;
  activityLevel?: string | null;
  housing?: string | null;
}

/**
 * Which resolver field each farm-only DTO key belongs to. A value for one of these is accepted
 * only when the farm profile for that species/class says the field applies (a bull has no milk
 * yield; a calf has no calvings) - the same rule the screens use to hide the field, enforced here
 * so a stale client or an import cannot store what the screen would never have asked for.
 */
const FARM_FIELD_RULES: Array<{ key: keyof AnimalCreateDTO; field: string; label: string }> = [
  { key: 'avgDailyMilkLitres', field: 'avgDailyMilk', label: 'average daily milk' },
  { key: 'dryOffDate', field: 'dryOffDate', label: 'dry-off date' },
  { key: 'parity', field: 'parity', label: 'number of births' },
  { key: 'lastBirthDate', field: 'lastBirthDate', label: 'last birth date' },
  { key: 'breedingStatus', field: 'pregnancyStatus', label: 'breeding status' },
  { key: 'lastBreedingDate', field: 'lastBreedingDate', label: 'last breeding date' },
  { key: 'expectedDueDate', field: 'expectedDueDate', label: 'expected due date' },
];

const isBlank = (v: unknown) => v === undefined || v === null || v === '';

export class AnimalService {
  /**
   * Refuses a farm-only field that does not apply to this animal, with a message that names the
   * field and the animal. `existing` fills in what a partial update leaves out.
   */
  private async assertFarmFieldsAllowed(
    data: Partial<AnimalCreateDTO>,
    existing?: { species?: string; animalClass?: string | null; gender?: string | null }
  ): Promise<void> {
    const present = FARM_FIELD_RULES.filter(rule => !isBlank(data[rule.key]));
    if (present.length === 0) return;
    const species = data.species ?? existing?.species;
    const profile = await FarmProfileService.resolve({
      speciesCode: species,
      animalClass: data.animalClass !== undefined ? data.animalClass : existing?.animalClass,
      gender: data.gender !== undefined ? data.gender : existing?.gender,
      managementMode: 'individual',
    });
    const refused = present.filter(rule => profile.fields[rule.field as keyof typeof profile.fields] === 'hidden');
    if (refused.length > 0) {
      throw new ValidationError(
        `${refused.map(r => r.label).join(', ')} cannot be set for this animal (${species || 'unknown species'}${data.animalClass ?? existing?.animalClass ? `, ${data.animalClass ?? existing?.animalClass}` : ''}). Check the species and class.`, undefined, 'FMG_FIELD_NOT_ALLOWED'
      );
    }
  }

  /** A free platform ID for a new animal (see utils/animalId). The species no longer appears in it. */
  async generateUniqueId(_species?: string): Promise<string> {
    for (let attempt = 0; attempt < 8; attempt++) {
      const id = newAnimalId();
      const taken = await database.query(`SELECT 1 FROM animals WHERE unique_id = $1`, [id]);
      if (!taken?.rows?.length) return id;
    }
    return newAnimalId(); // the UNIQUE column refuses a duplicate
  }

  async createAnimal(ownerId: string, data: AnimalCreateDTO): Promise<Animal> {
    try {
      await this.assertFarmFieldsAllowed(data);
      await WildlifeRule.assertKeepable(data.species, data.breed);
      const id = uuidv4();
      const uniqueId = await this.generateUniqueId(data.species);
      const query = `
        INSERT INTO animals (id, owner_id, unique_id, name, species, breed, date_of_birth, gender, weight, color, microchip_id,
                             ear_tag_id, registration_number, is_neutered, insurance_provider, insurance_policy_number, insurance_expiry,
                             medical_notes, enterprise_id, group_id, animal_class, sire_id, dam_id,
                             breeding_status, last_breeding_date, expected_due_date,
                             avg_daily_milk_litres, parity, last_birth_date, dry_off_date, birth_weight,
                             activity_level, housing,
                             is_active, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26,
                $27, $28, $29, $30, $31, $32, $33, true, NOW(), NOW())
        RETURNING id, owner_id as "ownerId", unique_id as "uniqueId", name, species, breed, date_of_birth as "dateOfBirth",
                  gender, weight, color, microchip_id as "microchipId", ear_tag_id as "earTagId",
                  registration_number as "registrationNumber", is_neutered as "isNeutered",
                  insurance_provider as "insuranceProvider", insurance_policy_number as "insurancePolicyNumber",
                  insurance_expiry as "insuranceExpiry", medical_notes as "medicalNotes",
                  enterprise_id as "enterpriseId", group_id as "groupId",
                  animal_class as "animalClass", sire_id as "sireId", dam_id as "damId",
                  breeding_status as "breedingStatus", last_breeding_date as "lastBreedingDate", expected_due_date as "expectedDueDate",
                  avg_daily_milk_litres as "avgDailyMilkLitres", parity, last_birth_date as "lastBirthDate",
                  dry_off_date as "dryOffDate", birth_weight as "birthWeight",
                  activity_level as "activityLevel", housing,
                  is_active as "isActive", created_at as "createdAt", updated_at as "updatedAt"
      `;
      const result = await database.query(query, [
        id, ownerId, uniqueId, data.name, data.species, data.breed || null,
        data.dateOfBirth || null, data.gender || null, data.weight || null,
        data.color || null, data.microchipId || null, data.earTagId || null, data.registrationNumber || null,
        data.isNeutered ?? null, data.insuranceProvider || null, data.insurancePolicyNumber || null,
        data.insuranceExpiry || null, data.medicalNotes || null,
        data.enterpriseId || null, data.groupId || null,
        data.animalClass || null, data.sireId || null, data.damId || null,
        data.breedingStatus || null, data.lastBreedingDate || null, data.expectedDueDate || null,
        isBlank(data.avgDailyMilkLitres) ? null : data.avgDailyMilkLitres,
        isBlank(data.parity) ? null : data.parity,
        data.lastBirthDate || null, data.dryOffDate || null,
        isBlank(data.birthWeight) ? null : data.birthWeight,
        data.activityLevel || null, data.housing || null,
      ]);
      logger.info('Animal created', { id, ownerId, uniqueId });
      // The first weight enters the ONE weight history (nutrition, wellness and the vet's chart read it), not only the cached column.
      const first = Number(data.weight);
      if (Number.isFinite(first) && first > 0) {
        await BodyMeasurementService.record({ animalId: id, weight: first, unit: 'kg', source: 'medical_record', recordedBy: ownerId })
          .catch((e: any) => logger.warn('Could not record the first weight of a new animal', { id, error: e?.message }));
      }
      return result.rows[0];
    } catch (error) {
      if (error instanceof ValidationError) throw error;
      throw new DatabaseError('Error creating animal', { originalError: error });
    }
  }

  // Search animal by VC unique ID - cross-module lookup
  async searchByUniqueId(uid: string): Promise<Animal | null> {
    try {
      const res = await database.query(
        `SELECT a.id, a.owner_id as "ownerId", a.unique_id as "uniqueId", a.name, a.species, a.breed,
                a.date_of_birth as "dateOfBirth", a.gender, a.weight, a.color,
                a.microchip_id as "microchipId", a.ear_tag_id as "earTagId",
                a.registration_number as "registrationNumber", a.is_neutered as "isNeutered",
                a.insurance_provider as "insuranceProvider", a.insurance_policy_number as "insurancePolicyNumber",
                a.insurance_expiry as "insuranceExpiry", a.medical_notes as "medicalNotes",
                a.enterprise_id as "enterpriseId", a.group_id as "groupId",
                a.is_active as "isActive", a.status, a.created_at as "createdAt", a.updated_at as "updatedAt",
                COALESCE(u.first_name || ' ' || u.last_name, '') as "ownerName",
                u.email as "ownerEmail"
         FROM animals a LEFT JOIN users u ON u.id = a.owner_id
         WHERE a.unique_id = $1 AND a.is_active = true`,
        [animalIdTerm(uid).trim().toUpperCase()]
      );
      return res.rows[0] || null;
    } catch (error) {
      throw new DatabaseError('Error searching animal by unique ID', { originalError: error });
    }
  }

  async getAnimal(animalId: string): Promise<Animal> {
    try {
      const query = `
        SELECT a.id, a.owner_id as "ownerId", a.unique_id as "uniqueId", a.name, a.species, a.breed, a.date_of_birth as "dateOfBirth",
               a.gender, a.weight, a.color, a.microchip_id as "microchipId", a.ear_tag_id as "earTagId",
               a.registration_number as "registrationNumber", a.is_neutered as "isNeutered",
               a.insurance_provider as "insuranceProvider", a.insurance_policy_number as "insurancePolicyNumber",
               a.insurance_expiry as "insuranceExpiry", a.medical_notes as "medicalNotes",
               a.breeding_status as "breedingStatus", a.current_weight as "currentWeight",
               a.weight_unit as "weightUnit", a.last_breeding_date as "lastBreedingDate",
               a.expected_due_date as "expectedDueDate",
               a.avg_daily_milk_litres as "avgDailyMilkLitres", a.parity, a.last_birth_date as "lastBirthDate",
               a.dry_off_date as "dryOffDate", a.birth_weight as "birthWeight",
               a.activity_level as "activityLevel", a.housing,
               a.animal_class as "animalClass", a.sire_id as "sireId", a.dam_id as "damId",
               sire.name as "sireName", dam.name as "damName",
               a.enterprise_id as "enterpriseId", a.group_id as "groupId",
               ent.name as "enterpriseName", grp.name as "groupName",
               a.is_active as "isActive", a.status, a.created_at as "createdAt", a.updated_at as "updatedAt"
        FROM animals a
        LEFT JOIN animals sire ON sire.id = a.sire_id
        LEFT JOIN animals dam ON dam.id = a.dam_id
        LEFT JOIN enterprises ent ON ent.id = a.enterprise_id
        LEFT JOIN animal_groups grp ON grp.id = a.group_id
        WHERE a.id = $1
      `;
      const result = await database.query(query, [animalId]);
      if (result.rows.length === 0) {
        throw new NotFoundError('Animal', animalId, 'AN_NOT_FOUND');
      }
      return result.rows[0];
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      throw new DatabaseError('Error fetching animal', { originalError: error });
    }
  }

  async listAnimalsByOwner(ownerId: string, limit: number = 20, offset: number = 0, visitVetId?: string): Promise<{ animals: Animal[]; total: number }> {
    try {
      const visitOnly = (vet: string) => (visitVetId ? ` AND ${clinicWalkInVisitSql(vet, 'a.id')}` : '');
      const query = `
        SELECT a.id, a.owner_id as "ownerId", a.unique_id as "uniqueId", a.name, a.species, a.breed, a.date_of_birth as "dateOfBirth",
               a.gender, a.weight, a.color, a.microchip_id as "microchipId", a.ear_tag_id as "earTagId",
               a.registration_number as "registrationNumber", a.is_neutered as "isNeutered",
               a.insurance_provider as "insuranceProvider", a.insurance_policy_number as "insurancePolicyNumber",
               a.insurance_expiry as "insuranceExpiry", a.medical_notes as "medicalNotes",
               a.breeding_status as "breedingStatus", a.current_weight as "currentWeight",
               a.weight_unit as "weightUnit", a.last_breeding_date as "lastBreedingDate",
               a.expected_due_date as "expectedDueDate",
               a.avg_daily_milk_litres as "avgDailyMilkLitres", a.parity, a.last_birth_date as "lastBirthDate",
               a.dry_off_date as "dryOffDate", a.birth_weight as "birthWeight",
               a.activity_level as "activityLevel", a.housing,
               a.animal_class as "animalClass", a.sire_id as "sireId", a.dam_id as "damId",
               a.is_active as "isActive", a.status, a.created_at as "createdAt", a.updated_at as "updatedAt",
               (SELECT acc.network_id FROM animal_care_contexts acc
                WHERE acc.animal_id = a.id AND acc.is_active = true
                ORDER BY acc.enrolled_at DESC LIMIT 1) AS "networkId",
               (SELECT hn.name FROM animal_care_contexts acc
                JOIN hospital_networks hn ON hn.id = acc.network_id
                WHERE acc.animal_id = a.id AND acc.is_active = true
                ORDER BY acc.enrolled_at DESC LIMIT 1) AS "networkName",
               (SELECT acc.enrollment_status FROM animal_care_contexts acc
                WHERE acc.animal_id = a.id AND acc.is_active = true
                ORDER BY acc.enrolled_at DESC LIMIT 1) AS "networkEnrollmentStatus",
               (SELECT acc.visibility FROM animal_care_contexts acc
                WHERE acc.animal_id = a.id AND acc.is_active = true
                ORDER BY acc.enrolled_at DESC LIMIT 1) AS "networkVisibility"
        FROM animals a WHERE a.owner_id = $1 AND a.is_active = true${visitOnly('$4')}
        ORDER BY a.name ASC LIMIT $2 OFFSET $3
      `;
      const countQuery = `SELECT COUNT(*) as count FROM animals a WHERE a.owner_id = $1 AND a.is_active = true${visitOnly('$2')}`;
      const [animalsResult, countResult] = await Promise.all([
        database.query(query, visitVetId ? [ownerId, limit, offset, visitVetId] : [ownerId, limit, offset]),
        database.query(countQuery, visitVetId ? [ownerId, visitVetId] : [ownerId]),
      ]);
      return {
        animals: animalsResult.rows,
        total: parseInt(countResult.rows[0]?.count || '0', 10),
      };
    } catch (error) {
      throw new DatabaseError('Error listing animals', { originalError: error });
    }
  }

  async listAnimalsByVeterinarian(vetId: string, limit: number = 100, offset: number = 0): Promise<{ animals: Animal[]; total: number }> {
    try {
      // Get distinct animals the vet has consulted with (via bookings or consultations)
      const query = `
        SELECT DISTINCT a.id, a.owner_id as "ownerId", a.unique_id as "uniqueId", a.name, a.species, a.breed,
               a.date_of_birth as "dateOfBirth", a.gender, a.weight, a.color,
               a.microchip_id as "microchipId", a.ear_tag_id as "earTagId",
               a.registration_number as "registrationNumber", a.is_neutered as "isNeutered",
               a.insurance_provider as "insuranceProvider", a.insurance_policy_number as "insurancePolicyNumber",
               a.insurance_expiry as "insuranceExpiry", a.medical_notes as "medicalNotes",
               a.breeding_status as "breedingStatus", a.current_weight as "currentWeight",
               a.weight_unit as "weightUnit", a.last_breeding_date as "lastBreedingDate",
               a.expected_due_date as "expectedDueDate",
               a.avg_daily_milk_litres as "avgDailyMilkLitres", a.parity, a.last_birth_date as "lastBirthDate",
               a.dry_off_date as "dryOffDate", a.birth_weight as "birthWeight",
               a.activity_level as "activityLevel", a.housing,
               a.animal_class as "animalClass", a.sire_id as "sireId", a.dam_id as "damId",
               a.is_active as "isActive", a.status, a.created_at as "createdAt", a.updated_at as "updatedAt",
               COALESCE(u.first_name || ' ' || u.last_name, '') as "ownerName"
        FROM animals a
        LEFT JOIN users u ON u.id = a.owner_id
        WHERE a.is_active = true AND (
          a.id IN (SELECT b.animal_id FROM bookings b WHERE b.veterinarian_id = $1 AND b.animal_id IS NOT NULL AND ${liveBookingSql('b')} AND ${ownerSinceSql('b', 'b.animal_id')})
          OR a.id IN (SELECT c.animal_id FROM consultations c WHERE c.veterinarian_id = $1 AND c.animal_id IS NOT NULL AND ${grantingConsultationSql('c')} AND ${ownerSinceSql('c', 'c.animal_id')})
          OR ${clinicWalkInVisitSql('$1', 'a.id')}
        )
        ORDER BY a.name ASC LIMIT $2 OFFSET $3
      `;
      const countQuery = `
        SELECT COUNT(DISTINCT a.id) as count FROM animals a
        WHERE a.is_active = true AND (
          a.id IN (SELECT b.animal_id FROM bookings b WHERE b.veterinarian_id = $1 AND b.animal_id IS NOT NULL AND ${liveBookingSql('b')} AND ${ownerSinceSql('b', 'b.animal_id')})
          OR a.id IN (SELECT c.animal_id FROM consultations c WHERE c.veterinarian_id = $1 AND c.animal_id IS NOT NULL AND ${grantingConsultationSql('c')} AND ${ownerSinceSql('c', 'c.animal_id')})
          OR ${clinicWalkInVisitSql('$1', 'a.id')}
        )
      `;
      const [animalsResult, countResult] = await Promise.all([
        database.query(query, [vetId, limit, offset]),
        database.query(countQuery, [vetId]),
      ]);
      return {
        animals: animalsResult.rows,
        total: parseInt(countResult.rows[0]?.count || '0', 10),
      };
    } catch (error) {
      throw new DatabaseError('Error listing vet animals', { originalError: error });
    }
  }

  async listAllAnimals(limit: number = 100, offset: number = 0): Promise<{ animals: Animal[]; total: number }> {
    try {
      const query = `
        SELECT a.id, a.owner_id as "ownerId", a.unique_id as "uniqueId", a.name, a.species, a.breed,
               a.date_of_birth as "dateOfBirth", a.gender, a.weight, a.color,
               a.microchip_id as "microchipId", a.ear_tag_id as "earTagId",
               a.registration_number as "registrationNumber", a.is_neutered as "isNeutered",
               a.insurance_provider as "insuranceProvider", a.insurance_policy_number as "insurancePolicyNumber",
               a.insurance_expiry as "insuranceExpiry", a.medical_notes as "medicalNotes",
               a.breeding_status as "breedingStatus", a.current_weight as "currentWeight",
               a.weight_unit as "weightUnit", a.last_breeding_date as "lastBreedingDate",
               a.expected_due_date as "expectedDueDate",
               a.avg_daily_milk_litres as "avgDailyMilkLitres", a.parity, a.last_birth_date as "lastBirthDate",
               a.dry_off_date as "dryOffDate", a.birth_weight as "birthWeight",
               a.activity_level as "activityLevel", a.housing,
               a.animal_class as "animalClass", a.sire_id as "sireId", a.dam_id as "damId",
               a.is_active as "isActive", a.status, a.created_at as "createdAt", a.updated_at as "updatedAt",
               COALESCE(u.first_name || ' ' || u.last_name, '') as "ownerName"
        FROM animals a LEFT JOIN users u ON u.id = a.owner_id
        WHERE a.is_active = true ORDER BY a.name ASC LIMIT $1 OFFSET $2
      `;
      const countQuery = `SELECT COUNT(*) as count FROM animals WHERE is_active = true`;
      const [animalsResult, countResult] = await Promise.all([
        database.query(query, [limit, offset]),
        database.query(countQuery),
      ]);
      return {
        animals: animalsResult.rows,
        total: parseInt(countResult.rows[0]?.count || '0', 10),
      };
    } catch (error) {
      throw new DatabaseError('Error listing all animals', { originalError: error });
    }
  }

  async listAnimalsForNetworkStaff(userId: string, limit: number = 100, offset: number = 0): Promise<{ animals: Animal[]; total: number }> {
    try {
      // Find user's network membership
      const memberResult = await database.query(
        `SELECT network_id, hospital_id FROM hospital_network_members
         WHERE user_id = $1 AND is_active = true AND (valid_until IS NULL OR valid_until > NOW()) LIMIT 1`,
        [userId]
      );
      if (memberResult.rows.length === 0) {
        return { animals: [], total: 0 };
      }
      const { network_id } = memberResult.rows[0];

      const query = `
        SELECT DISTINCT a.id, a.owner_id as "ownerId", a.unique_id as "uniqueId", a.name, a.species, a.breed,
               a.date_of_birth as "dateOfBirth", a.gender, a.weight, a.color,
               a.microchip_id as "microchipId", a.ear_tag_id as "earTagId",
               a.registration_number as "registrationNumber", a.is_neutered as "isNeutered",
               a.insurance_provider as "insuranceProvider", a.insurance_policy_number as "insurancePolicyNumber",
               a.insurance_expiry as "insuranceExpiry", a.medical_notes as "medicalNotes",
               a.breeding_status as "breedingStatus", a.current_weight as "currentWeight",
               a.weight_unit as "weightUnit", a.last_breeding_date as "lastBreedingDate",
               a.expected_due_date as "expectedDueDate",
               a.avg_daily_milk_litres as "avgDailyMilkLitres", a.parity, a.last_birth_date as "lastBirthDate",
               a.dry_off_date as "dryOffDate", a.birth_weight as "birthWeight",
               a.animal_class as "animalClass", a.sire_id as "sireId", a.dam_id as "damId",
               a.is_active as "isActive", a.status, a.created_at as "createdAt", a.updated_at as "updatedAt",
               COALESCE(u.first_name || ' ' || u.last_name, '') as "ownerName"
        FROM animals a
        LEFT JOIN users u ON u.id = a.owner_id
        JOIN animal_care_contexts acc ON acc.animal_id = a.id
        WHERE a.is_active = true
          AND acc.network_id = $1
          AND acc.enrollment_status = 'active'
          AND acc.is_active = true
        ORDER BY a.name ASC LIMIT $2 OFFSET $3
      `;
      const countQuery = `
        SELECT COUNT(DISTINCT a.id) as count FROM animals a
        JOIN animal_care_contexts acc ON acc.animal_id = a.id
        WHERE a.is_active = true
          AND acc.network_id = $1
          AND acc.enrollment_status = 'active'
          AND acc.is_active = true
      `;
      const [animalsResult, countResult] = await Promise.all([
        database.query(query, [network_id, limit, offset]),
        database.query(countQuery, [network_id]),
      ]);
      return {
        animals: animalsResult.rows,
        total: parseInt(countResult.rows[0]?.count || '0', 10),
      };
    } catch (error) {
      throw new DatabaseError('Error listing network staff animals', { originalError: error });
    }
  }

  async updateAnimal(animalId: string, updates: Partial<AnimalCreateDTO>): Promise<Animal> {
    try {
      const fieldMap: Record<string, string> = {
        name: 'name', species: 'species', breed: 'breed', dateOfBirth: 'date_of_birth',
        gender: 'gender', weight: 'weight', color: 'color', microchipId: 'microchip_id',
        earTagId: 'ear_tag_id', registrationNumber: 'registration_number', isNeutered: 'is_neutered',
        insuranceProvider: 'insurance_provider', insurancePolicyNumber: 'insurance_policy_number',
        insuranceExpiry: 'insurance_expiry', medicalNotes: 'medical_notes',
        animalClass: 'animal_class', sireId: 'sire_id', damId: 'dam_id',
        breedingStatus: 'breeding_status', lastBreedingDate: 'last_breeding_date', expectedDueDate: 'expected_due_date',
        avgDailyMilkLitres: 'avg_daily_milk_litres', parity: 'parity', lastBirthDate: 'last_birth_date',
        dryOffDate: 'dry_off_date', birthWeight: 'birth_weight',
        enterpriseId: 'enterprise_id', groupId: 'group_id',
        activityLevel: 'activity_level', housing: 'housing',
      };
      // Only these keys may name a column; anything else in the payload is ignored rather than
      // being spliced into the SQL.
      // A weight typed on the edit form is a WEIGHING: it goes through the one weight writer (history + cached current weight),
      // never straight into animals.weight, so every module reads the same number. A cleared weight is left alone.
      const typedWeight = updates.weight === undefined || updates.weight === null || (updates.weight as unknown) === '' ? null : Number(updates.weight);
      const entries = Object.entries(updates)
        .filter(([key, v]) => v !== undefined && key in fieldMap && key !== 'weight')
        // A cleared field arrives as '' - store NULL (a DATE or number column rejects '').
        .map(([key, v]) => [key, v === '' ? null : v] as [string, unknown]);
      if (typedWeight !== null && (!Number.isFinite(typedWeight) || typedWeight <= 0 || typedWeight > 20000)) {
        throw new ValidationError('Weight must be a number above zero.', undefined, 'AN_WEIGHT');
      }

      // Validate against what the animal is NOW merged with what is being changed.
      const current = await database.query('SELECT species, breed, animal_class as "animalClass", gender, weight, weight_unit FROM animals WHERE id = $1', [animalId]);
      if (current.rows.length === 0) throw new NotFoundError('Animal', animalId, 'AN_NOT_FOUND');
      // Changing the species or breed to a protected wild animal is refused; an animal already recorded keeps its history.
      if ((updates.species !== undefined && updates.species !== current.rows[0].species) || (updates.breed !== undefined && updates.breed !== current.rows[0].breed)) {
        await WildlifeRule.assertKeepable(updates.species ?? current.rows[0].species, updates.breed ?? current.rows[0].breed);
      }
      await this.assertFarmFieldsAllowed(updates, current.rows[0]);

      // Same number as now = not a new weighing (saving the form again must not stack identical history rows).
      const isNewWeighing = typedWeight !== null && Number(current.rows[0].weight) !== typedWeight;
      if (entries.length === 0) {
        if (isNewWeighing) await BodyMeasurementService.record({ animalId, weight: typedWeight, unit: current.rows[0].weight_unit || 'kg', source: 'medical_record' });
        return this.getAnimal(animalId);
      }

      const sets = entries.map(([key], i) => `${fieldMap[key] || key} = $${i + 2}`);
      const values = entries.map(([_, v]) => v);

      const query = `
        UPDATE animals SET ${sets.join(', ')}, updated_at = NOW()
        WHERE id = $1
        RETURNING id, owner_id as "ownerId", unique_id as "uniqueId", name, species, breed, date_of_birth as "dateOfBirth",
                  gender, weight, color, microchip_id as "microchipId", ear_tag_id as "earTagId",
                  registration_number as "registrationNumber", is_neutered as "isNeutered",
                  insurance_provider as "insuranceProvider", insurance_policy_number as "insurancePolicyNumber",
                  insurance_expiry as "insuranceExpiry", medical_notes as "medicalNotes",
                  animal_class as "animalClass", sire_id as "sireId", dam_id as "damId",
                  breeding_status as "breedingStatus", last_breeding_date as "lastBreedingDate", expected_due_date as "expectedDueDate",
                  avg_daily_milk_litres as "avgDailyMilkLitres", parity, last_birth_date as "lastBirthDate",
                  dry_off_date as "dryOffDate", birth_weight as "birthWeight",
                  activity_level as "activityLevel", housing,
                  is_active as "isActive", created_at as "createdAt", updated_at as "updatedAt"
      `;
      const result = await database.query(query, [animalId, ...values]);
      if (result.rows.length === 0) throw new NotFoundError('Animal', animalId, 'AN_NOT_FOUND');
      if (isNewWeighing) {
        await BodyMeasurementService.record({ animalId, weight: typedWeight, unit: current.rows[0].weight_unit || 'kg', source: 'medical_record' });
        return this.getAnimal(animalId);
      }
      return result.rows[0];
    } catch (error) {
      if (error instanceof NotFoundError || error instanceof ValidationError) throw error;
      throw new DatabaseError('Error updating animal', { originalError: error });
    }
  }

  /**
   * The owner says the animal has died, or that this was a mistake (VPR-057). Nothing is removed: the records stay, reminders stop and nothing new can be
   * planned (refuseIfDeceased). A farm animal's death goes through the farm's Daily records, which also checks the medicine wait and the herd count.
   */
  async setDied(animalId: string, userId: string, isAdmin: boolean, died: boolean, date?: string): Promise<{ status: string }> {
    const cur = (await database.query(`SELECT owner_id, enterprise_id, status FROM animals WHERE id = $1`, [animalId])).rows[0];
    if (!cur) throw new NotFoundError('Animal', animalId, 'AN_NOT_FOUND');
    if (cur.owner_id !== userId && !isAdmin) {
      throw new CodedError(403, 'AN_DIED_OWNER_ONLY', "Only the animal's owner can record that it has died or correct it, so nothing was changed. Ask the owner to open the animal's page.");
    }
    if (died && cur.enterprise_id) {
      throw new CodedError(409, 'AN_DIED_ON_FARM', "This animal belongs to a farm, so nothing was changed here. Record the death in the farm's Daily records, which also keeps the herd count right.");
    }
    if (died ? cur.status === 'deceased' : cur.status !== 'deceased') return { status: cur.status || 'active' };
    const on = String(date || '');
    if (died && (!/^\d{4}-\d{2}-\d{2}$/.test(on) || Number.isNaN(Date.parse(on)))) throw new ValidationError('Enter the date the animal died.', undefined, 'AN_DIED_DATE');
    if (died && on > (await database.query(`SELECT to_char(app_today(), 'YYYY-MM-DD') AS d`)).rows[0].d) throw new ValidationError('The date cannot be in the future.', undefined, 'AN_DIED_FUTURE');
    const note = died ? `Died - ${on}` : 'Corrected: recorded as deceased by mistake';
    const r = await database.query(
      `UPDATE animals SET status = $1, medical_notes = CASE WHEN COALESCE(medical_notes, '') = '' THEN $2 ELSE medical_notes || chr(10) || $2 END, updated_at = NOW()
        WHERE id = $3 RETURNING status`, [died ? 'deceased' : 'active', note, animalId]);
    return { status: r.rows[0].status };
  }

  async deleteAnimal(animalId: string): Promise<void> {
    try {
      const query = `UPDATE animals SET is_active = false, updated_at = NOW() WHERE id = $1`;
      await database.query(query, [animalId]);
    } catch (error) {
      throw new DatabaseError('Error deleting animal', { originalError: error });
    }
  }

  async listEnterpriseAnimals(enterpriseId: string, filters: { species?: string; groupId?: string; limit?: number; offset?: number } = {}): Promise<{ items: any[]; total: number }> {
    try {
      const { species, groupId, limit = 100, offset = 0 } = filters;
      const conditions: string[] = ['a.enterprise_id = $1', 'a.is_active = true'];
      const params: any[] = [enterpriseId];
      let idx = 2;
      if (species) { conditions.push(`a.species = $${idx++}`); params.push(species); }
      if (groupId) { conditions.push(`a.group_id = $${idx++}`); params.push(groupId); }
      const where = conditions.join(' AND ');
      const [rows, count] = await Promise.all([
        database.query(
          `SELECT a.id, a.name, a.species, a.breed, a.gender, a.date_of_birth as "dateOfBirth",
                  a.weight, a.unique_id as "uniqueId", a.group_id as "groupId",
                  a.enterprise_id as "enterpriseId", a.owner_id as "ownerId",
                  ag.name as "groupName", ag.color_code as "groupColor",
                  e.name as "enterpriseName"
           FROM animals a
           LEFT JOIN animal_groups ag ON ag.id = a.group_id
           LEFT JOIN enterprises e ON e.id = a.enterprise_id
           WHERE ${where}
           ORDER BY ag.name NULLS LAST, a.name ASC
           LIMIT $${idx} OFFSET $${idx + 1}`,
          [...params, Math.min(+limit, 200), +offset]
        ),
        database.query(`SELECT COUNT(*) as count FROM animals a WHERE ${where}`, params),
      ]);
      return { items: rows.rows, total: parseInt(count.rows[0]?.count || '0') };
    } catch (error) {
      throw new DatabaseError('Error listing enterprise animals', { originalError: error });
    }
  }
}

export default new AnimalService();
