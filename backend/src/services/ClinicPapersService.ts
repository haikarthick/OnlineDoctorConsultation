/**
 * Two papers a clinic outside a network must keep: the controlled-drug register (VPR-071) and signed consent (VPR-132).
 * Neither is ever edited: the database refuses it (migration 122). A wrong register entry is put right by a correction that says why.
 */
import database from '../utils/database';
import NotificationService from './NotificationService';
import { CodedError } from '../utils/errors';
import { assertHospitalSubject } from './hospitalPatients';

export const DRUG_UNITS = ['ml', 'mg', 'tablet', 'ampoule', 'vial'];
const CONSENT_KINDS = ['surgery', 'anaesthesia', 'euthanasia', 'other'];
const MAX_SIGNATURE = 200000;
const isId = (v: unknown) => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);
const text = (v: unknown, n: number) => (String(v ?? '').trim().slice(0, n) || null);
const refuse = (status: number, code: string, message: string, params?: Record<string, string | number>): never => { throw new CodedError(status, code, message, params); };

/** How one entry moves the balance: received adds, used takes what was given and what was thrown away, a correction is the signed difference. */
export function registerChange(kind: string, quantity: number, wasted: number): number {
  return Math.round((kind === 'received' || kind === 'correction' ? quantity : -(quantity + wasted)) * 1000) / 1000;
}

class ClinicPapersService {
  async register(hospitalId: string, month: string): Promise<any> {
    const m = /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? `${month}-01` : null;
    const [entries, balances] = await Promise.all([
      database.query(
        `SELECT r.id, r.entry_no::int AS "entryNo", r.drug, r.unit, r.kind, r.quantity::float8 AS quantity, r.wasted::float8 AS wasted, r.balance::float8 AS balance, r.batch,
                r.animal_name AS "animalName", r.owner_name AS "ownerName", r.reason, r.recorded_at AS "recordedAt", concat_ws(' ', u.first_name, u.last_name) AS "recordedBy"
           FROM clinic_drug_register r LEFT JOIN users u ON u.id = r.recorded_by
          WHERE r.hospital_id = $1 AND date_trunc('month', app_date(r.recorded_at)) = date_trunc('month', COALESCE($2::date, app_today()))
          ORDER BY r.entry_no DESC LIMIT 1000`, [hospitalId, m]),
      database.query(
        `SELECT DISTINCT ON (lower(drug), unit) drug, unit, balance::float8 AS balance FROM clinic_drug_register WHERE hospital_id = $1 ORDER BY lower(drug), unit, entry_no DESC`, [hospitalId]),
    ]);
    return { entries: entries.rows, balances: balances.rows };
  }

  async addEntry(hospitalId: string, userId: string, input: any): Promise<void> {
    const drug = text(input?.drug, 120); const unit = String(input?.unit || ''); const kind = String(input?.kind || '');
    if (!drug || !DRUG_UNITS.includes(unit) || !['received', 'used', 'correction'].includes(kind)) {
      refuse(400, 'DESK_DRUG_NAME', 'Say which medicine, its unit, and whether it was received or used. Nothing was saved.');
    }
    const quantity = Number(input?.quantity); const wasted = kind === 'used' ? Number(input?.wasted || 0) : 0;
    const wrong = !Number.isFinite(quantity) || !Number.isFinite(wasted) || Math.abs(quantity) > 99999 || wasted < 0 || wasted > 99999
      || (kind === 'correction' ? quantity === 0 : kind === 'used' ? quantity < 0 || quantity + wasted <= 0 : quantity <= 0);
    if (wrong) refuse(400, 'DESK_DRUG_AMOUNT', 'The amount is not a number we can save. Use a plain number such as 2.5. Nothing was saved.');
    const reason = text(input?.reason, 500);
    if (kind === 'correction' && !reason) refuse(400, 'DESK_VISIT_REASON', 'Say in a few words why. Nothing was saved.');
    let who: { name: string; owner: string } | null = null;
    if (kind === 'used' && quantity > 0) {
      if (!isId(input?.animalId)) refuse(400, 'DESK_DRUG_WHO', 'Choose the animal that was given this medicine. Nothing was saved.');
      await assertHospitalSubject(hospitalId, { animalId: input.animalId });
      who = (await database.query(`SELECT a.name, concat_ws(' ', u.first_name, u.last_name) AS owner FROM animals a LEFT JOIN users u ON u.id = a.owner_id WHERE a.id = $1`, [input.animalId])).rows[0];
    }
    await database.transaction((c: any) => this.write(c, hospitalId, userId, { drug: drug!, unit, kind, quantity, wasted, batch: text(input?.batch, 80), reason, who: who ? { id: input.animalId, ...who } : null }));
  }

  /** The stock writes here inside its own save when a controlled medicine comes in, is used, or is put right (VPR-071 with VPR-080). */
  async append(c: any, hospitalId: string, userId: string, e: { drug: string; unit: string; kind: 'received' | 'used' | 'correction'; quantity: number; wasted?: number; batch?: string | null; reason?: string | null; animalId?: string }): Promise<void> {
    const who = e.animalId ? (await c.query(`SELECT a.name, concat_ws(' ', u.first_name, u.last_name) AS owner FROM animals a LEFT JOIN users u ON u.id = a.owner_id WHERE a.id = $1`, [e.animalId])).rows[0] : null;
    await this.write(c, hospitalId, userId, { ...e, wasted: e.wasted || 0, batch: e.batch ? String(e.batch).slice(0, 80) : null, reason: e.reason ? String(e.reason).slice(0, 500) : null, who: who ? { id: e.animalId!, ...who } : null });
  }

  private async write(c: any, hospitalId: string, userId: string, e: { drug: string; unit: string; kind: string; quantity: number; wasted: number; batch: string | null; reason: string | null; who: { id: string; name: string; owner: string } | null }): Promise<void> {
    await c.query(`SELECT 1 FROM vet_hospitals WHERE id = $1 FOR UPDATE`, [hospitalId]); // one entry at a time, or two saves would start from the same balance
    const last = (await c.query(`SELECT drug, balance::float8 AS balance FROM clinic_drug_register WHERE hospital_id = $1 AND lower(drug) = lower($2) AND unit = $3 ORDER BY entry_no DESC LIMIT 1`, [hospitalId, e.drug, e.unit])).rows[0];
    const left = last?.balance || 0;
    const balance = Math.round((left + registerChange(e.kind, e.quantity, e.wasted)) * 1000) / 1000;
    if (balance < 0) refuse(409, 'DESK_DRUG_BALANCE', `The register shows only ${left} ${e.unit} of ${e.drug} left. Record what was received first, or correct the register. Nothing was saved.`, { left, unit: e.unit, name: e.drug });
    await c.query(
      `INSERT INTO clinic_drug_register (hospital_id, drug, unit, kind, quantity, wasted, balance, batch, animal_id, animal_name, owner_name, reason, recorded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [hospitalId, last?.drug || e.drug, e.unit, e.kind, e.quantity, e.wasted, balance, e.batch, e.who?.id || null, e.who?.name || null, e.who?.owner || null, e.reason, userId]);
  }

  private consentRows(where: string, params: unknown[]): Promise<any[]> {
    return database.query(
      `SELECT c.id, c.kind, c.procedure_name AS "procedure", c.statement, c.signed_by AS "signedBy", c.signer_is_owner AS "signerIsOwner", c.relation, c.owner_agreed_how AS "ownerAgreedHow",
              c.signature, c.signed_at AS "signedAt", h.name AS "clinicName"
         FROM clinic_consents c JOIN vet_hospitals h ON h.id = c.hospital_id WHERE ${where} ORDER BY c.signed_at DESC LIMIT 50`, params).then((r: any) => r.rows);
  }

  async consents(hospitalId: string, animalId: string): Promise<any[]> {
    if (!isId(animalId)) return [];
    return this.consentRows('c.hospital_id = $1 AND c.animal_id = $2', [hospitalId, animalId]);
  }

  /** The family reads what was signed for its own animals; the owner is the signed-in person, never an id from the request. */
  async myConsents(userId: string, animalId: string): Promise<any[]> {
    if (!isId(animalId)) return [];
    return this.consentRows('c.owner_id = $1 AND c.animal_id = $2', [userId, animalId]);
  }

  async sign(hospitalId: string, userId: string, input: any): Promise<void> {
    const kind = String(input?.kind || ''); const procedure = text(input?.procedure, 300); const statement = text(input?.statement, 2000); const signedBy = text(input?.signedBy, 150);
    const signature = String(input?.signature || '');
    if (!isId(input?.animalId) || !CONSENT_KINDS.includes(kind) || !procedure || !statement || !signedBy || !/^data:image\/png;base64,[A-Za-z0-9+/=]{100,}$/.test(signature) || signature.length > MAX_SIGNATURE) {
      refuse(400, 'DESK_CONSENT_DETAILS', 'Say what will be done and who signs, and let that person sign in the box. Nothing was saved.');
    }
    const isOwner = input?.signerIsOwner === true;
    const relation = isOwner ? null : text(input?.relation, 80); const agreed = isOwner ? null : text(input?.ownerAgreedHow, 300);
    if (!isOwner && !relation) refuse(400, 'DESK_CONSENT_RELATION', 'Say who this person is to the owner, for example brother or farm worker. Nothing was saved.');
    if (kind === 'euthanasia' && !isOwner && !agreed) {
      refuse(400, 'DESK_CONSENT_OWNER', 'Only the owner can agree to this. If the owner agreed another way, write how, for example "by phone at 4 pm". Nothing was saved.');
    }
    const subject = await assertHospitalSubject(hospitalId, { animalId: input.animalId });
    await database.query(
      `INSERT INTO clinic_consents (hospital_id, animal_id, owner_id, kind, procedure_name, statement, signed_by, signer_phone, signer_is_owner, relation, owner_agreed_how, signature, recorded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [hospitalId, input.animalId, subject.ownerId, kind, procedure, statement, signedBy, text(input?.signerPhone, 20), isOwner, relation, agreed, signature, userId]);
    const x = (await database.query(`SELECT h.name AS clinic, a.name FROM vet_hospitals h, animals a WHERE h.id = $1 AND a.id = $2`, [hospitalId, input.animalId])).rows[0];
    const params = { clinic: x?.clinic || '', name: x?.name || '', procedure: procedure!, signer: signedBy! };
    await NotificationService.createNotification(subject.ownerId!, 'system', `Consent signed for ${params.name}`,
      `${params.signer} signed at ${params.clinic}: ${params.procedure}. If you did not agree to this, call the clinic now.`, 'in_app',
      { type: 'clinic_consent', animalId: input.animalId, hospitalId, email: true, i18n: { title: { code: 'NOTIF_CONSENT_TITLE', params }, body: { code: 'NOTIF_CONSENT_BODY', params } } }).catch(() => undefined);
  }
}

export default new ClinicPapersService();
