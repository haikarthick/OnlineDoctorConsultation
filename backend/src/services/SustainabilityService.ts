/**
 * Sustainability & Carbon Tracker Service
 * ESG scoring, carbon footprint per animal, water/energy/waste tracking,
 * sustainability goals with progress monitoring.
 */
import pool from '../utils/database';
import { v4 as uuidv4 } from 'uuid';
import logger from '../utils/logger';
import { estimateMethane, METHANE_METHOD, MethaneEstimate, MethaneSubject } from './sustainability/methane';

/** `sustainability.methane.enabled` (migration 089, default on). */
async function methaneOn(): Promise<boolean> {
  try {
    const r = await pool.query(`SELECT value FROM system_settings WHERE key = 'sustainability.methane.enabled'`);
    return ['true', '1'].includes(String(r.rows[0]?.value ?? 'true').trim().toLowerCase());
  } catch (err: any) {
    logger.warn('sustainability.methane.enabled read failed - showing the estimate', { error: err.message });
    return true;
  }
}

const METRIC_TYPES = [
  'carbon_emissions', 'water_usage', 'energy_consumption', 'waste_generated',
  'feed_waste', 'methane_output', 'land_use', 'biodiversity_index',
  'renewable_energy_pct', 'recycling_rate', 'water_recycled',
];

const EMISSION_FACTORS: Record<string, number> = {
  cattle: 2300,     // kg CO2e per head per year
  dairy: 3100,
  poultry: 45,
  swine: 670,
  sheep: 390,
  goat: 260,
  horse: 800,
  fish: 25,
  default: 500,
};

class SustainabilityService {

  // ── Metrics CRUD ──
  async listMetrics(enterpriseId: string, filters: any = {}) {
    const { metricType, category, periodStart, periodEnd, limit = 100, offset = 0 } = filters;
    let query = `SELECT m.*, u.first_name || ' ' || u.last_name as recorded_by_name
                 FROM sustainability_metrics m LEFT JOIN users u ON m.recorded_by = u.id
                 WHERE m.enterprise_id = $1`;
    const params: any[] = [enterpriseId]; let idx = 2;
    if (metricType) { query += ` AND m.metric_type = $${idx++}`; params.push(metricType); }
    if (category) { query += ` AND m.category = $${idx++}`; params.push(category); }
    if (periodStart) { query += ` AND m.period_start >= $${idx++}`; params.push(periodStart); }
    if (periodEnd) { query += ` AND m.period_end <= $${idx++}`; params.push(periodEnd); }
    query += ` ORDER BY m.period_start DESC LIMIT $${idx++} OFFSET $${idx}`;
    params.push(limit, offset);
    const result = await pool.query(query, params);
    return { items: result.rows, total: result.rows.length };
  }

  async createMetric(data: any) {
    const id = uuidv4();
    await pool.query(
      `INSERT INTO sustainability_metrics (id, enterprise_id, metric_type, metric_name, value, unit, period_start, period_end, category, scope, data_source, notes, recorded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [id, data.enterpriseId, data.metricType, data.metricName, data.value, data.unit || null,
       data.periodStart, data.periodEnd, data.category || 'general', data.scope || 'scope_1',
       data.dataSource || null, data.notes || null, data.recordedBy || null]
    );
    const result = await pool.query('SELECT * FROM sustainability_metrics WHERE id = $1', [id]);
    return result.rows[0];
  }

  async updateMetric(id: string, data: any) {
    const sets: string[] = []; const vals: any[] = []; let idx = 1;
    for (const field of ['metric_name', 'value', 'unit', 'notes', 'category', 'scope', 'data_source']) {
      const camel = field.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
      if (data[camel] !== undefined) { sets.push(`${field} = $${idx++}`); vals.push(data[camel]); }
      else if (data[field] !== undefined) { sets.push(`${field} = $${idx++}`); vals.push(data[field]); }
    }
    sets.push('updated_at = NOW()'); vals.push(id);
    await pool.query(`UPDATE sustainability_metrics SET ${sets.join(', ')} WHERE id = $${idx}`, vals);
    return (await pool.query('SELECT * FROM sustainability_metrics WHERE id = $1', [id])).rows[0];
  }

  async deleteMetric(id: string) {
    await pool.query('DELETE FROM sustainability_metrics WHERE id = $1', [id]);
  }

  // ── Goals ──
  async listGoals(enterpriseId: string) {
    const result = await pool.query(
      `SELECT g.*, u.first_name || ' ' || u.last_name as creator_name
       FROM sustainability_goals g LEFT JOIN users u ON g.created_by = u.id
       WHERE g.enterprise_id = $1 ORDER BY g.target_date ASC`, [enterpriseId]
    );
    return { items: result.rows, total: result.rows.length };
  }

  async createGoal(data: any) {
    const id = uuidv4();
    await pool.query(
      `INSERT INTO sustainability_goals (id, enterprise_id, goal_name, description, metric_type, target_value, current_value, unit, baseline_value, baseline_date, target_date, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [id, data.enterpriseId, data.goalName, data.description || null, data.metricType,
       data.targetValue, data.currentValue || 0, data.unit || null, data.baselineValue || null,
       data.baselineDate || null, data.targetDate, data.createdBy || null]
    );
    return (await pool.query('SELECT * FROM sustainability_goals WHERE id = $1', [id])).rows[0];
  }

  async updateGoal(id: string, data: any) {
    const sets: string[] = []; const vals: any[] = []; let idx = 1;
    if (data.currentValue !== undefined) { sets.push(`current_value = $${idx++}`); vals.push(data.currentValue); }
    if (data.status) { sets.push(`status = $${idx++}`); vals.push(data.status); }
    if (data.goalName) { sets.push(`goal_name = $${idx++}`); vals.push(data.goalName); }
    if (data.description !== undefined) { sets.push(`description = $${idx++}`); vals.push(data.description); }

    // Auto-calculate progress
    if (data.currentValue !== undefined) {
      const goal = await pool.query('SELECT target_value, baseline_value FROM sustainability_goals WHERE id = $1', [id]);
      if (goal.rows[0]) {
        const target = +goal.rows[0].target_value;
        const baseline = +(goal.rows[0].baseline_value || 0);
        const current = +data.currentValue;
        const progress = target !== baseline ? Math.min(100, Math.max(0, ((current - baseline) / (target - baseline)) * 100)) : 0;
        sets.push(`progress_pct = $${idx++}`); vals.push(progress.toFixed(2));
      }
    }

    sets.push('updated_at = NOW()'); vals.push(id);
    await pool.query(`UPDATE sustainability_goals SET ${sets.join(', ')} WHERE id = $${idx}`, vals);
    return (await pool.query('SELECT * FROM sustainability_goals WHERE id = $1', [id])).rows[0];
  }

  async deleteGoal(id: string) {
    await pool.query('DELETE FROM sustainability_goals WHERE id = $1', [id]);
  }

  // ── Carbon Footprint Estimator ──
  async estimateCarbonFootprint(enterpriseId: string) {
    // Get animal counts by species
    const animalRes = await pool.query(
      `SELECT species, COUNT(*) as count FROM animals WHERE enterprise_id = $1 GROUP BY species`, [enterpriseId]
    );
    const estimates: any[] = [];
    let totalCO2 = 0;
    for (const row of animalRes.rows) {
      const factor = EMISSION_FACTORS[row.species?.toLowerCase()] || EMISSION_FACTORS.default;
      const co2 = factor * +row.count;
      totalCO2 += co2;
      estimates.push({ species: row.species, count: +row.count, emissionFactor: factor, annualCO2kg: co2 });
    }

    // Get any tracked metrics for comparison
    const tracked = await pool.query(
      `SELECT metric_type, SUM(value) as total, unit FROM sustainability_metrics
       WHERE enterprise_id = $1 AND metric_type = 'carbon_emissions' AND period_start >= NOW() - INTERVAL '1 year'
       GROUP BY metric_type, unit`, [enterpriseId]
    );

    return {
      estimates,
      totalEstimatedCO2kg: totalCO2,
      totalEstimatedCO2tons: (totalCO2 / 1000).toFixed(2),
      trackedEmissions: tracked.rows,
      methodology: 'Based on IPCC Tier 1 emission factors per head per year',
    };
  }

  /**
   * Methane from the last 28 days of feed and milk recorded for animals fed as ruminants (NUT-022). The species decides
   * this through its nutrition model, never its name. See ./sustainability/methane.ts for the method.
   * A farm with no ruminants gets null (no card: it can never apply). Feed recorded for the whole farm counts when every
   * animal on the farm is a ruminant; on a mixed farm it is reported as left out (sharedFeedKg), never guessed.
   */
  async methaneEstimate(enterpriseId: string): Promise<(MethaneEstimate & { sharedFeedKg: number }) | null> {
    if (!(await methaneOn())) return null;
    const r = await pool.query(
      `WITH stock AS (
         SELECT ms.nutrition_model FROM animals a LEFT JOIN master_species ms ON ms.code = a.species
          WHERE a.enterprise_id = $1 AND a.is_active = true AND COALESCE(a.status, 'active') = 'active'
         UNION ALL
         SELECT ms.nutrition_model FROM animal_groups g LEFT JOIN master_species ms ON ms.code = g.species
          WHERE g.enterprise_id = $1 AND g.is_active = true),
       farm AS (
         SELECT COUNT(*) FILTER (WHERE nutrition_model = 'ruminant_dm') AS ruminant,
                COUNT(*) FILTER (WHERE nutrition_model IS DISTINCT FROM 'ruminant_dm') AS other FROM stock),
       recorded AS (
         SELECT r.record_type, r.quantity, (r.animal_id IS NULL AND r.group_id IS NULL) AS whole_farm,
                COALESCE(r.animal_id, r.group_id) AS subject, ms.methane_class AS klass,
                CASE WHEN r.animal_id IS NOT NULL THEN 1 ELSE GREATEST(COALESCE(g.current_count, 1), 1) END AS heads,
                (i.kind = 'forage') AS is_forage,
                COALESCE(NULLIF(i.composition->>'dm_pct', '')::numeric, i.dry_matter_pct) AS dm_pct
           FROM farm_daily_records r
           LEFT JOIN animals a ON a.id = r.animal_id
           LEFT JOIN animal_groups g ON g.id = r.group_id
           LEFT JOIN master_species ms ON ms.code = COALESCE(a.species, g.species)
           LEFT JOIN feed_inventory f ON f.id = r.feed_id
           LEFT JOIN nutrition_ingredients i ON i.id = f.ingredient_id
          WHERE r.enterprise_id = $1 AND r.record_type IN ('feed', 'milk')
            AND r.record_date > app_today() - $2::int AND r.record_date <= app_today() AND r.quantity > 0
            AND (ms.nutrition_model = 'ruminant_dm' OR (r.animal_id IS NULL AND r.group_id IS NULL))),
       counted AS (
         SELECT rec.*, (NOT rec.whole_farm OR farm.other = 0) AS counts FROM recorded rec CROSS JOIN farm)
       SELECT (SELECT ruminant FROM farm) AS ruminant, c.subject, c.klass, c.heads, c.counts,
              COALESCE(SUM(c.quantity * c.dm_pct / 100) FILTER (WHERE c.record_type = 'feed' AND c.counts AND c.dm_pct IS NOT NULL), 0) AS dm_kg,
              COALESCE(SUM(c.quantity * c.dm_pct / 100) FILTER (WHERE c.record_type = 'feed' AND c.counts AND c.dm_pct IS NOT NULL AND c.is_forage), 0) AS forage_dm_kg,
              COALESCE(SUM(c.quantity) FILTER (WHERE c.record_type = 'feed' AND c.counts AND c.dm_pct IS NULL), 0) AS unknown_kg,
              COALESCE(SUM(c.quantity) FILTER (WHERE c.record_type = 'feed' AND NOT c.counts), 0) AS shared_kg,
              COALESCE(SUM(c.quantity) FILTER (WHERE c.record_type = 'milk'), 0) AS milk_l
         FROM (SELECT 1) one LEFT JOIN counted c ON true
        GROUP BY c.subject, c.klass, c.heads, c.counts`, [enterpriseId, METHANE_METHOD.days]);
    const rows = r.rows;
    if (!(Number(rows[0]?.ruminant) > 0)) return null;
    let unknownKg = 0; let sharedKg = 0;
    const subjects: MethaneSubject[] = [];
    for (const x of rows) {
      unknownKg += Number(x.unknown_kg) || 0;
      sharedKg += Number(x.shared_kg) || 0;
      subjects.push({ klass: x.klass || null, dryMatterKg: Number(x.dm_kg) || 0, milkLitres: Number(x.milk_l) || 0, heads: Number(x.heads) || 1, forageDryMatterKg: Number(x.forage_dm_kg) || 0 });
    }
    const sharedFeedKg = Math.round(Math.max(0, sharedKg) * 10) / 10;
    return { ...estimateMethane({ subjects, feedWithoutTypeKg: unknownKg }), sharedFeedKg };
  }

  // ── Dashboard ──
  async getDashboard(enterpriseId: string) {
    const [metricSummary, goals, recentMetrics, carbonEst, feedGiven, methane] = await Promise.all([
      pool.query(`SELECT metric_type, COUNT(*) as entries, SUM(value) as total_value, AVG(value) as avg_value, unit
                  FROM sustainability_metrics WHERE enterprise_id = $1 GROUP BY metric_type, unit`, [enterpriseId]),
      pool.query(`SELECT * FROM sustainability_goals WHERE enterprise_id = $1 ORDER BY progress_pct DESC`, [enterpriseId]),
      pool.query(`SELECT * FROM sustainability_metrics WHERE enterprise_id = $1 ORDER BY created_at DESC LIMIT 10`, [enterpriseId]),
      this.estimateCarbonFootprint(enterpriseId),
      // The feed recorded as given (Daily records owns it) - shown beside the waste a person measured (NUT-185).
      pool.query(`SELECT SUM(quantity) AS kg FROM farm_daily_records WHERE enterprise_id = $1 AND record_type = 'feed' AND record_date > app_today() - 30`, [enterpriseId]),
      this.methaneEstimate(enterpriseId),
    ]);

    const activeGoals = goals.rows.filter((g: any) => g.status === 'active');
    const avgProgress = activeGoals.length > 0 ? activeGoals.reduce((s: number, g: any) => s + +g.progress_pct, 0) / activeGoals.length : 0;

    return {
      summary: {
        totalMetricEntries: metricSummary.rows.reduce((s: number, r: any) => s + +r.entries, 0),
        metricTypes: metricSummary.rows.length,
        activeGoals: activeGoals.length,
        avgGoalProgress: avgProgress.toFixed(1),
        estimatedCO2tons: carbonEst.totalEstimatedCO2tons,
      },
      byMetricType: metricSummary.rows,
      goals: goals.rows,
      recentMetrics: recentMetrics.rows,
      carbonEstimate: carbonEst,
      methane,
      feedGivenKg30d: feedGiven.rows[0]?.kg === null || feedGiven.rows[0]?.kg === undefined ? null : Math.round(Number(feedGiven.rows[0].kg) * 10) / 10,
    };
  }
}

export default new SustainabilityService();
