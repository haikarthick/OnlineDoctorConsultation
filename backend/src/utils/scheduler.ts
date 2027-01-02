/**
 * Scheduler
 *
 * Uses Node.js setInterval to run periodic background jobs.
 * No third-party cron library required.
 *
 * Jobs:
 *   - Hospital document expiry check: runs once at startup then every 24 hours
 *   - Missed bookings check: runs every 15 minutes to mark expired confirmed bookings
 *   - Network weekly digest: runs Monday 08:00 UTC for all active networks
 */

import HospitalDocumentService from '../services/HospitalDocumentService';
import BookingService from '../services/BookingService';
import NotificationService from '../services/NotificationService';
import MarketplaceService from '../services/MarketplaceService';
import MarketplaceEngagementService from '../services/MarketplaceEngagementService';
import FarmDueNotifier from '../services/FarmDueNotifier';
import ClinicPlanService from '../services/ClinicPlanService';
import DeviceService from '../services/farm/DeviceService';
import database from './database';
import { runErrorDigest } from '../services/ErrorAlertService';
import logger from './logger';
import { businessToday } from './businessDate';

const TWENTY_FOUR_HOURS = 24 * 60 * 60 * 1000;
const FIFTEEN_MINUTES = 15 * 60 * 1000;
const ONE_HOUR = 60 * 60 * 1000;
const SIX_HOURS = 6 * 60 * 60 * 1000;
const FIVE_MINUTES = 5 * 60 * 1000;

export function startScheduler(): void {
  logger.info('Scheduler starting...');

  // Run once soon after startup (catches overnight drift if the server was down). The first runs are spread out -
  // 30 s after boot, then one every 20 s - instead of all at once: on a just-started server seven jobs firing together
  // with the first sign-ins made every query slow (1-1.6 s "Slow query detected" in the deploy log).
  let startupSlot = 0;
  const soon = (job: () => unknown) => { setTimeout(() => { void job(); }, 30_000 + 20_000 * startupSlot++); };
  soon(runExpiryCheck);
  soon(runMissedBookingsCheck);
  soon(runPharmacyStockAlerts);

  // Daily email digest of hidden technical errors (no-op unless OPS_ALERT_EMAIL is set)
  setInterval(() => { void runErrorDigest() }, ONE_HOUR);

  // Then every 24 hours
  setInterval(runExpiryCheck, TWENTY_FOUR_HOURS);
  setInterval(runPharmacyStockAlerts, TWENTY_FOUR_HOURS);

  // Farm daily records: tell the owner and managers what is coming up (births, vaccinations, withdrawals).
  // A no-op while farm.records.enabled is off; one note per person per farm per day.
  soon(runFarmDueReminders);
  setInterval(runFarmDueReminders, SIX_HOURS);

  // Farm devices (NUT-243): a milk meter or feed scale that has gone quiet is noted to the owner and managers, once a day.
  setTimeout(runQuietDeviceCheck, FIFTEEN_MINUTES);
  setInterval(runQuietDeviceCheck, SIX_HOURS);

  // Learn: posts scheduled for a date and time go live (claimed with SKIP LOCKED, so one post goes live once, BLG-054).
  setInterval(runLearnScheduled, FIVE_MINUTES);

  // Clinic plans: a word a week before a plan or trial ends, and when it has ended
  setTimeout(runClinicPlanEndings, FIFTEEN_MINUTES);
  setInterval(runClinicPlanEndings, SIX_HOURS);

  // Check for missed bookings every 15 minutes
  setInterval(runMissedBookingsCheck, FIFTEEN_MINUTES);

  // Check every hour whether it's time to send weekly digests (Monday 08:00 UTC)
  scheduleWeeklyDigest();
  setInterval(scheduleWeeklyDigest, ONE_HOUR);

  // Marketplace maintenance jobs
  setInterval(runMarketplaceBoostExpiry, ONE_HOUR);
  setInterval(runMarketplaceListingExpiry, SIX_HOURS);
  setInterval(runMarketplaceAuctionClose, FIVE_MINUTES);
  setInterval(runMarketplaceReservationExpiry, ONE_HOUR);
  setInterval(runMarketplaceSavedSearchAlerts, ONE_HOUR);

  // Payment module: expire unpaid slot holds (no-op while payment.enabled=false)
  setInterval(runPaymentHoldExpiry, FIVE_MINUTES);

  // Grooming module: expire unpaid grooming slot holds (no-op while grooming.enabled=false)
  setInterval(runGroomingHoldExpiry, FIVE_MINUTES);

  // Grooming module: auto-cancel + refund bookings the provider never accepted.
  // Every minute rather than every five: this job holds a customer's money on a booking nobody
  // has committed to, so the window they were promised should be honoured to the minute.
  setInterval(runGroomingAcceptanceExpiry, 60 * 1000);

  // Grooming module: mature provider earnings clearing → available (hourly + on boot)
  soon(runGroomingEarningsMaturity);
  setInterval(runGroomingEarningsMaturity, ONE_HOUR);

  // Payment module: reconcile stuck 'pending' payments against the gateway (daily + on boot)
  soon(runPaymentReconciliation);
  setInterval(runPaymentReconciliation, TWENTY_FOUR_HOURS);

  // Payment module: mature doctor earnings clearing → available (hourly + on boot)
  soon(runEarningsMaturity);
  setInterval(runEarningsMaturity, ONE_HOUR);

  // Payment module: expire un-actioned referral offers → auto refund (hourly)
  setInterval(runReferralExpiry, ONE_HOUR);

  // Payment module: emergency confirm-window fast-track (every minute; cheap no-op query)
  setInterval(runEmergencyFastTrack, 60 * 1000);

  // Files: remove uploads nobody ever attached to a record (daily; the first run waits an hour after boot)
  setTimeout(runUnattachedUploadSweep, ONE_HOUR);
  setInterval(runUnattachedUploadSweep, TWENTY_FOUR_HOURS);

  logger.info('Scheduler started - expiry check every 24h, missed bookings every 15min, pharmacy stock alerts every 24h, weekly digest check every 1h, marketplace boost expiry every 1h, listing expiry every 6h, auction close every 5min, payment hold expiry every 5min, grooming hold expiry every 5min');
}

async function runLearnScheduled(): Promise<void> {
  try {
    const { isLearnEnabled } = await import('../services/learn/learnSettings');
    if (!(await isLearnEnabled())) return;
    const LearnPostService = (await import('../services/learn/LearnPostService')).default;
    const n = await LearnPostService.publishDue();
    if (n > 0) logger.info('Learn scheduled posts published', { published: n });
  } catch (err: any) {
    logger.error('Learn scheduled publishing failed', { error: err.message });
  }
}

async function runClinicPlanEndings(): Promise<void> {
  try {
    await ClinicPlanService.runEndings();
  } catch (err: any) {
    logger.error('Clinic plan reminders failed', { error: err.message });
  }
}

async function runQuietDeviceCheck(): Promise<void> {
  try {
    const noted = await DeviceService.noteQuietDevices();
    if (noted > 0) logger.info('Quiet farm devices noted', { noted });
  } catch (err: any) {
    logger.error('Quiet device check failed', { error: err.message });
  }
}

async function runExpiryCheck(): Promise<void> {
  try {
    await HospitalDocumentService.runExpiryCheck();
  } catch (err: any) {
    logger.error('Scheduled expiry check threw an unhandled error', { error: err.message });
  }
}

async function runMissedBookingsCheck(): Promise<void> {
  try {
    const markedCount = await BookingService.markMissedBookings();
    if (markedCount > 0) {
      logger.info(`Marked ${markedCount} booking(s) as missed in scheduled check`);
    }
  } catch (err: any) {
    logger.error('Scheduled missed bookings check threw an unhandled error', { error: err.message });
  }
}

async function runPaymentHoldExpiry(): Promise<void> {
  try {
    const PaymentOrchestrator = (await import('../services/payment/PaymentOrchestrator')).default;
    await PaymentOrchestrator.expireStalePaymentHolds();
  } catch (err: any) {
    logger.error('[Payments] Hold expiry job failed', { error: err.message });
  }
}

/**
 * Grooming's own hold expiry - separate job from the consultation one above on purpose: they
 * release different resources (grooming_orders vs bookings) under different settings, and one
 * module's schedule must never depend on the other's.
 */
async function runGroomingHoldExpiry(): Promise<void> {
  try {
    const GroomingPaymentService = (await import('../services/grooming/GroomingPaymentService')).default;
    await GroomingPaymentService.expireStaleHolds();
  } catch (err: any) {
    logger.error('[Grooming] Hold expiry job failed', { error: err.message });
  }
}

/**
 * Grooming acceptance gate: bookings the provider never accepted are auto-cancelled and the
 * customer refunded in full. Distinct from the hold expiry above - that one releases UNPAID
 * slots, this one returns money that was already collected.
 */
async function runGroomingAcceptanceExpiry(): Promise<void> {
  try {
    const GroomingOrderService = (await import('../services/grooming/GroomingOrderService')).default;
    await GroomingOrderService.expireUnacceptedOrders();
  } catch (err: any) {
    logger.error('[Grooming] Acceptance expiry job failed', { error: err.message });
  }
}

/** Grooming's own earnings maturity sweep (clearing → available), separate from the doctor one. */
async function runGroomingEarningsMaturity(): Promise<void> {
  try {
    const GroomingSettlementService = (await import('../services/grooming/GroomingSettlementService')).default;
    await GroomingSettlementService.releaseAllMatured();
  } catch (err: any) {
    logger.error('[Grooming] Earnings maturity job failed', { error: err.message });
  }
}

async function runPaymentReconciliation(): Promise<void> {
  try {
    const PaymentOrchestrator = (await import('../services/payment/PaymentOrchestrator')).default;
    await PaymentOrchestrator.reconcilePendingPayments();
  } catch (err: any) {
    logger.error('[Payments] Reconciliation job failed', { error: err.message });
  }
}

async function runEarningsMaturity(): Promise<void> {
  try {
    const EarningsService = (await import('../services/payment/EarningsService')).default;
    await EarningsService.matureClearedEarnings();
  } catch (err: any) {
    logger.error('[Payments] Earnings maturity job failed', { error: err.message });
  }
}

async function runUnattachedUploadSweep(): Promise<void> {
  try {
    const UploadedFileService = (await import('../services/UploadedFileService')).default;
    await UploadedFileService.sweepUnattached();
  } catch (err: any) {
    logger.error('[Files] Unattached upload sweep failed', { error: err.message });
  }
}

async function runReferralExpiry(): Promise<void> {
  try {
    const ReferralService = (await import('../services/payment/ReferralService')).default;
    await ReferralService.expireStaleReferrals();
  } catch (err: any) {
    logger.error('[Payments] Referral expiry job failed', { error: err.message });
  }
}

async function runEmergencyFastTrack(): Promise<void> {
  try {
    const ReferralService = (await import('../services/payment/ReferralService')).default;
    await ReferralService.expireEmergencyConfirmations();
  } catch (err: any) {
    logger.error('[Payments] Emergency fast-track job failed', { error: err.message });
  }
}

async function runMarketplaceBoostExpiry(): Promise<void> {
  try {
    const expired = await MarketplaceService.expireBoosts();
    if (expired > 0) logger.info(`[Marketplace] Expired ${expired} listing boost(s)`);
  } catch (err: any) {
    logger.error('[Marketplace] Boost expiry job failed', { error: err.message });
  }
}

async function runMarketplaceListingExpiry(): Promise<void> {
  try {
    const expired = await MarketplaceService.expireListings();
    if (expired > 0) logger.info(`[Marketplace] Expired ${expired} listing(s) past their end date`);
  } catch (err: any) {
    logger.error('[Marketplace] Listing expiry job failed', { error: err.message });
  }
}

async function runMarketplaceAuctionClose(): Promise<void> {
  try {
    const closed = await MarketplaceService.closeExpiredAuctions();
    if (closed > 0) logger.info(`[Marketplace] Closed ${closed} expired auction(s)`);
  } catch (err: any) {
    logger.error('[Marketplace] Auction close job failed', { error: err.message });
  }
}

async function runMarketplaceReservationExpiry(): Promise<void> {
  try {
    const released = await MarketplaceService.expireReservations();
    if (released > 0) logger.info(`[Marketplace] Released ${released} expired reservation(s)`);
  } catch (err: any) {
    logger.error('[Marketplace] Reservation expiry job failed', { error: err.message });
  }
}

async function runMarketplaceSavedSearchAlerts(): Promise<void> {
  try {
    const sent = await MarketplaceEngagementService.runSavedSearchAlerts();
    if (sent > 0) logger.info(`[Marketplace] Sent ${sent} saved-search alert(s)`);
  } catch (err: any) {
    logger.error('[Marketplace] Saved-search alert job failed', { error: err.message });
  }
}

/** Daily digest to each network's pharmacists: low-stock items + batches expiring within 30 days. */
async function runFarmDueReminders(): Promise<void> {
  try {
    const n = await FarmDueNotifier.run();
    if (n > 0) logger.info('Farm due reminders sent', { notified: n });
  } catch (err: any) {
    logger.warn('Farm due reminders failed', { error: err.message });
  }
}

async function runPharmacyStockAlerts(): Promise<void> {
  try {
    const clinics = await (await import('../services/ClinicStockService')).default.tellOwners();
    if (clinics > 0) logger.info(`[Clinic stock] Told ${clinics} clinic owner(s) about their shelf`);
  } catch (err: any) {
    logger.warn('Clinic stock note failed', { error: err.message });
  }
  try {
    const pharmaciesRes = await database.query(
      `WITH stock_per_med AS (
         SELECT pi.pharmacy_id, pi.med_id, SUM(pi.quantity) AS total_qty, pm.min_stock_level
         FROM pharmacy_inventory pi
         JOIN pharmacy_medications pm ON pm.id = pi.med_id
         WHERE pi.is_active = true
         GROUP BY pi.pharmacy_id, pi.med_id, pm.min_stock_level
       ),
       low_stock AS (
         SELECT pharmacy_id, COUNT(*) AS low_stock_count
         FROM stock_per_med
         WHERE total_qty <= min_stock_level
         GROUP BY pharmacy_id
       ),
       expiring AS (
         SELECT pharmacy_id, COUNT(*) AS expiring_count
         FROM pharmacy_inventory
         WHERE is_active = true AND expiry_date IS NOT NULL
           AND expiry_date <= app_today() + INTERVAL '30 days' AND expiry_date >= app_today()
         GROUP BY pharmacy_id
       )
       SELECT hp.id AS pharmacy_id, hp.network_id, hp.pharmacy_name,
              COALESCE(ls.low_stock_count, 0) AS low_stock_count,
              COALESCE(ex.expiring_count, 0) AS expiring_count
       FROM hospital_pharmacies hp
       LEFT JOIN low_stock ls ON ls.pharmacy_id = hp.id
       LEFT JOIN expiring ex ON ex.pharmacy_id = hp.id
       WHERE hp.is_active = true
         AND (COALESCE(ls.low_stock_count, 0) > 0 OR COALESCE(ex.expiring_count, 0) > 0)`
    );
    let sent = 0;
    for (const pharmacy of pharmaciesRes.rows) {
      const pharmacistsRes = await database.query(
        `SELECT hnm.user_id FROM hospital_network_members hnm
         JOIN users u ON u.id = hnm.user_id
         WHERE hnm.network_id = $1 AND hnm.is_active = true AND u.role = 'pharmacist'
           AND (hnm.valid_until IS NULL OR hnm.valid_until > NOW())`,
        [pharmacy.network_id]
      );
      const parts: string[] = [];
      if (Number(pharmacy.low_stock_count) > 0) parts.push(`${pharmacy.low_stock_count} item(s) low on stock`);
      if (Number(pharmacy.expiring_count) > 0) parts.push(`${pharmacy.expiring_count} batch(es) expiring within 30 days`);
      const message = `${pharmacy.pharmacy_name}: ${parts.join(', ')}.`;
      // L16: the job runs at every server start as well as daily; one alert per pharmacist per pharmacy per day
      const dedupeKey = `pharmacy-stock:${pharmacy.pharmacy_id}:${businessToday()}`;
      for (const p of pharmacistsRes.rows) {
        const seen = await database.query(
          `SELECT 1 FROM notifications WHERE user_id = $1 AND metadata->>'dedupeKey' = $2 LIMIT 1`, [p.user_id, dedupeKey]);
        if (seen.rows.length) continue;
        await NotificationService.createNotification(
          p.user_id, 'pharmacy_alert', 'Pharmacy Stock Alert', message, 'all',
          { pharmacyId: pharmacy.pharmacy_id, lowStockCount: Number(pharmacy.low_stock_count), expiringCount: Number(pharmacy.expiring_count), dedupeKey,
            i18n: { title: { code: 'NOTIF_PH_STOCK_TITLE', params: { pharmacy: pharmacy.pharmacy_name } },
                    body: { code: 'NOTIF_PH_STOCK_BODY', params: { pharmacy: pharmacy.pharmacy_name, low: Number(pharmacy.low_stock_count), expiring: Number(pharmacy.expiring_count) } } } }
        );
        sent++;
      }
    }
    if (sent > 0) logger.info(`[Pharmacy] Sent ${sent} stock alert digest(s)`);
  } catch (err: any) {
    logger.error('[Pharmacy] Stock alert job failed', { error: err.message });
  }
}

/** Runs Monday 08:00 UTC - sends weekly digest to corporate_admin and hospital_director members */
async function scheduleWeeklyDigest(): Promise<void> {
  try {
    const now = new Date();
    // Day 1 = Monday in JS Date (0=Sunday)
    if (now.getUTCDay() !== 1 || now.getUTCHours() !== 8) return;

    logger.info('[WeeklyDigest] Monday 08:00 UTC - sending network digests');

    const networksRes = await database.query(
      `SELECT id FROM hospital_networks WHERE is_active = true AND is_approved = true`
    );

    for (const network of networksRes.rows) {
      try {
        const membersRes = await database.query(
          `SELECT user_id FROM hospital_network_members
           WHERE network_id = $1 AND network_role IN ('corporate_admin', 'hospital_director') AND is_active = true
             AND (valid_until IS NULL OR valid_until > NOW())`,
          [network.id]
        );
        for (const member of membersRes.rows) {
          await NotificationService.sendNetworkDigest(network.id, member.user_id, 'weekly', `network-digest:${network.id}:${now.toISOString().slice(0, 10)}`);
        }
      } catch (err: any) {
        logger.error('[WeeklyDigest] Failed for network', { networkId: network.id, error: err.message });
      }
    }

    logger.info('[WeeklyDigest] Completed');
  } catch (err: any) {
    logger.error('[WeeklyDigest] Unhandled error', { error: err.message });
  }
}
