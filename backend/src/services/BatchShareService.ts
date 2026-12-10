import crypto from 'crypto';
import database from '../utils/database';
import PlacesService from './farm/PlacesService';
import supplyChainService from './SupplyChainService';
import FarmAccessService, { type Actor } from './FarmAccessService';
import { CodedError, WithdrawalConfirmError } from '../utils/errors';

/**
 * Sharing a product batch with a buyer (EN-01, ORPH-136). One share per batch; the same link comes back if it is shared
 * again. The public answer is built field by field from an allow list - never by passing a row through.
 */

/** Steps a buyer may see (TRC-011), including the older words for the same thing. Anything else stays private. */
const PUBLIC_STEPS: Record<string, string> = {
  collected: 'collected', chilled: 'chilled', processed: 'processed', packed: 'packed', dispatched: 'dispatched', delivered: 'delivered',
  packaging: 'packed', shipping: 'dispatched', shipment: 'dispatched', delivery: 'delivered',
};

const unknown = () => new CodedError(404, 'TRC_UNKNOWN', 'We could not find this batch. Check the code.');
const stopped = () => new CodedError(410, 'TRC_STOPPED', 'The farm is no longer sharing this batch.');

const day = (v: unknown): string | null => {
  if (!v) return null;
  if (typeof v === 'string') return v.slice(0, 10);
  const d = v as Date;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

class BatchShareService {
  private async batch(batchId: string): Promise<any> {
    const r = await database.query(
      `SELECT pb.*, TO_CHAR(pb.production_date, 'YYYY-MM-DD') AS made_on, TO_CHAR(pb.expiry_date, 'YYYY-MM-DD') AS use_by,
              e.name AS farm_name, e.district, e.district_code, e.state, e.is_active AS farm_active, u.is_active AS owner_active, u.account_status AS owner_status
         FROM product_batches pb
         JOIN enterprises e ON e.id = pb.enterprise_id
         JOIN users u ON u.id = e.owner_id
        WHERE pb.id = $1`, [batchId]);
    if (!r.rows[0]) throw unknown();
    return r.rows[0];
  }

  private hasSource(b: any): boolean {
    return !!(b.source_group_id || b.source_all_animals || (b.source_animal_ids || []).length);
  }

  /** The same withdrawal check a new batch passes, asked again with no way to confirm past it. */
  private async held(b: any, userId: string): Promise<boolean> {
    try {
      await supplyChainService.checkBatchWithdrawal({
        enterpriseId: b.enterprise_id, productType: b.product_type, sourceGroupId: b.source_group_id,
        sourceAnimalIds: b.source_animal_ids || [], sourceAll: b.source_all_animals,
      }, b.made_on || day(b.created_at)!, userId);
      return false;
    } catch (err) {
      if (err instanceof WithdrawalConfirmError) return true;
      throw err;
    }
  }

  private async publicView(b: any): Promise<Record<string, unknown>> {
    const events = await database.query(
      `SELECT event_type, TO_CHAR(event_date, 'YYYY-MM-DD') AS on_day FROM traceability_events WHERE batch_id = $1 ORDER BY event_date ASC`, [b.id]);
    return {
      product: b.product_type,
      batchNumber: b.batch_number,
      productionDate: b.made_on || null,
      useByDate: b.use_by || null,
      farmName: b.farm_name,
      district: b.district || null,
      state: b.state || null,
      recalled: b.status === 'recalled',
      steps: events.rows.filter((e: any) => PUBLIC_STEPS[e.event_type]).map((e: any) => ({ type: PUBLIC_STEPS[e.event_type], date: e.on_day })),
    };
  }

  /** What the farm's share sheet shows: the exact page a buyer would see, and anything standing in the way. */
  async status(batchId: string, actor: Actor): Promise<any> {
    const b = await this.batch(batchId);
    const s = await database.query(`SELECT public_code, stopped_at FROM batch_shares WHERE batch_id = $1`, [batchId]);
    const share = s.rows[0];
    const blocked = !this.hasSource(b) ? 'TRC_NO_SOURCE' : await this.held(b, actor.userId) ? 'TRC_WITHDRAWAL' : null;
    return {
      published: !!share && !share.stopped_at,
      code: share && !share.stopped_at ? share.public_code : null,
      blocked,
      needsDistrict: !b.district_code,
      district: b.district || null,
      mayPublish: await FarmAccessService.can(b.enterprise_id, actor, 'manage_farm'),
      preview: await this.publicView(b),
    };
  }

  private async assertMayPublish(enterpriseId: string, actor: Actor): Promise<void> {
    if (!(await FarmAccessService.can(enterpriseId, actor, 'manage_farm'))) {
      throw new CodedError(403, 'TRC_PUBLISH_ROLE', 'Only the farm owner or a manager can share a batch with buyers or stop sharing it.');
    }
  }

  async publish(batchId: string, place: { stateCode?: number | null; districtCode?: number | null } | null | undefined, actor: Actor): Promise<any> {
    const b = await this.batch(batchId);
    await this.assertMayPublish(b.enterprise_id, actor);
    if (!this.hasSource(b)) throw new CodedError(400, 'TRC_NO_SOURCE', 'This batch does not say which animals it came from, so it cannot be shared. Make a new batch and choose its source.');
    if (await this.held(b, actor.userId)) throw new CodedError(409, 'TRC_WITHDRAWAL', 'This batch was collected during a medicine withdrawal, so it cannot be shared with buyers.');
    // The district is the farm's own, chosen from the official list (migration 090); choosing it here saves it on the farm.
    if (place?.districtCode) {
      const p = await PlacesService.resolve(place.stateCode ?? null, place.districtCode);
      await database.query(
        `UPDATE enterprises SET state_code = $2, state = $3, district_code = $4, district = $5, updated_at = NOW() WHERE id = $1`,
        [b.enterprise_id, p.stateCode, p.state, p.districtCode, p.district]);
    } else if (!b.district_code) {
      throw new CodedError(400, 'TRC_DISTRICT_NEEDED', 'Enter the district your farm is in. Buyers see the district, never your address.');
    }
    await database.query(
      `INSERT INTO batch_shares (batch_id, enterprise_id, public_code, published_by) VALUES ($1, $2, $3, $4)
       ON CONFLICT (batch_id) DO UPDATE SET stopped_at = NULL, stopped_by = NULL, published_at = NOW(), published_by = EXCLUDED.published_by`,
      [batchId, b.enterprise_id, crypto.randomBytes(12).toString('hex'), actor.userId]);
    return this.status(batchId, actor);
  }

  async stop(batchId: string, actor: Actor): Promise<any> {
    const b = await this.batch(batchId);
    await this.assertMayPublish(b.enterprise_id, actor);
    await database.query(`UPDATE batch_shares SET stopped_at = NOW(), stopped_by = $2 WHERE batch_id = $1 AND stopped_at IS NULL`, [batchId, actor.userId]);
    return this.status(batchId, actor);
  }

  /** The buyer's page. No sign-in; stops the moment sharing stops, the farm or its owner is closed, or the check fails. */
  async publicByCode(code: string): Promise<Record<string, unknown>> {
    if (!/^[0-9a-f]{24}$/.test(code)) throw unknown();
    const s = await database.query(`SELECT batch_id, stopped_at FROM batch_shares WHERE public_code = $1`, [code]);
    if (!s.rows[0]) throw unknown();
    if (s.rows[0].stopped_at) throw stopped();
    const b = await this.batch(s.rows[0].batch_id);
    if (!b.farm_active || !b.owner_active || b.owner_status !== 'active') throw stopped();
    if (!this.hasSource(b) || await this.held(b, '')) throw stopped();
    return this.publicView(b);
  }
}

export default new BatchShareService();
