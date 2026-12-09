import database from '../../utils/database';
import { farmRule } from './FarmRules';
import { placeNames } from './PlacesService';

/**
 * NUT-233 "Feed price near you" (owner decision 2026-12-08): the middle price per kg that farms in the same district
 * paid for the same library feed, from their own recorded purchases (Feed Inventory > Buy, FeedInventoryService.restock).
 *
 * Privacy (both reviewers): each owner counts once - their own middle price first, then the middle across owners - so a
 * farmer who buys often does not set the price; only OTHER owners are counted (your own buying never shows back to you);
 * a price is shown only when at least farm.price.min_owners owners bought it (never below 3); only months are shown,
 * never days. A price far from the rest (a bag price typed against kg) is left out: more than 5x from the middle.
 */
export interface NearPrice { ingredientId: string; pricePerKg: number; owners: number; fromMonth: string; toMonth: string }
export interface NearPrices { district: string | null; districtPlace?: ReturnType<typeof placeNames>; days: number; minOwners: number; items: NearPrice[] }

class FeedPriceService {
  async nearYou(enterpriseId: string, ingredientIds: string[]): Promise<NearPrices> {
    const days = await farmRule('farm.price.days');
    const minOwners = await farmRule('farm.price.min_owners');
    const me = (await database.query(`SELECT e.district_code, e.district, e.owner_id, d.label_hi, d.label_kn, d.label_ml, d.label_ta, d.label_te
                                         FROM enterprises e LEFT JOIN master_districts d ON d.code = e.district_code WHERE e.id = $1`, [enterpriseId])).rows[0];
    const ids = [...new Set(ingredientIds.filter(id => /^[0-9a-f-]{36}$/i.test(id)))].slice(0, 200);
    // A district typed before the official list (no code) is treated as none: the farm is asked to pick it from the list.
    if (!me?.district_code) return { district: null, days, minOwners, items: [] };
    const districtPlace = placeNames(me.district, me, '');
    if (!ids.length) return { district: me.district || null, districtPlace, days, minOwners, items: [] };
    const r = await database.query(
      `WITH buys AS (
         SELECT fr.ingredient_id, e.owner_id, fr.transaction_date, fr.amount / fr.feed_kg AS per_kg
           FROM financial_records fr
           JOIN enterprises e ON e.id = fr.enterprise_id
          WHERE fr.reference_type = 'feed_restock' AND fr.record_type = 'expense'
            AND fr.feed_kg > 0 AND fr.amount > 0 AND fr.ingredient_id = ANY($2::uuid[])
            AND fr.currency = COALESCE(LEFT((SELECT value FROM system_settings WHERE key = 'payment.currency'), 3), 'INR')
            AND e.district_code = $1 AND e.owner_id <> $3 AND e.is_active = true
            AND fr.transaction_date > app_today() - $4::int AND fr.transaction_date <= app_today()),
       mid AS (
         SELECT ingredient_id, percentile_cont(0.5) WITHIN GROUP (ORDER BY per_kg) AS m FROM buys GROUP BY ingredient_id),
       kept AS (
         SELECT b.* FROM buys b JOIN mid ON mid.ingredient_id = b.ingredient_id
          WHERE b.per_kg BETWEEN mid.m / 5 AND mid.m * 5),
       per_owner AS (
         SELECT ingredient_id, owner_id, percentile_cont(0.5) WITHIN GROUP (ORDER BY per_kg) AS p,
                MIN(transaction_date) AS first_on, MAX(transaction_date) AS last_on
           FROM kept GROUP BY ingredient_id, owner_id)
       SELECT ingredient_id, COUNT(*)::int AS owners,
              percentile_cont(0.5) WITHIN GROUP (ORDER BY p) AS price,
              to_char(MIN(first_on), 'YYYY-MM') AS from_month, to_char(MAX(last_on), 'YYYY-MM') AS to_month
         FROM per_owner GROUP BY ingredient_id HAVING COUNT(*) >= $5`,
      [me.district_code, ids, me.owner_id, days, minOwners]);
    return {
      district: me.district || null, districtPlace, days, minOwners,
      items: r.rows.map((x: any) => ({
        ingredientId: x.ingredient_id, pricePerKg: Math.round(Number(x.price) * 100) / 100, owners: Number(x.owners),
        fromMonth: x.from_month, toMonth: x.to_month,
      })),
    };
  }
}

export default new FeedPriceService();
