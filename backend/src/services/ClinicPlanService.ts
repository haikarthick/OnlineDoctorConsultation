/**
 * The plan of a clinic outside a hospital network (VPR-109..112): Free, Clinic or Hospital, from the same plan table the networks use.
 *
 * Nothing is ever taken away: when a plan or trial ends, the clinic is on Free again, everybody keeps signing in and every record stays open;
 * only NEW invitations wait and the WhatsApp allowance is the Free one. The platform takes no money by itself: the clinic asks, the admin
 * writes down the payment, and the plan runs.
 */
import database from '../utils/database';
import logger from '../utils/logger';
import NotificationService from './NotificationService';
import { CodedError } from '../utils/errors';

const PLAN = `p.id, p.plan_key AS key, p.name, p.description, p.max_seats AS seats, p.price_monthly::float8 AS monthly, p.price_annually::float8 AS annually,
  p.whatsapp_monthly AS whatsapp, p.trial_days AS "trialDays", p.is_published AS published`;
export const STANDALONE = `h.is_network_branch IS NOT TRUE AND h.branch_network_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM hospital_network_hospitals j WHERE j.hospital_id = h.id AND j.is_active = true)`;
/** Everyone with a working place at the clinic, each person once. */
const SEATS = (h: string) => `(SELECT COUNT(DISTINCT x.person)::int FROM (
    SELECT o.owner_id AS person FROM vet_hospitals o WHERE o.id = ${h}
    UNION SELECT d.doctor_id FROM hospital_doctors d WHERE d.hospital_id = ${h} AND d.is_active = true AND (d.ends_at IS NULL OR d.ends_at > NOW())
    UNION SELECT s.user_id FROM staff_positions s WHERE s.hospital_id = ${h} AND s.is_active = true) x)`;
const WAITING = (h: string) => `(SELECT COUNT(*)::int FROM hospital_invites i WHERE i.hospital_id = ${h} AND i.status = 'pending' AND i.expires_at > NOW())`;
const WHATSAPP_USED = (h: string) => `(SELECT COUNT(*)::int FROM whatsapp_log w WHERE w.hospital_id = ${h} AND w.status IN ('sent', 'logged')
    AND date_trunc('month', app_date(w.created_at)::timestamp) = date_trunc('month', app_today()::timestamp))`;
const isId = (v: unknown) => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);
const CYCLES = ['monthly', 'annually'];
const PAID_BY = ['upi', 'bank', 'card', 'cash', 'other'];
const WARN_DAYS = 7;

class ClinicPlanService {
  private async plan(where: string, value: unknown): Promise<any> {
    return (await database.query(`SELECT ${PLAN} FROM network_subscription_plans p WHERE p.audience = 'clinic' AND p.is_active = true AND ${where} LIMIT 1`, [value])).rows[0];
  }

  /** What applies today. A trial or paid plan whose end has passed counts as Free. */
  private async today(hospitalId: string): Promise<any> {
    const sub = (await database.query(
      `SELECT s.*, (s.status IN ('trial', 'active') AND s.plan_id IS NOT NULL AND (s.ends_at IS NULL OR s.ends_at > NOW())) AS running FROM clinic_subscriptions s WHERE s.hospital_id = $1`, [hospitalId])).rows[0];
    const plan = (sub?.running ? await this.plan('p.id = $1', sub.plan_id) : null) || await this.plan('p.plan_key = $1', 'free');
    const running = !!sub?.running && plan?.id === sub.plan_id;
    return { sub, plan, running, seats: running && sub.seat_limit ? sub.seat_limit : plan?.seats ?? null };
  }

  /** What the clinic's owner sees: the plan, what is used, and what they can move to. */
  async view(hospitalId: string): Promise<any> {
    const { sub, plan, running, seats } = await this.today(hospitalId);
    const used = (await database.query(`SELECT ${SEATS('$1::uuid')} AS seats, ${WAITING('$1::uuid')} AS waiting, ${WHATSAPP_USED('$1::uuid')} AS whatsapp`, [hospitalId])).rows[0];
    const plans = (await database.query(`SELECT ${PLAN} FROM network_subscription_plans p WHERE p.audience = 'clinic' AND p.is_active = true AND p.is_published = true ORDER BY p.sort_order, p.name`)).rows;
    return {
      plan, seats, seatsUsed: used.seats, invitesWaiting: used.waiting, whatsappUsed: used.whatsapp,
      status: running ? sub.status : sub?.ends_at ? 'ended' : 'free', endsAt: sub?.ends_at || null, cycle: running ? sub.billing_cycle : 'none',
      trialAvailable: !sub?.trial_used_at && !(running && sub.status === 'active'),
      requested: sub?.requested_plan_id ? { planId: sub.requested_plan_id, cycle: sub.requested_cycle, at: sub.requested_at } : null,
      plans,
    };
  }

  async startTrial(hospitalId: string, planId: unknown): Promise<any> {
    const plan = isId(planId) ? await this.plan('p.id = $1', planId) : null;
    if (!plan || !(plan.trialDays > 0)) throw new CodedError(404, 'DESK_PLAN_NONE', 'That plan cannot be chosen now. Reload the page to see the plans on offer. Nothing was changed.');
    // one row, one trial: two taps at once give one trial
    const made = await database.query(
      `INSERT INTO clinic_subscriptions (hospital_id, plan_id, status, ends_at, trial_used_at) VALUES ($1, $2, 'trial', NOW() + ($3 || ' days')::interval, NOW())
       ON CONFLICT (hospital_id) DO UPDATE SET plan_id = EXCLUDED.plan_id, status = 'trial', ends_at = EXCLUDED.ends_at, trial_used_at = NOW(), seat_limit = NULL, billing_cycle = 'none', updated_at = NOW()
        WHERE clinic_subscriptions.trial_used_at IS NULL
          AND NOT (clinic_subscriptions.status = 'active' AND (clinic_subscriptions.ends_at IS NULL OR clinic_subscriptions.ends_at > NOW()))
       RETURNING to_char(ends_at, 'DD-MM-YYYY') AS until`, [hospitalId, plan.id, String(plan.trialDays)]);
    if (!made.rows.length) throw new CodedError(409, 'DESK_PLAN_TRIAL_USED', 'This clinic already had its free trial, or has a paid plan, so no new trial was started. Choose a plan and ask for it instead.');
    await this.tellOwner(hospitalId, 'TRIAL', { plan: plan.name, date: made.rows[0].until });
    return this.view(hospitalId);
  }

  /** The clinic asks for a plan. The admin gets a note, takes the payment and switches it on. */
  async ask(hospitalId: string, planId: unknown, cycle: unknown): Promise<any> {
    const plan = isId(planId) ? await this.plan('p.is_published = true AND p.id = $1', planId) : null;
    if (!plan || plan.key === 'free' || !CYCLES.includes(String(cycle))) throw new CodedError(404, 'DESK_PLAN_NONE', 'That plan cannot be chosen now. Reload the page to see the plans on offer. Nothing was changed.');
    const before = (await database.query(`SELECT requested_plan_id AS plan, requested_cycle AS cycle FROM clinic_subscriptions WHERE hospital_id = $1`, [hospitalId])).rows[0];
    await database.query(
      `INSERT INTO clinic_subscriptions (hospital_id, requested_plan_id, requested_cycle, requested_at) VALUES ($1, $2, $3, NOW())
       ON CONFLICT (hospital_id) DO UPDATE SET requested_plan_id = $2, requested_cycle = $3, requested_at = NOW(), updated_at = NOW()`, [hospitalId, plan.id, cycle]);
    if (before?.plan !== plan.id || before?.cycle !== cycle) {
      const clinic = (await database.query(`SELECT name FROM vet_hospitals WHERE id = $1`, [hospitalId])).rows[0]?.name;
      const admins = await database.query(`SELECT id FROM users WHERE role = 'admin' AND is_active = true`);
      for (const a of admins.rows) {
        await NotificationService.createNotification(a.id, 'system', 'A clinic asked for a plan', `${clinic} asked for the ${plan.name} plan (${cycle === 'annually' ? 'yearly' : 'monthly'}). Open Subscriptions > Clinics to take the payment and start it.`,
          'in_app', { type: 'clinic_plan_request', hospitalId });
      }
    }
    return this.view(hospitalId);
  }

  /**
   * Called before an invitation is written. The first invitation of a clinic on Free starts its free trial, so nobody has to go looking for a
   * plan screen; the owner is told, and nothing is ever charged by itself.
   */
  async assertSeat(hospitalId: string): Promise<void> {
    const alone = await database.query(`SELECT 1 FROM vet_hospitals h WHERE h.id = $1 AND ${STANDALONE}`, [hospitalId]);
    if (!alone.rows.length) return;
    const room = async () => {
      const { seats, plan } = await this.today(hospitalId);
      if (seats === null) return { ok: true, seats: 0, plan: '' };
      const used = (await database.query(`SELECT ${SEATS('$1::uuid')} + ${WAITING('$1::uuid')} AS used`, [hospitalId])).rows[0].used;
      return { ok: used < seats, seats, plan: plan?.name || '' };
    };
    let r = await room();
    if (r.ok) return;
    const trial = (await database.query(
      `SELECT p.id FROM network_subscription_plans p WHERE p.audience = 'clinic' AND p.is_active = true AND p.is_published = true AND p.trial_days > 0 AND (p.max_seats IS NULL OR p.max_seats > $2)
          AND NOT EXISTS (SELECT 1 FROM clinic_subscriptions s WHERE s.hospital_id = $1 AND (s.trial_used_at IS NOT NULL OR s.status = 'active')) ORDER BY p.sort_order LIMIT 1`, [hospitalId, r.seats])).rows[0];
    if (trial) { await this.startTrial(hospitalId, trial.id); r = await room(); if (r.ok) return; }
    throw new CodedError(403, 'DESK_PLAN_SEATS', `Your ${r.plan} plan has room for ${r.seats} people, counting invitations not answered yet, so no invitation was sent. Open the Plan tab to choose a bigger plan, or withdraw an invitation first.`,
      { plan: r.plan, seats: r.seats });
  }

  /** Stock is on every plan but Free (owner 2026-12-16). A clinic inside a network keeps the network pharmacy instead. */
  async hasStock(hospitalId: string): Promise<boolean> {
    const alone = await database.query(`SELECT 1 FROM vet_hospitals h WHERE h.id = $1 AND ${STANDALONE}`, [hospitalId]);
    if (!alone.rows.length) return false;
    const { plan } = await this.today(hospitalId);
    return !!plan && plan.key !== 'free';
  }

  /** May this clinic's reminder still go on WhatsApp this month? A hospital inside a network is not counted here. The owner is told once a month. */
  async whatsAppRoom(hospitalId: string): Promise<boolean> {
    const alone = await database.query(`SELECT 1 FROM vet_hospitals h WHERE h.id = $1 AND ${STANDALONE}`, [hospitalId]);
    if (!alone.rows.length) return true;
    const { plan } = await this.today(hospitalId);
    if (!plan || plan.whatsapp === null) return true;
    const used = (await database.query(`SELECT ${WHATSAPP_USED('$1::uuid')} AS used`, [hospitalId])).rows[0].used;
    if (used < plan.whatsapp) return true;
    const told = await database.query(
      `SELECT 1 FROM notifications n JOIN vet_hospitals h ON h.owner_id = n.user_id WHERE h.id = $1 AND n.metadata->>'reminder' = 'clinic_whatsapp_full' AND n.metadata->>'hospitalId' = $2
          AND n.created_at > date_trunc('month', NOW()) LIMIT 1`, [hospitalId, hospitalId]);
    if (!told.rows.length) await this.tellOwner(hospitalId, 'WHATSAPP', { count: plan.whatsapp }, { reminder: 'clinic_whatsapp_full' });
    return false;
  }

  private async tellOwner(hospitalId: string, what: 'TRIAL' | 'STARTED' | 'ENDING' | 'ENDED' | 'WHATSAPP', values: Record<string, unknown>, more: Record<string, unknown> = {}): Promise<void> {
    const h = (await database.query(`SELECT name, owner_id AS owner FROM vet_hospitals WHERE id = $1`, [hospitalId])).rows[0];
    if (!h) return;
    const params = { clinic: h.name, ...values } as any;
    const words: Record<string, [string, string, string, string]> = {
      TRIAL: ['NOTIF_PLAN_TRIAL_TITLE', 'NOTIF_PLAN_TRIAL_BODY', `${params.plan} plan: free trial started`, `${params.clinic} can use the ${params.plan} plan free until ${params.date}. Nothing is charged. After that the clinic goes back to the Free plan and keeps all its records.`],
      STARTED: ['NOTIF_PLAN_STARTED_TITLE', 'NOTIF_PLAN_STARTED_BODY', `${params.plan} plan is on`, `The ${params.plan} plan of ${params.clinic} runs until ${params.date}.`],
      ENDING: ['NOTIF_PLAN_ENDING_TITLE', 'NOTIF_PLAN_ENDING_BODY', `${params.plan} plan ends soon`, `The ${params.plan} plan of ${params.clinic} ends on ${params.date}. Open the Plan tab to keep it. All records stay either way.`],
      ENDED: ['NOTIF_PLAN_ENDED_TITLE', 'NOTIF_PLAN_ENDED_BODY', `${params.plan} plan has ended`, `${params.clinic} is on the Free plan now. All records stay and your team can still sign in, but new invitations wait until you choose a plan.`],
      WHATSAPP: ['NOTIF_PLAN_WHATSAPP_TITLE', 'NOTIF_PLAN_WHATSAPP_BODY', 'WhatsApp reminders used up for this month', `${params.clinic} has used its ${params.count} WhatsApp reminders for this month. Families still get reminders in the app and by email. A bigger plan has more.`],
    };
    await NotificationService.createNotification(h.owner, 'system', words[what][2], words[what][3], 'in_app', {
      type: 'clinic_plan', hospitalId, ...more, i18n: { title: { code: words[what][0], params }, body: { code: words[what][1], params } },
    });
  }

  /** Once a day: a week before the end, and when it has ended. Each is said once per end date. */
  async runEndings(): Promise<number> {
    const due = await database.query(
      `SELECT * FROM (
         SELECT s.hospital_id AS id, p.name AS plan, to_char(s.ends_at, 'DD-MM-YYYY') AS date, CASE WHEN s.ends_at <= NOW() THEN 'ENDED' ELSE 'ENDING' END AS what
           FROM clinic_subscriptions s JOIN network_subscription_plans p ON p.id = s.plan_id JOIN vet_hospitals h ON h.id = s.hospital_id AND h.is_active = true
          WHERE s.status IN ('trial', 'active') AND s.ends_at BETWEEN NOW() - INTERVAL '30 days' AND NOW() + INTERVAL '${WARN_DAYS} days') x
        WHERE NOT EXISTS (SELECT 1 FROM notifications n WHERE n.metadata->>'reminder' = 'clinic_plan_end' AND n.metadata->>'ref' = concat_ws(' ', x.id::text, x.date, x.what)) LIMIT 500`);
    for (const r of due.rows) {
      try { await this.tellOwner(r.id, r.what, { plan: r.plan, date: r.date }, { reminder: 'clinic_plan_end', ref: `${r.id} ${r.date} ${r.what}` }); }
      catch (err: any) { logger.warn('A plan reminder could not be sent', { hospitalId: r.id, error: err.message }); }
    }
    return due.rows.length;
  }

  // ── Admin ──
  async adminList(): Promise<any> {
    const clinics = await database.query(
      `SELECT h.id, h.name, h.city, h.hospital_type AS type, h.verification_status AS verification, h.is_verified AS verified, concat_ws(' ', o.first_name, o.last_name) AS owner,
              vp.license_number AS registration, vp.license_council AS council,
              (SELECT COUNT(*)::int FROM hospital_documents d WHERE d.hospital_id = h.id) AS documents,
              s.plan_id AS "planId", p.name AS plan, CASE WHEN s.status IN ('trial', 'active') AND s.ends_at <= NOW() THEN 'ended' ELSE COALESCE(s.status, 'free') END AS status,
              s.billing_cycle AS cycle, s.ends_at AS "endsAt", s.seat_limit AS "seatLimit", s.admin_notes AS notes, rp.name AS "requestedPlan", s.requested_plan_id AS "requestedPlanId",
              s.requested_cycle AS "requestedCycle", s.requested_at AS "requestedAt", ${SEATS('h.id')} AS "seatsUsed", ${WHATSAPP_USED('h.id')} AS "whatsappUsed",
              (SELECT COALESCE(SUM(y.amount), 0)::float8 FROM clinic_subscription_payments y WHERE y.hospital_id = h.id) AS paid
         FROM vet_hospitals h JOIN users o ON o.id = h.owner_id LEFT JOIN vet_profiles vp ON vp.user_id = h.owner_id
         LEFT JOIN clinic_subscriptions s ON s.hospital_id = h.id
         LEFT JOIN network_subscription_plans p ON p.id = s.plan_id LEFT JOIN network_subscription_plans rp ON rp.id = s.requested_plan_id
        WHERE h.is_active = true AND ${STANDALONE}
        ORDER BY s.requested_at DESC NULLS LAST, s.ends_at NULLS LAST, h.name LIMIT 5000`);
    const totals = (await database.query(
      `SELECT COALESCE(SUM(amount), 0)::float8 AS "allTime", COALESCE(SUM(amount) FILTER (WHERE date_trunc('month', app_date(recorded_at)::timestamp) = date_trunc('month', app_today()::timestamp)), 0)::float8 AS month FROM clinic_subscription_payments`)).rows[0];
    return { clinics: clinics.rows, revenue: totals };
  }

  private async mustBeClinic(hospitalId: string): Promise<void> {
    const ok = isId(hospitalId) && (await database.query(`SELECT 1 FROM vet_hospitals h WHERE h.id = $1 AND ${STANDALONE}`, [hospitalId])).rows.length;
    if (!ok) throw new CodedError(404, 'DESK_PLAN_NOT_CLINIC', 'That clinic was not found, or it belongs to a hospital network, which has its own subscription. Nothing was changed.');
  }

  /** The admin puts a clinic on a plan, moves its end date or gives extra seats. */
  async adminSet(hospitalId: string, b: any, adminId: string): Promise<void> {
    await this.mustBeClinic(hospitalId);
    const plan = b.planId ? await this.plan('p.id = $1', b.planId) : null;
    if (b.status !== 'free' && !plan) throw new CodedError(400, 'DESK_PLAN_NONE', 'That plan cannot be chosen now. Reload the page to see the plans on offer. Nothing was changed.');
    const free = b.status === 'free';
    await database.query(
      `INSERT INTO clinic_subscriptions (hospital_id, plan_id, status, billing_cycle, ends_at, seat_limit, admin_notes, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (hospital_id) DO UPDATE SET plan_id = EXCLUDED.plan_id, status = EXCLUDED.status, billing_cycle = EXCLUDED.billing_cycle, ends_at = EXCLUDED.ends_at, seat_limit = EXCLUDED.seat_limit,
         admin_notes = EXCLUDED.admin_notes, updated_by = EXCLUDED.updated_by, requested_plan_id = NULL, requested_cycle = NULL, requested_at = NULL, updated_at = NOW()`,
      [hospitalId, free ? null : plan.id, b.status, free ? 'none' : b.billingCycle || 'none', free ? null : b.endsAt || null, free ? null : b.seatLimit || null, b.adminNotes || null, adminId]);
  }

  /** A payment the platform received for a plan. It starts the plan, or carries on from the present end date when the same plan is still running. */
  async adminPayment(hospitalId: string, b: any, adminId: string): Promise<void> {
    await this.mustBeClinic(hospitalId);
    const plan = await this.plan('p.id = $1', b.planId);
    if (!plan || plan.key === 'free' || !CYCLES.includes(b.cycle) || !PAID_BY.includes(b.mode)) throw new CodedError(400, 'DESK_PLAN_NONE', 'That plan cannot be chosen now. Reload the page to see the plans on offer. Nothing was changed.');
    const until: string = await database.transaction(async (c: any) => {
      await c.query(`INSERT INTO clinic_subscriptions (hospital_id) VALUES ($1) ON CONFLICT (hospital_id) DO NOTHING`, [hospitalId]);
      const s = (await c.query(`SELECT * FROM clinic_subscriptions WHERE hospital_id = $1 FOR UPDATE`, [hospitalId])).rows[0];
      const carryOn = s.status === 'active' && s.plan_id === plan.id && s.ends_at && new Date(s.ends_at).getTime() > Date.now();
      const done = await c.query(
        `UPDATE clinic_subscriptions SET plan_id = $2, status = 'active', billing_cycle = $3, ends_at = (CASE WHEN $4::boolean THEN ends_at ELSE NOW() END) + $5::interval,
                requested_plan_id = NULL, requested_cycle = NULL, requested_at = NULL, updated_by = $6, updated_at = NOW()
          WHERE hospital_id = $1 RETURNING ends_at, to_char(ends_at, 'DD-MM-YYYY') AS until`,
        [hospitalId, plan.id, b.cycle, !!carryOn, b.cycle === 'annually' ? '1 year' : '1 month', adminId]);
      await c.query(
        `INSERT INTO clinic_subscription_payments (hospital_id, plan_id, billing_cycle, amount, mode, reference, period_ends_at, recorded_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [hospitalId, plan.id, b.cycle, b.amount, b.mode, b.reference || null, done.rows[0].ends_at, adminId]);
      return done.rows[0].until;
    });
    await this.tellOwner(hospitalId, 'STARTED', { plan: plan.name, date: until });
  }
}

export default new ClinicPlanService();
