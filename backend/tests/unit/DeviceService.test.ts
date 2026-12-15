import crypto from 'crypto';
import database from '../../src/utils/database';
import DeviceService from '../../src/services/farm/DeviceService';
import FarmRecordService from '../../src/services/FarmRecordService';
import FarmProfileService from '../../src/services/FarmProfileService';
import { farmRule, farmSwitch } from '../../src/services/farm/FarmRules';
import NotificationService from '../../src/services/NotificationService';

jest.mock('../../src/utils/database');
jest.mock('../../src/services/NotificationService');
jest.mock('../../src/services/FarmRecordService');
jest.mock('../../src/services/FarmProfileService');
jest.mock('../../src/services/farm/FarmRules');

const query = database.query as jest.Mock;
const KEY = 'vk_abcdefghijklmnopqrstuvwxyz012345';
const sensor = (over: Record<string, unknown> = {}) => ({
  id: 's1', enterprise_id: 'e1', sensor_type: 'milk_meter', sensor_name: 'Parlour meter', status: 'active', farm_active: true,
  animal_id: 'a1', group_id: null, feed_id: null, unit: 'L', reading_kind: 'per_reading', last_total: null,
  min_threshold: null, max_threshold: null, out_of_range_since: null, ...over,
});
const codeOf = async (p: Promise<unknown>) => { try { await p; return null; } catch (e: any) { return e.errorCode; } };

beforeEach(() => {
  jest.resetAllMocks();
  (farmSwitch as jest.Mock).mockResolvedValue(true);
  (farmRule as jest.Mock).mockResolvedValue(30);
});

describe('device key', () => {
  it('a new key is returned once and only its hash is stored', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: 's1', sensor_type: 'temperature' }] }).mockResolvedValueOnce({ rowCount: 1 });
    const out = await DeviceService.issueKey('s1', 'u1');
    expect(out.key).toMatch(/^vk_/);
    const [, params] = query.mock.calls[1];
    expect(params[1]).toBe(crypto.createHash('sha256').update(out.key).digest('hex'));
    expect(params).not.toContain(out.key);
  });
  it('a milk meter needs its animal or group, a scale its feed, a pond thermometer its group', () => {
    const code = (s: any) => { try { DeviceService.assertRecordBinding(s); return null; } catch (e: any) { return e.errorCode; } };
    expect(code({ sensor_type: 'milk_meter' })).toBe('DEVICE_MILK_NEEDS_SUBJECT');
    expect(code({ sensor_type: 'feed_scale', group_id: 'g1' })).toBe('DEVICE_SCALE_NEEDS_FEED');
    expect(code({ sensor_type: 'pond_thermometer' })).toBe('DEVICE_POND_NEEDS_GROUP');
    expect(code({ sensor_type: 'temperature' })).toBeNull();
  });
  it('a pond thermometer cannot be put on a group that keeps no water records', async () => {
    query.mockResolvedValueOnce({ rows: [{ species: 'cattle', management_mode: 'herd', group_type: null }] });
    (FarmProfileService.assertRecordTypeAllowed as jest.Mock).mockRejectedValue(new Error('not for this group'));
    expect(await codeOf(DeviceService.checkBinding({ sensor_type: 'pond_thermometer', group_id: 'g1' }))).toBe('DEVICE_POND_NOT_WATER');
  });
});

describe('POST /device-readings', () => {
  it('a short or unknown key is refused without saying whether any device exists', async () => {
    expect(await codeOf(DeviceService.intake('short', { value: 1 }))).toBe('DEVICE_KEY_UNKNOWN');
    query.mockResolvedValueOnce({ rows: [] });
    expect(await codeOf(DeviceService.intake(KEY, { value: 1 }))).toBe('DEVICE_KEY_UNKNOWN');
  });
  it('the key is looked up by its hash only: the message cannot name another device, farm or animal', async () => {
    query.mockResolvedValueOnce({ rows: [] });
    await DeviceService.intake(KEY, { value: 1, sensorId: 'other', animalId: 'other', enterpriseId: 'other' } as any).catch(() => null);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toMatch(/WHERE s\.key_hash = \$1/);
    expect(params).toEqual([crypto.createHash('sha256').update(KEY).digest('hex')]);
  });
  it('a stopped device or a closed farm is refused', async () => {
    query.mockResolvedValueOnce({ rows: [sensor({ status: 'inactive' })] });
    expect(await codeOf(DeviceService.intake(KEY, { value: 1 }))).toBe('DEVICE_KEY_UNKNOWN');
    query.mockResolvedValueOnce({ rows: [sensor({ farm_active: false })] });
    expect(await codeOf(DeviceService.intake(KEY, { value: 1 }))).toBe('DEVICE_KEY_UNKNOWN');
  });
  it('intake switched off by the admin is said in words', async () => {
    (farmSwitch as jest.Mock).mockResolvedValue(false);
    expect(await codeOf(DeviceService.intake(KEY, { value: 1 }))).toBe('DEVICE_INTAKE_OFF');
  });
  it('a value that is not a number is refused', async () => {
    query.mockResolvedValueOnce({ rows: [sensor()] });
    expect(await codeOf(DeviceService.intake(KEY, { value: 'lots' }))).toBe('DEVICE_VALUE');
  });
  it('too many readings in a minute are refused', async () => {
    query.mockResolvedValueOnce({ rows: [sensor()] }).mockResolvedValueOnce({ rows: [{ n: 30 }] });
    expect(await codeOf(DeviceService.intake(KEY, { value: 1 }))).toBe('DEVICE_TOO_MANY');
  });
  const cow = { rows: [{ species: 'Cattle', animal_class: 'cow', gender: 'female', management_mode: null, group_type: null }] };
  it('the same reading sent twice is kept once', async () => {
    query.mockResolvedValueOnce({ rows: [sensor()] }).mockResolvedValueOnce({ rows: [{ n: 0 }] }).mockResolvedValueOnce(cow).mockResolvedValueOnce({ rows: [] });
    expect(await DeviceService.intake(KEY, { value: 4, recordedAt: new Date().toISOString() })).toEqual({ saved: false, duplicate: true });
    expect(FarmRecordService.saveFromDevice).not.toHaveBeenCalled();
  });
  it('a milk reading goes to Daily records for the device\'s own animal', async () => {
    query.mockResolvedValueOnce({ rows: [sensor()] }).mockResolvedValueOnce({ rows: [{ n: 0 }] }).mockResolvedValueOnce(cow).mockResolvedValueOnce({ rows: [{ id: 'r1' }] })
      .mockResolvedValueOnce({ rowCount: 1 }).mockResolvedValueOnce({ rows: [{ day: '2026-12-08', hour: 6 }] });
    (FarmRecordService.saveFromDevice as jest.Mock).mockResolvedValue({ recordId: 'x', counted: true, withdrawalHeld: false, until: null });
    const out = await DeviceService.intake(KEY, { value: 4.5 });
    expect(out.record).toEqual({ counted: true, withdrawalHeld: false });
    expect(FarmRecordService.saveFromDevice).toHaveBeenCalledWith(
      expect.objectContaining({ id: 's1', enterpriseId: 'e1', animalId: 'a1', recordType: 'milk' }), 4.5, '2026-12-08', 'am');
  });
  it('a meter sending ml is recorded in litres', async () => {
    query.mockResolvedValueOnce({ rows: [sensor({ unit: 'ml' })] }).mockResolvedValueOnce({ rows: [{ n: 0 }] }).mockResolvedValueOnce(cow).mockResolvedValueOnce({ rows: [{ id: 'r1' }] })
      .mockResolvedValueOnce({ rowCount: 1 }).mockResolvedValueOnce({ rows: [{ day: '2026-12-08', hour: 18 }] });
    (FarmRecordService.saveFromDevice as jest.Mock).mockResolvedValue({ recordId: 'x', counted: true, withdrawalHeld: false, until: null });
    await DeviceService.intake(KEY, { value: 5200 });
    expect(FarmRecordService.saveFromDevice).toHaveBeenCalledWith(expect.anything(), 5.2, '2026-12-08', 'pm');
  });
  it('a running total counts the step since the last reading, and after a reset the new figure is new milk', async () => {
    query.mockResolvedValueOnce({ rows: [sensor({ reading_kind: 'running_total', last_total: '100' })] }).mockResolvedValueOnce({ rows: [{ n: 0 }] }).mockResolvedValueOnce(cow)
      .mockResolvedValueOnce({ rows: [{ id: 'r1' }] }).mockResolvedValueOnce({ rowCount: 1 }).mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ day: '2026-12-08', hour: 6 }] });
    (FarmRecordService.saveFromDevice as jest.Mock).mockResolvedValue({ recordId: 'x', counted: true, withdrawalHeld: false, until: null });
    await DeviceService.intake(KEY, { value: 3 });
    expect(FarmRecordService.saveFromDevice).toHaveBeenCalledWith(expect.anything(), 3, '2026-12-08', 'am');
  });
  it('a reading that could not reach Daily records is taken back out of the log, so the device can resend it', async () => {
    query.mockResolvedValueOnce({ rows: [sensor()] }).mockResolvedValueOnce({ rows: [{ n: 0 }] }).mockResolvedValueOnce(cow).mockResolvedValueOnce({ rows: [{ id: 'r1' }] })
      .mockResolvedValueOnce({ rowCount: 1 }).mockResolvedValueOnce({ rows: [{ day: '2026-12-08', hour: 6 }] }).mockResolvedValueOnce({ rowCount: 1 });
    (FarmRecordService.saveFromDevice as jest.Mock).mockRejectedValue(Object.assign(new Error('x'), { errorCode: 'FM_FEED_SAY_KG_STOCK' }));
    expect(await codeOf(DeviceService.intake(KEY, { value: 4 }))).toBe('FM_FEED_SAY_KG_STOCK');
    expect(query.mock.calls[6][0]).toMatch(/DELETE FROM sensor_readings WHERE id = \$1/);
    expect(query.mock.calls[6][1]).toEqual(['r1']);
  });
  it('a meter whose animal was sold or removed is refused, never written to the whole farm', async () => {
    query.mockResolvedValueOnce({ rows: [sensor()] }).mockResolvedValueOnce({ rows: [{ n: 0 }] }).mockResolvedValueOnce({ rows: [] });
    expect(await codeOf(DeviceService.intake(KEY, { value: 4 }))).toBe('DEVICE_SETUP_CHANGED');
    query.mockResolvedValueOnce({ rows: [sensor({ animal_id: null, group_id: null })] }).mockResolvedValueOnce({ rows: [{ n: 0 }] });
    expect(await codeOf(DeviceService.intake(KEY, { value: 4 }))).toBe('DEVICE_SETUP_CHANGED');
    expect(FarmRecordService.saveFromDevice).not.toHaveBeenCalled();
  });
  it('a feed scale weighing in g adds a kg feed entry for its own feed', async () => {
    query.mockResolvedValueOnce({ rows: [sensor({ sensor_type: 'feed_scale', animal_id: null, group_id: 'g1', feed_id: 'f1', unit: 'g' })] })
      .mockResolvedValueOnce({ rows: [{ n: 0 }] }).mockResolvedValueOnce({ rows: [{ feed_name: 'Maize', unit: 'kg', kg_per_unit: null }] })
      .mockResolvedValueOnce({ rows: [{ id: 'r1' }] }).mockResolvedValueOnce({ rowCount: 1 }).mockResolvedValueOnce({ rows: [{ day: '2026-12-08', hour: 9 }] });
    (FarmRecordService.saveFromDevice as jest.Mock).mockResolvedValue({ recordId: 'x', counted: true, withdrawalHeld: false, until: null });
    await DeviceService.intake(KEY, { value: 2500 });
    expect(FarmRecordService.saveFromDevice).toHaveBeenCalledWith(expect.objectContaining({ feedId: 'f1', groupId: 'g1', recordType: 'feed' }), 2.5, '2026-12-08', 'am');
  });
  it('a feed scale cannot be set on a feed whose kg per unit is unknown, or send an unlisted unit', async () => {
    query.mockResolvedValueOnce({ rows: [{ feed_name: 'Cake', unit: 'bag', kg_per_unit: null }] });
    expect(await codeOf(DeviceService.checkBinding({ sensor_type: 'feed_scale', feed_id: 'f1' }))).toBe('DEVICE_SCALE_FEED_KG');
    expect(await codeOf(DeviceService.checkBinding({ sensor_type: 'milk_meter', animal_id: 'a1', unit: 'gallon' }))).toBe('DEVICE_UNIT');
  });
  it('a milk meter cannot be put on an animal that gives no milk', async () => {
    query.mockResolvedValueOnce({ rows: [{ species: 'Cattle', animal_class: 'bull', gender: 'male' }] });
    (FarmProfileService.assertRecordTypeAllowed as jest.Mock).mockRejectedValue(new Error('no'));
    expect(await codeOf(DeviceService.checkBinding({ sensor_type: 'milk_meter', animal_id: 'a1' }))).toBe('DEVICE_MILK_NOT_HERE');
  });
  it('milk under a withdrawal is saved, marked held, and the farm is told', async () => {
    query.mockResolvedValueOnce({ rows: [sensor()] }).mockResolvedValueOnce({ rows: [{ n: 0 }] }).mockResolvedValueOnce(cow).mockResolvedValueOnce({ rows: [{ id: 'r1' }] })
      .mockResolvedValueOnce({ rowCount: 1 }).mockResolvedValueOnce({ rows: [{ day: '2026-12-08', hour: 6 }] })
      .mockResolvedValueOnce({ rows: [{ id: 'u1' }] }).mockResolvedValueOnce({ rows: [] });
    (FarmRecordService.saveFromDevice as jest.Mock).mockResolvedValue({ recordId: 'x', counted: true, withdrawalHeld: true, until: '2026-12-12' });
    const out = await DeviceService.intake(KEY, { value: 4 });
    expect(out.record).toEqual({ counted: true, withdrawalHeld: true });
    expect(NotificationService.createNotification).toHaveBeenCalledTimes(1);
    expect((NotificationService.createNotification as jest.Mock).mock.calls[0][5].dedupeKey).toBe('device-withdrawal:s1:2026-12-08');
  });
  it('a pond thermometer fills the pond\'s water temperature, turning °F into °C', async () => {
    query.mockResolvedValueOnce({ rows: [sensor({ sensor_type: 'pond_thermometer', animal_id: null, group_id: 'g1', unit: '°F' })] })
      .mockResolvedValueOnce({ rows: [{ n: 0 }] }).mockResolvedValueOnce({ rows: [{ species: 'Shrimp', management_mode: 'batch', group_type: null }] })
      .mockResolvedValueOnce({ rows: [{ id: 'r1' }] }).mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ day: '2026-12-08' }] });
    (FarmRecordService.saveWaterTempFromDevice as jest.Mock).mockResolvedValue({ recordId: 'x', counted: true });
    const out = await DeviceService.intake(KEY, { value: 86 });
    expect(out.record).toEqual({ counted: true, withdrawalHeld: false });
    expect(FarmRecordService.saveWaterTempFromDevice).toHaveBeenCalledWith({ id: 's1', enterpriseId: 'e1', groupId: 'g1' }, 30, '2026-12-08', expect.any(String));
    expect(FarmRecordService.saveFromDevice).not.toHaveBeenCalled();
  });
});

describe('watching devices (NUT-243)', () => {
  const shed = (over: Record<string, unknown> = {}) => sensor({ sensor_type: 'temperature', animal_id: null, unit: '°C', max_threshold: '40', ...over });
  it('a reading outside the safe range tells the farm once per episode, not once per reading', async () => {
    query.mockResolvedValueOnce({ rows: [shed()] }).mockResolvedValueOnce({ rows: [{ n: 0 }] }).mockResolvedValueOnce({ rows: [{ id: 'r1' }] }).mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ range_noted_at: '2026-12-08T05:00:00Z' }] }).mockResolvedValueOnce({ rows: [{ id: 'u1' }] }).mockResolvedValueOnce({ rows: [] });
    await DeviceService.intake(KEY, { value: 45 });
    expect(NotificationService.createNotification).toHaveBeenCalledTimes(1);
    // Still hot on the next reading: the episode is open, nobody is told again.
    query.mockResolvedValueOnce({ rows: [shed({ out_of_range_since: '2026-12-08T05:00:00Z' })] }).mockResolvedValueOnce({ rows: [{ n: 0 }] }).mockResolvedValueOnce({ rows: [{ id: 'r2' }] }).mockResolvedValueOnce({ rowCount: 1 }).mockResolvedValueOnce({ rows: [] });
    await DeviceService.intake(KEY, { value: 46 });
    expect(NotificationService.createNotification).toHaveBeenCalledTimes(1);
    // 24 hours later and still hot: told once more (the one UPDATE decides).
    query.mockResolvedValueOnce({ rows: [shed({ out_of_range_since: '2026-12-08T05:00:00Z' })] }).mockResolvedValueOnce({ rows: [{ n: 0 }] }).mockResolvedValueOnce({ rows: [{ id: 'r3' }] }).mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ range_noted_at: '2026-12-09T05:00:00Z' }] }).mockResolvedValueOnce({ rows: [{ id: 'u1' }] }).mockResolvedValueOnce({ rows: [] });
    await DeviceService.intake(KEY, { value: 47 });
    expect(NotificationService.createNotification).toHaveBeenCalledTimes(2);
  });
  it('back inside the range ends the episode', async () => {
    query.mockResolvedValueOnce({ rows: [shed({ out_of_range_since: '2026-12-08T05:00:00Z' })] }).mockResolvedValueOnce({ rows: [{ n: 0 }] }).mockResolvedValueOnce({ rows: [{ id: 'r1' }] })
      .mockResolvedValueOnce({ rowCount: 1 }).mockResolvedValueOnce({ rowCount: 1 });
    await DeviceService.intake(KEY, { value: 30 });
    expect(query.mock.calls[4][0]).toMatch(/SET out_of_range_since = NULL/);
    expect(NotificationService.createNotification).not.toHaveBeenCalled();
  });
  it('a quiet device is noted to the farm once per quiet spell, using the admin\'s quiet-days rule', async () => {
    (farmRule as jest.Mock).mockResolvedValue(2);
    query.mockResolvedValueOnce({ rows: [{ id: 's1', enterprise_id: 'e1', sensor_name: 'Parlour meter' }] }).mockResolvedValueOnce({ rows: [{ id: 'u1' }] }).mockResolvedValueOnce({ rows: [] });
    expect(await DeviceService.noteQuietDevices()).toBe(1);
    expect(query.mock.calls[0][1]).toEqual([2]);
    expect(query.mock.calls[0][0]).toMatch(/quiet_noted_on IS NULL OR s\.quiet_noted_on <= \(COALESCE\(s\.last_reading_at/);
    expect(NotificationService.createNotification).toHaveBeenCalledTimes(1);
  });
  it('nothing is noted while device intake is switched off', async () => {
    (farmSwitch as jest.Mock).mockResolvedValue(false);
    expect(await DeviceService.noteQuietDevices()).toBe(0);
    expect(query).not.toHaveBeenCalled();
  });
});
