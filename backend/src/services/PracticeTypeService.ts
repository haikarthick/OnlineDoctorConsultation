/**
 * The practice types master list (VPR-021, migration 138). One place decides, per type, whether a practice has a fixed
 * address and which documents its verification asks for. Code asks these questions; it never branches on a type's name.
 */
import database from '../utils/database';
import { CodedError } from '../utils/errors';

export interface PracticeType {
  key: string;
  label: string;
  needsAddress: boolean;
  requiredDocuments: string[];
  sortOrder: number;
  isActive: boolean;
}

/** the document kinds `hospital_documents.doc_type` allows (docker/init.sql, hospital_documents) */
export const DOCUMENT_KINDS = ['pan', 'gst', 'aadhaar', 'bank_account', 'vet_council', 'trade_license', 'drug_license'];

const map = (r: any): PracticeType => ({
  key: r.key, label: r.label, needsAddress: r.needs_address !== false,
  requiredDocuments: Array.isArray(r.required_documents) ? r.required_documents : [], sortOrder: Number(r.sort_order) || 0,
  isActive: r.is_active !== false,
});

class PracticeTypeService {
  async list(includeInactive = false): Promise<PracticeType[]> {
    const r = await database.query(
      `SELECT * FROM practice_types ${includeInactive ? '' : 'WHERE is_active = true'} ORDER BY sort_order, label`);
    return r.rows.map(map);
  }

  /** A type a new or changed practice may take: listed and switched on. */
  async assertUsable(key: unknown): Promise<void> {
    const r = await database.query(`SELECT 1 FROM practice_types WHERE key = $1 AND is_active = true`, [String(key || '')]);
    if (!r.rows.length) {
      throw new CodedError(400, 'HSP_TYPE_UNKNOWN', 'Choose the kind of practice from the list. If yours is not there, choose "Other".');
    }
  }

  /** Admin, Master data (English-only screen): change what a type asks for. */
  async update(key: string, input: { label?: string; needsAddress?: boolean; requiredDocuments?: string[]; isActive?: boolean; sortOrder?: number }, adminId: string): Promise<PracticeType> {
    const docs = input.requiredDocuments === undefined ? null : input.requiredDocuments.filter((d) => DOCUMENT_KINDS.includes(d));
    if (docs && input.requiredDocuments && docs.length !== input.requiredDocuments.length) {
      throw new CodedError(400, 'HSP_TYPE_DOC_UNKNOWN', 'One of the documents is not a kind a practice can upload. Pick the documents from the list.');
    }
    const label = input.label === undefined ? null : String(input.label).trim().slice(0, 100);
    if (label === '') throw new CodedError(400, 'HSP_TYPE_LABEL', 'Give the practice type a name.');
    const r = await database.query(
      `UPDATE practice_types SET label = COALESCE($2, label), needs_address = COALESCE($3, needs_address),
              required_documents = COALESCE($4, required_documents), is_active = COALESCE($5, is_active),
              sort_order = COALESCE($6, sort_order), updated_by = $7, updated_at = NOW()
        WHERE key = $1 RETURNING *`,
      [key, label, typeof input.needsAddress === 'boolean' ? input.needsAddress : null, docs,
        typeof input.isActive === 'boolean' ? input.isActive : null,
        Number.isInteger(input.sortOrder) ? input.sortOrder : null, adminId]);
    if (!r.rows[0]) throw new CodedError(404, 'HSP_TYPE_NOT_FOUND', 'That practice type is not in the list any more. Refresh the page.');
    return map(r.rows[0]);
  }
}

export default new PracticeTypeService();
