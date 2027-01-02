import { v4 as uuidv4 } from 'uuid';
import database from '../../utils/database';
import logger from '../../utils/logger';
import { ValidationError, NotFoundError, ForbiddenError, DatabaseError } from '../../utils/errors';
import PaymentModuleConfig from './PaymentModuleConfig';
import { getActiveGateway, demoGateway } from './gateways';
import NotificationService from '../NotificationService';
import { businessInstant } from '../../utils/businessDate';

/**
 * Payment lifecycle orchestrator (docs/PAYMENT_MODULE_PLAN.md §4).
 *
 * Invariants enforced here (never in controllers or the frontend):
 *  - Amounts are ALWAYS derived server-side from the doctor's fee (D12 corollary).
 *  - Payment completion only via verified capture (demo capture in P1; webhook in P2).
 *  - Every state change writes a payment_events row.
 *  - Wallet mutations run inside DB transactions with row locks.
 */

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export interface CheckoutBreakdown {
  paymentId: string;
  bookingId: string;
  amount: number;
  walletApplied: number;
  payableNow: number;
  currency: string;
  gatewayMode: string;
  gatewayOrderId: string | null;
  checkoutPayload: Record<string, unknown> | null;
  /** true when the wallet fully covered the amount and payment completed immediately */
  paid: boolean;
}

export interface RefundOutcome {
  refunded: boolean;
  refundAmount: number;
  processingCharge: number;
  bonusAmount: number;
  destination: 'wallet' | 'gateway';
  reason: string;
}

class PaymentOrchestrator {
  /**
   * Server-side price derivation (§4.2 rule 1).
   * Priority=emergency uses the doctor's emergency fee when set (D11);
   * hospital-context bookings use hospital_doctors.consultation_fee when present.
   */
  async deriveBookingAmount(booking: {
    veterinarianId: string; hospitalId?: string | null; priority?: string | null;
  }): Promise<number> {
    // Hospital-specific fee takes precedence when booked through a hospital
    if (booking.hospitalId) {
      const hosp = await database.query(
        `SELECT consultation_fee FROM hospital_doctors
         WHERE hospital_id = $1 AND doctor_id = $2 AND is_active = true
         LIMIT 1`,
        [booking.hospitalId, booking.veterinarianId]
      );
      const fee = hosp.rows[0]?.consultation_fee;
      if (fee !== null && fee !== undefined && parseFloat(String(fee)) > 0) {
        return parseFloat(String(fee));
      }
    }

    const vp = await database.query(
      `SELECT consultation_fee, emergency_consultation_fee FROM vet_profiles WHERE user_id = $1`,
      [booking.veterinarianId]
    );
    if (vp.rows.length === 0) {
      throw new ValidationError('This doctor has no fee configured. Please contact support.', undefined, 'PY_DOCTOR_NO_FEE');
    }
    const row = vp.rows[0];
    if (booking.priority === 'emergency' && row.emergency_consultation_fee) {
      return parseFloat(String(row.emergency_consultation_fee));
    }
    const standard = parseFloat(String(row.consultation_fee || 0));
    if (standard <= 0) {
      throw new ValidationError('This doctor has not set a consultation fee yet. Please choose another doctor.', undefined, 'PY_DOCTOR_NO_FEE');
    }
    return standard;
  }

  /** Effective commission for a doctor: per-doctor override ?? global default (D4). */
  async getEffectiveCommission(doctorId: string): Promise<{ percent: number; flat: number }> {
    const [defaultPercent, defaultFlat] = await Promise.all([
      PaymentModuleConfig.getCommissionDefaultPercent(),
      PaymentModuleConfig.getCommissionFlatFee(),
    ]);
    const result = await database.query(
      `SELECT commission_percent_override, commission_flat_override FROM vet_profiles WHERE user_id = $1`,
      [doctorId]
    );
    const row = result.rows[0] || {};
    const percent = row.commission_percent_override !== null && row.commission_percent_override !== undefined
      ? parseFloat(String(row.commission_percent_override)) : defaultPercent;
    const flat = row.commission_flat_override !== null && row.commission_flat_override !== undefined
      ? parseFloat(String(row.commission_flat_override)) : defaultFlat;
    return { percent, flat };
  }

  /** Snapshot commission math (§5): commission = gross×pct + flat (flat capped at gross). */
  computeCommission(gross: number, percent: number, flat: number): { commission: number; doctorNet: number } {
    const commission = Math.min(round2(gross * percent / 100 + flat), gross);
    return { commission, doctorNet: round2(gross - commission) };
  }

  /**
   * Called by BookingService at booking creation (flag on): creates the payment
   * hold row that owns the slot-hold window.
   */
  async createPaymentHold(booking: {
    id: string; petOwnerId: string; veterinarianId: string;
    hospitalId?: string | null; priority?: string | null; consultationId?: string | null;
  }): Promise<{ paymentId: string; amount: number; expiresAt: Date }> {
    const amount = await this.deriveBookingAmount(booking);
    const holdMinutes = booking.priority === 'emergency'
      ? await PaymentModuleConfig.getEmergencyHoldMinutes()
      : await PaymentModuleConfig.getHoldMinutes();
    const currency = await PaymentModuleConfig.getCurrency();
    const expiresAt = new Date(Date.now() + holdMinutes * 60 * 1000);
    const id = uuidv4();

    await database.query(
      `INSERT INTO payments (id, booking_id, consultation_id, user_id, payer_id, payee_id,
        amount, currency, status, gateway, expires_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $4, $5, $6, $7, 'created', 'demo', $8, NOW(), NOW())`,
      [id, booking.id, booking.consultationId || null, booking.petOwnerId,
       booking.veterinarianId, amount, currency, expiresAt]
    );
    await this.logEvent(id, 'hold_created', null, 'created', booking.petOwnerId, { amount, expiresAt });
    return { paymentId: id, amount, expiresAt };
  }

  /**
   * Step 1 of checkout: compute breakdown, apply wallet, create gateway order.
   * If the wallet covers everything, completes the payment immediately.
   */
  async initiateCheckout(userId: string, bookingId: string, useWallet: boolean): Promise<CheckoutBreakdown> {
    if (!(await PaymentModuleConfig.isEnabled())) {
      throw new ValidationError('Payments are not enabled on this platform.', undefined, 'PY_DISABLED');
    }
    const bookingRes = await database.query(
      `SELECT id, pet_owner_id, veterinarian_id, hospital_id, priority, status FROM bookings WHERE id = $1`,
      [bookingId]
    );
    if (bookingRes.rows.length === 0) throw new NotFoundError('Booking', bookingId, 'BK_NOT_FOUND');
    const booking = bookingRes.rows[0];
    if (booking.pet_owner_id !== userId) {
      throw new ForbiddenError('You can only pay for your own bookings', 'PAY_BOOKING_NOT_YOURS');
    }
    if (booking.status !== 'payment_pending') {
      throw new ValidationError(`This booking is not awaiting payment (status: ${booking.status}).`, undefined, 'PY_NOT_AWAITING');
    }

    const payRes = await database.query(
      `SELECT id, amount, currency, status, expires_at FROM payments
       WHERE booking_id = $1 AND status IN ('created', 'pending')
       ORDER BY created_at DESC LIMIT 1`,
      [bookingId]
    );
    if (payRes.rows.length === 0) {
      throw new NotFoundError('Payment hold for booking', bookingId, 'PY_WINDOW_EXPIRED');
    }
    const payment = payRes.rows[0];
    if (payment.expires_at && new Date(payment.expires_at) < new Date()) {
      // Let the expiry job clean up; tell the patient clearly
      throw new ValidationError('The payment window for this booking has expired. Please book again.', undefined, 'PY_WINDOW_EXPIRED');
    }

    const amount = parseFloat(String(payment.amount));
    let walletApplied = 0;
    if (useWallet) {
      const w = await database.query(
        `SELECT balance, bonus_credits FROM wallets WHERE user_id = $1`, [userId]
      );
      if (w.rows.length > 0) {
        const total = parseFloat(String(w.rows[0].balance)) + parseFloat(String(w.rows[0].bonus_credits));
        walletApplied = round2(Math.min(Math.max(total, 0), amount));
      }
    }
    const payableNow = round2(amount - walletApplied);
    const gateway = await getActiveGateway();
    const mode = gateway.mode;

    if (payableNow <= 0) {
      // Wallet fully covers - complete immediately (still goes through the
      // same transactional completion path; walletApplied re-validated inside)
      await database.query(
        `UPDATE payments SET wallet_amount_used = $1, updated_at = NOW() WHERE id = $2`,
        [walletApplied, payment.id]
      );
      await this.completeCapturedPayment(payment.id, {
        gatewayPaymentId: `wallet_${payment.id.substring(0, 8)}`,
        gatewayFee: 0,
        method: 'wallet',
        actorUserId: userId,
      });
      return {
        paymentId: payment.id, bookingId, amount, walletApplied, payableNow: 0,
        currency: payment.currency, gatewayMode: mode, gatewayOrderId: null, checkoutPayload: null, paid: true,
      };
    }

    const order = await gateway.createOrder(payableNow, payment.currency, payment.id, { bookingId });
    await database.query(
      `UPDATE payments SET gateway_order_id = $1, wallet_amount_used = $2, status = 'pending',
              gateway = $3, updated_at = NOW() WHERE id = $4`,
      [order.gatewayOrderId, walletApplied, mode === 'demo' ? 'demo' : 'razorpay', payment.id]
    );
    await this.logEvent(payment.id, 'checkout_initiated', 'created', 'pending', userId,
      { walletApplied, payableNow, gatewayOrderId: order.gatewayOrderId });

    return {
      paymentId: payment.id, bookingId, amount, walletApplied, payableNow,
      currency: payment.currency, gatewayMode: mode,
      gatewayOrderId: order.gatewayOrderId, checkoutPayload: order.checkoutPayload, paid: false,
    };
  }

  /**
   * Step 2 (demo mode): the simulated checkout succeeded - capture and complete.
   * P2 replaces the trust model with Razorpay signature verification + webhook.
   */
  async completeDemoCheckout(userId: string, paymentId: string): Promise<void> {
    const gateway = await getActiveGateway();
    if (gateway.mode !== 'demo') {
      throw new ValidationError('Demo checkout completion is only valid in demo gateway mode.', undefined, 'PY_NOT_AVAILABLE');
    }
    const payRes = await database.query(
      `SELECT id, user_id, booking_id, amount, wallet_amount_used, gateway_order_id, status
       FROM payments WHERE id = $1`,
      [paymentId]
    );
    if (payRes.rows.length === 0) throw new NotFoundError('Payment', paymentId, 'PY_NOT_FOUND');
    const p = payRes.rows[0];
    if (p.user_id !== userId) throw new ForbiddenError('Not your payment', 'PAYMENT_NOT_YOURS');
    if (p.status === 'completed') return; // idempotent
    if (p.status !== 'pending') {
      throw new ValidationError(`Payment cannot be completed from status '${p.status}'.`, undefined, 'PY_ALREADY_HANDLED');
    }
    const payable = round2(parseFloat(String(p.amount)) - parseFloat(String(p.wallet_amount_used || 0)));
    const captured = demoGateway.capturePayment(p.gateway_order_id, payable);
    await this.completeCapturedPayment(paymentId, {
      gatewayPaymentId: captured.gatewayPaymentId,
      gatewayFee: captured.fee,
      method: 'demo',
      actorUserId: userId,
    });
  }

  /**
   * P2: Razorpay client-callback verification. Trust model: checkout signature
   * verified server-side + payment fetched from the gateway to confirm capture
   * and read the actual fee. The webhook independently confirms as well.
   */
  async completeRazorpayCheckout(userId: string, paymentId: string, gatewayOrderId: string, gatewayPaymentId: string, signature: string): Promise<void> {
    const gateway = await getActiveGateway();
    if (gateway.mode === 'demo') {
      throw new ValidationError('Razorpay verification is not valid in demo gateway mode.', undefined, 'PY_NOT_AVAILABLE');
    }
    const payRes = await database.query(
      `SELECT id, user_id, gateway_order_id, status, amount, wallet_amount_used FROM payments WHERE id = $1`,
      [paymentId]
    );
    if (payRes.rows.length === 0) throw new NotFoundError('Payment', paymentId, 'PY_NOT_FOUND');
    const p = payRes.rows[0];
    if (p.user_id !== userId) throw new ForbiddenError('Not your payment', 'PAYMENT_NOT_YOURS');
    if (p.status === 'completed') return; // idempotent (webhook may have won the race)
    // L15: the checkout was started again after this order was made; an earlier order of this same payment still counts.
    const earlierOrder = p.gateway_order_id !== gatewayOrderId ? await this.findByEarlierOrder(gatewayOrderId) : null;
    if (p.gateway_order_id !== gatewayOrderId && earlierOrder?.id !== paymentId) {
      throw new ValidationError('Order mismatch for this payment.', undefined, 'PY_VERIFY_FAILED');
    }
    if (!gateway.verifyCheckoutSignature(gatewayOrderId, gatewayPaymentId, signature)) {
      await this.logEvent(paymentId, 'checkout_signature_invalid', p.status, null, userId, { gatewayOrderId, gatewayPaymentId });
      throw new ValidationError('Payment signature verification failed.', undefined, 'PY_VERIFY_FAILED');
    }
    const gwPayment = await gateway.fetchPayment(gatewayPaymentId);
    if (gwPayment.status !== 'captured' && gwPayment.status !== 'authorized') {
      throw new ValidationError(`Payment is not captured at the gateway (status: ${gwPayment.status}).`, undefined, 'PY_NOT_RECEIVED');
    }
    if (earlierOrder) {
      // that order was made for its own split between wallet and card: the wallet covers what the card did not
      await this.pointAtEarlierOrder(paymentId, gatewayOrderId, gwPayment.amount);
      p.wallet_amount_used = Math.max(round2(parseFloat(String(p.amount)) - gwPayment.amount), 0);
    }
    const payable = round2(parseFloat(String(p.amount)) - parseFloat(String(p.wallet_amount_used || 0)));
    if (Math.abs(gwPayment.amount - payable) > 0.01) {
      await this.logEvent(paymentId, 'amount_mismatch', p.status, null, userId, { expected: payable, got: gwPayment.amount });
      throw new ValidationError('Paid amount does not match the order amount. Please contact support.', undefined, 'PY_AMOUNT_MISMATCH');
    }
    await this.completeCapturedPayment(paymentId, {
      gatewayPaymentId,
      gatewayFee: gwPayment.fee,
      method: gwPayment.method || 'razorpay',
      actorUserId: userId,
    });
  }

  /**
   * P2: Razorpay webhook (§12 rules 2-3). Signature verified against the raw
   * body; idempotent via unique gateway_event_id on payment_events.
   */
  async handleRazorpayWebhook(rawBody: string, signature: string, eventId: string | null): Promise<{ handled: boolean; reason?: string }> {
    const gateway = await getActiveGateway();
    if (gateway.mode === 'demo') return { handled: false, reason: 'demo_mode' };
    if (!gateway.verifyWebhookSignature(rawBody, signature)) {
      logger.error('Razorpay webhook signature verification FAILED');
      return { handled: false, reason: 'invalid_signature' };
    }
    let event: any;
    try { event = JSON.parse(rawBody); } catch { return { handled: false, reason: 'invalid_json' }; }
    const eventType = event?.event;
    const entity = event?.payload?.payment?.entity;
    const gatewayOrderId = entity?.order_id;
    const gatewayPaymentId = entity?.id;

    // Idempotency: claim the event id; a duplicate insert means already processed
    if (eventId) {
      const claim = await database.query(
        `INSERT INTO payment_events (id, gateway_event_id, event_type, payload, created_at)
         VALUES (gen_random_uuid(), $1, $2, $3, NOW())
         ON CONFLICT (gateway_event_id) DO NOTHING RETURNING id`,
        [eventId, `webhook:${eventType}`, JSON.stringify({ gatewayOrderId, gatewayPaymentId })]
      );
      if (claim.rows.length === 0) return { handled: true, reason: 'duplicate' };
    }

    // Refund events carry payload.refund.entity (which references a PAYMENT id), not
    // payload.payment.entity - resolving them by order id alone would silently drop every one.
    const refundPaymentRef = event?.payload?.refund?.entity?.payment_id;
    if (!gatewayOrderId && !refundPaymentRef) return { handled: true, reason: 'no_order_ref' };
    const payRes = gatewayOrderId
      ? await database.query(
        `SELECT id, status, amount, wallet_amount_used, payment_source FROM payments WHERE gateway_order_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [gatewayOrderId])
      : await database.query(
        `SELECT id, status, amount, wallet_amount_used, payment_source FROM payments WHERE gateway_payment_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [refundPaymentRef]);
    // L15: a family who started checkout twice has an earlier gateway order; money paid on it must still land.
    if (payRes.rows.length === 0 && gatewayOrderId) {
      const earlier = await this.findByEarlierOrder(gatewayOrderId);
      if (earlier) {
        const paid = entity?.amount ? Math.round(entity.amount) / 100 : null;
        await this.pointAtEarlierOrder(earlier.id, gatewayOrderId, paid);
        payRes.rows.push(earlier);
      }
    }
    if (payRes.rows.length === 0) {
      logger.warn('Razorpay webhook for unknown order', { gatewayOrderId, refundPaymentRef, eventType });
      return { handled: true, reason: 'unknown_order' };
    }
    const p = payRes.rows[0];

    if (eventType === 'payment.captured' || eventType === 'order.paid') {
      if (p.status !== 'completed') {
        const fee = entity?.fee ? Math.round(entity.fee) / 100 : 0;
        // Completion is per revenue stream. completeCapturedPayment is the CONSULTATION path -
        // it snapshots a vet commission, flips a booking and issues a VC invoice, none of which
        // apply to a grooming order. Routing by payment_source keeps the streams from
        // contaminating each other now that grooming rows are visible to this lookup at all.
        if (p.payment_source === 'grooming') {
          const GroomingPaymentService = (await import('../grooming/GroomingPaymentService')).default;
          await GroomingPaymentService.completeFromGateway(p.id, gatewayPaymentId || 'unknown');
        } else if (p.payment_source === 'subscription') {
          // a clinic's plan (VPR-112): starts the plan and issues the platform invoice, never the consultation path
          const ClinicPlanService = (await import('../ClinicPlanService')).default;
          await ClinicPlanService.completeFromGateway(p.id, gatewayPaymentId || 'unknown');
        } else {
          await this.completeCapturedPayment(p.id, {
            gatewayPaymentId: gatewayPaymentId || 'unknown',
            gatewayFee: fee,
            method: entity?.method || 'razorpay',
            actorUserId: null,
          });
        }
      }
      return { handled: true };
    }
    // Refunds issued from the Razorpay dashboard never touch our refund code, so without this the
    // ledger silently disagrees with the gateway. Our OWN refunds also fire these events, hence
    // the "only record what we have not already recorded" guard - it must not double-count.
    if (eventType === 'refund.processed' || eventType === 'refund.created') {
      const refundEntity = event?.payload?.refund?.entity;
      const refundedTotal = refundEntity?.amount ? Math.round(refundEntity.amount) / 100 : 0;
      if (refundedTotal > 0) {
        const cur = await database.query(`SELECT COALESCE(refund_amount, 0) AS r, amount FROM payments WHERE id = $1`, [p.id]);
        const already = Number(cur.rows[0]?.r) || 0;
        if (refundedTotal > already) {
          const isFull = refundedTotal >= Number(cur.rows[0]?.amount || 0);
          await database.query(
            `UPDATE payments SET refund_amount = $2, status = $3,
                    refund_reason = COALESCE(refund_reason, 'Refunded at the gateway'),
                    refund_destination = COALESCE(refund_destination, 'gateway'), updated_at = NOW()
             WHERE id = $1`,
            [p.id, refundedTotal, isFull ? 'refunded' : 'partially_refunded']);
          if (p.payment_source === 'grooming') {
            await database.query(
              `UPDATE grooming_orders SET refund_amount = $2, refund_status = $3, refund_destination = 'gateway',
                      refunded_at = NOW(), updated_at = NOW()
               WHERE payment_id = $1`, [p.id, refundedTotal, isFull ? 'full' : 'partial']);
          }
          await this.logEvent(p.id, 'gateway_refund_recorded', p.status, isFull ? 'refunded' : 'partially_refunded',
            null, { refundedTotal, previouslyRecorded: already, source: p.payment_source });
          logger.warn('Refund recorded from a gateway webhook (not initiated in-app)', { paymentId: p.id, refundedTotal });
        }
      }
      return { handled: true };
    }
    if (eventType === 'payment.failed') {
      await database.query(
        `UPDATE payments SET status = 'failed', updated_at = NOW() WHERE id = $1 AND status IN ('created', 'pending')`,
        [p.id]
      );
      await this.logEvent(p.id, 'gateway_payment_failed', p.status, 'failed', null,
        { gatewayPaymentId, description: entity?.error_description });
      return { handled: true };
    }
    return { handled: true, reason: 'ignored_event' };
  }

  /**
   * P2 reconciliation sweep (§9): payments stuck in 'pending' are re-checked
   * against the gateway - captures that lost their webhook get completed,
   * definitively failed ones get marked failed.
   */
  async reconcilePendingPayments(): Promise<number> {
    if (!(await PaymentModuleConfig.isEnabled())) return 0;
    const gateway = await getActiveGateway();
    if (gateway.mode === 'demo') return 0;
    const stuck = await database.query(
      `SELECT id, gateway_order_id, amount, wallet_amount_used, payment_source FROM payments
       WHERE status = 'pending' AND gateway_order_id IS NOT NULL
         AND updated_at < NOW() - INTERVAL '1 hour'
       ORDER BY created_at ASC LIMIT 50`
    );
    let fixed = 0;
    for (const p of stuck.rows) {
      try {
        const rzp = gateway as any;
        if (typeof rzp.fetchOrderPayments !== 'function') break;
        const attempts = await rzp.fetchOrderPayments(p.gateway_order_id);
        const captured = attempts.find((a: any) => a.status === 'captured');
        if (captured) {
          // Same per-stream routing as the webhook - see handleRazorpayWebhook.
          if (p.payment_source === 'grooming') {
            const GroomingPaymentService = (await import('../grooming/GroomingPaymentService')).default;
            await GroomingPaymentService.completeFromGateway(p.id, captured.gatewayPaymentId);
          } else if (p.payment_source === 'subscription') {
            const ClinicPlanService = (await import('../ClinicPlanService')).default;
            await ClinicPlanService.completeFromGateway(p.id, captured.gatewayPaymentId);
          } else {
            await this.completeCapturedPayment(p.id, {
              gatewayPaymentId: captured.gatewayPaymentId,
              gatewayFee: captured.fee,
              method: captured.method || 'razorpay',
              actorUserId: null,
            });
          }
          fixed++;
          await this.logEvent(p.id, 'reconciled_captured', 'pending', 'completed', null, {});
        }
      } catch (err: any) {
        logger.warn('Reconciliation check failed for payment', { paymentId: p.id, error: err.message });
      }
    }
    if (fixed > 0) logger.info(`[Payments] Reconciliation completed ${fixed} stuck payment(s)`);
    return fixed;
  }

  /**
   * L7: send back money captured after the booking closed (the payment row is already marked refunded). Back to how
   * they paid; if the gateway refuses, to the wallet so the person is never left out of pocket - the same rule as
   * grooming's refundExpiredCapture. Then tell them in words.
   */
  private async refundLateCapture(p: any, gatewayPaymentId: string, amount: number): Promise<void> {
    let destination: 'gateway' | 'wallet' = 'gateway';
    try {
      const gateway = await getActiveGateway();
      await gateway.refund(gatewayPaymentId, amount, { bookingId: p.booking_id, reason: 'paid_after_close' });
    } catch (err: any) {
      destination = 'wallet';
      logger.error('Late-capture gateway refund failed - crediting the wallet instead', { paymentId: p.id, error: err.message });
      await database.transaction(async (c: any) => {
        await c.query(
          `INSERT INTO wallets (id, user_id, balance, bonus_credits, currency, created_at, updated_at)
           VALUES ($1, $2, 0, 0, 'INR', NOW(), NOW()) ON CONFLICT (user_id) DO NOTHING`, [uuidv4(), p.user_id]);
        const w = await c.query(`SELECT id FROM wallets WHERE user_id = $1 FOR UPDATE`, [p.user_id]);
        await c.query(`UPDATE wallets SET balance = balance + $1, updated_at = NOW() WHERE id = $2`, [amount, w.rows[0].id]);
        await c.query(
          `INSERT INTO wallet_transactions (id, wallet_id, type, amount, description, reference_id, reference_type, created_at)
           VALUES ($1, $2, 'refund', $3, 'Refund: paid after the booking was closed', $4, 'booking', NOW())`,
          [uuidv4(), w.rows[0].id, amount, p.booking_id]);
        await c.query(`UPDATE payments SET refund_destination = 'wallet', updated_at = NOW() WHERE id = $1`, [p.id]);
      });
    }
    await this.logEvent(p.id, 'late_capture_refunded', p.status, 'refunded', null, { amount, destination });
    try {
      await NotificationService.createNotification(
        p.user_id, 'payment', 'Your payment was refunded',
        destination === 'gateway'
          ? `Your payment of ${amount} arrived after the booking was closed, so it was not kept. It is on its way back to how you paid (usually 5-7 working days). You can book again any time.`
          : `Your payment of ${amount} arrived after the booking was closed, so it was not kept. It has been added to your wallet, where you can use it or withdraw it.`,
        'all', { bookingId: p.booking_id });
    } catch { /* the refund itself is done */ }
  }

  /**
   * Shared transactional completion: debits the wallet portion (row-locked),
   * snapshots commission, flips payment→completed and booking→pending,
   * then notifies both parties.
   */
  async completeCapturedPayment(paymentId: string, capture: {
    gatewayPaymentId: string; gatewayFee: number; method: string; actorUserId?: string | null;
  }): Promise<void> {
    const client = await database.getPool().connect();
    let bookingInfo: any = null;
    try {
      await client.query('BEGIN');
      const payRes = await client.query(
        `SELECT * FROM payments WHERE id = $1 FOR UPDATE`, [paymentId]
      );
      if (payRes.rows.length === 0) throw new NotFoundError('Payment', paymentId, 'PY_NOT_FOUND');
      const p = payRes.rows[0];
      if (p.status === 'completed') { await client.query('ROLLBACK'); return; } // idempotent
      // L7: the money arrived after the hold expired or the booking was closed. Never keep it: mark the payment
      // refunded here, under the row lock (so a second webhook cannot refund it again), and send it back below.
      const gatewayPaid = round2(parseFloat(String(p.amount)) - parseFloat(String(p.wallet_amount_used || 0)));
      if (['expired', 'failed'].includes(p.status) && capture.gatewayPaymentId && capture.gatewayPaymentId !== 'unknown' && gatewayPaid > 0) {
        await client.query(
          `UPDATE payments SET status = 'refunded', refund_amount = $2, refund_reason = 'Paid after the booking was closed',
                  refund_destination = 'gateway', gateway_payment_id = COALESCE(gateway_payment_id, $3), updated_at = NOW()
           WHERE id = $1`, [paymentId, gatewayPaid, capture.gatewayPaymentId]);
        await client.query('COMMIT');
        await this.refundLateCapture(p, capture.gatewayPaymentId, gatewayPaid);
        if (capture.actorUserId) {
          throw new ValidationError('Your payment arrived after this booking was closed, so it was not kept. The full amount is on its way back to you. Please book again.', undefined, 'PY_LATE_REFUNDED');
        }
        return;
      }
      if (!['created', 'pending'].includes(p.status)) {
        throw new ValidationError(`Payment cannot complete from status '${p.status}'.`, undefined, 'PY_ALREADY_HANDLED');
      }

      const walletUsed = parseFloat(String(p.wallet_amount_used || 0));
      if (walletUsed > 0) {
        const wRes = await client.query(
          `SELECT id, balance, bonus_credits FROM wallets WHERE user_id = $1 FOR UPDATE`,
          [p.user_id]
        );
        if (wRes.rows.length === 0) throw new ValidationError('Wallet not found for wallet payment', undefined, 'PY_NO_WALLET');
        const w = wRes.rows[0];
        const balance = parseFloat(String(w.balance));
        const bonus = parseFloat(String(w.bonus_credits));
        if (round2(balance + bonus) < walletUsed) {
          throw new ValidationError('Insufficient wallet balance. Please retry the payment.', undefined, 'PY_WALLET_LOW');
        }
        const fromBalance = round2(Math.min(balance, walletUsed));
        const fromBonus = round2(walletUsed - fromBalance);
        await client.query(
          `UPDATE wallets SET balance = balance - $1, bonus_credits = bonus_credits - $2, updated_at = NOW()
           WHERE id = $3`,
          [fromBalance, fromBonus, w.id]
        );
        await client.query(
          `INSERT INTO wallet_transactions (id, wallet_id, type, amount, description, reference_id, reference_type, created_at)
           VALUES ($1, $2, 'debit', $3, $4, $5, 'booking', NOW())`,
          [uuidv4(), w.id, walletUsed, 'Wallet payment for consultation booking', p.booking_id]
        );
        // Remember the bonus part so a refund gives it back as bonus, never as withdrawable cash (L8).
        await client.query(`UPDATE payments SET wallet_bonus_used = $1 WHERE id = $2`, [fromBonus, paymentId]);
      }

      // Commission snapshot (D4 - locked at payment time)
      const gross = parseFloat(String(p.amount));
      const { percent, flat } = await this.getEffectiveCommission(p.payee_id);
      const { commission, doctorNet } = this.computeCommission(gross, percent, flat);

      await client.query(
        `UPDATE payments SET status = 'completed', transaction_id = $1, gateway_payment_id = $1,
                gateway_fee_amount = $2, payment_method = $3,
                commission_percent = $4, commission_flat = $5, commission_amount = $6,
                doctor_earning_amount = $7, paid_at = NOW(), updated_at = NOW()
         WHERE id = $8`,
        [capture.gatewayPaymentId, capture.gatewayFee, capture.method,
         percent, flat, commission, doctorNet, paymentId]
      );

      const bookRes = await client.query(
        `UPDATE bookings SET status = 'pending', updated_at = NOW()
         WHERE id = $1 AND status = 'payment_pending'
         RETURNING id, pet_owner_id, veterinarian_id, scheduled_date, time_slot_start`,
        [p.booking_id]
      );
      bookingInfo = bookRes.rows[0] || null;

      await client.query(
        `INSERT INTO payment_events (id, payment_id, event_type, from_status, to_status, actor_user_id, payload, created_at)
         VALUES ($1, $2, 'payment_completed', $3, 'completed', $4, $5, NOW())`,
        [uuidv4(), paymentId, p.status, capture.actorUserId || null,
         JSON.stringify({ gatewayPaymentId: capture.gatewayPaymentId, gatewayFee: capture.gatewayFee, walletUsed, commission, doctorNet })]
      );

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    // Notifications after commit (non-blocking)
    if (bookingInfo) {
      const dateStr = bookingInfo.scheduled_date instanceof Date
        ? bookingInfo.scheduled_date.toISOString().split('T')[0]
        : String(bookingInfo.scheduled_date);
      try {
        await NotificationService.createNotification(
          bookingInfo.veterinarian_id, 'booking',
          'New Paid Booking Request',
          `You have a new paid consultation request for ${dateStr} at ${bookingInfo.time_slot_start}. Please confirm or decline.`,
          'all', { bookingId: bookingInfo.id }
        );
        await NotificationService.createNotification(
          bookingInfo.pet_owner_id, 'payment',
          'Payment Successful',
          `Your payment for the consultation on ${dateStr} at ${bookingInfo.time_slot_start} was received. The doctor will confirm your booking shortly.`,
          'all', { bookingId: bookingInfo.id, paymentId }
        );
      } catch (err) {
        logger.error('Payment completion notifications failed (non-blocking)', { paymentId, error: err });
      }
    }
    // §7: consultation invoice snapshot (non-blocking, idempotent)
    try {
      const InvoiceService = (await import('./InvoiceService')).default;
      await InvoiceService.createConsultationInvoice(paymentId);
    } catch (err: any) {
      logger.warn('Consultation invoice creation failed (non-blocking)', { paymentId, error: err.message });
    }

    logger.info('Payment completed', { paymentId, method: capture.method });
  }

  /**
   * Refund preview for the cancel dialog (§10 policy transparency) - pure computation.
   */
  async computeRefundPreview(bookingId: string, cancellerRole: string): Promise<{
    hasPayment: boolean; paymentAmount: number; refundAmount: number;
    processingCharge: number; bonusAmount: number; policy: string;
  }> {
    const empty = { hasPayment: false, paymentAmount: 0, refundAmount: 0, processingCharge: 0, bonusAmount: 0, policy: 'none' };
    if (!(await PaymentModuleConfig.isEnabled())) return empty;
    const payRes = await database.query(
      `SELECT p.id, p.amount, p.gateway_fee_amount, b.scheduled_date, b.time_slot_start
       FROM payments p JOIN bookings b ON b.id = p.booking_id
       WHERE p.booking_id = $1 AND p.status = 'completed'
       ORDER BY p.created_at DESC LIMIT 1`,
      [bookingId]
    );
    if (payRes.rows.length === 0) return empty;
    const row = payRes.rows[0];
    const amount = parseFloat(String(row.amount));
    const gatewayFee = parseFloat(String(row.gateway_fee_amount || 0));

    const isByDoctor = cancellerRole === 'veterinarian' || cancellerRole === 'admin';
    if (isByDoctor) {
      const bonusPercent = cancellerRole === 'veterinarian'
        ? await this.getSettingNumber('cancellation.goodwillBonusPercent', 10) : 0;
      return {
        hasPayment: true, paymentAmount: amount, refundAmount: amount,
        processingCharge: 0, bonusAmount: round2(amount * bonusPercent / 100), policy: 'doctor_cancel_full_refund',
      };
    }

    // Patient policy: time-based windows + cancellation processing charge (D12)
    const freeWindow = await this.getSettingNumber('cancellation.patientFreeWindowHours', 24);
    const partialPercent = await this.getSettingNumber('cancellation.partialRefundPercent', 50);
    const partialWindow = await this.getSettingNumber('cancellation.partialRefundWindowHours', 2);
    const processingFlat = await PaymentModuleConfig.getProcessingFlatFee();
    const processingCharge = round2(gatewayFee + processingFlat);

    const apptTime = businessInstant(row.scheduled_date, row.time_slot_start); // India time, not the server clock (L10)
    const hoursUntil = (apptTime.getTime() - Date.now()) / (1000 * 60 * 60);

    if (hoursUntil >= freeWindow) {
      const refund = Math.max(0, round2(amount - processingCharge));
      return { hasPayment: true, paymentAmount: amount, refundAmount: refund, processingCharge: Math.min(processingCharge, amount), bonusAmount: 0, policy: 'patient_free_window' };
    } else if (hoursUntil >= partialWindow) {
      const base = round2(amount * partialPercent / 100);
      const refund = Math.max(0, round2(base - processingCharge));
      return { hasPayment: true, paymentAmount: amount, refundAmount: refund, processingCharge: Math.min(processingCharge, base), bonusAmount: 0, policy: 'patient_partial_window' };
    }
    return { hasPayment: true, paymentAmount: amount, refundAmount: 0, processingCharge: 0, bonusAmount: 0, policy: 'patient_no_refund_window' };
  }

  /**
   * Refund engine (P1: wallet destination). Called from BookingService.cancelBooking
   * when the payment flag is on. Doctor-side penalty ledger entries land in P3.
   */
  async refundForCancellation(bookingId: string, petOwnerId: string, cancellerRole: string, reason: string, destination: 'wallet' | 'gateway' = 'wallet'): Promise<RefundOutcome | null> {
    if (!(await PaymentModuleConfig.isEnabled())) return null;
    const preview = await this.computeRefundPreview(bookingId, cancellerRole);
    if (!preview.hasPayment) return null;

    const payRes = await database.query(
      `SELECT p.id, p.status, p.amount, p.wallet_amount_used, p.gateway_payment_id, p.gateway,
              p.gateway_fee_amount, p.doctor_earning_amount, b.veterinarian_id
       FROM payments p JOIN bookings b ON b.id = p.booking_id
       WHERE p.booking_id = $1 AND p.status = 'completed'
       ORDER BY p.created_at DESC LIMIT 1`,
      [bookingId]
    );
    if (payRes.rows.length === 0) return null;
    const paymentId = payRes.rows[0].id;
    const doctorId = payRes.rows[0].veterinarian_id;
    const gatewayFeeAmount = parseFloat(String(payRes.rows[0].gateway_fee_amount || 0));
    const doctorEarningSnapshot = parseFloat(String(payRes.rows[0].doctor_earning_amount || 0));

    // D7: gateway destination refunds only the gateway-paid portion via the
    // gateway; the wallet-paid portion always returns to the wallet.
    let gatewayRefundAmount = 0;
    let walletRefundAmount = preview.refundAmount;
    if (destination === 'gateway' && preview.refundAmount > 0 && payRes.rows[0].gateway_payment_id) {
      const gatewayPaid = round2(parseFloat(String(payRes.rows[0].amount)) - parseFloat(String(payRes.rows[0].wallet_amount_used || 0)));
      gatewayRefundAmount = round2(Math.min(preview.refundAmount, Math.max(gatewayPaid, 0)));
      walletRefundAmount = round2(preview.refundAmount - gatewayRefundAmount);
      if (gatewayRefundAmount > 0) {
        try {
          const gateway = await getActiveGateway();
          await gateway.refund(payRes.rows[0].gateway_payment_id, gatewayRefundAmount, { bookingId, reason });
        } catch (err: any) {
          // Gateway refund failed - fall back to wallet so the patient is never stranded
          logger.error('Gateway refund failed - falling back to wallet destination', { paymentId, error: err.message });
          walletRefundAmount = preview.refundAmount;
          gatewayRefundAmount = 0;
          destination = 'wallet';
        }
      }
    }

    const client = await database.getPool().connect();
    try {
      await client.query('BEGIN');
      const locked = await client.query(`SELECT status, amount, wallet_bonus_used FROM payments WHERE id = $1 FOR UPDATE`, [paymentId]);
      if (locked.rows[0].status !== 'completed') { await client.query('ROLLBACK'); return null; }
      const amount = parseFloat(String(locked.rows[0].amount));
      const isFull = preview.refundAmount + preview.processingCharge >= amount;
      const newStatus = preview.refundAmount <= 0 ? 'completed' : (isFull ? 'refunded' : 'partially_refunded');

      if (preview.refundAmount > 0 || preview.processingCharge > 0) {
        await client.query(
          `UPDATE payments SET status = $1, refund_amount = $2, refund_reason = $3,
                  processing_charge_amount = $4, refund_destination = $5, updated_at = NOW()
           WHERE id = $6`,
          [newStatus, preview.refundAmount, reason, preview.processingCharge, destination, paymentId]
        );
      }

      if (walletRefundAmount > 0 || preview.bonusAmount > 0) {
        // wallet credit (refund) - inline, transactional
        const wRes = await client.query(
          `SELECT id FROM wallets WHERE user_id = $1 FOR UPDATE`, [petOwnerId]
        );
        let walletId = wRes.rows[0]?.id;
        if (!walletId) {
          walletId = uuidv4();
          await client.query(
            `INSERT INTO wallets (id, user_id, balance, bonus_credits, currency, created_at, updated_at)
             VALUES ($1, $2, 0, 0, 'INR', NOW(), NOW()) ON CONFLICT (user_id) DO NOTHING`,
            [walletId, petOwnerId]
          );
          const again = await client.query(`SELECT id FROM wallets WHERE user_id = $1`, [petOwnerId]);
          walletId = again.rows[0].id;
        }
        if (walletRefundAmount > 0) {
          // The part of the payment that came from bonus credits goes back to bonus credits (L8): a goodwill
          // bonus can be spent again on the platform but never becomes cash that can be withdrawn.
          const bonusBack = round2(Math.min(walletRefundAmount, parseFloat(String(locked.rows[0].wallet_bonus_used || 0))));
          const cashBack = round2(walletRefundAmount - bonusBack);
          await client.query(
            `UPDATE wallets SET balance = balance + $1, bonus_credits = bonus_credits + $2, updated_at = NOW() WHERE id = $3`,
            [cashBack, bonusBack, walletId]
          );
          await client.query(
            `INSERT INTO wallet_transactions (id, wallet_id, type, amount, description, reference_id, reference_type, created_at)
             VALUES ($1, $2, 'refund', $3, $4, $5, 'booking', NOW())`,
            [uuidv4(), walletId, walletRefundAmount, bonusBack > 0 ? `Refund: ${reason} (${bonusBack} back as bonus credits)` : `Refund: ${reason}`, bookingId]
          );
        }
        if (preview.bonusAmount > 0) {
          await client.query(
            `UPDATE wallets SET bonus_credits = bonus_credits + $1, updated_at = NOW() WHERE id = $2`,
            [preview.bonusAmount, walletId]
          );
          await client.query(
            `INSERT INTO wallet_transactions (id, wallet_id, type, amount, description, reference_id, reference_type, created_at)
             VALUES ($1, $2, 'bonus', $3, 'Goodwill bonus - doctor cancelled your appointment', $4, 'booking', NOW())`,
            [uuidv4(), walletId, preview.bonusAmount, bookingId]
          );
        }
      }

      await client.query(
        `INSERT INTO payment_events (id, payment_id, event_type, from_status, to_status, payload, created_at)
         VALUES ($1, $2, 'refund_processed', 'completed', $3, $4, NOW())`,
        [uuidv4(), paymentId, newStatus,
         JSON.stringify({ ...preview, cancellerRole, reason, destination, gatewayRefundAmount, walletRefundAmount })]
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      logger.error('refundForCancellation failed', { bookingId, gatewayRefundAmount, error: err });
      if (gatewayRefundAmount > 0) {
        // CRITICAL: gateway refund already went out but the ledger update failed
        logger.error('CRITICAL: gateway refund issued but DB update failed - manual reconciliation needed', { paymentId, bookingId, gatewayRefundAmount });
      }
      throw new DatabaseError('Refund processing failed', { originalError: err });
    } finally {
      client.release();
    }

    // ── D9/D12/D6 compensation matrix - ledger entries after the money moved ──
    try {
      const EarningsService = (await import('./EarningsService')).default;
      if (cancellerRole === 'veterinarian') {
        // D9: doctor funds the goodwill bonus + the non-recoverable gateway fee
        const penalty = round2(preview.bonusAmount + gatewayFeeAmount);
        await EarningsService.applyPenalty({
          doctorId, bookingId, paymentId,
          amount: penalty,
          reason: `Cancellation penalty: goodwill bonus ${preview.bonusAmount.toFixed(2)} + gateway fee ${gatewayFeeAmount.toFixed(2)}`,
        });
        // Any clearing earning for this payment can never mature now
        await EarningsService.reverseEarningForPayment(paymentId, 'Doctor cancelled the booking');
      } else if (preview.policy === 'patient_partial_window') {
        // D6: doctor gets a share of the policy-retained amount
        const retained = round2(preview.paymentAmount - preview.refundAmount - preview.processingCharge);
        const sharePct = await PaymentModuleConfig.getDoctorShareOfRetainedPercent();
        const comp = round2(Math.max(retained, 0) * sharePct / 100);
        await EarningsService.createCompensation({
          doctorId, bookingId, paymentId,
          type: 'cancel_compensation', amount: comp,
          reason: `Late patient cancellation - ${sharePct}% of retained amount`,
        });
      } else if (preview.policy === 'patient_no_refund_window') {
        // D6: cancelled inside the no-refund window - doctor gets his net share
        const sharePct = await PaymentModuleConfig.getDoctorShareOnPatientNoShowPercent();
        const comp = round2(doctorEarningSnapshot * sharePct / 100);
        await EarningsService.createCompensation({
          doctorId, bookingId, paymentId,
          type: 'no_show_compensation', amount: comp,
          reason: `Very late patient cancellation - ${sharePct}% of net share`,
        });
      }
    } catch (err: any) {
      logger.error('Compensation ledger wiring failed (non-blocking)', { bookingId, error: err.message });
    }

    logger.info('Refund processed', { bookingId, destination, gatewayRefundAmount, walletRefundAmount, ...preview });
    return {
      refunded: preview.refundAmount > 0,
      refundAmount: preview.refundAmount,
      processingCharge: preview.processingCharge,
      bonusAmount: preview.bonusAmount,
      destination,
      reason: preview.policy,
    };
  }

  /**
   * Missed-booking settlement (§4.3 rows 1 & 5 of the matrix):
   *  - patient missed → doctor compensated (his net share × configured %)
   *  - doctor missed  → treated exactly like a doctor cancellation
   *    (full refund + bonus to patient; penalty to doctor)
   */
  async settleMissedBooking(bookingId: string, missedBy: string | null): Promise<void> {
    if (!(await PaymentModuleConfig.isEnabled())) return;
    try {
      const res = await database.query(
        `SELECT p.id, p.doctor_earning_amount, b.veterinarian_id, b.pet_owner_id
         FROM payments p JOIN bookings b ON b.id = p.booking_id
         WHERE p.booking_id = $1 AND p.status = 'completed'
         ORDER BY p.created_at DESC LIMIT 1`,
        [bookingId]
      );
      if (res.rows.length === 0) return; // unpaid booking - nothing to settle
      const row = res.rows[0];

      if (missedBy === 'doctor') {
        await this.refundForCancellation(bookingId, row.pet_owner_id, 'veterinarian', 'Doctor missed the appointment', 'wallet');
        try {
          await NotificationService.createNotification(
            row.pet_owner_id, 'payment', 'Refund for Missed Appointment',
            'The doctor missed your appointment. A full refund plus a goodwill bonus has been credited to your wallet.',
            'all', { bookingId }
          );
        } catch { /* non-blocking */ }
      } else if (missedBy === 'patient' || missedBy === 'both') {
        const EarningsService = (await import('./EarningsService')).default;
        const sharePct = await PaymentModuleConfig.getDoctorShareOnPatientNoShowPercent();
        const comp = round2(parseFloat(String(row.doctor_earning_amount || 0)) * sharePct / 100);
        await EarningsService.createCompensation({
          doctorId: row.veterinarian_id, bookingId, paymentId: row.id,
          type: 'no_show_compensation', amount: comp,
          reason: `Patient no-show - ${sharePct}% of net share`,
        });
      }
    } catch (err: any) {
      logger.error('settleMissedBooking failed (non-blocking)', { bookingId, missedBy, error: err.message });
    }
  }

  /**
   * Scheduler job (§4.2 rule 3): expire unpaid holds, release slots, notify patient.
   */
  async expireStalePaymentHolds(): Promise<number> {
    if (!(await PaymentModuleConfig.isEnabled())) return 0;
    const expired = await database.query(
      `UPDATE payments SET status = 'expired', updated_at = NOW()
       WHERE status IN ('created', 'pending') AND expires_at IS NOT NULL AND expires_at < NOW()
       RETURNING id, booking_id, user_id`
    );
    for (const p of expired.rows) {
      try {
        await database.query(
          `UPDATE bookings SET status = 'payment_expired', updated_at = NOW()
           WHERE id = $1 AND status = 'payment_pending'`,
          [p.booking_id]
        );
        await this.logEvent(p.id, 'hold_expired', 'pending', 'expired', null, {});
        await NotificationService.createNotification(
          p.user_id, 'payment',
          'Booking Payment Expired',
          'Your booking was released because payment was not completed in time. You can book the slot again if it is still available.',
          'all', { bookingId: p.booking_id }
        );
      } catch (err) {
        logger.error('Expire hold post-processing failed', { paymentId: p.id, error: err });
      }
    }
    if (expired.rows.length > 0) {
      logger.info(`Expired ${expired.rows.length} stale payment hold(s)`);
    }
    return expired.rows.length;
  }

  /** Enforcement helper (§4.2 rule 4): is the booking backed by a completed payment? */
  async isBookingPaid(bookingId: string): Promise<boolean> {
    const res = await database.query(
      `SELECT 1 FROM payments WHERE booking_id = $1 AND status IN ('completed', 'partially_refunded') LIMIT 1`,
      [bookingId]
    );
    return res.rows.length > 0;
  }

  /** Receipt payload (P1 basic receipts). Handles both consultation (booking-linked) and
   *  pharmacy (dispensing-linked) payments - the two payment_source values that carry
   *  their own line-item context instead of a booking. */
  async getReceipt(paymentId: string, requesterId: string, requesterRole: string): Promise<any> {
    const res = await database.query(
      `SELECT p.id, p.booking_id as "bookingId", p.dispensing_id as "dispensingId",
              p.payment_source as "paymentSource", p.amount, p.currency, p.status,
              p.payment_method as "paymentMethod", p.transaction_id as "transactionId",
              p.wallet_amount_used as "walletAmountUsed", p.refund_amount as "refundAmount",
              p.processing_charge_amount as "processingChargeAmount", p.paid_at as "paidAt",
              p.created_at as "createdAt",
              b.scheduled_date as "scheduledDate", b.time_slot_start as "timeSlotStart",
              b.booking_type as "bookingType", b.reason_for_visit as "reasonForVisit",
              CONCAT(po.first_name, ' ', po.last_name) as "patientName",
              COALESCE(CONCAT('Dr. ', v.first_name, ' ', v.last_name), CONCAT('Dr. ', rxVet.first_name, ' ', rxVet.last_name)) as "doctorName",
              COALESCE(a.name, rxAnimal.name) as "animalName", COALESCE(a.species, rxAnimal.species) as "animalSpecies",
              p.user_id as "userId", p.payee_id as "payeeId",
              hp.pharmacy_name as "pharmacyName", dr.dispensing_method as "dispensingMethod",
              (SELECT json_agg(json_build_object('name', pm.name, 'quantity', dli.quantity_dispensed, 'unit', dli.unit, 'unitPrice', dli.unit_price, 'lineTotal', dli.line_total))
               FROM dispensing_line_items dli LEFT JOIN pharmacy_medications pm ON pm.id = dli.med_id
               WHERE dli.dispensing_record_id = dr.id) as "medicationLines"
       FROM payments p
       LEFT JOIN bookings b ON b.id = p.booking_id
       LEFT JOIN users po ON po.id = p.user_id
       LEFT JOIN users v ON v.id = p.payee_id
       LEFT JOIN animals a ON a.id = b.animal_id
       LEFT JOIN dispensing_records dr ON dr.id = p.dispensing_id
       LEFT JOIN hospital_pharmacies hp ON hp.id = dr.pharmacy_id
       LEFT JOIN prescriptions rx ON rx.id = dr.prescription_id
       LEFT JOIN users rxVet ON rxVet.id = rx.veterinarian_id
       LEFT JOIN animals rxAnimal ON rxAnimal.id = rx.animal_id
       WHERE p.id = $1`,
      [paymentId]
    );
    if (res.rows.length === 0) throw new NotFoundError('Payment', paymentId, 'PY_NOT_FOUND');
    const receipt = res.rows[0];
    if (receipt.userId !== requesterId && receipt.payeeId !== requesterId && requesterRole !== 'admin') {
      throw new ForbiddenError('You do not have access to this receipt', 'RECEIPT_NOT_YOURS');
    }
    return receipt;
  }

  private async getSettingNumber(key: string, defaultValue: number): Promise<number> {
    return PaymentModuleConfig.getNumber(key, defaultValue);
  }

  /** L15: the open consultation payment that once had this gateway order (every checkout start is logged with its order). */
  private async findByEarlierOrder(gatewayOrderId: string): Promise<any | null> {
    const r = await database.query(
      `SELECT p.id, p.status, p.amount, p.wallet_amount_used, p.payment_source
         FROM payment_events e JOIN payments p ON p.id = e.payment_id
        WHERE e.event_type = 'checkout_initiated' AND e.payload->>'gatewayOrderId' = $1
        ORDER BY e.created_at DESC LIMIT 1`, [gatewayOrderId]);
    return r.rows[0] || null;
  }

  /** Point the payment back at the order the money actually came through, with the wallet covering the rest. */
  private async pointAtEarlierOrder(paymentId: string, gatewayOrderId: string, paidByCard: number | null): Promise<void> {
    await database.query(
      `UPDATE payments SET gateway_order_id = $2,
              wallet_amount_used = CASE WHEN $3::numeric IS NULL THEN wallet_amount_used ELSE GREATEST(amount - $3::numeric, 0) END,
              updated_at = NOW()
        WHERE id = $1 AND status IN ('created', 'pending')`, [paymentId, gatewayOrderId, paidByCard]);
    await this.logEvent(paymentId, 'paid_on_earlier_order', null, null, null, { gatewayOrderId, paidByCard });
  }

  private async logEvent(paymentId: string, eventType: string, fromStatus: string | null, toStatus: string | null, actorUserId: string | null, payload: Record<string, unknown>): Promise<void> {
    try {
      await database.query(
        `INSERT INTO payment_events (id, payment_id, event_type, from_status, to_status, actor_user_id, payload, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())`,
        [uuidv4(), paymentId, eventType, fromStatus, toStatus, actorUserId, JSON.stringify(payload)]
      );
    } catch (err: any) {
      logger.warn('payment_events insert failed (non-blocking)', { paymentId, eventType, error: err.message });
    }
  }
}

export default new PaymentOrchestrator();
