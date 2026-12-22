/**
 * The medicine shelf of a clinic outside a hospital network (VPR-080..090): what is there, which batch, until when, and where it went.
 *
 * It uses the pharmacy tables the networks use, with the clinic as the owner of the rows; every query here is held to ONE clinic, so no other
 * clinic or network ever sees its stock, suppliers or prices. Selling from the shelf happens on the clinic's receipt (ClinicVisitService), never as
 * a platform sale. Every change of an amount is a row in pharmacy_stock_adjustments. A controlled medicine also goes into the drug register.
 */
import database from '../utils/database';
import NotificationService from './NotificationService';
import ClinicPapersService, { DRUG_UNITS } from './ClinicPapersService';
import ClinicPlanService from './ClinicPlanService';
import { CodedError } from '../utils/errors';

export const STOCK_UNITS = ['tablet', 'capsule', 'ml', 'mg', 'g', 'ampoule', 'vial', 'dose', 'bottle', 'piece'];
const KINDS = ['medicine', 'vaccine', 'diet', 'supplement'];
const REMOVALS = ['expire', 'damage', 'return', 'correct'];
const TAX_RATES = [0, 5, 12, 18, 28];
const SOON_DAYS = 60;
const MAX = 999999;
const isId = (v: unknown) => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);
const isDay = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const text = (v: unknown, n: number) => (String(v ?? '').trim().slice(0, n) || null);
const milli = (v: number) => Math.round(v * 1000) / 1000;
const blank = (v: unknown) => v === undefined || v === null || v === '';
const refuse = (status: number, code: string, message: string, params?: Record<string, string | number>): never => { throw new CodedError(status, code, message, params); };
const badAmount = (): never => refuse(400, 'DESK_STOCK_AMOUNT', 'One of the numbers is not one we can save. Use a plain number such as 2.5, not below zero. Nothing was saved.');
const number = (v: unknown, empty: number): number => { if (blank(v)) return empty; const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > MAX) badAmount(); return n; };
const whole = (v: unknown, least: number, most: number): number | null => { if (blank(v)) return null; const n = Number(v); if (!Number.isInteger(n) || n < least || n > most) badAmount(); return n; };
const notFound = (): never => refuse(404, 'DESK_STOCK_NONE', 'We could not find this item on your shelf. It may have been removed. Reload the list and try again. Nothing was saved.');
const badExpiry = (): never => refuse(400, 'DESK_STOCK_EXPIRY', 'Check the expiry date on the pack. It must be a real date that has not passed yet. Nothing was saved.');

const USABLE = `i.is_active = true AND i.quantity > 0 AND (i.expiry_date IS NULL OR i.expiry_date >= app_today()) AND (i.discard_on IS NULL OR i.discard_on >= app_today())`;
const ITEM = `m.id, m.name, m.generic_name AS "genericName", m.strength, m.unit, CASE WHEN m.is_vaccine THEN 'vaccine' ELSE m.product_kind END AS kind, m.selling_price::float8 AS price,
  m.tax_rate::float8 AS "taxRate", m.min_stock_level::float8 AS "lowAt", m.pack_name AS "packName", m.units_per_pack::float8 AS "unitsPerPack", m.days_after_opening AS "daysAfterOpening",
  m.is_controlled AS controlled, m.withdrawal_milk_days AS "milkDays", m.withdrawal_meat_days AS "meatDays", m.manufacturer,
  COALESCE((SELECT SUM(i.quantity) FROM pharmacy_inventory i WHERE i.med_id = m.id AND ${USABLE}), 0)::float8 AS "left"`;

export interface Taken { itemId: string; quantity: number }

/** How to take an amount from batches in the given order; null when they do not hold enough. */
export function splitOverBatches<B extends { quantity: number }>(amount: number, batches: B[]): Array<{ batch: B; take: number }> | null {
  let left = milli(amount); const out: Array<{ batch: B; take: number }> = [];
  for (const batch of batches) {
    if (left <= 0) break;
    const take = milli(Math.min(left, batch.quantity));
    if (take > 0) { out.push({ batch, take }); left = milli(left - take); }
  }
  return left > 0 ? null : out;
}

/** "Inj. Meloxicam 5mg/ml" on a prescription is "Meloxicam" on the shelf: every word of the shelf name (or its salt) must be in the prescribed name. */
export function matchPrescribed<I extends { name: string; genericName?: string | null; left: number }>(prescribed: string[], items: I[]): I[] {
  const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(w => w.length > 2 && !/^\d/.test(w));
  const asked = prescribed.map(n => new Set(words(n)));
  return items.filter(i => i.left > 0 && [i.name, i.genericName || ''].some(n => { const w = words(n); return w.length > 0 && asked.some(a => w.every(x => a.has(x))); })).slice(0, 20);
}

class ClinicStockService {
  /** Free has no stock (owner 2026-12-16). When a plan ends the shelf stays readable and downloadable; only changes wait. */
  private async assertPlan(hospitalId: string): Promise<void> {
    if (!(await ClinicPlanService.hasStock(hospitalId))) {
      refuse(403, 'DESK_STOCK_PLAN', 'Stock is part of the Clinic and Hospital plans. Open the Plan tab of your clinic to start one. What you recorded before stays here to read and download. Nothing was saved.');
    }
  }

  private async store(c: any, hospitalId: string, userId: string): Promise<string> {
    await c.query(
      `INSERT INTO hospital_pharmacies (practice_id, hospital_id, pharmacy_name, created_by) SELECT id, id, name, $2 FROM vet_hospitals WHERE id = $1
       ON CONFLICT (practice_id) WHERE practice_id IS NOT NULL DO NOTHING`, [hospitalId, userId]);
    return (await c.query(`SELECT id FROM hospital_pharmacies WHERE practice_id = $1`, [hospitalId])).rows[0].id;
  }

  /** Every item with what can be used today, its batches, and the two warnings: running low, and out of date soon. */
  async list(hospitalId: string): Promise<any> {
    const [items, batches, writable] = await Promise.all([
      database.query(`SELECT ${ITEM} FROM pharmacy_medications m WHERE m.practice_id = $1 AND m.is_active = true ORDER BY lower(m.name), m.strength LIMIT 3000`, [hospitalId]),
      database.query(
        `SELECT i.id, i.med_id AS "itemId", i.batch_number AS batch, i.quantity::float8 AS quantity, i.expiry_date::text AS expiry, i.opened_on::text AS "openedOn", i.discard_on::text AS "discardOn",
                i.received_from AS supplier, COALESCE(LEAST(i.expiry_date, i.discard_on) < app_today(), false) AS expired,
                COALESCE(LEAST(i.expiry_date, i.discard_on) <= app_today() + $2::int, false) AS soon
           FROM pharmacy_inventory i JOIN pharmacy_medications m ON m.id = i.med_id
          WHERE m.practice_id = $1 AND m.is_active = true AND i.is_active = true AND i.quantity > 0 ORDER BY i.expiry_date NULLS LAST, i.received_at`, [hospitalId, SOON_DAYS]),
      ClinicPlanService.hasStock(hospitalId),
    ]);
    const by = new Map<string, any[]>();
    for (const b of batches.rows) by.set(b.itemId, [...(by.get(b.itemId) || []), b]);
    return {
      canChange: writable,
      items: items.rows.map((m: any) => ({ ...m, low: m.lowAt > 0 && m.left <= m.lowAt, batches: by.get(m.id) || [], soon: (by.get(m.id) || []).some(b => b.soon) })),
    };
  }

  private readItem(input: any): any {
    const name = text(input?.name, 200); const unit = String(input?.unit || ''); const kind = String(input?.kind || 'medicine');
    if (!name || !STOCK_UNITS.includes(unit) || !KINDS.includes(kind)) refuse(400, 'DESK_STOCK_ITEM', 'Give the item a name and choose the unit you count it in, for example tablet or ml. Nothing was saved.');
    const controlled = input?.controlled === true;
    if (controlled && !DRUG_UNITS.includes(unit)) refuse(400, 'DESK_STOCK_REGISTER_UNIT', 'A controlled medicine is counted in the drug register, so its unit must be ml, mg, tablet, ampoule or vial. Nothing was saved.');
    const units = number(input?.unitsPerPack, 0);
    return {
      name, unit, kind, controlled, generic: text(input?.genericName, 200), strength: text(input?.strength, 100), price: number(input?.price, 0),
      tax: TAX_RATES.includes(Number(input?.taxRate)) ? Number(input.taxRate) : 0, lowAt: whole(input?.lowAt, 0, MAX) ?? 0,
      packName: units > 0 ? text(input?.packName, 50) || 'pack' : null, unitsPerPack: units > 0 ? units : null,
      openDays: whole(input?.daysAfterOpening, 1, 365), milk: whole(input?.milkDays, 0, 365), meat: whole(input?.meatDays, 0, 365), maker: text(input?.manufacturer, 200),
    };
  }

  private sameName(e: any): never {
    const code = e?.code || e?.originalError?.code || e?.details?.originalError?.code;
    if (code === '23505') refuse(409, 'DESK_STOCK_SAME', 'An item with this name and strength is already on your shelf. Open it and add the new batch there. Nothing was saved.');
    throw e;
  }

  /** A new item, with its first batch when an amount is given: one form, one save. */
  async addItem(hospitalId: string, userId: string, input: any): Promise<string> {
    await this.assertPlan(hospitalId);
    const f = this.readItem(input);
    const first = blank(input?.quantity) ? null : this.readBatch(input, f.unitsPerPack);
    try {
      return await database.transaction(async (c: any) => {
        await c.query(`SELECT 1 FROM vet_hospitals WHERE id = $1 FOR UPDATE`, [hospitalId]);
        const pharmacyId = await this.store(c, hospitalId, userId);
        const id = (await c.query(
          `INSERT INTO pharmacy_medications (practice_id, name, generic_name, strength, unit, product_kind, is_vaccine, selling_price, tax_rate, min_stock_level, pack_name, units_per_pack,
                                             days_after_opening, is_controlled, withdrawal_milk_days, withdrawal_meat_days, manufacturer, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) RETURNING id`,
          [hospitalId, f.name, f.generic, f.strength, f.unit, f.kind === 'vaccine' ? 'medicine' : f.kind, f.kind === 'vaccine', f.price, f.tax, f.lowAt, f.packName, f.unitsPerPack,
            f.openDays, f.controlled, f.milk, f.meat, f.maker, userId])).rows[0].id;
        if (first) await this.putIn(c, hospitalId, pharmacyId, userId, { id, name: f.name, unit: f.unit, controlled: f.controlled }, first);
        return id;
      });
    } catch (e) { return this.sameName(e); }
  }

  /** The unit cannot change once something was counted in it: 10 tablets must not turn into 10 ml. */
  async changeItem(hospitalId: string, itemId: string, input: any): Promise<void> {
    await this.assertPlan(hospitalId);
    const f = this.readItem(input);
    try {
      await database.transaction(async (c: any) => {
        const m = await this.item(c, hospitalId, itemId);
        const moved = (await c.query(`SELECT 1 FROM pharmacy_stock_adjustments WHERE med_id = $1 LIMIT 1`, [itemId])).rows.length > 0;
        if (moved && (f.unit !== m.unit || f.controlled !== m.controlled)) {
          refuse(409, 'DESK_STOCK_UNIT_FIXED', 'This item was already counted, so its unit and its "controlled" mark cannot change. Add it again as a new item instead. Nothing was saved.');
        }
        await c.query(
          `UPDATE pharmacy_medications SET name = $2, generic_name = $3, strength = $4, unit = $5, product_kind = $6, is_vaccine = $7, selling_price = $8, tax_rate = $9, min_stock_level = $10,
                  pack_name = $11, units_per_pack = $12, days_after_opening = $13, is_controlled = $14, withdrawal_milk_days = $15, withdrawal_meat_days = $16, manufacturer = $17, updated_at = NOW()
            WHERE id = $1`,
          [itemId, f.name, f.generic, f.strength, f.unit, f.kind === 'vaccine' ? 'medicine' : f.kind, f.kind === 'vaccine', f.price, f.tax, f.lowAt, f.packName, f.unitsPerPack, f.openDays,
            f.controlled, f.milk, f.meat, f.maker]);
      });
    } catch (e) { this.sameName(e); }
  }

  private async item(c: any, hospitalId: string, itemId: unknown): Promise<any> {
    const m = isId(itemId) ? (await c.query(
      `SELECT id, name, unit, is_controlled AS controlled, units_per_pack::float8 AS "unitsPerPack", days_after_opening AS "openDays"
         FROM pharmacy_medications WHERE id = $1 AND practice_id = $2 AND is_active = true FOR UPDATE`, [itemId, hospitalId])).rows[0] : null;
    return m || notFound();
  }

  private readBatch(input: any, unitsPerPack: number | null): any {
    const amount = number(input?.quantity, 0);
    const quantity = milli(input?.inPacks === true && unitsPerPack ? amount * unitsPerPack : amount);
    if (!(quantity > 0) || quantity > MAX) badAmount();
    const expiry = isDay(input?.expiry) ? input.expiry : null;
    if (!expiry && !blank(input?.expiry)) badExpiry();
    return { quantity, expiry, batch: text(input?.batch, 100), supplier: text(input?.supplier, 200) };
  }

  private async putIn(c: any, hospitalId: string, pharmacyId: string, userId: string, m: any, b: any): Promise<void> {
    if (b.expiry && !(await c.query(`SELECT $1::date >= app_today() AS ok`, [b.expiry])).rows[0].ok) badExpiry();
    const inv = (await c.query(
      `INSERT INTO pharmacy_inventory (pharmacy_id, med_id, batch_number, quantity, unit, expiry_date, received_from, received_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [pharmacyId, m.id, b.batch, b.quantity, m.unit, b.expiry, b.supplier, userId])).rows[0].id;
    if (b.supplier) {
      await c.query(
        `INSERT INTO pharmacy_suppliers (practice_id, name, created_by) SELECT $1::uuid, $2::varchar, $3::uuid
          WHERE NOT EXISTS (SELECT 1 FROM pharmacy_suppliers WHERE practice_id = $1::uuid AND lower(name) = lower($2::varchar))`, [hospitalId, b.supplier, userId]);
    }
    await this.write(c, pharmacyId, userId, { itemId: m.id, batchId: inv, batch: b.batch, change: b.quantity, kind: 'add', reason: b.supplier });
    if (m.controlled) await ClinicPapersService.append(c, hospitalId, userId, { drug: m.name, unit: m.unit, kind: 'received', quantity: b.quantity, batch: b.batch });
  }

  private write(c: any, pharmacyId: string, userId: string, a: { itemId: string; batchId: string; batch: string | null; change: number; kind: string; reason?: string | null; visitId?: string }): Promise<any> {
    return c.query(
      `INSERT INTO pharmacy_stock_adjustments (pharmacy_id, med_id, inventory_id, batch_number, adjustment_qty, adjustment_type, reason, adjusted_by, visit_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [pharmacyId, a.itemId, a.batchId, a.batch, a.change, a.kind, a.reason || null, userId, a.visitId || null]);
  }

  async receive(hospitalId: string, itemId: string, userId: string, input: any): Promise<void> {
    await this.assertPlan(hospitalId);
    await database.transaction(async (c: any) => {
      await c.query(`SELECT 1 FROM vet_hospitals WHERE id = $1 FOR UPDATE`, [hospitalId]);
      const m = await this.item(c, hospitalId, itemId);
      await this.putIn(c, hospitalId, await this.store(c, hospitalId, userId), userId, m, this.readBatch(input, m.unitsPerPack));
    });
  }

  /** Out of date, broken, sent back, or a count that was wrong ("correct" sets what is really there). Always one batch, always with who. */
  async adjust(hospitalId: string, itemId: string, userId: string, input: any): Promise<void> {
    await this.assertPlan(hospitalId);
    const kind = String(input?.kind || ''); const reason = text(input?.reason, 300);
    if (!REMOVALS.includes(kind)) badAmount();
    if (kind === 'correct' && !reason) refuse(400, 'DESK_VISIT_REASON', 'Say in a few words why. Nothing was saved.');
    await database.transaction(async (c: any) => {
      await c.query(`SELECT 1 FROM vet_hospitals WHERE id = $1 FOR UPDATE`, [hospitalId]);
      const m = await this.item(c, hospitalId, itemId);
      const b = isId(input?.batchId) ? (await c.query(
        `SELECT id, pharmacy_id, batch_number, quantity::float8 AS quantity FROM pharmacy_inventory WHERE id = $1 AND med_id = $2 AND is_active = true FOR UPDATE`, [input.batchId, itemId])).rows[0] : null;
      if (!b) notFound();
      if (m.controlled && !(await this.isDoctor(c, hospitalId, userId))) this.doctorOnly(m);
      const amount = milli(number(input?.quantity, 0));
      const change = kind === 'correct' ? milli(amount - b.quantity) : -amount;
      if (change === 0) badAmount();
      if (b.quantity + change < 0) this.short(m, b.quantity);
      await c.query(`UPDATE pharmacy_inventory SET quantity = quantity + $2, updated_at = NOW() WHERE id = $1`, [b.id, change]);
      await this.write(c, b.pharmacy_id, userId, { itemId, batchId: b.id, batch: b.batch_number, change, kind, reason });
      if (m.controlled) {
        await ClinicPapersService.append(c, hospitalId, userId, kind === 'correct' || kind === 'return'
          ? { drug: m.name, unit: m.unit, kind: 'correction', quantity: change, batch: b.batch_number, reason: reason || 'Sent back to the supplier' }
          : { drug: m.name, unit: m.unit, kind: 'used', quantity: 0, wasted: amount, batch: b.batch_number, reason: reason || (kind === 'expire' ? 'Out of date' : 'Broken') });
      }
    });
  }

  /** A vial is good for only some days once it is opened: from this tap its discard date is kept, and after it the vial is not used any more. */
  async openBatch(hospitalId: string, itemId: string, batchId: string): Promise<void> {
    await this.assertPlan(hospitalId);
    await database.transaction(async (c: any) => {
      const m = await this.item(c, hospitalId, itemId);
      if (!m.openDays) refuse(400, 'DESK_STOCK_OPEN_DAYS', 'First say how many days this item is good for after opening: change the item and fill "Days after opening". Nothing was saved.');
      const r = isId(batchId) ? await c.query(
        `UPDATE pharmacy_inventory SET opened_on = COALESCE(opened_on, app_today()), discard_on = COALESCE(discard_on, app_today() + $3::int), updated_at = NOW()
          WHERE id = $1 AND med_id = $2 AND is_active = true RETURNING id`, [batchId, itemId, m.openDays]) : { rows: [] };
      if (!r.rows.length) notFound();
    });
  }

  /** Taken off the shelf list. Only an empty item can go; its history stays. */
  async removeItem(hospitalId: string, itemId: string): Promise<void> {
    await this.assertPlan(hospitalId);
    await database.transaction(async (c: any) => {
      const m = await this.item(c, hospitalId, itemId);
      const left = (await c.query(`SELECT COALESCE(SUM(quantity), 0)::float8 AS n FROM pharmacy_inventory WHERE med_id = $1 AND is_active = true`, [itemId])).rows[0].n;
      if (left > 0) {
        refuse(409, 'DESK_STOCK_NOT_EMPTY', `There is still ${left} ${m.unit} of ${m.name} on the shelf. Take it out first (out of date, broken or sent back), then remove the item. Nothing was changed.`,
          { left, unit: m.unit, name: m.name });
      }
      await c.query(`UPDATE pharmacy_medications SET is_active = false, updated_at = NOW() WHERE id = $1`, [itemId]);
    });
  }

  async history(hospitalId: string, itemId: string): Promise<any[]> {
    if (!isId(itemId)) return [];
    return (await database.query(
      `SELECT x.id, x.adjustment_type AS kind, x.adjustment_qty::float8 AS change, x.batch_number AS batch, x.reason, x.adjusted_at AS at, concat_ws(' ', u.first_name, u.last_name) AS by,
              v.receipt_no AS "receiptNo"
         FROM pharmacy_stock_adjustments x JOIN pharmacy_medications m ON m.id = x.med_id LEFT JOIN users u ON u.id = x.adjusted_by LEFT JOIN clinic_visits v ON v.id = x.visit_id
        WHERE m.practice_id = $1 AND x.med_id = $2 ORDER BY x.adjusted_at DESC LIMIT 100`, [hospitalId, itemId])).rows;
  }

  /** What today's prescriptions of this clinic for this animal ask for and the shelf has, so the desk taps instead of typing (VPR-083). */
  async forAnimal(hospitalId: string, animalId: string): Promise<any[]> {
    if (!isId(animalId)) return [];
    const [rx, items] = await Promise.all([
      database.query(
        `SELECT medications FROM prescriptions WHERE animal_id = $1 AND practice_id = $2 AND is_active = true AND ((created_at AT TIME ZONE 'UTC') AT TIME ZONE app_timezone())::date = app_today()`,
        [animalId, hospitalId]),
      database.query(`SELECT ${ITEM} FROM pharmacy_medications m WHERE m.practice_id = $1 AND m.is_active = true`, [hospitalId]),
    ]);
    const names: string[] = rx.rows.flatMap((p: any) => (Array.isArray(p.medications) ? p.medications : []).map((l: any) => String(l?.name || '')));
    return matchPrescribed(names, items.rows);
  }

  private async isDoctor(c: any, hospitalId: string, userId: string): Promise<boolean> {
    return (await c.query(
      `SELECT 1 FROM vet_hospitals h WHERE h.id = $1 AND (h.owner_id = $2 OR EXISTS (
         SELECT 1 FROM hospital_doctors d WHERE d.hospital_id = h.id AND d.doctor_id = $2 AND d.is_active = true AND (d.ends_at IS NULL OR d.ends_at > NOW())))`,
      [hospitalId, userId])).rows.length > 0;
  }
  private short(m: any, left: number): never {
    return refuse(409, 'DESK_STOCK_SHORT', `Only ${left} ${m.unit} of ${m.name} can be used from the shelf. Make the amount smaller, or add the new batch in Stock first. Nothing was saved.`,
      { left, unit: m.unit, name: m.name });
  }
  private doctorOnly(m: any): never {
    return refuse(403, 'DESK_STOCK_CONTROLLED', `${m.name} is a controlled medicine, so only a doctor of the clinic can give it out or count it. Ask the doctor to save this. Nothing was saved.`, { name: m.name });
  }

  /** Inside the receipt's own save: the shelf goes down with the receipt or not at all. An opened vial first, then the batch that expires first. */
  async takeForVisit(c: any, hospitalId: string, visitId: string, userId: string, wants: Taken[], animalId: string): Promise<void> {
    if (!wants.length) return;
    await this.assertPlan(hospitalId);
    for (const w of [...wants].sort((a, b) => a.itemId.localeCompare(b.itemId))) {
      const m = await this.item(c, hospitalId, w.itemId);
      if (m.controlled && !(await this.isDoctor(c, hospitalId, userId))) this.doctorOnly(m);
      const batches = (await c.query(
        `SELECT i.id, i.pharmacy_id, i.batch_number AS batch, i.quantity::float8 AS quantity FROM pharmacy_inventory i
          WHERE i.med_id = $1 AND ${USABLE} ORDER BY i.opened_on NULLS LAST, i.expiry_date NULLS LAST, i.received_at FOR UPDATE`, [w.itemId])).rows;
      const plan = splitOverBatches<any>(w.quantity, batches);
      if (!plan) return this.short(m, milli(batches.reduce((n: number, b: any) => n + b.quantity, 0)));
      for (const p of plan) {
        await c.query(`UPDATE pharmacy_inventory SET quantity = quantity - $2, updated_at = NOW() WHERE id = $1`, [p.batch.id, p.take]);
        await this.write(c, p.batch.pharmacy_id, userId, { itemId: w.itemId, batchId: p.batch.id, batch: p.batch.batch, change: -p.take, kind: 'dispense', visitId });
        if (m.controlled) await ClinicPapersService.append(c, hospitalId, userId, { drug: m.name, unit: m.unit, kind: 'used', quantity: p.take, batch: p.batch.batch, animalId });
      }
    }
  }

  /** A cancelled receipt puts back exactly what it took, batch by batch. */
  async putBack(c: any, hospitalId: string, visitId: string, userId: string, reason: string): Promise<void> {
    const took = (await c.query(
      `SELECT x.pharmacy_id, x.med_id, x.inventory_id, x.batch_number, x.adjustment_qty::float8 AS change, m.name, m.unit, m.is_controlled
         FROM pharmacy_stock_adjustments x JOIN pharmacy_medications m ON m.id = x.med_id
        WHERE x.visit_id = $1 AND m.practice_id = $2 AND x.adjustment_type = 'dispense' AND x.inventory_id IS NOT NULL ORDER BY x.med_id`, [visitId, hospitalId])).rows;
    for (const x of took) {
      await c.query(`UPDATE pharmacy_inventory SET quantity = quantity + $2, updated_at = NOW() WHERE id = $1`, [x.inventory_id, -x.change]);
      await this.write(c, x.pharmacy_id, userId, { itemId: x.med_id, batchId: x.inventory_id, batch: x.batch_number, change: -x.change, kind: 'return', reason, visitId });
      if (x.is_controlled) await ClinicPapersService.append(c, hospitalId, userId, { drug: x.name, unit: x.unit, kind: 'correction', quantity: -x.change, batch: x.batch_number, reason });
    }
  }

  /** Vaccines a vet can give from the shelves of the clinics they work at outside a network, so the vaccination form fills batch and expiry (VPR-088). */
  async myVaccines(userId: string): Promise<any[]> {
    return (await database.query(
      `SELECT i.id AS "batchId", m.id AS "itemId", m.name, m.manufacturer, i.batch_number AS batch, i.expiry_date::text AS expiry, i.quantity::float8 AS "left", h.name AS clinic
         FROM vet_hospitals h JOIN pharmacy_medications m ON m.practice_id = h.id AND m.is_active = true AND m.is_vaccine = true
         JOIN pharmacy_inventory i ON i.med_id = m.id AND ${USABLE}
        WHERE h.is_active = true AND (h.owner_id = $1 OR EXISTS (SELECT 1 FROM hospital_doctors d WHERE d.hospital_id = h.id AND d.doctor_id = $1 AND d.is_active = true AND (d.ends_at IS NULL OR d.ends_at > NOW())))
        ORDER BY lower(m.name), i.expiry_date NULLS LAST LIMIT 200`, [userId])).rows;
  }

  /** For the day report: what the controlled medicines and the shelf did that day (VPR-107). */
  async dayFacts(hospitalId: string, day: string): Promise<{ controlledUsed: number; expiringSoon: number; low: number }> {
    const r = (await database.query(
      `SELECT (SELECT COUNT(*) FROM clinic_drug_register d WHERE d.hospital_id = $1 AND d.kind = 'used' AND app_date(d.recorded_at) = $2::date)::int AS "controlledUsed",
              (SELECT COUNT(DISTINCT i.med_id) FROM pharmacy_inventory i JOIN pharmacy_medications m ON m.id = i.med_id
                WHERE m.practice_id = $1 AND m.is_active = true AND i.is_active = true AND i.quantity > 0 AND LEAST(i.expiry_date, i.discard_on) <= $2::date + 30)::int AS "expiringSoon",
              (SELECT COUNT(*) FROM pharmacy_medications m WHERE m.practice_id = $1 AND m.is_active = true AND m.min_stock_level > 0
                  AND COALESCE((SELECT SUM(i.quantity) FROM pharmacy_inventory i WHERE i.med_id = m.id AND ${USABLE}), 0) <= m.min_stock_level)::int AS low`, [hospitalId, day])).rows[0];
    return r;
  }

  /** Once a week at most: the owner hears what runs low and what goes out of date in the next 30 days. */
  async tellOwners(): Promise<number> {
    const r = await database.query(
      `WITH n AS (
         SELECT m.practice_id AS clinic,
                COUNT(*) FILTER (WHERE m.min_stock_level > 0 AND COALESCE((SELECT SUM(i.quantity) FROM pharmacy_inventory i WHERE i.med_id = m.id AND ${USABLE}), 0) <= m.min_stock_level)::int AS low,
                COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM pharmacy_inventory i WHERE i.med_id = m.id AND i.is_active = true AND i.quantity > 0
                                                  AND LEAST(i.expiry_date, i.discard_on) <= app_today() + 30))::int AS expiring
           FROM pharmacy_medications m WHERE m.practice_id IS NOT NULL AND m.is_active = true GROUP BY m.practice_id)
       SELECT n.*, h.owner_id AS owner, h.name FROM n JOIN vet_hospitals h ON h.id = n.clinic AND h.is_active = true
        WHERE (n.low > 0 OR n.expiring > 0) AND h.owner_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM notifications x WHERE x.user_id = h.owner_id AND x.metadata->>'reminder' = 'clinic_stock' AND x.metadata->>'hospitalId' = h.id::text
                             AND x.created_at > NOW() - INTERVAL '7 days')`);
    let told = 0;
    for (const c of r.rows) {
      if (!(await ClinicPlanService.hasStock(c.clinic))) continue;
      const params = { clinic: c.name, low: c.low, expiring: c.expiring };
      await NotificationService.createNotification(c.owner, 'system', `Stock at ${c.name}`,
        `${c.low} items are running low and ${c.expiring} go out of date within 30 days. Open Stock to see which.`, 'in_app',
        { type: 'clinic_stock', reminder: 'clinic_stock', hospitalId: c.clinic, i18n: { title: { code: 'NOTIF_STOCK_TITLE', params }, body: { code: 'NOTIF_STOCK_BODY', params } } });
      told++;
    }
    return told;
  }
}

export default new ClinicStockService();
