import { v4 as uuidv4 } from 'uuid';
import database from '../utils/database';
import { CodedError, DatabaseError, NotFoundError, ValidationError } from '../utils/errors';
import WithdrawalService from './withdrawal/WithdrawalService';
import { addDays } from './withdrawal/withdrawalMath';

/** Campaign kinds that give a medicine, so the label's withdrawal days apply (HP-034). */
export const MEDICINE_CAMPAIGNS = ['deworming', 'treatment', 'dipping'];
/** Kinds that may give one (a vaccine with a slaughter wait, an antibiotic spray): the days are optional (HP-039). */
export const MAYBE_MEDICINE_CAMPAIGNS = ['vaccination', 'other', 'hoof_trimming'];
import logger from '../utils/logger';
import { businessToday, businessDate, calendarDate } from '../utils/businessDate';

// ─── Interfaces ──────────────────────────────────────────────
export interface TreatmentCampaign {
  id: string;
  enterpriseId: string;
  groupId?: string;
  campaignType: string;
  name: string;
  description?: string;
  productUsed?: string;
  dosage?: string;
  targetCount: number;
  completedCount: number;
  status: string;
  scheduledDate?: string;
  startedAt?: Date;
  completedAt?: Date;
  administeredBy?: string;
  approvedBy?: string;
  cost: number;
  notes?: string;
  treatmentDays?: number | null;
  withdrawalMilkDays?: number | null;
  withdrawalMeatDays?: number | null;
  lastDoseOn?: string | null;
  /** HP-041: the label says "not for animals giving milk or eggs for people": milk and eggs are held until cleared. */
  notForMilkOrEggs?: boolean;
  metadata?: any;
  createdAt: Date;
  updatedAt: Date;
  // joined
  groupName?: string;
  administeredByName?: string;
}

export interface TreatmentCampaignCreateDTO {
  enterpriseId: string;
  groupId?: string;
  campaignType: string;
  name: string;
  description?: string;
  productUsed?: string;
  dosage?: string;
  targetCount?: number;
  scheduledDate?: string;
  cost?: number;
  notes?: string;
  treatmentDays?: number | null;
  withdrawalMilkDays?: number | null;
  withdrawalMeatDays?: number | null;
  /** The day the last dose was given (today or earlier); completion only. Defaults to the day it was marked finished. */
  lastDoseOn?: string | null;
  /** HP-041: the label says "not for animals giving milk or eggs for people" and it was given anyway. */
  notForMilkOrEggs?: boolean;
}

export class TreatmentCampaignService {

  /**
   * A campaign's group must be one of THIS farm's groups (it used to accept any group id, so a campaign could be filed
   * against another farm's group and, once completed, write a health record into it). Returns the group's head count.
   */
  private async groupCountOnFarm(groupId: string, enterpriseId: string): Promise<number> {
    const g = await database.query(`SELECT current_count FROM animal_groups WHERE id = $1 AND enterprise_id = $2`, [groupId, enterpriseId]);
    if (g.rows.length === 0) throw new ValidationError('That group is not on this farm. Choose a group from this farm.', undefined, 'FMG_GROUP_OTHER_FARM');
    return Number(g.rows[0].current_count || 0);
  }

  async createCampaign(data: TreatmentCampaignCreateDTO): Promise<TreatmentCampaign> {
    // "How many are to be treated" defaults to the group's head count, so progress (treated / to treat) means something
    // without the farmer having to count first.
    if (data.groupId) {
      const heads = await this.groupCountOnFarm(data.groupId, data.enterpriseId);
      if (!data.targetCount) data.targetCount = heads;
    }
    try {
      const id = uuidv4();
      const result = await database.query(
        `INSERT INTO treatment_campaigns (id, enterprise_id, group_id, campaign_type, name, description,
           product_used, dosage, target_count, scheduled_date, cost, notes, treatment_days, withdrawal_milk_days, withdrawal_meat_days,
           not_for_milk_or_eggs)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
         RETURNING *`,
        [id, data.enterpriseId, data.groupId, data.campaignType, data.name, data.description,
         data.productUsed, data.dosage, data.targetCount || 0, data.scheduledDate, data.cost || 0, data.notes,
         data.treatmentDays ?? null, data.notForMilkOrEggs ? 0 : data.withdrawalMilkDays ?? null, data.withdrawalMeatDays ?? null,
         data.notForMilkOrEggs === true]
      );
      logger.info(`Treatment campaign created: ${data.name}`, { campaignId: id });
      return this.mapRow(result.rows[0]);
    } catch (error: any) {
      logger.error('Failed to create treatment campaign', { error: error.message });
      throw new DatabaseError('Failed to create treatment campaign');
    }
  }

  async getCampaign(id: string): Promise<TreatmentCampaign> {
    const result = await database.query(
      `SELECT tc.*, ag.name as group_name,
              u.first_name || ' ' || u.last_name as administered_by_name
       FROM treatment_campaigns tc
       LEFT JOIN animal_groups ag ON tc.group_id = ag.id
       LEFT JOIN users u ON tc.administered_by = u.id
       WHERE tc.id = $1`,
      [id]
    );
    if (result.rows.length === 0) throw new NotFoundError('Treatment campaign not found', undefined, 'FMG_CAMPAIGN_NOT_FOUND');
    return this.mapRow(result.rows[0]);
  }

  async listByEnterprise(enterpriseId: string, limit = 50, offset = 0): Promise<{ items: TreatmentCampaign[]; total: number }> {
    const countResult = await database.query(
      `SELECT COUNT(*) as total FROM treatment_campaigns WHERE enterprise_id = $1`, [enterpriseId]
    );
    const result = await database.query(
      `SELECT tc.*, ag.name as group_name,
              u.first_name || ' ' || u.last_name as administered_by_name
       FROM treatment_campaigns tc
       LEFT JOIN animal_groups ag ON tc.group_id = ag.id
       LEFT JOIN users u ON tc.administered_by = u.id
       WHERE tc.enterprise_id = $1
       ORDER BY tc.scheduled_date DESC NULLS LAST, tc.created_at DESC
       LIMIT $2 OFFSET $3`,
      [enterpriseId, limit, offset]
    );
    return {
      items: result.rows.map((r: any) => this.mapRow(r)),
      total: parseInt(countResult.rows[0]?.total || '0'),
    };
  }

  async updateCampaign(id: string, data: Partial<TreatmentCampaignCreateDTO> & { status?: string; completedCount?: number; administeredBy?: string }): Promise<TreatmentCampaign> {
    if (data.groupId) {
      const current = await this.getCampaign(id);
      const heads = await this.groupCountOnFarm(data.groupId, current.enterpriseId);
      if (!data.targetCount && !current.targetCount) data.targetCount = heads;
    }
    const setClauses: string[] = [];
    const params: any[] = [];
    let idx = 1;

    const fieldMap: Record<string, string> = {
      name: 'name', campaignType: 'campaign_type', description: 'description', groupId: 'group_id',
      productUsed: 'product_used', dosage: 'dosage', targetCount: 'target_count',
      scheduledDate: 'scheduled_date', cost: 'cost', notes: 'notes',
      treatmentDays: 'treatment_days', withdrawalMilkDays: 'withdrawal_milk_days', withdrawalMeatDays: 'withdrawal_meat_days', lastDoseOn: 'last_dose_on',
      notForMilkOrEggs: 'not_for_milk_or_eggs',
      status: 'status', completedCount: 'completed_count', administeredBy: 'administered_by',
    };

    for (const [key, col] of Object.entries(fieldMap)) {
      if ((data as any)[key] !== undefined) {
        setClauses.push(`${col} = $${idx++}`);
        params.push((data as any)[key]);
      }
    }

    // Auto-set timestamps based on status
    if (data.status === 'in_progress') {
      setClauses.push(`started_at = COALESCE(started_at, NOW())`);
    }
    // The day it was finished is set once: saving the campaign again later (a corrected head count or label day)
    // must not move the withdrawal dates forward (domain review B1).
    if (data.status === 'completed') {
      setClauses.push(`completed_at = COALESCE(completed_at, NOW())`);
    }
    if (data.lastDoseOn && String(data.lastDoseOn).slice(0, 10) > businessToday()) {
      throw new CodedError(400, 'WD_CAMPAIGN_DOSE_FUTURE', 'The day of the last dose cannot be later than today. Choose today or the day it was given. Nothing was saved.');
    }

    if (setClauses.length === 0) throw new Error('No fields to update');
    // HP-034: a medicine campaign on a food-producing group is completed only with the label's withdrawal days, so the
    // milk, eggs and meat of the treated animals are held back as after any other treatment.
    const before = await this.getCampaign(id);
    const willBe = {
      type: data.campaignType ?? before.campaignType, groupId: data.groupId ?? before.groupId,
      status: data.status ?? before.status,
      milk: data.withdrawalMilkDays !== undefined ? data.withdrawalMilkDays : before.withdrawalMilkDays,
      meat: data.withdrawalMeatDays !== undefined ? data.withdrawalMeatDays : before.withdrawalMeatDays,
      notForMilk: data.notForMilkOrEggs !== undefined ? data.notForMilkOrEggs === true : before.notForMilkOrEggs === true,
    };
    // HP-041: milk and eggs are held until cleared, so no milk / egg days are asked (meat still follows the label).
    if (willBe.notForMilk && willBe.milk == null) willBe.milk = 0;
    // The hold starts when dosing starts (B3), so the label days are asked when the campaign is started or finished.
    const dosing = willBe.status === 'in_progress' || willBe.status === 'completed';
    // Asked when it is started or finished, or when its days are being changed - never for a note on a campaign that was
    // finished before the days existed (it has no hold to keep up to date).
    const daysAsked = (data.status !== undefined && data.status !== before.status) || data.withdrawalMilkDays !== undefined || data.withdrawalMeatDays !== undefined || data.notForMilkOrEggs !== undefined;
    if (dosing && daysAsked && MEDICINE_CAMPAIGNS.includes(willBe.type) && willBe.groupId
      && (willBe.milk == null || willBe.meat == null)
      && await WithdrawalService.isFoodProducing({ groupId: willBe.groupId })) {
      throw new CodedError(400, 'WD_CAMPAIGN_LABEL_DAYS', 'Enter the milk / egg and the meat withdrawal days from the medicine label before starting or finishing this campaign, so the milk, eggs and meat of these animals are held back. Enter 0 if the label says none. Nothing was saved.');
    }
    // A medicine given to "the whole farm" has no group to hold back (B4): on a farm with food animals, ask for the group.
    if (dosing && willBe.status !== before.status && MEDICINE_CAMPAIGNS.includes(willBe.type) && !willBe.groupId
      && await this.farmHasFoodAnimals(before.enterpriseId)) {
      throw new CodedError(400, 'WD_CAMPAIGN_NEEDS_GROUP', 'Choose the group this medicine is given to before starting or finishing the campaign, so the milk, eggs and meat of the treated animals are held back for the label\'s days. Nothing was saved.');
    }
    params.push(id);

    await database.query(`UPDATE treatment_campaigns SET ${setClauses.join(', ')}, updated_at = NOW() WHERE id = $${idx}`, params);

    // Completing a campaign now leaves a real health record.
    //
    // Until this existed, TreatmentCampaignService only ever moved completed_count. Vaccinating
    // a whole flock through Campaigns therefore left NO history that any other screen could
    // read: Herd Medical showed nothing, and there was no evidence of what had been treated.
    // The record is written against the GROUP, so a 5,000-bird campaign is still one row.
    if (data.status === 'completed') {
      await this.emitCampaignHealthRecord(id);
    }
    // The hold follows the campaign: a running course from the day dosing starts, closed with the last dose when it is
    // completed, kept up to date when its label days are corrected. Back to "planned" means no dose was given yet.
    if (dosing) await this.writeWithdrawalHold(id);
    else if (willBe.status === 'planned' && before.status === 'in_progress') {
      await database.query(`DELETE FROM self_treatments WHERE campaign_id = $1`, [id]);
    }

    return this.getCampaign(id);
  }

  /**
   * Write the group-subject health record for a completed campaign. Idempotent: re-completing a
   * campaign must not produce a second record, so it checks campaign_id first.
   */
  private async emitCampaignHealthRecord(campaignId: string): Promise<void> {
    try {
      const c = await database.query(
        `SELECT tc.*, e.owner_id
           FROM treatment_campaigns tc
           JOIN enterprises e ON e.id = tc.enterprise_id
          WHERE tc.id = $1`, [campaignId]
      );
      if (!c.rows.length) return;
      const camp = c.rows[0];

      // A campaign with no group is enterprise-wide planning, not a treatment of a known
      // population - there is no subject to attach a record to.
      if (!camp.group_id) return;

      const isVaccination = camp.campaign_type === 'vaccination';
      const table = isVaccination ? 'vaccination_records' : 'medical_records';
      const existing = await database.query(
        `SELECT 1 FROM ${table} WHERE campaign_id = $1 LIMIT 1`, [campaignId]
      );
      if (existing.rows.length) return;

      const cycle = await database.query(
        `SELECT id FROM group_cycles WHERE group_id = $1 AND status = 'active' LIMIT 1`, [camp.group_id]
      );
      const cycleId = cycle.rows[0]?.id || null;
      const head = camp.completed_count || camp.target_count || null;
      const when = camp.completed_at ? businessDate(camp.completed_at)
                                     : businessToday();

      if (isVaccination) {
        await database.query(
          `INSERT INTO vaccination_records
             (group_id, cycle_id, campaign_id, vaccine_name, dosage, date_administered,
              head_count_treated, administered_by, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8)`,
          [camp.group_id, cycleId, campaignId, camp.product_used || camp.name,
           camp.dosage || null, when, head, camp.administered_by || camp.owner_id]
        );
      } else {
        await database.query(
          `INSERT INTO medical_records
             (user_id, group_id, cycle_id, campaign_id, record_type, title, content,
              event_date, head_count_treated, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$1)`,
          [camp.owner_id, camp.group_id, cycleId, campaignId, 'other',
           camp.name,
           [camp.description, camp.product_used ? `Product: ${camp.product_used}` : null,
            camp.dosage ? `Dosage: ${camp.dosage}` : null]
             .filter(Boolean).join('\n') || camp.campaign_type,
           when, head]
        );
      }
      logger.info('Campaign health record emitted', { campaignId, groupId: camp.group_id, isVaccination });
    } catch (err: any) {
      // Never fail the campaign update because the derived record could not be written - the
      // campaign itself is the user's action. Logged loudly so it is not lost.
      logger.error('Failed to emit campaign health record', { campaignId, error: err.message });
    }
  }

  /**
   * HP-034: the completed medicine campaign's withdrawal hold, as ONE farmer-entered treatment of the group
   * (self_treatments, which every milk, egg and sale check already reads). Idempotent through campaign_id; a corrected
   * label day, or a corrected group (the hold moves to the group that was really dosed), updates the same row. Unlike the health record this is safety data, so a failure is not swallowed.
   */
  private async writeWithdrawalHold(campaignId: string): Promise<void> {
    const c = await database.query(
      `SELECT tc.*, e.owner_id FROM treatment_campaigns tc JOIN enterprises e ON e.id = tc.enterprise_id WHERE tc.id = $1`, [campaignId]);
    const camp = c.rows[0];
    if (!camp || !camp.group_id) return;
    // one master-data rule for every entry point (a broiler batch or a bull herd is never held "until cleared")
    if (camp.not_for_milk_or_eggs === true) camp.gives_milk_or_eggs = await WithdrawalService.givesMilkOrEggs({ groupId: camp.group_id });
    const optional = MAYBE_MEDICINE_CAMPAIGNS.includes(camp.campaign_type);
    if (!MEDICINE_CAMPAIGNS.includes(camp.campaign_type) && !optional) return;
    // HP-041: "not for milking or laying animals" given to a group that gives milk or eggs: held with no end date until cleared.
    const milkOpen = camp.not_for_milk_or_eggs === true && camp.gives_milk_or_eggs !== false;
    // The mark means the label gives no milk days, whatever the group gives: a group with neither milk nor eggs (pigs)
    // still keeps its meat hold, with milk counted as none (journey-tester rv2: the pig campaign wrote no hold at all).
    if (camp.not_for_milk_or_eggs === true) camp.withdrawal_milk_days = 0;
    if (optional && !milkOpen) {
      // Optional days: a hold only when the label gave some; an empty day counts as none.
      const milk = Number(camp.withdrawal_milk_days) || 0, meat = Number(camp.withdrawal_meat_days) || 0;
      if (milk <= 0 && meat <= 0) {
        await database.query(`DELETE FROM self_treatments WHERE campaign_id = $1`, [campaignId]);
        return;
      }
      camp.withdrawal_milk_days = milk; camp.withdrawal_meat_days = meat;
    }
    if (optional && milkOpen) camp.withdrawal_meat_days = Number(camp.withdrawal_meat_days) || 0;
    if (camp.withdrawal_milk_days == null || camp.withdrawal_meat_days == null) return;
    const today = businessToday();
    const days = Math.max(1, Number(camp.treatment_days) || 1);
    const done = camp.status === 'completed';
    // Completed: the last dose the farmer gave, else the day it was marked finished. Running: no last dose yet, so every
    // check counts the course as still going (treatment days from the start), as for a running prescription.
    const lastDose: string | null = done
      ? (camp.last_dose_on ? calendarDate(camp.last_dose_on) : camp.completed_at ? businessDate(camp.completed_at) : today)
      : null;
    // The first dose (B2): the earliest of the day dosing started, a scheduled day already past, and the last dose less
    // the treatment days, so an animal that left the group after the first dose is still held back.
    const candidates = [camp.started_at ? businessDate(camp.started_at) : null,
      camp.scheduled_date && calendarDate(camp.scheduled_date) <= today ? calendarDate(camp.scheduled_date) : null,
      lastDose ? addDays(lastDose, -(days - 1)) : today].filter((d): d is string => !!d).map(d => String(d).slice(0, 10));
    let started = candidates.sort()[0];
    if (lastDose && started > lastDose) started = lastDose;
    await database.query(
      `INSERT INTO self_treatments (enterprise_id, group_id, medicine_name, treatment_days, withdrawal_milk_days, withdrawal_meat_days,
         started_on, last_dose_on, note, entered_by, campaign_id, milk_hold_open)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (campaign_id) WHERE campaign_id IS NOT NULL DO UPDATE SET
         group_id = EXCLUDED.group_id, enterprise_id = EXCLUDED.enterprise_id,
         medicine_name = EXCLUDED.medicine_name, treatment_days = EXCLUDED.treatment_days,
         withdrawal_milk_days = EXCLUDED.withdrawal_milk_days, withdrawal_meat_days = EXCLUDED.withdrawal_meat_days,
         started_on = EXCLUDED.started_on, last_dose_on = EXCLUDED.last_dose_on,
         milk_hold_open = EXCLUDED.milk_hold_open,
         -- a later dose, a new start or a newly ticked label opens a cleared hold again (review 2026-12-30)
         milk_hold_cleared_on = CASE WHEN self_treatments.started_on IS DISTINCT FROM EXCLUDED.started_on OR self_treatments.last_dose_on IS DISTINCT FROM EXCLUDED.last_dose_on
                                       OR self_treatments.milk_hold_open IS DISTINCT FROM EXCLUDED.milk_hold_open THEN NULL ELSE self_treatments.milk_hold_cleared_on END,
         milk_hold_cleared_by = CASE WHEN self_treatments.started_on IS DISTINCT FROM EXCLUDED.started_on OR self_treatments.last_dose_on IS DISTINCT FROM EXCLUDED.last_dose_on
                                       OR self_treatments.milk_hold_open IS DISTINCT FROM EXCLUDED.milk_hold_open THEN NULL ELSE self_treatments.milk_hold_cleared_by END,
         milk_hold_vet_name = CASE WHEN self_treatments.started_on IS DISTINCT FROM EXCLUDED.started_on OR self_treatments.last_dose_on IS DISTINCT FROM EXCLUDED.last_dose_on
                                       OR self_treatments.milk_hold_open IS DISTINCT FROM EXCLUDED.milk_hold_open THEN NULL ELSE self_treatments.milk_hold_vet_name END,
         milk_hold_clear_note = CASE WHEN self_treatments.started_on IS DISTINCT FROM EXCLUDED.started_on OR self_treatments.last_dose_on IS DISTINCT FROM EXCLUDED.last_dose_on
                                       OR self_treatments.milk_hold_open IS DISTINCT FROM EXCLUDED.milk_hold_open THEN NULL ELSE self_treatments.milk_hold_clear_note END,
         updated_at = NOW()`,
      [camp.enterprise_id, camp.group_id, String(camp.product_used || camp.name).slice(0, 255), days,
       Number(camp.withdrawal_milk_days), Number(camp.withdrawal_meat_days), started, lastDose,
       `Campaign: ${camp.name}`.slice(0, 500), camp.administered_by || camp.owner_id, campaignId, milkOpen]);
    logger.info('Campaign withdrawal hold written', { campaignId, groupId: camp.group_id });
  }

  /** Whether the farm keeps any animal or group whose milk, eggs or meat are eaten. */
  private async farmHasFoodAnimals(enterpriseId: string): Promise<boolean> {
    const r = await database.query(
      `SELECT 1 FROM animal_groups g JOIN master_species ms ON ms.code = g.species
        WHERE g.enterprise_id = $1 AND g.is_active = true AND ms.is_food_producing = true
       UNION ALL
       SELECT 1 FROM animals a JOIN master_species ms ON ms.code = a.species
        WHERE a.enterprise_id = $1 AND a.is_active = true AND ms.is_food_producing = true
       LIMIT 1`, [enterpriseId]);
    return r.rows.length > 0;
  }

  async deleteCampaign(id: string): Promise<void> {
    await database.query(`DELETE FROM treatment_campaigns WHERE id = $1`, [id]);
  }

  private mapRow(row: any): TreatmentCampaign {
    return {
      id: row.id,
      enterpriseId: row.enterprise_id,
      groupId: row.group_id,
      campaignType: row.campaign_type,
      name: row.name,
      description: row.description,
      productUsed: row.product_used,
      dosage: row.dosage,
      targetCount: parseInt(row.target_count || '0'),
      completedCount: parseInt(row.completed_count || '0'),
      status: row.status,
      scheduledDate: row.scheduled_date,
      startedAt: row.started_at,
      lastDoseOn: row.last_dose_on ? calendarDate(row.last_dose_on) : null,
      completedAt: row.completed_at,
      administeredBy: row.administered_by,
      approvedBy: row.approved_by,
      cost: parseFloat(row.cost || '0'),
      notes: row.notes,
      treatmentDays: row.treatment_days ?? null,
      withdrawalMilkDays: row.withdrawal_milk_days ?? null,
      withdrawalMeatDays: row.withdrawal_meat_days ?? null,
      notForMilkOrEggs: row.not_for_milk_or_eggs === true,
      metadata: row.metadata,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      groupName: row.group_name,
      administeredByName: row.administered_by_name,
    };
  }
}

export default new TreatmentCampaignService();
