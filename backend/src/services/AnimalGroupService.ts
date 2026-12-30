import { v4 as uuidv4 } from 'uuid';
import database from '../utils/database';
import WildlifeRule from './WildlifeRule';
import { DatabaseError, NotFoundError } from '../utils/errors';
import logger from '../utils/logger';
import BatchManagementService from './BatchManagementService';

// ─── Interfaces ──────────────────────────────────────────────
export interface AnimalGroup {
  id: string;
  enterpriseId: string;
  name: string;
  groupType: string;
  species?: string;
  breed?: string;
  purpose?: string;
  targetCount: number;
  currentCount: number;
  /** 'individual' = one animals row per head; 'batch' = a headcount held by the ledger. */
  managementMode?: string;
  description?: string;
  colorCode?: string;
  isActive: boolean;
  metadata?: any;
  createdAt: Date;
  updatedAt: Date;
  // joined
  enterpriseName?: string;
}

export interface AnimalGroupCreateDTO {
  enterpriseId: string;
  name: string;
  groupType: string;
  species?: string;
  breed?: string;
  purpose?: string;
  targetCount?: number;
  description?: string;
  colorCode?: string;
  managementMode?: string;
}

export class AnimalGroupService {

  async createGroup(data: AnimalGroupCreateDTO): Promise<AnimalGroup> {
    await WildlifeRule.assertKeepable(data.species, (data as any).breed);
    try {
      const id = uuidv4();
      // The caller decides; if it does not, the species default applies (poultry is 'batch').
      // Species only ever SUGGESTS - the same species is managed individually by a smallholder
      // and as a batch by an enterprise, so the group is what actually decides.
      let mode: string = (data as any).managementMode;
      if (!mode && data.groupType) {
        // The group TYPE can say how it is kept ("Fatteners" are a batch, "Sows" are individual),
        // which is more specific than the species default. A type of the species' own wins over one
        // shared by its farm segment. Clients that do not send a mode (the API, an import) get the
        // same answer the group form shows.
        const gt = await database.query(
          `SELECT g.management_mode
             FROM master_group_types g
             LEFT JOIN master_species s ON s.id = g.species_id
            WHERE g.value = $1 AND g.is_active = true AND g.management_mode IS NOT NULL
              AND (s.code = $2 OR g.farm_segment = (SELECT farm_segment FROM master_species WHERE code = $2))
            ORDER BY (s.code = $2) DESC NULLS LAST
            LIMIT 1`,
          [data.groupType, data.species || null]
        );
        mode = gt.rows[0]?.management_mode;
      }
      if (!mode) {
        const sp = await database.query(
          `SELECT default_management_mode FROM master_species WHERE code = $1 LIMIT 1`,
          [data.species || null]
        );
        mode = sp.rows[0]?.default_management_mode || 'individual';
      }
      const result = await database.query(
        `INSERT INTO animal_groups (id, enterprise_id, name, group_type, species, breed, purpose, target_count, description, color_code, management_mode)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         RETURNING *`,
        [id, data.enterpriseId, data.name, data.groupType, data.species, data.breed,
         data.purpose, data.targetCount || 0, data.description, data.colorCode, mode]
      );
      logger.info(`Animal group created: ${data.name}`, { groupId: id });
      return this.mapRow(result.rows[0]);
    } catch (error: any) {
      logger.error('Failed to create animal group', { error: error.message });
      throw new DatabaseError('Failed to create animal group');
    }
  }

  async getGroup(id: string): Promise<AnimalGroup> {
    const result = await database.query(
      `SELECT ag.*, e.name as enterprise_name,
              (SELECT COUNT(*) FROM animals WHERE group_id = ag.id AND is_active = true) as actual_count
       FROM animal_groups ag
       JOIN enterprises e ON ag.enterprise_id = e.id
       WHERE ag.id = $1`,
      [id]
    );
    if (result.rows.length === 0) throw new NotFoundError('Animal group not found', undefined, 'FMG_GROUP_NOT_FOUND');
    const row = result.rows[0];
    const mapped = this.mapRow(row);
    // Only an individual-mode group is counted by its animals rows. A batch group's population
    // lives in animal_groups.current_count, maintained by group_population_events - overriding
    // it here would report every flock as 0 head.
    if (mapped.managementMode !== 'batch') {
      mapped.currentCount = parseInt(row.actual_count || '0');
    }
    return mapped;
  }

  async listByEnterprise(enterpriseId: string, limit = 50, offset = 0): Promise<{ items: AnimalGroup[]; total: number }> {
    const countResult = await database.query(
      `SELECT COUNT(*) as total FROM animal_groups WHERE enterprise_id = $1 AND is_active = true`, [enterpriseId]
    );
    const result = await database.query(
      `SELECT ag.*, e.name as enterprise_name,
              (SELECT COUNT(*) FROM animals WHERE group_id = ag.id AND is_active = true) as actual_count
       FROM animal_groups ag
       JOIN enterprises e ON ag.enterprise_id = e.id
       WHERE ag.enterprise_id = $1 AND ag.is_active = true
       ORDER BY ag.name ASC
       LIMIT $2 OFFSET $3`,
      [enterpriseId, limit, offset]
    );
    return {
      items: result.rows.map((r: any) => {
        const mapped = this.mapRow(r);
        // See getGroup(): batch groups keep their ledger-maintained headcount.
        if (mapped.managementMode !== 'batch') {
          mapped.currentCount = parseInt(r.actual_count || '0');
        }
        return mapped;
      }),
      total: parseInt(countResult.rows[0]?.total || '0'),
    };
  }

  async updateGroup(id: string, data: Partial<AnimalGroupCreateDTO>): Promise<AnimalGroup> {
    // HP-035 / domain review A3: a group cannot be switched to protected wildlife after it was started.
    if (data.species !== undefined || data.breed !== undefined) {
      const cur = await database.query(`SELECT species, breed FROM animal_groups WHERE id = $1`, [id]);
      await WildlifeRule.assertKeepable(data.species ?? cur.rows[0]?.species, data.breed ?? cur.rows[0]?.breed);
    }
    const setClauses: string[] = [];
    const params: any[] = [];
    let idx = 1;

    const fieldMap: Record<string, string> = {
      name: 'name', groupType: 'group_type', species: 'species', breed: 'breed',
      purpose: 'purpose', targetCount: 'target_count', description: 'description', colorCode: 'color_code',
      managementMode: 'management_mode',
    };

    for (const [key, col] of Object.entries(fieldMap)) {
      if ((data as any)[key] !== undefined) {
        setClauses.push(`${col} = $${idx++}`);
        params.push((data as any)[key]);
      }
    }
    if (setClauses.length === 0) throw new Error('No fields to update');
    params.push(id);

    await database.query(`UPDATE animal_groups SET ${setClauses.join(', ')}, updated_at = NOW() WHERE id = $${idx}`, params);
    return this.getGroup(id);
  }

  async deleteGroup(id: string): Promise<void> {
    // Unlink animals from group first
    await database.query(`UPDATE animals SET group_id = NULL WHERE group_id = $1`, [id]);
    await database.query(`UPDATE animal_groups SET is_active = false, updated_at = NOW() WHERE id = $1`, [id]);
  }

  /** Assign animal to group (also sets enterprise_id so enterprise queries find it) */
  async assignAnimal(groupId: string, animalId: string): Promise<void> {
    const group = await this.getGroup(groupId);
    await database.query(
      `UPDATE animals SET group_id = $1, enterprise_id = $2, updated_at = NOW() WHERE id = $3`,
      [groupId, group.enterpriseId, animalId]
    );
    // A batch group needs a membership window, or this animal can never inherit the flock's
    // health history. No-op for individual groups.
    await BatchManagementService.ensureMembership(animalId, groupId);
    await this.updateGroupCount(groupId);
  }

  /** Remove animal from group */
  async removeAnimal(groupId: string, animalId: string): Promise<void> {
    await database.query(`UPDATE animals SET group_id = NULL, updated_at = NOW() WHERE id = $1 AND group_id = $2`, [animalId, groupId]);
    await this.updateGroupCount(groupId);
  }

  /**
   * Recalculate current_count from the individual animals in the group.
   *
   * ONLY valid for individual-mode groups. A batch group has no `animals` row per head - a
   * 5,000-bird flock is a headcount maintained by group_population_events - so counting rows
   * here would silently reset it to zero and destroy the ledger's meaning. The WHERE clause is
   * the guard: for a batch group this updates nothing.
   */
  private async updateGroupCount(groupId: string): Promise<void> {
    await database.query(
      `UPDATE animal_groups
          SET current_count = (SELECT COUNT(*) FROM animals WHERE group_id = $1 AND is_active = true),
              updated_at = NOW()
        WHERE id = $1 AND management_mode = 'individual'`,
      [groupId]
    );
  }

  private mapRow(row: any): AnimalGroup {
    return {
      id: row.id,
      enterpriseId: row.enterprise_id,
      managementMode: row.management_mode,
      name: row.name,
      groupType: row.group_type,
      species: row.species,
      breed: row.breed,
      purpose: row.purpose,
      targetCount: parseInt(row.target_count || '0'),
      currentCount: parseInt(row.current_count || '0'),
      description: row.description,
      colorCode: row.color_code,
      isActive: row.is_active,
      metadata: row.metadata,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      enterpriseName: row.enterprise_name,
    };
  }
}

export default new AnimalGroupService();
