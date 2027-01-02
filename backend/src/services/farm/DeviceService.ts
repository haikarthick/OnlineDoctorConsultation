import crypto from 'crypto';
import database from '../../utils/database';
import logger from '../../utils/logger';
import { CodedError } from '../../utils/errors';
import NotificationService from '../NotificationService';
import FarmRecordService from '../FarmRecordService';
import FarmProfileService from '../FarmProfileService';
import { kgPerUnit } from '../FeedInventoryService';
import { farmRule, farmSwitch } from './FarmRules';
import { isOpenHold } from '../withdrawal/withdrawalMath';

/**
 * Devices that send their own readings (owner decision 2026-12-08, NUT-240 to NUT-244). The farm owner or manager adds
 * a device on the Sensors screen and gets a key ONCE; the device (or its gateway) sends key + value + time to one web
 * address, with no login. The key can do one thing only - add a reading to that one device - and only its SHA-256 is
 * stored. Everything else (which farm, animal, group, feed) comes from the device's own record, never from the message.
 *
 *   milk_meter  -> that day's milk in Daily records for its animal or group (am before 12:00 India time, pm after)
 *   feed_scale  -> a feed entry for its feed (and animal / group / whole farm), taken out of stock as usual
 *   pond_thermometer -> the day's water temperature (Water quality) for its pond group; the latest reading stands
 *   anything else (thermometer, humidity ...) stays a sensor reading; outside its safe range the farm is told once per
 *   episode, in words that never diagnose.
 * Readings for the same slot add up; a person's figure for that slot wins (FarmRecordService.saveFromDevice).
 */
export const RECORD_DEVICE_TYPES: Record<string, 'milk' | 'feed' | 'water_quality'> = { milk_meter: 'milk', feed_scale: 'feed', pond_thermometer: 'water_quality' };
/**
 * The units each record device may send, from a list (never free text): milk in L, kg or ml; feed in kg or g;
 * water temperature in °C or °F. Anything else would be read as litres or kg and record a wrong amount.
 */
export const DEVICE_UNITS: Record<'milk' | 'feed' | 'water_quality', string[]> = { milk: ['L', 'kg', 'ml'], feed: ['kg', 'g'], water_quality: ['°C', '°F'] };
const unitOf = (u: unknown) => String(u || '').trim().toLowerCase();
/** A thermometer that says °F is turned into °C, the unit Water quality is kept in. */
const toCelsius = (value: number, unit: unknown) => (unitOf(unit) === '°f' ? (value - 32) * 5 / 9 : value);
/** The amount in the record's own unit: milk in litres, feed in kg. */
function toRecordUnit(kind: 'milk' | 'feed', amount: number, unit: unknown): number {
  const u = unitOf(unit);
  if (kind === 'milk' && u === 'kg') return amount / 1.03;
  if (kind === 'milk' && u === 'ml') return amount / 1000;
  if (kind === 'feed' && u === 'g') return amount / 1000;
  return amount;
}
const FARM_ROLES = ['owner', 'manager', 'supervisor'];
/** A device clock more than this far from ours (or ahead of it) is not trusted: the time we received it is used. */
const CLOCK_SLACK_MS = 3 * 3600 * 1000;
const FUTURE_SLACK_MS = 5 * 60 * 1000;

const hashKey = (key: string) => crypto.createHash('sha256').update(key).digest('hex');

async function farmPeople(enterpriseId: string, roles: string[] = FARM_ROLES): Promise<string[]> {
  const r = await database.query(
    `SELECT owner_id AS id FROM enterprises WHERE id = $1
     UNION SELECT user_id FROM enterprise_members WHERE enterprise_id = $1 AND is_active = true AND role = ANY($2::text[])`,
    [enterpriseId, roles]);
  return r.rows.map((x: any) => x.id).filter(Boolean);
}

async function tell(userIds: string[], dedupeKey: string, title: string, message: string, meta: Record<string, unknown>): Promise<void> {
  for (const userId of [...new Set(userIds)]) {
    const seen = await database.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND metadata->>'dedupeKey' = $2 LIMIT 1`, [userId, dedupeKey]);
    if (seen.rows.length) continue;
    await NotificationService.createNotification(userId, 'system', title, message, 'in_app', { ...meta, dedupeKey });
  }
}

class DeviceService {
  /** A new key for the device (the old one stops working at once). Returned once, never stored. */
  async issueKey(sensorId: string, userId: string): Promise<{ key: string; address: string }> {
    const s = (await database.query(`SELECT id, sensor_type, animal_id, group_id, feed_id, unit FROM iot_sensors WHERE id = $1`, [sensorId])).rows[0];
    if (!s) throw new CodedError(404, 'DEVICE_NOT_FOUND', 'That device is not on this farm any more. Refresh the page.');
    await this.checkBinding(s);
    const key = `vk_${crypto.randomBytes(24).toString('base64url')}`;
    await database.query(
      `UPDATE iot_sensors SET key_hash = $2, key_set_at = NOW(), status = 'active', created_by = COALESCE(created_by, $3), updated_at = NOW() WHERE id = $1`,
      [sensorId, hashKey(key), userId]);
    logger.info('Device key issued', { sensorId, userId });
    return { key, address: '/api/v1/device-readings' };
  }

  /** "Stop device": its key stops working; its readings and the records they made stay. */
  async stop(sensorId: string): Promise<void> {
    const r = await database.query(`UPDATE iot_sensors SET key_hash = NULL, status = 'inactive', updated_at = NOW() WHERE id = $1`, [sensorId]);
    if (!r.rowCount) throw new CodedError(404, 'DEVICE_NOT_FOUND', 'That device is not on this farm any more. Refresh the page.');
  }

  /** A milk meter needs an animal or a group; a feed scale needs its feed. Checked when the device is set up. */
  assertRecordBinding(s: { sensor_type?: string; animal_id?: string | null; group_id?: string | null; feed_id?: string | null; unit?: string | null }): void {
    const kind = RECORD_DEVICE_TYPES[String(s.sensor_type || '')];
    if (kind && s.unit && !DEVICE_UNITS[kind].some(u => unitOf(u) === unitOf(s.unit))) {
      throw new CodedError(400, 'DEVICE_UNIT', `Choose the unit this device sends from the list: ${DEVICE_UNITS[kind].join(', ')}.`, { units: DEVICE_UNITS[kind].join(', ') });
    }
    if (kind === 'milk' && !s.animal_id && !s.group_id) {
      throw new CodedError(400, 'DEVICE_MILK_NEEDS_SUBJECT', 'Choose the animal or the group this milk meter measures.');
    }
    if (kind === 'feed' && !s.feed_id) {
      throw new CodedError(400, 'DEVICE_SCALE_NEEDS_FEED', 'Choose which feed this scale weighs, from Feed Inventory.');
    }
    if (kind === 'water_quality' && !s.group_id) {
      throw new CodedError(400, 'DEVICE_POND_NEEDS_GROUP', 'Choose the pond or tank (group) this thermometer is in.');
    }
  }

  /**
   * The checks above, plus what needs the database: a milk meter only on an animal or group that gives milk (the same
   * rule as a person's milk entry); a pond thermometer only on a group that keeps Water quality (fish, shrimp ...);
   * a feed scale only on a feed whose kg per unit is known, so its readings can always be taken out of stock.
   */
  async checkBinding(s: { sensor_type?: string; animal_id?: string | null; group_id?: string | null; feed_id?: string | null; unit?: string | null }): Promise<void> {
    this.assertRecordBinding(s);
    const kind = RECORD_DEVICE_TYPES[String(s.sensor_type || '')];
    if (kind === 'feed') {
      const f = (await database.query(`SELECT feed_name, unit, kg_per_unit FROM feed_inventory WHERE id = $1 AND is_active = true`, [s.feed_id])).rows[0];
      if (!f) throw new CodedError(400, 'DEVICE_SCALE_NEEDS_FEED', 'Choose which feed this scale weighs, from Feed Inventory.');
      if (!kgPerUnit(f)) {
        throw new CodedError(400, 'DEVICE_SCALE_FEED_KG', `Say how many kg one ${f.unit} of ${f.feed_name} weighs (Feed Inventory > Edit), then add the scale.`, { unit: String(f.unit), feed: String(f.feed_name) });
      }
      return;
    }
    if (kind !== 'milk' && kind !== 'water_quality') return;
    const subject = s.animal_id
      ? (await database.query(`SELECT a.species, a.animal_class, a.gender, g.management_mode, g.group_type FROM animals a LEFT JOIN animal_groups g ON g.id = a.group_id WHERE a.id = $1 AND a.is_active IS NOT FALSE`, [s.animal_id])).rows[0]
      : (await database.query(`SELECT species, NULL AS animal_class, NULL AS gender, management_mode, group_type FROM animal_groups WHERE id = $1 AND is_active IS NOT FALSE`, [s.group_id])).rows[0];
    const asAnimal = kind === 'milk' && !!s.animal_id;
    try {
      if (!subject) throw new Error('no subject');
      await FarmProfileService.assertRecordTypeAllowed({ speciesCode: subject.species, animalClass: subject.animal_class, gender: subject.gender,
        managementMode: asAnimal ? 'individual' : subject.management_mode, groupType: subject.group_type }, kind, asAnimal ? 'animal' : 'group');
    } catch {
      if (kind === 'milk') throw new CodedError(400, 'DEVICE_MILK_NOT_HERE', 'Milk is recorded only for an animal or group that gives milk. Choose a milking animal or herd.');
      throw new CodedError(400, 'DEVICE_POND_NOT_WATER', 'Water temperature is kept only for a pond or tank group (fish, shrimp and the like). Choose that group.');
    }
  }

  /**
   * POST /device-readings. Answers in plain words a device installer can read; never says whether some other key exists.
   */
  async intake(key: unknown, body: { value?: unknown; recordedAt?: unknown; unit?: unknown }): Promise<{ saved: boolean; duplicate?: boolean; record?: { counted: boolean; withdrawalHeld: boolean } }> {
    if (!(await farmSwitch('farm.device.intake.enabled'))) {
      throw new CodedError(503, 'DEVICE_INTAKE_OFF', 'Devices are switched off on this app for now. Readings were not saved; try again later.');
    }
    const k = typeof key === 'string' ? key.trim() : '';
    const s = k.length >= 20 && k.length <= 100
      ? (await database.query(
          `SELECT s.*, e.is_active AS farm_active FROM iot_sensors s JOIN enterprises e ON e.id = s.enterprise_id
            WHERE s.key_hash = $1`, [hashKey(k)])).rows[0]
      : null;
    if (!s || s.status !== 'active' || s.farm_active === false) {
      throw new CodedError(401, 'DEVICE_KEY_UNKNOWN', 'This device key is not active. Ask the farm owner for the key shown on the Sensors screen.');
    }
    const value = Number(body.value);
    if (body.value === null || body.value === undefined || body.value === '' || !Number.isFinite(value)) {
      throw new CodedError(400, 'DEVICE_VALUE', 'Send the reading as a number in "value".');
    }
    const perMinute = await farmRule('farm.device.max_per_minute');
    const recent = await database.query(
      `SELECT COUNT(*)::int AS n FROM sensor_readings WHERE sensor_id = $1 AND (metadata->>'via') = 'device' AND (metadata->>'receivedAt')::timestamptz > NOW() - INTERVAL '1 minute'`, [s.id]);
    if (recent.rows[0].n >= perMinute) {
      throw new CodedError(429, 'DEVICE_TOO_MANY', 'This device sent too many readings in the last minute. Wait a minute and send again.');
    }
    // What the device writes to must still be on the farm (an animal sold or dead, a group or feed removed): never
    // let a milk meter fall back to "the whole farm" or a scale write a feed entry with no feed.
    if (RECORD_DEVICE_TYPES[String(s.sensor_type)]) {
      try { await this.checkBinding(s); } catch {
        throw new CodedError(409, 'DEVICE_SETUP_CHANGED', 'What this device measures is no longer on the farm (an animal, group or feed was removed or changed). The farm owner sets it up again on the Sensors screen.');
      }
    }
    // The device's own clock when it is believable; otherwise the time we received it.
    const now = Date.now();
    const claimed = typeof body.recordedAt === 'string' || typeof body.recordedAt === 'number' ? new Date(body.recordedAt as any).getTime() : NaN;
    const at = Number.isFinite(claimed) && claimed <= now + FUTURE_SLACK_MS && claimed >= now - CLOCK_SLACK_MS ? new Date(claimed) : new Date(now);
    const usedDeviceClock = at.getTime() !== now;

    const ins = await database.query(
      `INSERT INTO sensor_readings (sensor_id, enterprise_id, value, unit, is_anomaly, anomaly_type, metadata, recorded_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)
       ON CONFLICT (sensor_id, recorded_at) WHERE (metadata->>'via') = 'device' DO NOTHING
       RETURNING id`,
      [s.id, s.enterprise_id, value, s.unit || null,
       (s.min_threshold != null && value < +s.min_threshold) || (s.max_threshold != null && value > +s.max_threshold),
       s.min_threshold != null && value < +s.min_threshold ? 'below_min' : s.max_threshold != null && value > +s.max_threshold ? 'above_max' : null,
       JSON.stringify({ via: 'device', receivedAt: new Date(now).toISOString(), deviceClock: usedDeviceClock }), at.toISOString()]);
    if (!ins.rows[0]) return { saved: false, duplicate: true };
    await database.query(`UPDATE iot_sensors SET last_reading_at = NOW(), quiet_noted_on = NULL, updated_at = NOW() WHERE id = $1`, [s.id]);

    await this.checkRange(s, value);
    const kind = RECORD_DEVICE_TYPES[String(s.sensor_type)];
    if (!kind) return { saved: true };
    if (kind === 'water_quality') {
      if (!s.group_id) return { saved: true };
      const day = (await database.query(`SELECT (($1::timestamptz) AT TIME ZONE app_timezone())::date::text AS day`, [at.toISOString()])).rows[0].day;
      const w = await FarmRecordService.saveWaterTempFromDevice(
        { id: s.id, enterpriseId: s.enterprise_id, groupId: s.group_id }, Math.round(toCelsius(value, s.unit) * 10) / 10, day, at.toISOString());
      return { saved: true, record: { counted: w.counted, withdrawalHeld: false } };
    }

    // How much this reading adds. Only a milk meter may send a running total (it counts up and resets to zero for the
    // next milking): the step since the last reading counts, and after a reset the new figure is all new milk. A feed
    // scale always sends what it weighed out (a bin load cell that counts DOWN would record refills as feeding).
    let amount = value;
    const lastTotal = s.last_total === null || s.last_total === undefined ? null : Number(s.last_total);
    const runningTotal = kind === 'milk' && s.reading_kind === 'running_total';
    if (runningTotal) {
      amount = lastTotal === null ? 0 : value < lastTotal ? value : value - lastTotal;
      await database.query(`UPDATE iot_sensors SET last_total = $2 WHERE id = $1`, [s.id, value]);
    }
    amount = toRecordUnit(kind, amount, s.unit);
    if (!(amount > 0)) return { saved: true };

    const place = (await database.query(
      `SELECT (($1::timestamptz) AT TIME ZONE app_timezone())::date::text AS day,
              EXTRACT(HOUR FROM ($1::timestamptz) AT TIME ZONE app_timezone())::int AS hour`, [at.toISOString()])).rows[0];
    let out;
    try {
      out = await FarmRecordService.saveFromDevice(
        { id: s.id, enterpriseId: s.enterprise_id, animalId: s.animal_id, groupId: s.group_id, feedId: s.feed_id, recordType: kind },
        Math.round(amount * 1000) / 1000, place.day, place.hour < 12 ? 'am' : 'pm');
    } catch (err) {
      // Not saved into Daily records: take the reading back out of the log so the device can send it again.
      await database.query(`DELETE FROM sensor_readings WHERE id = $1`, [ins.rows[0].id]);
      if (runningTotal) await database.query(`UPDATE iot_sensors SET last_total = $2 WHERE id = $1`, [s.id, lastTotal]);
      throw err;
    }
    if (out.withdrawalHeld) await this.tellWithdrawalMilk(s, place.day, out.until);
    return { saved: true, record: { counted: out.counted, withdrawalHeld: out.withdrawalHeld } };
  }

  /** Outside the safe range the farm set: one note per episode; back inside ends the episode. */
  private async checkRange(s: any, value: number): Promise<void> {
    const out = (s.min_threshold != null && value < +s.min_threshold) || (s.max_threshold != null && value > +s.max_threshold);
    if (!out) {
      if (s.out_of_range_since) await database.query(`UPDATE iot_sensors SET out_of_range_since = NULL WHERE id = $1`, [s.id]);
      return;
    }
    // Told when the episode starts, and again every farm.device.alert_repeat_hours while it is still outside the range.
    // One UPDATE decides, so two readings arriving together cannot both tell.
    const hours = await farmRule('farm.device.alert_repeat_hours');
    const up = await database.query(
      `UPDATE iot_sensors SET out_of_range_since = COALESCE(out_of_range_since, NOW()), range_noted_at = NOW()
        WHERE id = $1 AND (out_of_range_since IS NULL OR range_noted_at IS NULL OR range_noted_at < NOW() - ($2::int * INTERVAL '1 hour'))
        RETURNING range_noted_at`, [s.id, hours]);
    if (!up.rows[0]) return;
    const since = up.rows[0].range_noted_at;
    const params = { device: String(s.sensor_name), value: String(value), unit: String(s.unit || '') };
    // A pond is not an animal: its words talk about the water, never "call your vet".
    const pond = s.sensor_type === 'pond_thermometer';
    await tell(await farmPeople(s.enterprise_id), `device-range:${s.id}:${new Date(since).toISOString()}`,
      `${s.sensor_name}: reading outside the usual range`,
      pond
        ? `${s.sensor_name} read ${value}${s.unit ? ` ${s.unit}` : ''}, outside the range you set. Check the pond water, the aerator and the fish.`
        : `${s.sensor_name} read ${value}${s.unit ? ` ${s.unit}` : ''}, outside the range you set. Check the animals or the place it measures; call your vet if an animal looks unwell.`,
      { type: 'device_range', sensorId: s.id, enterpriseId: s.enterprise_id,
        i18n: { title: { code: 'NOTIF_DEVICE_RANGE_TITLE', params }, body: { code: pond ? 'NOTIF_DEVICE_RANGE_POND_BODY' : 'NOTIF_DEVICE_RANGE_BODY', params } } });
  }

  private async tellWithdrawalMilk(s: any, day: string, until: string | null): Promise<void> {
    const open = isOpenHold(until);
    const params = { device: String(s.sensor_name), until: open ? '' : String(until || '') };
    await tell(await farmPeople(s.enterprise_id), `device-withdrawal:${s.id}:${day}`,
      'Milk under withdrawal was recorded',
      open
        ? `${s.sensor_name} recorded milk from an animal given a medicine that is not for milking animals; its milk is held until the hold is cleared on your vet's word. Do not sell this milk. Open Daily records to see it.`
        : `${s.sensor_name} recorded milk from an animal under a medicine withdrawal (until ${until}). Do not sell this milk. Open Daily records to see it.`,
      { type: 'device_withdrawal', sensorId: s.id, enterpriseId: s.enterprise_id,
        i18n: { title: { code: 'NOTIF_DEVICE_WITHDRAWAL_TITLE', params }, body: { code: open ? 'NOTIF_DEVICE_WITHDRAWAL_BODY_OPEN' : 'NOTIF_DEVICE_WITHDRAWAL_BODY', params } } });
  }

  /** Daily job: a device with a key that has sent nothing for farm.device.quiet_days - ONE note per quiet spell (it is noted again only after it has sent a reading and gone quiet again), to the owner and manager, who can fix or stop it. */
  async noteQuietDevices(): Promise<number> {
    if (!(await farmSwitch('farm.device.intake.enabled'))) return 0;
    const days = await farmRule('farm.device.quiet_days');
    const r = await database.query(
      `UPDATE iot_sensors s SET quiet_noted_on = app_today()
        WHERE s.key_hash IS NOT NULL AND s.status = 'active'
          AND COALESCE(s.last_reading_at, s.key_set_at) < NOW() - ($1::int * INTERVAL '1 day')
          AND (s.quiet_noted_on IS NULL OR s.quiet_noted_on <= (COALESCE(s.last_reading_at, s.key_set_at) AT TIME ZONE app_timezone())::date)
          AND EXISTS (SELECT 1 FROM enterprises e WHERE e.id = s.enterprise_id AND e.is_active = true)
        RETURNING s.id, s.enterprise_id, s.sensor_name`, [days]);
    for (const s of r.rows) {
      const params = { device: String(s.sensor_name), days: String(days) };
      try {
        await tell(await farmPeople(s.enterprise_id, ['owner', 'manager']), `device-quiet:${s.id}:${new Date().toISOString().slice(0, 10)}`,
          `${s.sensor_name} has gone quiet`,
          `${s.sensor_name} has sent nothing for ${days} day(s). Check its power and signal, or stop it on the Sensors screen.`,
          { type: 'device_quiet', sensorId: s.id, enterpriseId: s.enterprise_id,
            i18n: { title: { code: 'NOTIF_DEVICE_QUIET_TITLE', params }, body: { code: 'NOTIF_DEVICE_QUIET_BODY', params } } });
      } catch (err: any) { logger.warn('Quiet-device note failed', { sensorId: s.id, error: err.message }); }
    }
    return r.rows.length;
  }
}

export default new DeviceService();
