import database from '../utils/database';

/**
 * FRM-024: the measuring tool for registration (migration 155). The Register page reports, without any personal data,
 * that a visit started filling the form, which fields were refused when "Create account" was pressed, and that the
 * account was made. The admin dashboard shows starts against finishes and the field that fails most, so the team fixes
 * those first (docs/modules/forms.md).
 */
export const FUNNEL_FIELDS = [
  'firstName', 'lastName', 'email', 'phone', 'licenseNumber', 'yearsOfExperience', 'consultationFee',
  'password', 'confirmPassword', 'terms', 'other',
] as const;
export const FUNNEL_ROLES = ['pet_owner', 'farmer', 'veterinarian', 'corporate_admin', 'groomer'] as const;
const KEEP_DAYS = 180;

export interface FunnelEventInput {
  visitKey: string;
  event: 'start' | 'refused' | 'finished';
  role?: string | null;
  fields?: string[];
  source?: 'form' | 'server';
}

class RegistrationFunnelService {
  /** One event; a visit counts once per kind of event except refusals (each press of the button). Never throws to the page. */
  async record(input: FunnelEventInput): Promise<void> {
    const role = input.role && (FUNNEL_ROLES as readonly string[]).includes(input.role) ? input.role : null;
    const fields = [...new Set((input.fields || []).filter(f => (FUNNEL_FIELDS as readonly string[]).includes(f)))];
    if (input.event !== 'refused') {
      const seen = await database.query(
        `SELECT 1 FROM registration_events WHERE visit_key = $1 AND event = $2 AND created_at > NOW() - INTERVAL '1 day' LIMIT 1`,
        [input.visitKey, input.event]);
      if (seen.rows?.[0]) return;
    }
    await database.query(
      `INSERT INTO registration_events (visit_key, event, role, fields, source) VALUES ($1, $2, $3, $4::text[], $5)`,
      [input.visitKey, input.event, role, fields, input.source === 'server' ? 'server' : 'form']);
  }

  /** The admin's numbers for the last `days` days (1-180). */
  async summary(days: number): Promise<{
    days: number; started: number; finished: number; finishRate: number | null; accountsCreated: number;
    byRole: Array<{ role: string; started: number; finished: number }>;
    topFields: Array<{ field: string; visits: number; serverVisits: number }>;
  }> {
    const d = Math.min(KEEP_DAYS, Math.max(1, Math.round(Number(days) || 30)));
    await database.query(`DELETE FROM registration_events WHERE created_at < NOW() - make_interval(days => $1)`, [KEEP_DAYS]);
    const since = `created_at > NOW() - make_interval(days => $1)`;
    const [totals, roles, fields, accounts] = await Promise.all([
      database.query(
        `SELECT COUNT(DISTINCT visit_key) FILTER (WHERE event = 'start') AS started,
                COUNT(DISTINCT visit_key) FILTER (WHERE event = 'finished') AS finished
           FROM registration_events WHERE ${since}`, [d]),
      database.query(
        `SELECT COALESCE(role, 'unknown') AS role,
                COUNT(DISTINCT visit_key) FILTER (WHERE event = 'start') AS started,
                COUNT(DISTINCT visit_key) FILTER (WHERE event = 'finished') AS finished
           FROM registration_events WHERE ${since} GROUP BY 1 ORDER BY 2 DESC`, [d]),
      database.query(
        `SELECT f AS field, COUNT(DISTINCT visit_key) AS visits,
                COUNT(DISTINCT visit_key) FILTER (WHERE source = 'server') AS server_visits
           FROM registration_events, unnest(fields) AS f
          WHERE event = 'refused' AND ${since} GROUP BY f ORDER BY 2 DESC, 1 LIMIT 11`, [d]),
      database.query(`SELECT COUNT(*) AS n FROM users WHERE created_at > NOW() - make_interval(days => $1)`, [d]),
    ]);
    const started = Number(totals.rows[0]?.started || 0);
    const finished = Number(totals.rows[0]?.finished || 0);
    return {
      days: d, started, finished,
      finishRate: started > 0 ? Math.round((finished / started) * 1000) / 10 : null,
      accountsCreated: Number(accounts.rows[0]?.n || 0),
      byRole: roles.rows.map((r: any) => ({ role: r.role, started: Number(r.started), finished: Number(r.finished) })),
      topFields: fields.rows.map((r: any) => ({ field: r.field, visits: Number(r.visits), serverVisits: Number(r.server_visits) })),
    };
  }
}

export default new RegistrationFunnelService();
