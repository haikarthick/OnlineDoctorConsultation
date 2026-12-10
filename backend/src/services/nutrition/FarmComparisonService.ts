import database from '../../utils/database';
import { conditionBand } from './engine/condition';
import BodyMeasurementService from '../BodyMeasurementService';

/**
 * The person's farms side by side (NUT-021, J6.1), over the last 30 days: feed cost, milk and eggs recorded, the feed
 * cost for each unit of output, and how the animals stand on body condition. Only farms the person owns or manages.
 * A cost per unit is given only when the farm recorded ONE kind of output - otherwise the same feed would be counted
 * twice. Nothing is estimated: a missing figure stays empty and the screen says what to record.
 */
const DAYS = 30;
const round = (n: number) => Math.round(n * 100) / 100;

class FarmComparisonService {
  async compare(userId: string): Promise<{ days: number; farms: any[] }> {
    const farms = await database.query(
      `SELECT id, name FROM enterprises
        WHERE is_active = true AND (owner_id = $1 OR id IN (SELECT enterprise_id FROM enterprise_members WHERE user_id = $1 AND is_active = true AND role = 'manager'))
        ORDER BY name LIMIT 20`, [userId]);
    const items = await Promise.all(farms.rows.map(async (f: any) => {
      const [totals, scores] = await Promise.all([
        database.query(
          `SELECT SUM(cost) FILTER (WHERE record_type = 'feed') AS feed_cost,
                  COUNT(*) FILTER (WHERE record_type = 'feed' AND cost IS NULL) AS unpriced,
                  SUM(quantity) FILTER (WHERE record_type = 'milk') AS milk,
                  SUM(quantity) FILTER (WHERE record_type = 'eggs') AS eggs
             FROM farm_daily_records WHERE enterprise_id = $1 AND record_date > app_today() - ${DAYS}`, [f.id]),
        database.query(
          `SELECT x.*, COALESCE(mc.nutrition_model, ms.nutrition_model) AS model
             FROM animals a
             LEFT JOIN master_species ms ON ms.code = a.species
             LEFT JOIN master_animal_classes mc ON mc.value = a.animal_class AND mc.species_id = ms.id
             LEFT JOIN LATERAL (SELECT wh.id, wh.animal_id, wh.body_condition_score, wh.bcs_scale, wh.recorded_at
                                  FROM weight_history wh WHERE wh.animal_id = a.id AND wh.body_condition_score IS NOT NULL
                                 ORDER BY wh.recorded_at DESC LIMIT 1) x ON true
            WHERE a.enterprise_id = $1 AND a.is_active = true`, [f.id]),
      ]);
      const condition = { thin: 0, good: 0, heavy: 0, notScored: 0 };
      for (const row of scores.rows) {
        const bcs9 = row.id ? BodyMeasurementService.map(row).bcs9 : null;
        if (bcs9 === null) { condition.notScored++; continue; }
        const band = conditionBand(bcs9, row.model);
        if (band === 'ideal') condition.good++;
        else if (band === 'thin' || band === 'very_thin') condition.thin++;
        else condition.heavy++;
      }
      const t = totals.rows[0] || {};
      const feedCost = t.feed_cost === null || t.feed_cost === undefined ? null : round(Number(t.feed_cost));
      const milk = Number(t.milk) || 0;
      const eggs = Number(t.eggs) || 0;
      const per = (output: number, other: number) => (feedCost && output > 0 && other === 0 ? round(feedCost / output) : null);
      return {
        id: f.id, name: f.name, feedCost, unpricedFeed: Number(t.unpriced) || 0, milkLitres: round(milk), eggs: Math.round(eggs),
        costPerLitre: per(milk, eggs), costPerEgg: per(eggs, milk), mixedOutput: milk > 0 && eggs > 0,
        animals: scores.rows.length, condition,
      };
    }));
    return { days: DAYS, farms: items };
  }
}

export default new FarmComparisonService();
