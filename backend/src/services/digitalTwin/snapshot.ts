/**
 * The farm as its own records describe it today - the "live copy" a digital twin is.
 *
 * Every number is computed from a real table (animals, animal_groups, locations, enterprise_members, vaccination_records,
 * health_observations, farm_daily_records, feed_inventory, weight_history, financial_records, group_population_events).
 * A number the records cannot give is null, never a guess; the screen says "not recorded yet" and what to record.
 * Head count follows EnterpriseService.getEnterpriseStats: individually tracked animals plus the head held in batch groups.
 */
import pool from '../../utils/database';

export interface FarmSnapshot {
  asOf: string;
  headCount: number;
  individualAnimals: number;
  batchHead: number;
  bySpecies: { species: string; count: number }[];
  groups: number;
  locations: number;
  /** Sum of the space recorded on the farm's places (barns, pens...); null when no place has a capacity. */
  capacity: number | null;
  /** Active people on the farm team, owner included. */
  team: number;
  /** People who do the daily work (owner, manager, supervisor, worker). */
  workers: number;
  vaccinationRecords: number;
  vaccinatedHead: number;
  /** Share of the head count with a vaccination still in date (0..1); null when the farm has no animals. */
  vaccinationCoverage: number | null;
  /** Open health observations of concern (medium, high, critical) not yet marked resolved. */
  openHealthCases: number;
  milkLitresPerDay: number | null;
  milkDaysRecorded: number;
  feedKgPerDay: number | null;
  feedDaysRecorded: number;
  feedStockKg: number | null;
  feedDaysLeft: number | null;
  avgDailyGainKg: number | null;
  animalsWeighed: number;
  monthlyIncome: number | null;
  monthlyCost: number | null;
  financeMonths: number;
  /** Net change in head per month over the last 12 months (births, batch placements, deaths, sales); null when none recorded. */
  netChangePerMonth: number | null;
  populationEvents: number;
}

const n = (v: unknown): number => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const nullable = (v: unknown): number | null => (v === null || v === undefined ? null : (Number.isFinite(Number(v)) ? Number(v) : null));
const round = (x: number, dp = 0) => { const f = 10 ** dp; return Math.round(x * f) / f; };

/** Animals that count as "on the farm now" - the same rule as the farm dashboard. */
const ON_FARM = `a.enterprise_id = $1 AND a.is_active = true`;
/** A vaccination that still protects: valid, not entered by mistake, and in date (or given within a year when no due date). */
const IN_DATE_VACCINATION = `vr.is_valid IS NOT FALSE AND vr.entered_by_mistake_at IS NULL
  AND (vr.next_due_date >= app_today() OR (vr.next_due_date IS NULL AND vr.date_administered >= app_today() - 365))`;

export async function buildFarmSnapshot(enterpriseId: string): Promise<FarmSnapshot> {
  const q = (sql: string) => pool.query(sql, [enterpriseId]);
  const [species, batch, places, team, vacc, health, milk, feed, stock, gain, money, change] = await Promise.all([
    q(`SELECT a.species, COUNT(*) AS count FROM animals a WHERE ${ON_FARM} GROUP BY a.species ORDER BY COUNT(*) DESC`),
    q(`SELECT COUNT(*) AS groups, COALESCE(SUM(CASE WHEN management_mode = 'batch' THEN current_count ELSE 0 END), 0) AS head
         FROM animal_groups WHERE enterprise_id = $1 AND is_active = true`),
    q(`SELECT COUNT(*) AS places, SUM(NULLIF(capacity, 0)) AS capacity FROM locations WHERE enterprise_id = $1 AND is_active = true`),
    q(`SELECT COUNT(DISTINCT p.user_id) AS team,
              COUNT(DISTINCT p.user_id) FILTER (WHERE p.role IN ('owner', 'manager', 'supervisor', 'worker')) AS workers
         FROM (SELECT user_id, role FROM enterprise_members WHERE enterprise_id = $1 AND is_active = true
               UNION SELECT owner_id, 'owner' FROM enterprises WHERE id = $1 AND owner_id IS NOT NULL) p`),
    q(`SELECT (SELECT COUNT(*) FROM vaccination_records vr
                 LEFT JOIN animals a ON a.id = vr.animal_id LEFT JOIN animal_groups g ON g.id = vr.group_id
                WHERE (a.enterprise_id = $1 OR g.enterprise_id = $1) AND vr.entered_by_mistake_at IS NULL) AS records,
              (SELECT COUNT(DISTINCT a.id) FROM animals a JOIN vaccination_records vr ON vr.animal_id = a.id
                WHERE ${ON_FARM} AND ${IN_DATE_VACCINATION}) AS animals,
              (SELECT COALESCE(SUM(g.current_count), 0) FROM animal_groups g
                WHERE g.enterprise_id = $1 AND g.is_active = true AND g.management_mode = 'batch'
                  AND EXISTS (SELECT 1 FROM vaccination_records vr WHERE vr.group_id = g.id AND ${IN_DATE_VACCINATION})) AS batch_head`),
    q(`SELECT COUNT(DISTINCT COALESCE(animal_id, group_id, id)) AS cases FROM health_observations
        WHERE enterprise_id = $1 AND is_resolved = false AND severity IN ('medium', 'high', 'critical')`),
    q(`SELECT COALESCE(SUM(quantity), 0) AS total, COUNT(DISTINCT record_date) AS days FROM farm_daily_records
        WHERE enterprise_id = $1 AND record_type = 'milk' AND quantity IS NOT NULL
          AND record_date > app_today() - 30 AND record_date <= app_today()`),
    q(`SELECT COALESCE(SUM(quantity), 0) AS total, COUNT(DISTINCT record_date) AS days FROM farm_daily_records
        WHERE enterprise_id = $1 AND record_type = 'feed' AND quantity IS NOT NULL AND (unit IS NULL OR lower(unit) = 'kg')
          AND record_date > app_today() - 30 AND record_date <= app_today()`),
    q(`SELECT COUNT(*) AS items, SUM(current_stock) AS kg FROM feed_inventory
        WHERE enterprise_id = $1 AND is_active = true AND lower(unit) = 'kg'`),
    q(`SELECT COUNT(*) AS animals, AVG(per_day) AS gain FROM (
         SELECT (MAX(w.weight) FILTER (WHERE w.rn_desc = 1) - MAX(w.weight) FILTER (WHERE w.rn_asc = 1))
                / NULLIF(EXTRACT(EPOCH FROM (MAX(w.recorded_at) - MIN(w.recorded_at))) / 86400, 0) AS per_day,
                EXTRACT(EPOCH FROM (MAX(w.recorded_at) - MIN(w.recorded_at))) / 86400 AS span
           FROM (SELECT wh.animal_id, wh.weight, wh.recorded_at,
                        ROW_NUMBER() OVER (PARTITION BY wh.animal_id ORDER BY wh.recorded_at ASC) AS rn_asc,
                        ROW_NUMBER() OVER (PARTITION BY wh.animal_id ORDER BY wh.recorded_at DESC) AS rn_desc
                   FROM weight_history wh JOIN animals a ON a.id = wh.animal_id
                  WHERE ${ON_FARM} AND (wh.unit IS NULL OR lower(wh.unit) = 'kg')
                    AND wh.recorded_at >= NOW() - INTERVAL '90 days') w
          GROUP BY w.animal_id HAVING COUNT(*) >= 2) per_animal
        WHERE span >= 7`),
    q(`SELECT COALESCE(SUM(amount) FILTER (WHERE record_type = 'income'), 0) AS income,
              COALESCE(SUM(amount) FILTER (WHERE record_type = 'expense'), 0) AS cost,
              COUNT(*) FILTER (WHERE record_type = 'income') AS income_rows,
              COUNT(*) FILTER (WHERE record_type = 'expense') AS cost_rows,
              MIN(transaction_date) AS first_day
         FROM financial_records WHERE enterprise_id = $1 AND transaction_date > app_today() - 90 AND transaction_date <= app_today()`),
    q(`SELECT (SELECT COUNT(*) FROM animals a WHERE a.enterprise_id = $1 AND a.date_of_birth > app_today() - 365) AS births,
              (SELECT COUNT(*) FROM animals a WHERE a.enterprise_id = $1 AND (a.is_active = false OR a.status IN ('sold', 'deceased', 'transferred', 'lost'))
                  AND a.updated_at >= NOW() - INTERVAL '365 days') AS left_farm,
              (SELECT COALESCE(SUM(e.quantity), 0) FROM group_population_events e JOIN animal_groups g ON g.id = e.group_id
                WHERE g.enterprise_id = $1 AND e.event_date > app_today() - 365) AS batch_net,
              (SELECT COUNT(*) FROM group_population_events e JOIN animal_groups g ON g.id = e.group_id
                WHERE g.enterprise_id = $1 AND e.event_date > app_today() - 365) AS batch_events`),
  ]);

  const bySpecies: { species: string; count: number }[] = species.rows.map((r: any) => ({ species: r.species, count: n(r.count) }));
  const individualAnimals = bySpecies.reduce((s, r) => s + r.count, 0);
  const batchHead = n(batch.rows[0]?.head);
  const headCount = individualAnimals + batchHead;

  const v = vacc.rows[0] || {};
  const vaccinatedHead = Math.min(headCount, n(v.animals) + n(v.batch_head));

  const milkDays = n(milk.rows[0]?.days);
  const feedDays = n(feed.rows[0]?.days);
  const feedKgPerDay = feedDays > 0 ? round(n(feed.rows[0]?.total) / feedDays, 1) : null;
  const feedStockKg = n(stock.rows[0]?.items) > 0 ? round(n(stock.rows[0]?.kg), 1) : null;

  const m = money.rows[0] || {};
  // Average month over the last 90 days, or over the time since the first entry when the farm started recording later.
  const firstDay = m.first_day ? new Date(m.first_day) : null;
  const daysCovered = firstDay ? Math.min(90, Math.max(30, (Date.now() - firstDay.getTime()) / 86400000)) : 0;
  const financeMonths = daysCovered > 0 ? round(daysCovered / 30, 1) : 0;
  const monthly = (total: unknown, rows: unknown) => (n(rows) > 0 && financeMonths > 0 ? Math.round(n(total) / financeMonths) : null);

  const c = change.rows[0] || {};
  const populationEvents = n(c.births) + n(c.left_farm) + n(c.batch_events);
  const netChangePerMonth = populationEvents > 0 ? round((n(c.births) - n(c.left_farm) + n(c.batch_net)) / 12, 1) : null;

  const gainRow = gain.rows[0] || {};
  const animalsWeighed = n(gainRow.animals);

  return {
    asOf: new Date().toISOString(),
    headCount,
    individualAnimals,
    batchHead,
    bySpecies,
    groups: n(batch.rows[0]?.groups),
    locations: n(places.rows[0]?.places),
    capacity: nullable(places.rows[0]?.capacity),
    team: n(team.rows[0]?.team),
    workers: n(team.rows[0]?.workers),
    vaccinationRecords: n(v.records),
    vaccinatedHead,
    vaccinationCoverage: headCount > 0 ? round(vaccinatedHead / headCount, 3) : null,
    openHealthCases: n(health.rows[0]?.cases),
    milkLitresPerDay: milkDays > 0 ? round(n(milk.rows[0]?.total) / milkDays, 1) : null,
    milkDaysRecorded: milkDays,
    feedKgPerDay,
    feedDaysRecorded: feedDays,
    feedStockKg,
    feedDaysLeft: feedKgPerDay && feedKgPerDay > 0 && feedStockKg !== null ? Math.floor(feedStockKg / feedKgPerDay) : null,
    avgDailyGainKg: animalsWeighed > 0 && gainRow.gain !== null && gainRow.gain !== undefined ? round(n(gainRow.gain), 3) : null,
    animalsWeighed,
    monthlyIncome: monthly(m.income, m.income_rows),
    monthlyCost: monthly(m.cost, m.cost_rows),
    financeMonths,
    netChangePerMonth,
    populationEvents,
  };
}
