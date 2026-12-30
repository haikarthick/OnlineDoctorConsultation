/**
 * Digital Twin & "what if" planner.
 *
 * A twin is a live copy of one farm built from the farm's own records (digitalTwin/snapshot.ts). It is refreshed when it is
 * created and every time a plan is run, so a plan always starts from today's farm. Plans (digitalTwin/engines.ts) use the
 * farm's recorded numbers unless the person types their own, and say which inputs came from where.
 *
 * Access is decided before this service runs: the farm routes name requireFarm() / requireFarmRecord() and the list
 * handlers call FarmAccessService. Every query here is still scoped to the farm id that was checked, so a twin or plan
 * of another farm can never be read or written through it.
 */
import pool from '../utils/database';
import { v4 as uuidv4 } from 'uuid';
import { CodedError } from '../utils/errors';
import { buildFarmSnapshot, FarmSnapshot } from './digitalTwin/snapshot';
import { runEngine, SCENARIO_TYPES, SCENARIO_ASSUMPTIONS } from './digitalTwin/engines';

export { SCENARIO_TYPES, SCENARIO_ASSUMPTIONS };
export const TWIN_TYPES = ['farm', 'herd', 'facility', 'supply_chain'] as const;

export const TWIN_NOT_FOUND_MESSAGE =
  'We could not find that digital twin on this farm, so nothing was run. Reload the page and choose a twin from the list.';

const json = (v: unknown): any => {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch { return null; }
};

const page = (filters: any) => {
  const limit = Math.min(200, Math.max(1, parseInt(String(filters?.limit ?? 50), 10) || 50));
  const offset = Math.max(0, parseInt(String(filters?.offset ?? 0), 10) || 0);
  return { limit, offset };
};

export function mapTwin(r: any) {
  if (!r) return null;
  return {
    id: r.id,
    enterpriseId: r.enterprise_id,
    name: r.name,
    twinType: r.twin_type,
    description: r.description ?? null,
    currentState: json(r.current_state) || {},
    syncStatus: r.sync_status ?? null,
    lastSyncedAt: r.last_synced_at ?? null,
    creatorName: r.creator_name ?? null,
    simulationCount: r.simulation_count !== undefined ? Number(r.simulation_count) : undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function mapSimulation(r: any) {
  if (!r) return null;
  const result = json(r.result_data) || {};
  return {
    id: r.id,
    twinId: r.twin_id,
    enterpriseId: r.enterprise_id,
    name: r.name,
    scenarioType: r.scenario_type,
    parameters: json(r.parameters) || {},
    inputState: json(r.input_state) || {},
    resultData: r.result_data === undefined ? undefined : result,
    outcomeSummary: json(r.outcome_summary) || result.summary || {},
    status: r.status,
    durationMs: r.duration_ms === null || r.duration_ms === undefined ? null : Number(r.duration_ms),
    twinName: r.twin_name ?? null,
    createdAt: r.created_at,
  };
}

export type { FarmSnapshot };

class DigitalTwinService {
  // ── Twins ──
  async listTwins(enterpriseId: string, filters: any = {}) {
    const { limit, offset } = page(filters);
    const [rows, count] = await Promise.all([
      pool.query(
        `SELECT t.*, NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), '') AS creator_name,
                (SELECT COUNT(*) FROM simulation_runs sr WHERE sr.twin_id = t.id) AS simulation_count
           FROM digital_twins t LEFT JOIN users u ON t.created_by = u.id
          WHERE t.enterprise_id = $1 ORDER BY t.updated_at DESC LIMIT $2 OFFSET $3`,
        [enterpriseId, limit, offset]
      ),
      pool.query('SELECT COUNT(*) AS total FROM digital_twins WHERE enterprise_id = $1', [enterpriseId]),
    ]);
    return { items: rows.rows.map(mapTwin), total: Number(count.rows[0]?.total || 0) };
  }

  async createTwin(data: { enterpriseId: string; name: string; twinType?: string; description?: string | null; createdBy?: string }) {
    const id = uuidv4();
    const snapshot = await buildFarmSnapshot(data.enterpriseId);
    await pool.query(
      `INSERT INTO digital_twins (id, enterprise_id, name, twin_type, description, model_data, current_state, sync_status, last_synced_at, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'synced', NOW(), $8)`,
      [id, data.enterpriseId, data.name, data.twinType || 'farm', data.description || null,
        JSON.stringify({ source: 'farm_records' }), JSON.stringify(snapshot), data.createdBy || null]
    );
    const result = await pool.query('SELECT * FROM digital_twins WHERE id = $1 AND enterprise_id = $2', [id, data.enterpriseId]);
    return mapTwin(result.rows[0]);
  }

  /** Name and description only: the twin's state always comes from the farm's records, never from a request. */
  async updateTwin(id: string, data: { name?: string; description?: string | null; twinType?: string }) {
    const sets: string[] = []; const vals: any[] = []; let idx = 1;
    if (data.name) { sets.push(`name = $${idx++}`); vals.push(data.name); }
    if (data.description !== undefined) { sets.push(`description = $${idx++}`); vals.push(data.description || null); }
    if (data.twinType) { sets.push(`twin_type = $${idx++}`); vals.push(data.twinType); }
    sets.push('updated_at = NOW()');
    vals.push(id);
    const result = await pool.query(`UPDATE digital_twins SET ${sets.join(', ')} WHERE id = $${idx} RETURNING *`, vals);
    if (!result.rows[0]) throw new CodedError(404, 'DT_TWIN_NOT_FOUND', TWIN_NOT_FOUND_MESSAGE);
    return mapTwin(result.rows[0]);
  }

  async deleteTwin(id: string) {
    // simulation_runs.twin_id is ON DELETE CASCADE: the twin's plans go with it, as the confirm sheet says.
    const result = await pool.query('DELETE FROM digital_twins WHERE id = $1', [id]);
    if (!result.rowCount) throw new CodedError(404, 'DT_TWIN_NOT_FOUND', TWIN_NOT_FOUND_MESSAGE);
  }

  // ── Plans (simulations) ──
  async listSimulations(enterpriseId: string, filters: any = {}) {
    const { limit, offset } = page(filters);
    const params: any[] = [enterpriseId];
    let where = 'sr.enterprise_id = $1';
    if (typeof filters.twinId === 'string' && /^[0-9a-f-]{36}$/i.test(filters.twinId)) { params.push(filters.twinId); where += ` AND sr.twin_id = $${params.length}`; }
    const [rows, count] = await Promise.all([
      pool.query(
        `SELECT sr.id, sr.twin_id, sr.enterprise_id, sr.name, sr.scenario_type, sr.parameters, sr.outcome_summary, sr.status,
                sr.duration_ms, sr.created_at, dt.name AS twin_name
           FROM simulation_runs sr JOIN digital_twins dt ON sr.twin_id = dt.id AND dt.enterprise_id = sr.enterprise_id
          WHERE ${where} ORDER BY sr.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      ),
      pool.query(`SELECT COUNT(*) AS total FROM simulation_runs sr WHERE ${where}`, params),
    ]);
    return { items: rows.rows.map(mapSimulation), total: Number(count.rows[0]?.total || 0) };
  }

  async runSimulation(data: { enterpriseId: string; twinId: string; name: string; scenarioType: string; parameters?: Record<string, unknown>; createdBy?: string }) {
    const twin = (await pool.query('SELECT id FROM digital_twins WHERE id = $1 AND enterprise_id = $2', [data.twinId, data.enterpriseId])).rows[0];
    if (!twin) throw new CodedError(404, 'DT_TWIN_NOT_FOUND', TWIN_NOT_FOUND_MESSAGE);

    const startTime = Date.now();
    // Every plan starts from today's farm: refresh the twin from the records first.
    const snapshot = await buildFarmSnapshot(data.enterpriseId);
    const result = runEngine(data.scenarioType, data.parameters || {}, snapshot);
    const duration = Date.now() - startTime;

    const id = uuidv4();
    await pool.query(
      `UPDATE digital_twins SET current_state = $1, sync_status = 'synced', last_synced_at = NOW(), updated_at = NOW()
        WHERE id = $2 AND enterprise_id = $3`,
      [JSON.stringify(snapshot), data.twinId, data.enterpriseId]
    );
    await pool.query(
      `INSERT INTO simulation_runs (id, twin_id, enterprise_id, name, scenario_type, parameters, input_state, result_data, outcome_summary,
                                    status, started_at, completed_at, duration_ms, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'completed', $10, NOW(), $11, $12)`,
      [id, data.twinId, data.enterpriseId, data.name, data.scenarioType,
        JSON.stringify(data.parameters || {}), JSON.stringify(snapshot), JSON.stringify(result),
        JSON.stringify(result.summary), new Date(startTime), duration, data.createdBy || null]
    );
    return this.getSimulation(id);
  }

  async getSimulation(id: string) {
    const result = await pool.query(
      `SELECT sr.*, dt.name AS twin_name FROM simulation_runs sr JOIN digital_twins dt ON sr.twin_id = dt.id WHERE sr.id = $1`, [id]
    );
    return mapSimulation(result.rows[0]) || null;
  }

  async deleteSimulation(id: string) {
    const result = await pool.query('DELETE FROM simulation_runs WHERE id = $1', [id]);
    if (!result.rowCount) {
      throw new CodedError(404, 'DT_PLAN_NOT_FOUND', 'That plan is no longer on this farm, so nothing was removed. Reload the page to see the current list.');
    }
  }

  // ── Overview ──
  async getDashboard(enterpriseId: string) {
    const [twins, byType, recent, farmNow] = await Promise.all([
      pool.query('SELECT COUNT(*) AS total FROM digital_twins WHERE enterprise_id = $1', [enterpriseId]),
      pool.query('SELECT scenario_type, COUNT(*) AS total FROM simulation_runs WHERE enterprise_id = $1 GROUP BY scenario_type', [enterpriseId]),
      pool.query(
        `SELECT sr.id, sr.twin_id, sr.enterprise_id, sr.name, sr.scenario_type, sr.status, sr.duration_ms, sr.created_at, sr.outcome_summary,
                dt.name AS twin_name
           FROM simulation_runs sr JOIN digital_twins dt ON sr.twin_id = dt.id AND dt.enterprise_id = sr.enterprise_id
          WHERE sr.enterprise_id = $1 ORDER BY sr.created_at DESC LIMIT 5`, [enterpriseId]
      ),
      buildFarmSnapshot(enterpriseId),
    ]);
    const byScenarioType = byType.rows.map((r: any) => ({ scenarioType: r.scenario_type, total: Number(r.total) }));
    return {
      summary: {
        totalTwins: Number(twins.rows[0]?.total || 0),
        totalSimulations: byScenarioType.reduce((s: number, r: { total: number }) => s + r.total, 0),
      },
      byScenarioType,
      recentSimulations: recent.rows.map(mapSimulation),
      farmNow,
      assumptions: SCENARIO_ASSUMPTIONS,
    };
  }
}

export default new DigitalTwinService();
