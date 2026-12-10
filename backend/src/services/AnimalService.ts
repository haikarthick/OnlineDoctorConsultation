import { v4 as uuidv4 } from 'uuid';
import database from '../utils/database';
import { DatabaseError, NotFoundError, ValidationError } from '../utils/errors';
import FarmProfileService from './FarmProfileService';
import BodyMeasurementService from './BodyMeasurementService';
import { ANIMAL_BREEDING_STATUSES } from '../utils/breedingStatus';
import logger from '../utils/logger';
import { liveBookingSql, grantingConsultationSql } from './vetClientRule';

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

  // Map species name → 3-letter code for VC-SPE-YY-NNNNN format
  private getSpeciesCode(species: string): string {
    const s = species.toLowerCase().trim().replace(/[^a-z\s]/g, '').trim();
    // Common Pets
    if (s === 'dog' || s === 'canine') return 'DOG';
    if (s === 'cat' || s === 'feline') return 'CAT';
    // Small Pets
    if (s === 'rabbit') return 'RAB';
    if (s === 'hamster') return 'HAM';
    if (s === 'guinea pig' || s === 'guinea_pig' || s === 'guineapig') return 'GNP';
    if (s === 'gerbil') return 'GRB';
    if (s === 'chinchilla') return 'CHN';
    if (s === 'ferret') return 'FRT';
    if (s === 'hedgehog') return 'HDG';
    if (s === 'sugar glider' || s === 'sugar_glider') return 'SGL';
    // Birds
    if (s === 'parrot') return 'PAR';
    if (s === 'budgerigar' || s === 'budgie') return 'BDG';
    if (s === 'cockatiel') return 'CCT';
    if (s === 'lovebird') return 'LVB';
    if (s === 'finch') return 'FNC';
    if (s === 'canary') return 'CNR';
    if (s === 'mynah' || s === 'myna') return 'MYN';
    if (s === 'pigeon' || s === 'dove') return 'PGN';
    if (s === 'bird') return 'BRD';
    // Reptiles
    if (s === 'tortoise') return 'TOR';
    if (s === 'turtle') return 'TRT';
    if (s === 'gecko') return 'GCK';
    if (s === 'bearded dragon' || s === 'bearded_dragon') return 'BDR';
    if (s === 'chameleon') return 'CHL';
    if (s === 'snake') return 'SNK';
    // Amphibians
    if (s === 'frog') return 'FRG';
    if (s === 'axolotl') return 'AXL';
    // Fish
    if (s === 'ornamental fish' || s === 'ornamental_fish' || s === 'fish') return 'FSH';
    if (s === 'koi') return 'KOI';
    if (s === 'arowana') return 'ARW';
    if (s === 'goldfish') return 'GLD';
    // Livestock / Farm
    if (s === 'cattle' || s === 'cow' || s === 'bovine') return 'COW';
    if (s === 'buffalo' || s === 'water buffalo') return 'BUF';
    if (s === 'horse' || s === 'equine') return 'HRS';
    if (s === 'donkey' || s === 'mule' || s === 'ass') return 'DNK';
    if (s === 'sheep' || s === 'ovine') return 'SHP';
    if (s === 'goat' || s === 'caprine') return 'GOT';
    if (s === 'pig' || s === 'swine' || s === 'porcine') return 'PIG';
    if (s === 'camel') return 'CAM';
    if (s === 'yak') return 'YAK';
    if (s === 'deer') return 'DER';
    // Poultry
    if (s === 'chicken' || s === 'poultry') return 'CHK';
    if (s === 'duck') return 'DUK';
    if (s === 'turkey') return 'TRK';
    if (s === 'quail') return 'QAL';
    if (s === 'emu') return 'EMU';
    if (s === 'ostrich') return 'OST';
    if (s === 'peacock' || s === 'peafowl') return 'PCK';
    // Exotic Large
    if (s === 'llama') return 'LLA';
    if (s === 'alpaca') return 'ALP';
    return 'OTH';
  }

  // Generate race-safe unique ID: VC-SPE-YY-NNNNN using atomic sequence table
  private async generateUniqueId(species: string): Promise<string> {
    const code = this.getSpeciesCode(species);
    const year = new Date().getFullYear() % 100; // 2-digit year
    try {
      const res = await database.query(
        `INSERT INTO animal_id_sequences (species, year, last_seq)
         VALUES ($1, $2, 1)
         ON CONFLICT (species, year) DO UPDATE
           SET last_seq = animal_id_sequences.last_seq + 1
         RETURNING last_seq`,
        [code, year]
      );
      if (!res.rows || res.rows.length === 0) {
        throw new Error('Failed to retrieve sequence data');
      }
      const seq = res.rows[0].last_seq as number;
      return `VC-${code}-${year.toString().padStart(2, '0')}-${seq.toString().padStart(6, '0')}`;
    } catch {
      // Fallback: timestamp-based (won't race but non-sequential)
      return `VC-${code}-${year.toString().padStart(2, '0')}-${Date.now().toString(36).toUpperCase().slice(-6)}`;
    }
  }

  async createAnimal(ownerId: string, data: AnimalCreateDTO): Promise<Animal> {
    try {
      await this.assertFarmFieldsAllowed(data);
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
                a.is_active as "isActive", a.created_at as "createdAt", a.updated_at as "updatedAt",
                COALESCE(u.first_name || ' ' || u.last_name, '') as "ownerName",
                u.email as "ownerEmail"
         FROM animals a LEFT JOIN users u ON u.id = a.owner_id
         WHERE a.unique_id = $1 AND a.is_active = true`,
        [uid.trim().toUpperCase()]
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
               a.is_active as "isActive", a.created_at as "createdAt", a.updated_at as "updatedAt"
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

  async listAnimalsByOwner(ownerId: string, limit: number = 20, offset: number = 0): Promise<{ animals: Animal[]; total: number }> {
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
               a.is_active as "isActive", a.created_at as "createdAt", a.updated_at as "updatedAt",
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
        FROM animals a WHERE a.owner_id = $1 AND a.is_active = true
        ORDER BY a.name ASC LIMIT $2 OFFSET $3
      `;
      const countQuery = `SELECT COUNT(*) as count FROM animals WHERE owner_id = $1 AND is_active = true`;
      const [animalsResult, countResult] = await Promise.all([
        database.query(query, [ownerId, limit, offset]),
        database.query(countQuery, [ownerId]),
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
               a.is_active as "isActive", a.created_at as "createdAt", a.updated_at as "updatedAt",
               COALESCE(u.first_name || ' ' || u.last_name, '') as "ownerName"
        FROM animals a
        LEFT JOIN users u ON u.id = a.owner_id
        WHERE a.is_active = true AND (
          a.id IN (SELECT b.animal_id FROM bookings b WHERE b.veterinarian_id = $1 AND b.animal_id IS NOT NULL AND ${liveBookingSql('b')})
          OR a.id IN (SELECT c.animal_id FROM consultations c WHERE c.veterinarian_id = $1 AND c.animal_id IS NOT NULL AND ${grantingConsultationSql('c')})
        )
        ORDER BY a.name ASC LIMIT $2 OFFSET $3
      `;
      const countQuery = `
        SELECT COUNT(DISTINCT a.id) as count FROM animals a
        WHERE a.is_active = true AND (
          a.id IN (SELECT b.animal_id FROM bookings b WHERE b.veterinarian_id = $1 AND b.animal_id IS NOT NULL AND ${liveBookingSql('b')})
          OR a.id IN (SELECT c.animal_id FROM consultations c WHERE c.veterinarian_id = $1 AND c.animal_id IS NOT NULL AND ${grantingConsultationSql('c')})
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
               a.is_active as "isActive", a.created_at as "createdAt", a.updated_at as "updatedAt",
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
               a.is_active as "isActive", a.created_at as "createdAt", a.updated_at as "updatedAt",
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
      const current = await database.query('SELECT species, animal_class as "animalClass", gender, weight, weight_unit FROM animals WHERE id = $1', [animalId]);
      if (current.rows.length === 0) throw new NotFoundError('Animal', animalId, 'AN_NOT_FOUND');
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
