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
import { getActiveGateway, getGatewayForMode } from './payment/gateways';
import PaymentModuleConfig from './payment/PaymentModuleConfig';
import { practiceRule } from './PracticeRules';
import { businessDate } from '../utils/businessDate';

const round2 = (n: number) => Math.round(n * 100) / 100;
/** A checkout reserves its credit this long; after that a new tap may use it again. */
const HOLD_MINUTES = 30;
const PLATFORM_SAC = '998599';
function financialYear(d: Date): string {
  // the business (India) date, not the server's clock: 1 April starts the year at midnight in India (L10)
  const [by, bm] = businessDate(d).split('-').map(Number);
  const y = by; const start = bm >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}
/**
 * VPR-114: the commission the platform kept on a clinic's paid online consults. Bookings made at the clinic count, and the owner-vet's
 * own bookings that name no hospital (one practice per vet). Only completed payments: a refunded one takes its credit back by itself.
 */
const EARNED = `(SELECT COALESCE(SUM(p.commission_amount), 0)::float8 FROM payments p JOIN bookings b ON b.id = p.booking_id JOIN vet_hospitals eh ON eh.id = $1
   WHERE COALESCE(p.payment_source, 'consultation') = 'consultation' AND p.status = 'completed' AND p.commission_amount > 0
     AND app_date(COALESCE(p.paid_at, p.updated_at)) >= $2::date
     AND (b.hospital_id = eh.id OR (b.hospital_id IS NULL AND b.veterinarian_id = eh.owner_id)))`;
const USED = `(SELECT COALESCE(SUM(y.credit_used), 0)::float8 FROM clinic_subscription_payments y WHERE y.hospital_id = $1)
  + (SELECT COALESCE(SUM(k.credit_used), 0)::float8 FROM clinic_plan_checkouts k WHERE k.hospital_id = $1 AND k.status = 'pending' AND k.created_at > NOW() - INTERVAL '${HOLD_MINUTES} minutes')`;
const OPEN_ONLINE = `(SELECT COUNT(*)::int FROM clinic_plan_checkouts k WHERE k.hospital_id = $1 AND k.status = 'pending' AND k.created_at > NOW() - INTERVAL '${HOLD_MINUTES} minutes')`;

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
    const payments = (await database.query(
      `SELECT y.id, y.recorded_at AS "paidAt", y.billing_cycle AS cycle, y.amount::float8 AS amount, y.credit_used::float8 AS "creditUsed", y.mode,
              y.period_ends_at AS "until", COALESCE(p.name, '') AS plan, i.id AS "invoiceId", i.invoice_number AS "invoiceNumber"
         FROM clinic_subscription_payments y LEFT JOIN network_subscription_plans p ON p.id = y.plan_id LEFT JOIN invoices i ON i.id = y.invoice_id
        WHERE y.hospital_id = $1 ORDER BY y.recorded_at DESC LIMIT 24`, [hospitalId])).rows;
    return {
      plan, seats, seatsUsed: used.seats, invitesWaiting: used.waiting, whatsappUsed: used.whatsapp,
      status: running ? sub.status : sub?.ends_at ? 'ended' : 'free', endsAt: sub?.ends_at || null, cycle: running ? sub.billing_cycle : 'none',
      trialAvailable: !sub?.trial_used_at && !(running && sub.status === 'active'),
      requested: sub?.requested_plan_id ? { planId: sub.requested_plan_id, cycle: sub.requested_cycle, at: sub.requested_at } : null,
      plans, payments, payOnline: await this.canPayOnline(), credit: await this.credit(hospitalId), taxPercent: await this.taxPercent(),
    };
  }

  // ── VPR-114: credit ──
  /** What the clinic has earned and may still use. Worked out when read; never below zero on screen. */
  async credit(hospitalId: string, db: any = database): Promise<{ on: boolean; percent: number; earned: number; used: number; available: number }> {
    const on = await practiceRule.bool('clinicPlan.earnDown');
    const percent = await practiceRule.num('clinicPlan.earnDownPercent');
    const since = await practiceRule.text('clinicPlan.earnDownSince');
    const r = (await db.query(`SELECT ${EARNED} AS commission, ${USED} AS used`, [hospitalId, since])).rows[0] || { commission: 0, used: 0 };
    const earned = on ? round2(Number(r.commission) * percent / 100) : 0;
    const used = round2(Number(r.used));
    return { on, percent, earned, used, available: on ? Math.max(0, round2(earned - used)) : 0 };
  }

  // ── VPR-112: paying in the app ──
  async canPayOnline(): Promise<boolean> {
    return (await practiceRule.bool('clinicPlan.payOnline')) && (await PaymentModuleConfig.isEnabled());
  }

  private async taxPercent(db: any = database): Promise<number> {
    const r = await db.query(`SELECT rate_percent::float8 AS rate FROM tax_codes WHERE sac_code = $1 AND is_active = true`, [PLATFORM_SAC]);
    return Number(r.rows[0]?.rate ?? 0);
  }

  /** Price minus credit, plus GST (plan prices are shown without GST). One reader for the screen and the charge. */
  async quote(hospitalId: string, planId: unknown, cycle: unknown, db: any = database) {
    const plan = isId(planId) ? await this.plan('p.is_published = true AND p.id = $1', planId) : null;
    const price = plan ? (cycle === 'annually' ? plan.annually : cycle === 'monthly' ? plan.monthly : null) : null;
    if (!plan || plan.key === 'free' || !CYCLES.includes(String(cycle)) || price === null || price === undefined) {
      throw new CodedError(404, 'DESK_PLAN_NONE', 'That plan cannot be chosen now. Reload the page to see the plans on offer. Nothing was changed.');
    }
    const credit = await this.credit(hospitalId, db);
    const creditUsed = round2(Math.min(credit.available, Number(price)));
    const base = round2(Number(price) - creditUsed);
    const taxPercent = await this.taxPercent(db);
    const taxAmount = round2(base * taxPercent / 100);
    return { plan, cycle: String(cycle), price: Number(price), creditUsed, taxPercent, taxAmount, amount: round2(base + taxAmount) };
  }

  /** The owner taps Pay now. Credit that covers it all starts the plan at once; otherwise the gateway takes the rest. */
  async checkout(hospitalId: string, ownerId: string, planId: unknown, cycle: unknown): Promise<any> {
    if (!(await this.canPayOnline())) {
      throw new CodedError(409, 'DESK_PLAN_ONLINE_OFF', 'Paying in the app is switched off just now. Tap "Ask for this plan" and the platform team will take the payment with you. Nothing was charged.');
    }
    // a new tap replaces a checkout that was left open; a capture that still lands for it is honoured (completeFromGateway)
    await database.query(`UPDATE clinic_plan_checkouts SET status = 'expired' WHERE hospital_id = $1 AND status = 'pending'`, [hospitalId]);
    const q = await this.quote(hospitalId, planId, cycle);
    const currency = await PaymentModuleConfig.getCurrency();
    if (q.amount <= 0) {
      const until = await database.transaction(async (c: any) => {
        const k = (await c.query(
          `INSERT INTO clinic_plan_checkouts (hospital_id, plan_id, billing_cycle, price, credit_used, tax_amount, amount, status, created_by, paid_at)
           VALUES ($1, $2, $3, $4, $5, 0, 0, 'paid', $6, NOW()) RETURNING id`, [hospitalId, q.plan.id, q.cycle, q.price, q.creditUsed, ownerId])).rows[0];
        return this.applyPaid(c, hospitalId, { planId: q.plan.id, cycle: q.cycle, amount: 0, taxAmount: 0, creditUsed: q.creditUsed, mode: 'credit', reference: `checkout ${k.id}`, actorId: ownerId });
      });
      await this.tellOwner(hospitalId, 'STARTED', { plan: q.plan.name, date: until });
      return { paid: true, view: await this.view(hospitalId) };
    }
    const gateway = await getActiveGateway();
    const made = await database.transaction(async (c: any) => {
      const pay = (await c.query(
        `INSERT INTO payments (user_id, payer_id, payee_id, amount, currency, status, gateway, tax_amount, payment_source)
         VALUES ($1, $1, NULL, $2, $3, 'pending', $4, $5, 'subscription') RETURNING id`, [ownerId, q.amount, currency, gateway.mode, q.taxAmount])).rows[0];
      const k = (await c.query(
        `INSERT INTO clinic_plan_checkouts (hospital_id, plan_id, billing_cycle, price, credit_used, tax_amount, amount, payment_id, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`, [hospitalId, q.plan.id, q.cycle, q.price, q.creditUsed, q.taxAmount, q.amount, pay.id, ownerId])).rows[0];
      return { paymentId: pay.id, checkoutId: k.id };
    });
    const order = await gateway.createOrder(q.amount, currency, made.paymentId, { kind: 'clinic_plan', hospitalId });
    await database.query(`UPDATE payments SET gateway_order_id = $2, updated_at = NOW() WHERE id = $1`, [made.paymentId, order.gatewayOrderId]);
    return { paid: false, checkoutId: made.checkoutId, mode: gateway.mode, gatewayOrderId: order.gatewayOrderId, checkoutPayload: order.checkoutPayload,
      amount: q.amount, price: q.price, creditUsed: q.creditUsed, taxAmount: q.taxAmount, currency };
  }

  /** The browser comes back from the gateway. A signature alone is never enough outside demo: the capture is read again. */
  async confirm(hospitalId: string, checkoutId: unknown, body: any): Promise<any> {
    const k = isId(checkoutId) ? (await database.query(
      `SELECT k.*, p.gateway, p.gateway_order_id, p.amount::float8 AS paid_amount FROM clinic_plan_checkouts k JOIN payments p ON p.id = k.payment_id WHERE k.id = $1 AND k.hospital_id = $2`,
      [checkoutId, hospitalId])).rows[0] : null;
    if (!k) throw new CodedError(404, 'DESK_PLAN_CHECKOUT_GONE', 'That payment was not found for this clinic. Open the Plan tab again: if money left your account, it shows there within an hour. Nothing was charged twice.');
    if (k.status === 'paid') return { paid: true, view: await this.view(hospitalId) };
    const mode = k.gateway || 'demo';
    const gateway = await getGatewayForMode(mode);
    const gwOrderId = body?.gatewayOrderId || k.gateway_order_id;
    const gwPaymentId = body?.gatewayPaymentId || `demo_pay_${String(k.gateway_order_id || '').replace('demo_order_', '')}`;
    const signature = body?.gatewaySignature || 'demo';
    if (gwOrderId !== k.gateway_order_id || !gateway.verifyCheckoutSignature(gwOrderId, gwPaymentId, signature)) {
      throw new CodedError(400, 'PY_VERIFY_FAILED', 'The payment could not be confirmed, so the plan was not started. If money left your account, it is checked again within an hour and the plan starts by itself.');
    }
    if (mode !== 'demo') {
      const got = await gateway.fetchPayment(gwPaymentId);
      if (got.status !== 'captured' && got.status !== 'authorized') throw new CodedError(400, 'PY_NOT_RECEIVED', 'The payment has not reached us yet, so the plan was not started. If money left your account, the plan starts by itself within an hour.');
      if (Math.abs(got.amount - Number(k.paid_amount)) > 0.01) {
        logger.error('Clinic plan payment amount mismatch', { checkoutId: k.id, expected: k.paid_amount, got: got.amount });
        throw new CodedError(400, 'PY_AMOUNT_MISMATCH', 'The amount paid does not match the plan, so the plan was not started. Our team checks it and writes to you.');
      }
    }
    await this.finalize(k.id, gwPaymentId, k.created_by);
    return { paid: true, view: await this.view(hospitalId) };
  }

  /** Webhook and the reconciliation sweep: authenticity is already established there. */
  async completeFromGateway(paymentId: string, gatewayPaymentId: string): Promise<void> {
    const k = (await database.query(`SELECT id FROM clinic_plan_checkouts WHERE payment_id = $1`, [paymentId])).rows[0];
    if (!k) { logger.warn('A plan payment came back with no checkout', { paymentId }); return; }
    await this.finalize(k.id, gatewayPaymentId, null);
  }

  /** Exactly once per checkout, whoever gets here first (callback, webhook, sweep). An expired checkout that was paid is honoured. */
  private async finalize(checkoutId: string, gatewayPaymentId: string, actorId: string | null): Promise<void> {
    const done = await database.transaction(async (c: any) => {
      const k = (await c.query(`SELECT * FROM clinic_plan_checkouts WHERE id = $1 FOR UPDATE`, [checkoutId])).rows[0];
      if (!k || k.status === 'paid') return null;
      await c.query(`UPDATE payments SET status = 'completed', gateway_payment_id = $2, transaction_id = $2, paid_at = NOW(), updated_at = NOW() WHERE id = $1`, [k.payment_id, gatewayPaymentId]);
      await c.query(`UPDATE clinic_plan_checkouts SET status = 'paid', paid_at = NOW() WHERE id = $1`, [k.id]);
      const until = await this.applyPaid(c, k.hospital_id, { planId: k.plan_id, cycle: k.billing_cycle, amount: Number(k.amount), taxAmount: Number(k.tax_amount), creditUsed: Number(k.credit_used),
        mode: 'online', reference: gatewayPaymentId, paymentId: k.payment_id, actorId: actorId || k.created_by, exclusiveTax: true });
      const plan = (await c.query(`SELECT name FROM network_subscription_plans WHERE id = $1`, [k.plan_id])).rows[0];
      return { hospitalId: k.hospital_id, plan: plan?.name || '', until };
    });
    if (done) await this.tellOwner(done.hospitalId, 'STARTED', { plan: done.plan, date: done.until });
  }

  /**
   * ONE way a paid period starts, for the admin's record and the app's payment alike: it starts the plan, or carries on from the end date
   * when the same plan is still running, writes the payment and issues the platform invoice. Runs inside the caller's transaction.
   */
  private async applyPaid(c: any, hospitalId: string, p: { planId: string; cycle: string; amount: number; taxAmount?: number; creditUsed: number; mode: string; reference?: string | null; paymentId?: string | null; actorId: string | null; exclusiveTax?: boolean }): Promise<string> {
    await c.query(`INSERT INTO clinic_subscriptions (hospital_id) VALUES ($1) ON CONFLICT (hospital_id) DO NOTHING`, [hospitalId]);
    const s = (await c.query(`SELECT * FROM clinic_subscriptions WHERE hospital_id = $1 FOR UPDATE`, [hospitalId])).rows[0];
    const carryOn = s.status === 'active' && s.plan_id === p.planId && s.ends_at && new Date(s.ends_at).getTime() > Date.now();
    const done = await c.query(
      `UPDATE clinic_subscriptions SET plan_id = $2, status = 'active', billing_cycle = $3, ends_at = (CASE WHEN $4::boolean THEN ends_at ELSE NOW() END) + $5::interval,
              requested_plan_id = NULL, requested_cycle = NULL, requested_at = NULL, updated_by = $6, updated_at = NOW()
        WHERE hospital_id = $1 RETURNING ends_at, to_char(ends_at, 'DD-MM-YYYY') AS until`,
      [hospitalId, p.planId, p.cycle, !!carryOn, p.cycle === 'annually' ? '1 year' : '1 month', p.actorId]);
    // admin-recorded amounts are what was received, GST included; an app payment knows its GST already
    const rate = await this.taxPercent(c);
    const taxAmount = p.exclusiveTax ? round2(p.taxAmount || 0) : round2(p.amount * rate / (100 + rate));
    const invoiceId = await this.issueInvoice(c, hospitalId, { ...p, taxAmount, rate });
    await c.query(
      `INSERT INTO clinic_subscription_payments (hospital_id, plan_id, billing_cycle, amount, mode, reference, period_ends_at, recorded_by, payment_id, invoice_id, credit_used, tax_amount)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [hospitalId, p.planId, p.cycle, p.amount, p.mode, p.reference || null, done.rows[0].ends_at, p.actorId, p.paymentId || null, invoiceId, p.creditUsed, taxAmount]);
    return done.rows[0].until;
  }

  /** A platform invoice in its own series (never COUNT+1: the highest number under an advisory lock). */
  private async issueInvoice(c: any, hospitalId: string, p: { planId: string; cycle: string; amount: number; taxAmount: number; rate: number; creditUsed: number; paymentId?: string | null }): Promise<string> {
    const prefix = await practiceRule.text('clinicPlan.invoicePrefix');
    const fy = financialYear(new Date());
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('clinic_plan_invoice_seq'))`);
    const last = (await c.query(
      `SELECT COALESCE(MAX(substring(invoice_number from '([0-9]+)$')::bigint), 0) AS last FROM invoices WHERE invoice_number LIKE $1 AND invoice_number ~ '/[0-9]+$'`,
      [`${prefix}/${fy}/%`])).rows[0].last;
    const number = `${prefix}/${fy}/${String(Number(last) + 1).padStart(5, '0')}`;
    const who = (await c.query(
      `SELECT h.name, h.city, h.address, h.gstin, concat_ws(' ', u.first_name, u.last_name) AS owner, u.email FROM vet_hospitals h JOIN users u ON u.id = h.owner_id WHERE h.id = $1`, [hospitalId])).rows[0] || {};
    const plan = (await c.query(`SELECT name FROM network_subscription_plans WHERE id = $1`, [p.planId])).rows[0];
    const platformName = await PaymentModuleConfig.getString('tax.platformLegalName', 'waytovet Platform');
    const platformGstin = await PaymentModuleConfig.getString('tax.platformGstin', '');
    const sacLabel = (await c.query(`SELECT label FROM tax_codes WHERE sac_code = $1`, [PLATFORM_SAC])).rows[0]?.label || PLATFORM_SAC;
    // `kind` lets each screen word the line in the reader's language; `description` is the English kept on the legal record
    const lines: any[] = [{ kind: 'plan', plan: plan?.name || '', cycle: p.cycle, description: `${plan?.name || 'Clinic'} plan, ${p.cycle === 'annually' ? 'one year' : 'one month'}`, sacCode: PLATFORM_SAC, sacLabel, quantity: 1, amount: round2(p.amount - p.taxAmount + p.creditUsed) }];
    if (p.creditUsed > 0) lines.push({ kind: 'credit', description: 'Credit earned from online consults', sacCode: PLATFORM_SAC, sacLabel, quantity: 1, amount: -p.creditUsed });
    const r = await c.query(
      `INSERT INTO invoices (invoice_number, invoice_type, payment_id, issuer_details, recipient_details, line_items, subtotal, tax_amount, total, sac_code, tax_rate, currency)
       VALUES ($1, 'subscription', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [number, p.paymentId || null, JSON.stringify({ name: platformName, gstin: platformGstin || null }),
        JSON.stringify({ name: who.name || '', owner: who.owner || '', email: who.email || null, city: who.city || null, address: who.address || null, gstin: who.gstin || null }),
        JSON.stringify(lines), round2(p.amount - p.taxAmount), p.taxAmount, p.amount, PLATFORM_SAC, p.rate, await PaymentModuleConfig.getCurrency()]);
    return r.rows[0].id;
  }

  /** The owner opens one of the clinic's plan invoices to print it. */
  async invoice(hospitalId: string, invoiceId: unknown): Promise<any> {
    const r = isId(invoiceId) ? (await database.query(
      `SELECT i.id, i.invoice_number AS "invoiceNumber", i.issuer_details AS issuer, i.recipient_details AS recipient, i.line_items AS lines, i.subtotal::float8 AS subtotal,
              i.tax_amount::float8 AS "taxAmount", i.total::float8 AS total, i.tax_rate::float8 AS "taxRate", i.sac_code AS "sacCode", i.currency, i.issued_at AS "issuedAt"
         FROM invoices i JOIN clinic_subscription_payments y ON y.invoice_id = i.id WHERE i.id = $1 AND y.hospital_id = $2`, [invoiceId, hospitalId])).rows[0] : null;
    if (!r) throw new CodedError(404, 'DESK_PLAN_INVOICE_GONE', 'That invoice was not found for this clinic. Open the Plan tab again and choose it from the list of plan payments.');
    return r;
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
    // credit of every clinic in one read (the same rule as credit())
    const on = await practiceRule.bool('clinicPlan.earnDown');
    const percent = await practiceRule.num('clinicPlan.earnDownPercent');
    const credits = new Map<string, number>();
    if (on) {
      const r = await database.query(
        `SELECT h.id, COALESCE(e.commission, 0)::float8 AS commission, COALESCE(u.used, 0)::float8 + COALESCE(k.held, 0)::float8 AS used
           FROM vet_hospitals h
           LEFT JOIN (SELECT eh.id, SUM(p.commission_amount) AS commission FROM payments p JOIN bookings b ON b.id = p.booking_id
                        JOIN vet_hospitals eh ON (b.hospital_id = eh.id OR (b.hospital_id IS NULL AND b.veterinarian_id = eh.owner_id))
                       WHERE COALESCE(p.payment_source, 'consultation') = 'consultation' AND p.status = 'completed' AND p.commission_amount > 0
                         AND app_date(COALESCE(p.paid_at, p.updated_at)) >= $1::date GROUP BY eh.id) e ON e.id = h.id
           LEFT JOIN (SELECT hospital_id, SUM(credit_used) AS used FROM clinic_subscription_payments GROUP BY hospital_id) u ON u.hospital_id = h.id
           LEFT JOIN (SELECT hospital_id, SUM(credit_used) AS held FROM clinic_plan_checkouts WHERE status = 'pending' AND created_at > NOW() - INTERVAL '${HOLD_MINUTES} minutes' GROUP BY hospital_id) k ON k.hospital_id = h.id
          WHERE h.id = ANY($2::uuid[])`, [await practiceRule.text('clinicPlan.earnDownSince'), clinics.rows.map((c: any) => c.id)]);
      for (const x of r.rows) credits.set(x.id, Math.max(0, round2(Number(x.commission) * percent / 100 - Number(x.used))));
    }
    for (const row of clinics.rows) row.credit = credits.get(row.id) || 0;
    return { clinics: clinics.rows, revenue: totals, creditOn: on };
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
      // the clinic's credit counts towards the price when the admin says so (VPR-114), never more than the price
      await c.query(`SELECT 1 FROM vet_hospitals WHERE id = $1 FOR UPDATE`, [hospitalId]);
      const price = Number((b.cycle === 'annually' ? plan.annually : plan.monthly) ?? 0);
      const creditUsed = b.useCredit ? round2(Math.min((await this.credit(hospitalId, c)).available, price)) : 0;
      return this.applyPaid(c, hospitalId, { planId: plan.id, cycle: b.cycle, amount: Number(b.amount), creditUsed, mode: b.mode, reference: b.reference || null, actorId: adminId });
    });
    await this.tellOwner(hospitalId, 'STARTED', { plan: plan.name, date: until });
  }
}

export default new ClinicPlanService();
