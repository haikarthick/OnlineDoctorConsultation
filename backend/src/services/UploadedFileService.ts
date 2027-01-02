import database from '../utils/database';
import storage, { StoredFile, extractStorageKeyFromUrl } from '../utils/storage';
import logger from '../utils/logger';

/**
 * Who uploaded each file, and the ONE place a stored file is deleted.
 *
 * The rule (owner decision 2026-11-26): people delete their own uploads - a profile photo, a listing photo or video. A file that any
 * saved record still shows (a health record, a lab report, a bill, a certificate, a hospital document, grooming evidence, another
 * listing or profile) is never deleted from under it. Ownership is kept in the database, so it survives a restart.
 */

/** Every column that can show an uploaded file. A new file column goes here, or its files could be deleted while still shown. */
const REFERENCES: Array<{ table: string; column: string; where?: string }> = [
  { table: 'users', column: 'avatar_url' },
  { table: 'vet_profiles', column: 'profile_image' },
  { table: 'animals', column: 'avatar_url' },
  // A deleted listing keeps its row for history but no longer shows its media.
  { table: 'marketplace_listings', column: 'images', where: "status <> 'deleted'" },
  { table: 'marketplace_listings', column: 'video_url', where: "status <> 'deleted'" },
  { table: 'medical_records', column: 'attachments' },
  { table: 'medical_records', column: 'file_url' },
  { table: 'lab_results', column: 'attachments' },
  { table: 'hospital_documents', column: 'file_url' },
  { table: 'hospital_networks', column: 'logo_url' },
  { table: 'vet_hospitals', column: 'logo_url' },
  { table: 'vet_hospitals', column: 'cover_image_url' },
  { table: 'video_sessions', column: 'recording_url' },
  { table: 'compliance_documents', column: 'file_url' },
  { table: 'financial_records', column: 'receipt_url' },
  { table: 'generated_reports', column: 'file_url' },
  { table: 'role_change_requests', column: 'profile_payload' },
  { table: 'pharmacy_stock_adjustments', column: 'evidence_url' },
  { table: 'dispensing_records', column: 'signature_url' },
  { table: 'grooming_providers', column: 'logo_url' },
  { table: 'grooming_pet_profile', column: 'photo_url' },
  { table: 'grooming_order_items', column: 'photo_url' },
  { table: 'grooming_intake', column: 'before_photos' },
  { table: 'grooming_report_card', column: 'after_photos' },
  { table: 'grooming_safety_escalations', column: 'photos' },
  { table: 'grooming_disputes', column: 'images' },
  // Learn (BLG-037): the working copy and every kept version, so a picture in a published, archived or older version stays.
  { table: 'learn_posts', column: 'cover_url' },
  { table: 'learn_posts', column: 'body' },
  { table: 'learn_post_revisions', column: 'cover_url' },
  { table: 'learn_post_revisions', column: 'body' },
];

class UploadedFileService {
  async remember(file: StoredFile, userId: string): Promise<void> {
    await database.query(
      `INSERT INTO uploaded_files (storage_key, url, uploaded_by) VALUES ($1, $2, $3)
       ON CONFLICT (storage_key) DO UPDATE SET url = EXCLUDED.url, uploaded_by = EXCLUDED.uploaded_by`,
      [file.key, file.url, userId]
    );
  }

  async uploaderOf(key: string): Promise<{ found: boolean; uploadedBy: string | null; url: string }> {
    const r = await database.query('SELECT uploaded_by, url FROM uploaded_files WHERE storage_key = $1', [key]);
    return { found: r.rows.length > 0, uploadedBy: r.rows[0]?.uploaded_by || null, url: r.rows[0]?.url || '' };
  }

  /** Does any saved record still show this file? `needle` is its storage key (part of its address). */
  async isInUse(needle: string): Promise<boolean> {
    const sql = REFERENCES
      .map(r => `EXISTS (SELECT 1 FROM ${r.table} WHERE position($1 in COALESCE(${r.column}::text, '')) > 0${r.where ? ` AND ${r.where}` : ''})`)
      .join(' OR ');
    const res = await database.query(`SELECT (${sql}) AS used`, [needle]);
    return res.rows[0]?.used === true;
  }

  async destroy(key: string): Promise<boolean> {
    if (!(await storage.delete(key))) return false;
    await database.query('DELETE FROM uploaded_files WHERE storage_key = $1', [key]);
    return true;
  }

  /**
   * Uploads nobody attached: a photo chosen and never saved, a form abandoned. A file is removed only when it is older than
   * `olderThanDays` (so a form left open for a few days still saves), no saved record shows it (the same REFERENCES list the
   * delete button uses), and we know who uploaded it (files from before ownership was recorded have no row and are never
   * touched). A bounded batch per run; returns how many were removed. Never throws.
   */
  async sweepUnattached(olderThanDays = 30, batch = 200): Promise<{ checked: number; removed: number }> {
    let checked = 0;
    let removed = 0;
    try {
      const r = await database.query(
        `SELECT storage_key FROM uploaded_files WHERE created_at < NOW() - ($1::int * INTERVAL '1 day') ORDER BY created_at ASC LIMIT $2`,
        [olderThanDays, batch]
      );
      for (const row of r.rows) {
        checked++;
        try {
          if (!(await this.isInUse(row.storage_key)) && (await this.destroy(row.storage_key))) removed++;
        } catch (err: any) {
          logger.warn('Could not remove an unattached upload', { error: err.message });
        }
      }
      if (removed) logger.info('Unattached uploads removed', { checked, removed });
    } catch (err: any) {
      logger.warn('Unattached upload clean-up failed', { error: err.message });
    }
    return { checked, removed };
  }

  /**
   * A record stopped showing these files (a photo replaced or removed, a listing deleted): delete each one that `ownerId`
   * uploaded and nothing else shows. Never throws - clearing up must not fail the save that has already happened.
   */
  async release(urls: Array<string | null | undefined>, ownerId: string): Promise<void> {
    for (const url of urls) {
      if (!url) continue;
      try {
        const keyInUrl = extractStorageKeyFromUrl(url);
        const r = await database.query('SELECT storage_key, uploaded_by FROM uploaded_files WHERE url = $1 OR storage_key = $2', [url, keyInUrl]);
        const row = r.rows[0];
        if (row && row.uploaded_by !== ownerId) continue; // somebody else's file, whatever address was pasted here
        // Files uploaded before ownership was recorded have no row: their key can be read from a cloud address.
        const key: string | null = row?.storage_key || keyInUrl;
        if (key && !(await this.isInUse(key))) await this.destroy(key);
      } catch (err: any) {
        logger.warn('Could not clear up a replaced file', { error: err.message });
      }
    }
  }
}

export default new UploadedFileService();
