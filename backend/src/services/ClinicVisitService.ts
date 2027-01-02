/**
 * What a clinic outside a hospital network charged and received at its desk (VPR-060, 062..069, 107).
 *
 * It is the clinic's own RECORD, never a platform payment: no commission, no settlement, no wallet, no platform invoice (owner decision 2026-12-16).
 * Medicines are not typed here a second time: the receipt reads them, with their milk and meat dates, from the prescription the clinic wrote that day.
 * Money is append-only: a wrong amount is put right by a second entry that says who and why; a wrong receipt is cancelled, never edited or removed.
 */
import database from '../utils/database';
import NotificationService from './NotificationService';
import MedicineRuleService from './MedicineRuleService';
import { CodedError } from '../utils/errors';
import { assertHospitalSubject } from './hospitalPatients';
import { lineWithdrawal } from './withdrawal/withdrawalMath';
import ClinicStockService from './ClinicStockService';

export const PAY_MODES = ['cash', 'upi', 'card', 'other'] as const;
const LINE_KINDS = ['service', 'medicine', 'other'];
const TAX_RATES = [0, 5, 12, 18, 28];
const DUE_REMIND_DAYS = 7;
const MAX_AMOUNT = 9999999;
const isId = (v: unknown) => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);
const isDay = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const paise = (v: unknown) => Math.round(Number(v) * 100);
const refuse = (status: number, code: string, message: string): never => { throw new CodedError(status, code, message); };
const badAmount = () => refuse(400, 'DESK_VISIT_AMOUNT', 'One of the amounts is not a number we can save. Use a plain number such as 350, then save again. Nothing was saved.');

interface Line { kind: string; description: string; quantity: number; unitPrice: number; amount: number; taxRate: number; itemId?: string }

/** The money of one receipt, in paise. Prices include GST; services by a vet are exempt, so only medicine and other lines may carry a rate, and only when the clinic has a GST number. */
export function visitTotals(lines: Array<Omit<Line, 'amount'>>, discount: number, registered: boolean): { lines: Line[]; subtotal: number; discount: number; total: number; tax: number } {
  const out: Line[] = lines.map(l => ({ ...l, taxRate: registered && l.kind !== 'service' ? l.taxRate : 0, amount: Math.round(l.quantity * paise(l.unitPrice)) }));
  const subtotal = out.reduce((n, l) => n + l.amount, 0);
  const total = subtotal - discount;
  // the discount is spread over the lines, so the tax shown is the tax inside what was really charged
  const tax = subtotal > 0 ? Math.round(out.reduce((n, l) => n + (l.amount * (total / subtotal) * l.taxRate) / (100 + l.taxRate), 0)) : 0;
  return { lines: out, subtotal, discount, total, tax };
}

const PAID = `COALESCE((SELECT SUM(p.amount) FROM clinic_visit_payments p WHERE p.visit_id = v.id), 0)`;
const ROW = `v.id, v.receipt_no AS "receiptNo", v.visit_date::text AS "visitDate", v.total::float8 AS total, ${PAID}::float8 AS paid, (v.total - ${PAID})::float8 AS due,
  v.cancelled_at AS "cancelledAt", v.animal_id AS "animalId", v.owner_id AS "ownerId", a.name AS "animalName", a.species,
  concat_ws(' ', o.first_name, o.last_name) AS "ownerName"`;
const FROM = `FROM clinic_visits v LEFT JOIN animals a ON a.id = v.animal_id LEFT JOIN users o ON o.id = v.owner_id`;

class ClinicVisitService {
  async create(hospitalId: string, userId: string, input: any): Promise<any> {
    const animalId = isId(input?.animalId) ? input.animalId : undefined;
    const bookingId = isId(input?.bookingId) ? input.bookingId : undefined;
    const queueEntryId = isId(input?.queueEntryId) ? input.queueEntryId : undefined;
    if (!animalId) refuse(400, 'DESK_VISIT_WHO', 'Choose the animal this receipt is for. Nothing was saved.');
    const subject = await assertHospitalSubject(hospitalId, { animalId, bookingId, queueEntryId });
    // VPR-138: a receipt written on a village round or at a camp carries the round (this clinic's, still open)
    const roundId = isId(input?.roundId) ? String(input.roundId) : null;
    if (roundId) await (await import('./ClinicRoundService')).default.assertOpen(hospitalId, roundId);
    // VPR-139: a receipt kept on the phone without signal keeps the day it was written (at most a week back, never ahead)
    const writtenOn = isDay(input?.visitDate) ? input.visitDate : null;

    const raw: any[] = Array.isArray(input?.lines) ? input.lines.slice(0, 50) : [];
    const typed = raw.map(l => ({
      kind: LINE_KINDS.includes(l?.kind) ? l.kind : 'service', description: String(l?.description || '').trim().slice(0, 200),
      quantity: l?.quantity === undefined || l?.quantity === '' ? 1 : Number(l.quantity), unitPrice: Number(l?.unitPrice || 0),
      taxRate: TAX_RATES.includes(Number(l?.taxRate)) ? Number(l.taxRate) : 0, itemId: isId(l?.itemId) ? String(l.itemId) : undefined,
    })).filter(l => l.description);
    if (!typed.length) refuse(400, 'DESK_VISIT_EMPTY', 'Add at least one line, for example "Consultation" with its price. Nothing was saved.');
    if (typed.some(l => !(l.quantity > 0 && l.quantity <= 9999) || !(l.unitPrice >= 0 && l.unitPrice <= MAX_AMOUNT))) badAmount();
    const WithdrawalService = (await import('./withdrawal/WithdrawalService')).default;
    await MedicineRuleService.assertAllowed(typed.filter(l => l.kind === 'medicine').map(l => l.description), await WithdrawalService.isFoodProducing({ animalId }));
    const discount = paise(input?.discount || 0);
    if (!Number.isFinite(discount) || discount < 0) badAmount();
    const h = (await database.query(`SELECT gstin FROM vet_hospitals WHERE id = $1`, [hospitalId])).rows[0];
    const m = visitTotals(typed, discount, !!h?.gstin);
    if (m.total < 0) refuse(400, 'DESK_VISIT_DISCOUNT', 'The discount is more than the bill. Make it smaller, then save again. Nothing was saved.');
    if (m.total > MAX_AMOUNT * 100) badAmount();
    const pay = this.readPayment(input?.payment, m.total);
    const nextVisit = isDay(input?.nextVisitDate) ? input.nextVisitDate : null;
    const by = input?.broughtBy || {};
    const text = (v: unknown, n: number) => (String(v || '').trim().slice(0, n) || null);

    const id: string = await database.transaction(async (c: any) => {
      // the number comes from the clinic's own counter, locked by this update: never a COUNT, so a gap or two desks saving at once cannot repeat one
      const no = (await c.query(`UPDATE vet_hospitals SET receipt_counter = receipt_counter + 1 WHERE id = $1 RETURNING receipt_counter`, [hospitalId])).rows[0].receipt_counter;
      const v = await c.query(
        `INSERT INTO clinic_visits (hospital_id, owner_id, animal_id, booking_id, queue_entry_id, receipt_no, visit_date, subtotal, discount, tax, total, gstin, next_visit_date, notes,
                                    brought_by_name, brought_by_phone, brought_by_relation, created_by, remind_brought_by, round_id)
         VALUES ($1, $2, $3, $4, $5, $6,
                 CASE WHEN $20::date BETWEEN app_today() - 7 AND app_today() THEN $20::date ELSE app_today() END,
                 $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19) RETURNING id`,
        [hospitalId, subject.ownerId, animalId, bookingId || null, queueEntryId || null, no, m.subtotal / 100, m.discount / 100, m.tax / 100, m.total / 100, h?.gstin || null, nextVisit,
          text(input?.notes, 500), text(by.name, 120), text(by.phone, 20), text(by.relation, 60), userId,
          // VPR-099: only with a number, and only when the person who brought the animal said yes at the desk
          by.remind === true && !!text(by.phone, 20) && !!nextVisit, roundId, writtenOn]);
      const visitId = v.rows[0].id;
      for (let i = 0; i < m.lines.length; i++) {
        const l = m.lines[i];
        await c.query(`INSERT INTO clinic_visit_lines (visit_id, position, kind, description, quantity, unit_price, amount, tax_rate, medication_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [visitId, i, l.kind, l.description, l.quantity, l.unitPrice, l.amount / 100, l.taxRate, l.itemId || null]);
      }
      // what came from the clinic's own shelf goes down in the same save, or the receipt is not saved (VPR-084)
      const taken = new Map<string, number>();
      for (const l of m.lines) if (l.itemId) taken.set(l.itemId, (taken.get(l.itemId) || 0) + l.quantity);
      await ClinicStockService.takeForVisit(c, hospitalId, visitId, userId, [...taken].map(([itemId, quantity]) => ({ itemId, quantity })), animalId!);
      if (pay) await c.query(`INSERT INTO clinic_visit_payments (visit_id, kind, amount, mode, recorded_by) VALUES ($1, 'payment', $2, $3, $4)`, [visitId, pay.amount / 100, pay.mode, userId]);
      return visitId;
    });
    const receipt = await this.receipt(id, { hospitalId });
    const params = { clinic: receipt.letterhead?.name || '', name: receipt.animalName || '', total: receipt.total, due: receipt.due };
    await NotificationService.createNotification(subject.ownerId!, 'system', `Receipt from ${params.clinic}`,
      `${params.name}: Rs ${params.total}, still to pay Rs ${params.due}. Open the animal's records to see the receipt.`, 'in_app',
      { type: 'clinic_receipt', animalId, hospitalId, email: true, i18n: { title: { code: 'NOTIF_RECEIPT_TITLE', params }, body: { code: 'NOTIF_RECEIPT_BODY', params } } }).catch(() => undefined);
    return receipt;
  }

  private readPayment(p: any, most: number): { amount: number; mode: string } | null {
    if (!p || p.amount === undefined || p.amount === null || p.amount === '' || Number(p.amount) === 0) return null;
    const amount = paise(p.amount);
    if (!Number.isFinite(amount) || amount < 0) badAmount();
    if (!PAY_MODES.includes(p.mode)) refuse(400, 'DESK_VISIT_MODE', 'Choose how it was paid: cash, UPI, card or other. Nothing was saved.');
    if (amount > most) refuse(400, 'DESK_VISIT_OVERPAID', 'That is more than what is still to pay. Check the amount, then save again. Nothing was saved.');
    return { amount, mode: p.mode };
  }

  /** A later payment towards what is due, or a correction (plus or minus) of an amount typed wrongly, with the reason. */
  async addPayment(hospitalId: string, visitId: string, userId: string, input: any): Promise<any> {
    await database.transaction(async (c: any) => {
      const v = isId(visitId) ? (await c.query(`SELECT id, total, cancelled_at FROM clinic_visits WHERE id = $1 AND hospital_id = $2 FOR UPDATE`, [visitId, hospitalId])).rows[0] : null;
      if (!v) this.notFound();
      if (v.cancelled_at) refuse(409, 'DESK_VISIT_CANCELLED', 'This receipt was cancelled, so no payment can be added to it. Make a new receipt instead.');
      const paid = paise((await c.query(`SELECT COALESCE(SUM(amount), 0) AS n FROM clinic_visit_payments WHERE visit_id = $1`, [visitId])).rows[0].n);
      if (input?.kind === 'correction') {
        const amount = paise(input?.amount); const reason = String(input?.reason || '').trim().slice(0, 300);
        if (!Number.isFinite(amount) || amount === 0 || paid + amount < 0 || paid + amount > paise(v.total)) badAmount();
        if (!PAY_MODES.includes(input?.mode)) refuse(400, 'DESK_VISIT_MODE', 'Choose how it was paid: cash, UPI, card or other. Nothing was saved.');
        if (reason.length < 3) refuse(400, 'DESK_VISIT_REASON', 'Say in a few words why. Nothing was saved.');
        await c.query(`INSERT INTO clinic_visit_payments (visit_id, kind, amount, mode, reason, recorded_by) VALUES ($1, 'correction', $2, $3, $4, $5)`, [visitId, amount / 100, input.mode, reason, userId]);
        return;
      }
      const pay = this.readPayment(input, paise(v.total) - paid);
      if (!pay) badAmount();
      await c.query(`INSERT INTO clinic_visit_payments (visit_id, kind, amount, mode, recorded_by) VALUES ($1, 'payment', $2, $3, $4)`, [visitId, pay!.amount / 100, pay!.mode, userId]);
    });
    return this.receipt(visitId, { hospitalId });
  }

  /** A receipt made by mistake: it stays, marked cancelled, and any money on it is given back in the record by an entry of the same modes. */
  async cancel(hospitalId: string, visitId: string, userId: string, why: unknown): Promise<any> {
    const reason = String(why || '').trim().slice(0, 300);
    if (reason.length < 3) refuse(400, 'DESK_VISIT_REASON', 'Say in a few words why. Nothing was saved.');
    await database.transaction(async (c: any) => {
      const v = isId(visitId) ? (await c.query(`SELECT cancelled_at FROM clinic_visits WHERE id = $1 AND hospital_id = $2 FOR UPDATE`, [visitId, hospitalId])).rows[0] : null;
      if (!v) this.notFound();
      if (v.cancelled_at) return;
      await c.query(
        `INSERT INTO clinic_visit_payments (visit_id, kind, amount, mode, reason, recorded_by)
         SELECT $1::uuid, 'correction', -SUM(amount), mode, $2, $3::uuid FROM clinic_visit_payments WHERE visit_id = $1::uuid GROUP BY mode HAVING SUM(amount) <> 0`, [visitId, reason, userId]);
      await c.query(`UPDATE clinic_visits SET cancelled_at = NOW(), cancelled_by = $2, cancel_reason = $3 WHERE id = $1`, [visitId, userId, reason]);
      await ClinicStockService.putBack(c, hospitalId, visitId, userId, reason);
    });
    return this.receipt(visitId, { hospitalId });
  }

  private notFound(): never { return refuse(404, 'DESK_VISIT_NONE', 'We could not find this receipt. It may belong to another clinic. Go back to the list and open it again.'); }

  /** One receipt with everything it prints. Read by the clinic it belongs to, or by the family it was made for - nobody else. */
  async receipt(visitId: string, who: { hospitalId?: string; ownerId?: string }): Promise<any> {
    if (!isId(visitId)) this.notFound();
    const r = (await database.query(
      `SELECT ${ROW}, v.hospital_id AS "hospitalId", v.subtotal::float8 AS subtotal, v.discount::float8 AS discount, v.tax::float8 AS tax, v.gstin, v.next_visit_date::text AS "nextVisitDate", v.notes,
              v.cancel_reason AS "cancelReason", v.brought_by_name AS "broughtByName", v.brought_by_phone AS "broughtByPhone", v.brought_by_relation AS "broughtByRelation", v.remind_brought_by AS "remindBroughtBy",
              a.unique_id AS "animalUniqueId", a.ear_tag_id AS "earTagId", o.phone AS "familyNumber", practice_letterhead(v.hospital_id) AS letterhead,
              -- VPR-052: the reminders a family without a phone takes home on paper - the next vaccines due for this animal
              (SELECT COALESCE(json_agg(json_build_object('name', d.vaccine_name, 'date', d.next_due_date::text) ORDER BY d.next_due_date), '[]'::json)
                 FROM (SELECT vr.vaccine_name, vr.next_due_date FROM vaccination_records vr
                        WHERE vr.animal_id = v.animal_id AND vr.is_valid IS NOT FALSE AND vr.entered_by_mistake_at IS NULL AND vr.next_due_date >= v.visit_date::date
                        ORDER BY vr.next_due_date LIMIT 3) d) AS "vaccinesDue"
         ${FROM} WHERE v.id = $1 AND ($2::uuid IS NULL OR v.hospital_id = $2::uuid) AND ($3::uuid IS NULL OR v.owner_id = $3::uuid)`, [visitId, who.hospitalId || null, who.ownerId || null])).rows[0];
    if (!r || !(who.hospitalId || who.ownerId)) this.notFound();
    const [lines, payments, rx] = await Promise.all([
      database.query(`SELECT kind, description, quantity::float8 AS quantity, unit_price::float8 AS "unitPrice", amount::float8 AS amount, tax_rate::float8 AS "taxRate" FROM clinic_visit_lines WHERE visit_id = $1 ORDER BY position`, [visitId]),
      database.query(`SELECT p.kind, p.amount::float8 AS amount, p.mode, p.reason, p.recorded_at AS "recordedAt", u.first_name AS "recordedBy" FROM clinic_visit_payments p LEFT JOIN users u ON u.id = p.recorded_by WHERE p.visit_id = $1 ORDER BY p.recorded_at, p.id`, [visitId]),
      database.query(
        `SELECT p.medications, p.last_dose_on::text AS "lastDoseOn", p.milk_hold_cleared_on::text AS "milkHoldClearedOn", COALESCE(p.course_start_on, ((p.created_at AT TIME ZONE 'UTC') AT TIME ZONE app_timezone())::date)::text AS start
           FROM prescriptions p WHERE p.animal_id = $1 AND p.practice_id = $2 AND p.is_active = true
            AND ((p.created_at AT TIME ZONE 'UTC') AT TIME ZONE app_timezone())::date = $3::date ORDER BY p.created_at`, [r.animalId, r.hospitalId, r.visitDate]),
    ]);
    const medicines = rx.rows.flatMap((p: any) => (Array.isArray(p.medications) ? p.medications : []).map((l: any) => ({
      name: l.name, dosage: l.dosage, frequency: l.frequency, duration: l.duration, route: l.route, withdrawal: lineWithdrawal(l, p.start, p.lastDoseOn || null, p.milkHoldClearedOn || null),
    })));
    return { ...r, lines: lines.rows, payments: payments.rows, medicines };
  }

  /** The clinic's receipts of one day with the day's money: billed, taken by mode, what is still to pay, and older dues collected today. */
  async day(hospitalId: string, date?: string): Promise<any> {
    const day = isDay(date) ? date! : (await database.query(`SELECT app_today()::text AS d`)).rows[0].d;
    const [visits, modes, sums, queue] = await Promise.all([
      database.query(`SELECT ${ROW} ${FROM} WHERE v.hospital_id = $1 AND v.visit_date = $2::date ORDER BY v.receipt_no DESC LIMIT 500`, [hospitalId, day]),
      database.query(
        `SELECT p.mode, SUM(p.amount)::float8 AS amount FROM clinic_visit_payments p JOIN clinic_visits v ON v.id = p.visit_id
          WHERE v.hospital_id = $1 AND app_date(p.recorded_at) = $2::date GROUP BY p.mode HAVING SUM(p.amount) <> 0 ORDER BY p.mode`, [hospitalId, day]),
      database.query(
        `SELECT COUNT(*)::int AS visits, COALESCE(SUM(v.total), 0)::float8 AS billed, COALESCE(SUM(v.tax), 0)::float8 AS tax, COALESCE(SUM(v.total - ${PAID}), 0)::float8 AS "stillDue",
                COALESCE((SELECT SUM(p.amount) FROM clinic_visit_payments p JOIN clinic_visits o ON o.id = p.visit_id
                           WHERE o.hospital_id = $1 AND o.visit_date < $2::date AND app_date(p.recorded_at) = $2::date), 0)::float8 AS "oldDuesPaid"
           FROM clinic_visits v WHERE v.hospital_id = $1 AND v.visit_date = $2::date AND v.cancelled_at IS NULL`, [hospitalId, day]),
      database.query(
        `SELECT COUNT(*) FILTER (WHERE q.status = 'waiting')::int AS waiting, COUNT(*) FILTER (WHERE q.status = 'no_show')::int AS "noShows",
                COUNT(DISTINCT q.owner_id) FILTER (WHERE q.status <> 'no_show' AND NOT EXISTS (
                  SELECT 1 FROM appointment_queue e WHERE e.hospital_id = $1 AND e.owner_id = q.owner_id AND app_date(e.checked_in_at) < $2::date))::int AS "newFamilies"
           FROM appointment_queue q WHERE q.hospital_id = $1 AND app_date(q.checked_in_at) = $2::date`, [hospitalId, day]),
    ]);
    const taken = modes.rows.reduce((n: number, m: any) => n + paise(m.amount), 0) / 100;
    const shelf = await ClinicStockService.dayFacts(hospitalId, day);
    return { date: day, visits: visits.rows, summary: { ...sums.rows[0], ...queue.rows[0], ...shelf, taken, modes: modes.rows } };
  }

  /** Who still owes the clinic, one row per family. */
  async dues(hospitalId: string): Promise<any[]> {
    const r = await database.query(
      `SELECT d.owner_id AS "ownerId", concat_ws(' ', o.first_name, o.last_name) AS "ownerName", o.phone, d.due::float8 AS due, d.visits, d.since::text AS since,
              json_build_object('id', d.last_id, 'receiptNo', d.last_no) AS oldest,
              (SELECT MAX(n.created_at) FROM notifications n WHERE n.user_id = d.owner_id AND n.metadata->>'reminder' = 'clinic_due' AND n.metadata->>'hospitalId' = $1::text) AS "remindedAt"
         FROM (SELECT v.owner_id, SUM(v.total - ${PAID}) AS due, COUNT(*)::int AS visits, MIN(v.visit_date) AS since,
                      (array_agg(v.id ORDER BY v.receipt_no))[1] AS last_id, MIN(v.receipt_no) AS last_no
                 FROM clinic_visits v WHERE v.hospital_id = $1::uuid AND v.cancelled_at IS NULL AND v.total - ${PAID} > 0 GROUP BY v.owner_id) d
         LEFT JOIN users o ON o.id = d.owner_id ORDER BY d.due DESC LIMIT 300`, [hospitalId]);
    return r.rows;
  }

  /** The vet asks one family for what is due - only when a doctor taps, never by itself (VPR-066), and at most once a week. */
  async remindDue(hospitalId: string, userId: string, ownerId: unknown): Promise<void> {
    const doctor = await database.query(
      `SELECT 1 FROM vet_hospitals h WHERE h.id = $1 AND (h.owner_id = $2 OR EXISTS (SELECT 1 FROM hospital_doctors d WHERE d.hospital_id = h.id AND d.doctor_id = $2 AND d.is_active = true AND (d.ends_at IS NULL OR d.ends_at > NOW())))`,
      [hospitalId, userId]);
    if (!doctor.rows.length) refuse(403, 'DESK_DUE_DOCTOR_ONLY', "Only the clinic's doctors can send a payment reminder. Ask the doctor to send it. Nothing was sent.");
    const row = (await this.dues(hospitalId)).find(d => d.ownerId === ownerId);
    if (!row) refuse(404, 'DESK_DUE_NONE', 'This family has nothing left to pay, so no reminder was sent.');
    if (row.remindedAt && Date.now() - new Date(row.remindedAt).getTime() < DUE_REMIND_DAYS * 86400000) {
      refuse(409, 'DESK_DUE_REMINDED', 'This family was reminded in the last 7 days, so no second reminder was sent. Try again later.');
    }
    const clinic = (await database.query(`SELECT name, phone FROM vet_hospitals WHERE id = $1`, [hospitalId])).rows[0];
    const params = { clinic: clinic.name, due: row.due };
    await NotificationService.createNotification(row.ownerId, 'system', `Payment due at ${params.clinic}`, `Rs ${params.due} is still to pay at ${params.clinic}. Please pay at the clinic, or call them if you think this is wrong.`,
      'in_app', { type: 'clinic_due', reminder: 'clinic_due', hospitalId, email: true, i18n: { title: { code: 'NOTIF_DUE_TITLE', params }, body: { code: 'NOTIF_DUE_BODY', params } } });
  }

  /** The family's own receipts, newest first; for one animal when it is named. The owner comes from the token. */
  async mine(ownerId: string, animalId?: string): Promise<any[]> {
    const r = await database.query(
      `SELECT ${ROW}, h.name AS "clinicName" ${FROM} JOIN vet_hospitals h ON h.id = v.hospital_id
        WHERE v.owner_id = $1 AND v.cancelled_at IS NULL AND ($2::uuid IS NULL OR v.animal_id = $2::uuid) ORDER BY v.visit_date DESC, v.created_at DESC LIMIT 200`, [ownerId, isId(animalId) ? animalId : null]);
    return r.rows;
  }

  /** For the clinic's own books: every receipt between two dates, at most a year at a time. */
  async exportRows(hospitalId: string, from: unknown, to: unknown): Promise<any[]> {
    if (!isDay(from) || !isDay(to) || String(from) > String(to) || Date.parse(String(to)) - Date.parse(String(from)) > 366 * 86400000) {
      refuse(400, 'DESK_VISIT_RANGE', 'Choose a start and an end date, at most one year apart.');
    }
    const r = await database.query(
      `SELECT ${ROW}, v.subtotal::float8 AS subtotal, v.discount::float8 AS discount, v.tax::float8 AS tax,
              (SELECT string_agg(l.description, '; ' ORDER BY l.position) FROM clinic_visit_lines l WHERE l.visit_id = v.id) AS items
         ${FROM} WHERE v.hospital_id = $1 AND v.visit_date BETWEEN $2::date AND $3::date ORDER BY v.receipt_no`, [hospitalId, from, to]);
    return r.rows;
  }
  /** Admin, Medical records (VPR-161): clinic visit records across every practice, newest first. Read-only; admin only. */
  async adminList(input: { search?: string; limit?: number; offset?: number }): Promise<{ visits: any[]; total: number }> {
    const limit = Math.min(Math.max(Number(input.limit) || 50, 1), 200);
    const offset = Math.max(Number(input.offset) || 0, 0);
    const q = String(input.search || '').trim().slice(0, 100);
    const where = q ? `WHERE (a.name ILIKE $1 OR h.name ILIKE $1 OR concat_ws(' ', o.first_name, o.last_name) ILIKE $1 OR a.unique_id ILIKE $1)` : '';
    const args: any[] = q ? [`%${q}%`] : [];
    const [rows, count] = await Promise.all([
      database.query(
        `SELECT ${ROW}, h.name AS "practiceName", concat_ws(' ', w.first_name, w.last_name) AS "writtenBy",
                (SELECT string_agg(l.description, '; ' ORDER BY l.position) FROM clinic_visit_lines l WHERE l.visit_id = v.id) AS items
           ${FROM} JOIN vet_hospitals h ON h.id = v.hospital_id LEFT JOIN users w ON w.id = v.created_by
           ${where} ORDER BY v.created_at DESC LIMIT $${args.length + 1} OFFSET $${args.length + 2}`, [...args, limit, offset]),
      database.query(`SELECT COUNT(*)::int AS n ${FROM} JOIN vet_hospitals h ON h.id = v.hospital_id ${where}`, args),
    ]);
    return { visits: rows.rows, total: count.rows[0]?.n || 0 };
  }
}

export default new ClinicVisitService();
