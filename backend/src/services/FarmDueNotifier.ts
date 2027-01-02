import database from '../utils/database';
import logger from '../utils/logger';
import FarmDueService, { DueItem } from './FarmDueService';
import NotificationService from './NotificationService';
import { isFarmRecordsEnabled } from './farmRecords/FarmRecordsConfig';
import WithdrawalService from './withdrawal/WithdrawalService';
import { businessToday } from '../utils/businessDate';
import { farmRule } from './farm/FarmRules';
import { daysBetween } from './withdrawal/withdrawalMath';

/**
 * Daily reminder to the people who run a farm: what is coming up in the next few days (expected births,
 * vaccinations due, a medicine's withdrawal ending) - the same recorded dates as the due list on the Daily
 * records screen, nothing guessed. One in-app note per person per farm per day, only when something is
 * urgent, and only to the owner, managers and supervisors (workers see the list on the screen).
 *
 * Off while the daily records module (farm.records.enabled) is off.
 */
export const URGENT_WITHIN_DAYS = 3;
const RECIPIENT_ROLES = ['owner', 'manager', 'supervisor'];

const WORD: Record<DueItem['kind'], (i: DueItem) => string> = {
  birth_expected: i => `${i.name}: birth expected`,
  pregnancy_check_due: i => `${i.name}: pregnancy check due`,
  dry_off_due: i => `${i.name}: time to dry off before the birth`,
  vaccination_due: i => `${i.name}: ${i.detail || 'vaccination'} due`,
  withdrawal_ending: i => `${i.name}: ${i.detail || ''} withdrawal ends`.replace('  ', ' '),
};

function when(inDays: number): string {
  if (inDays < 0) return `${-inDays} day${inDays === -1 ? '' : 's'} overdue`;
  if (inDays === 0) return 'today';
  return inDays === 1 ? 'tomorrow' : `in ${inDays} days`;
}

export function summarise(items: DueItem[]): { title: string; message: string } {
  const lines = items.slice(0, 8).map(i => `${WORD[i.kind](i)} (${when(i.inDays)})`);
  const more = items.length > 8 ? ` and ${items.length - 8} more` : '';
  return {
    title: items.length === 1 ? 'Coming up on your farm' : `${items.length} things coming up on your farm`,
    message: `${lines.join('; ')}${more}. Open Daily records to see them.`,
  };
}

class FarmDueNotifier {
  /** Runs for every farm; returns how many notes were sent. */
  async run(): Promise<number> {
    if (!(await isFarmRecordsEnabled())) return 0;
    const farms = await database.query(`SELECT id, name FROM enterprises`, []);
    let sent = 0;
    for (const farm of farms.rows) {
      try { sent += await this.runForFarm(farm.id, farm.name); }
      catch (err: any) { logger.warn('Due reminder failed for a farm', { farmId: farm.id, error: err.message }); }
    }
    return sent;
  }

  async runForFarm(enterpriseId: string, farmName: string): Promise<number> {
    // HP-046: an open milk / egg hold has no end date, so it is never "ending" - it gets its own reminder instead.
    const reminded = await this.remindOpenHolds(enterpriseId).catch((err: any) => {
      logger.warn('Open hold reminder failed for a farm', { farmId: enterpriseId, error: err.message });
      return 0;
    });
    return reminded + await this.runDue(enterpriseId, farmName);
  }

  /**
   * HP-046: milk and eggs held with no end date ("not for milking or laying animals"). The farm owner and managers - the people
   * who may clear it - are reminded the set number of days after the last dose and again every that many days, until it is
   * cleared, so a hold is neither forgotten nor cleared without asking the vet. One note per animal or herd, never per line.
   */
  async remindOpenHolds(enterpriseId: string): Promise<number> {
    const open = (await WithdrawalService.listForFarm(enterpriseId)).filter(o => o.what === 'milk' && o.open);
    if (!open.length) return 0;
    const every = await farmRule('farm.withdrawal.open_hold_reminder_days');
    const today = businessToday();
    // One per subject: the oldest last dose decides "held since".
    const bySubject = new Map<string, typeof open[number]>();
    for (const o of open) {
      const id = o.groupId || o.animalId || '';
      const had = bySubject.get(id);
      if (!had || o.lastDose < had.lastDose) bySubject.set(id, o);
    }
    // Domain review 2026-12-30: no nagging while she is dry or has never calved (a heifer), or for a dry-cow or heifer group -
    // the hold stays and matters when she calves; the reminder comes once she is giving milk again.
    const ids = [...bySubject.keys()].filter(Boolean);
    const notGiving = new Set<string>((await database.query(
      `SELECT a.id FROM animals a JOIN master_species ms ON lower(ms.code) = lower(a.species)
        WHERE a.id = ANY($1::uuid[]) AND ms.produces_milk = true AND COALESCE(ms.produces_eggs, false) = false
          AND (a.last_birth_date IS NULL OR (a.dry_off_date IS NOT NULL AND a.dry_off_date >= a.last_birth_date))
       UNION
       SELECT g.id FROM animal_groups g JOIN master_species ms ON lower(ms.code) = lower(g.species)
         JOIN LATERAL (SELECT t.* FROM master_group_types t WHERE t.value = g.group_type AND (t.species_id = ms.id OR (t.species_id IS NULL AND t.farm_segment = ms.farm_segment))
                        ORDER BY (t.species_id IS NULL) LIMIT 1) gt ON true
        WHERE g.id = ANY($1::uuid[]) AND NOT (gt.yields_milk OR gt.yields_eggs)`, [ids])).rows.map((r: any) => r.id));
    // The people who may clear it: the owner, the managers and the farm's own vet (the person to ask).
    const people = await database.query(
      `SELECT e.owner_id AS user_id FROM enterprises e WHERE e.id = $1
       UNION
       SELECT em.user_id FROM enterprise_members em WHERE em.enterprise_id = $1 AND em.is_active = true AND em.role IN ('manager', 'farm_vet')`, [enterpriseId]);
    let sent = 0;
    for (const [subjectId, o] of bySubject) {
      if (notGiving.has(subjectId)) continue;
      if (daysBetween(o.lastDose, today) < every) continue;
      const key = `wd-open:${subjectId}`;
      const what = o.produce === 'milk' ? 'milk' : o.produce === 'eggs' ? 'eggs' : 'milk and eggs';
      for (const p of people.rows) {
        if (!p.user_id) continue;
        // Not again within the set days, whatever the job's rhythm (a changed setting takes effect at once).
        const seen = await database.query(
          `SELECT 1 FROM notifications WHERE user_id = $1 AND metadata->>'dedupeKey' = $2 AND created_at > NOW() - ($3::int * INTERVAL '1 day') + INTERVAL '1 hour' LIMIT 1`,
          [p.user_id, key, every]);
        if (seen.rows.length) continue;
        await NotificationService.createNotification(p.user_id, 'system', `Still held: ${o.name}`,
          `${o.name}: ${what} still held - the last dose of ${o.medicine} was on ${o.lastDose}, and its label gives no safe day for ${what}. Ask your vet whether it is safe again; then clear the hold in Daily records.`, 'in_app',
          { type: 'withdrawal_open_hold', enterpriseId, dedupeKey: key, ...(o.groupId ? { groupId: o.groupId } : { animalId: o.animalId }),
            i18n: { title: { code: 'NOTIF_WD_OPEN_REMIND_TITLE', params: { name: o.name } },
                    body: { code: o.produce === 'milk' ? 'NOTIF_WD_OPEN_REMIND_MILK' : o.produce === 'eggs' ? 'NOTIF_WD_OPEN_REMIND_EGGS' : 'NOTIF_WD_OPEN_REMIND_BOTH', params: { name: o.name, since: o.lastDose, medicine: o.medicine } } } });
        sent++;
      }
    }
    return sent;
  }

  private async runDue(enterpriseId: string, farmName: string): Promise<number> {
    const all = await FarmDueService.listForFarm(enterpriseId);
    // A withdrawal gets its own "ends tomorrow" reminder (once per course); the daily digest keeps births and vaccinations.
    const urgent = all.filter(i => i.inDays <= URGENT_WITHIN_DAYS && i.kind !== 'withdrawal_ending');
    const endingTomorrow = all.filter(i => i.kind === 'withdrawal_ending' && i.inDays === 1);
    if (urgent.length === 0 && endingTomorrow.length === 0) return 0;

    const people = await database.query(
      `SELECT e.owner_id AS user_id FROM enterprises e WHERE e.id = $1
       UNION
       SELECT em.user_id FROM enterprise_members em
        WHERE em.enterprise_id = $1 AND em.is_active = true AND em.role = ANY($2::text[])`,
      [enterpriseId, RECIPIENT_ROLES]
    );
    let sent = 0;
    for (const w of endingTomorrow) sent += await this.remindWithdrawalEnd(w, people.rows.map((p: any) => p.user_id));
    if (urgent.length === 0) return sent;
    const { title, message } = summarise(urgent);
    const key = `farm-due:${enterpriseId}:${businessToday()}`;
    for (const p of people.rows) {
      // Once per person per farm per day, however often the job runs.
      const already = await database.query(
        `SELECT 1 FROM notifications WHERE user_id = $1 AND metadata->>'dedupeKey' = $2 LIMIT 1`, [p.user_id, key]);
      if (already.rows.length) continue;
      await NotificationService.createNotification(p.user_id, 'system', `${title} - ${farmName}`, message, 'in_app',
        { type: 'farm_due', enterpriseId, dedupeKey: key });
      sent++;
    }
    return sent;
  }

  /**
   * "Milk / meat can be used again after tomorrow" - one note per person per course (WDR-035). If a later course keeps the
   * animal or herd held back, the withdrawal service's answer is later than this item and nothing is sent.
   */
  private async remindWithdrawalEnd(w: DueItem, userIds: string[]): Promise<number> {
    const status = await WithdrawalService.status(w.groupId ? { groupId: w.groupId } : { animalId: w.animalId });
    const through = w.detail === 'meat' ? status.meatUntil : status.milkUntil;
    if (through !== w.date) return 0;
    const key = `wd-end:${w.groupId || w.animalId}:${w.detail}:${w.date}`;
    let sent = 0;
    for (const id of userIds) {
      const seen = await database.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND metadata->>'dedupeKey' = $2 LIMIT 1`, [id, key]);
      if (seen.rows.length) continue;
      const what = w.detail === 'meat' ? 'meat' : 'milk and eggs';
      await NotificationService.createNotification(id, 'system', `Withdrawal ends: ${w.name}`,
        `${w.name}: ${what} can be used again from the day after ${w.date}. Check the animal before you sell or eat anything.`, 'in_app',
        { type: 'withdrawal_ending', dedupeKey: key,
          i18n: { title: { code: 'NOTIF_WD_END_TITLE', params: { name: w.name } },
                  body: { code: w.detail === 'meat' ? 'NOTIF_WD_END_MEAT' : 'NOTIF_WD_END_MILK', params: { name: w.name, until: w.date } } } });
      sent++;
    }
    return sent;
  }
}

export default new FarmDueNotifier();
