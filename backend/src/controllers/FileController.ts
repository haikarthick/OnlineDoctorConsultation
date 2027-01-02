/**
 * File Upload Controller
 *
 * Provides endpoints for uploading and deleting files. Who uploaded what is kept in the database (UploadedFileService).
 * Uses the storage abstraction so the backend is S3-ready.
 */

import { Request, Response } from 'express';
import storage from '../utils/storage';
import logger from '../utils/logger';
import UploadedFileService from '../services/UploadedFileService';

// Hard cap on listing video length - keeps a single upload's Cloudinary
// storage+bandwidth credits small and matches what a farmer can realistically
// capture/upload on a mobile connection to show an animal's condition.
const MAX_VIDEO_DURATION_SECONDS = 60;

export class FileController {
  /**
   * POST /api/files/upload
   * Body: multipart/form-data with field "file" (single) and optional "folder"
   */
  static async upload(req: Request, res: Response) {
    if (!req.file) {
      return res.status(400).json({ error: { code: 'FILE_MISSING', message: 'No file arrived. Choose the file again and upload it.' } });
    }

    const folder = String(req.body.folder || 'general');
    if (!/^[a-z0-9_/-]{1,80}$/i.test(folder) || folder.includes('..')) {
      return res.status(400).json({ error: { code: 'FILE_BAD_FOLDER', message: 'This file could not be stored. Reload the page and upload it again.' } });
    }
    const storedFile = await storage.save(req.file, folder);

    // Automated screening (only when configured, only marketplace photos): a rejected photo is removed
    // straight away and the person is told in plain words what to do. "Pending" is let through and left to
    // the report button and the review queue.
    if (storedFile.moderation === 'rejected') {
      const deleted = await storage.delete(storedFile.key);
      if (!deleted) logger.error(`Orphaned rejected photo left in storage - delete failed for key=${storedFile.key}`);
      return res.status(422).json({
        error: {
          code: 'MEDIA_REJECTED',
          message: 'This photo could not be accepted because it may not be suitable to show to buyers. Please choose a different photo of the animal.',
        },
      });
    }

    const record = {
      ...storedFile,
      uploadedBy: (req as any).userId as string,
      uploadedAt: new Date().toISOString(),
    };
    await UploadedFileService.remember(storedFile, record.uploadedBy);

    logger.info(`File uploaded: ${storedFile.key} by ${record.uploadedBy}`);
    return res.status(201).json(record);
  }

  /**
   * POST /api/files/upload-video
   * Body: multipart/form-data with field "file" (single) and optional "folder"
   * Enforces a max duration server-side (multer can only bound file size,
   * not length) - if the uploaded video is too long, it's deleted from
   * storage immediately and the request is rejected, so we never bill
   * storage/bandwidth credits for a rejected upload.
   */
  static async uploadVideo(req: Request, res: Response, maxSeconds: number = MAX_VIDEO_DURATION_SECONDS) {
    if (!req.file) {
      return res.status(400).json({ error: { code: 'FILE_MISSING', message: 'No file arrived. Choose the file again and upload it.' } });
    }

    const folder = String(req.body.folder || 'general');
    if (!/^[a-z0-9_/-]{1,80}$/i.test(folder) || folder.includes('..')) {
      return res.status(400).json({ error: { code: 'FILE_BAD_FOLDER', message: 'This file could not be stored. Reload the page and upload it again.' } });
    }

    const storedFile = await storage.save(req.file, `${folder}/video`);
    const MAX_VIDEO_DURATION_SECONDS_NOW = maxSeconds;

    if (typeof storedFile.duration === 'number' && storedFile.duration > MAX_VIDEO_DURATION_SECONDS_NOW) {
      const deleted = await storage.delete(storedFile.key);
      if (!deleted) {
        // storage.delete() already warn-logs the underlying error - this is a distinct,
        // higher-severity log specifically for "an oversized video is now permanently
        // parked in storage consuming credits with nothing left to retry the delete,"
        // since the client only ever sees a generic 400 and has no reason to retry.
        logger.error(`Orphaned rejected video left in storage - delete failed for key=${storedFile.key}, duration=${storedFile.duration}s, uploadedBy=${(req as any).userId || 'anonymous'}`);
      }
      return res.status(400).json({
        message: `This video is ${Math.round(storedFile.duration)} seconds long; the longest allowed here is ${MAX_VIDEO_DURATION_SECONDS_NOW} seconds. Shorten it and upload it again.`,
        error: {
          code: 'VIDEO_TOO_LONG',
          message: `This video is ${Math.round(storedFile.duration)} seconds long; the longest allowed here is ${MAX_VIDEO_DURATION_SECONDS_NOW} seconds. Shorten it and upload it again.`,
          maxSeconds: MAX_VIDEO_DURATION_SECONDS_NOW,
          params: { seconds: Math.round(storedFile.duration), max: MAX_VIDEO_DURATION_SECONDS_NOW },
        },
      });
    }

    const record = {
      ...storedFile,
      uploadedBy: (req as any).userId as string,
      uploadedAt: new Date().toISOString(),
    };
    await UploadedFileService.remember(storedFile, record.uploadedBy);

    logger.info(`Video uploaded: ${storedFile.key} by ${record.uploadedBy} (${storedFile.duration ?? '?'}s)`);
    return res.status(201).json(record);
  }

  /**
   * DELETE /api/files/:key(*)
   * Delete a file by its storage key
   */
  static async remove(req: Request, res: Response) {
    const key = req.params[0] || req.params.key;
    if (!key) {
      return res.status(400).json({ error: 'File key is required.' });
    }

    // Only the person who uploaded a file (or an admin) may delete it. A file that does not exist and one that belongs to someone else
    // get the SAME answer, so file keys cannot be probed.
    const rec = await UploadedFileService.uploaderOf(key);
    const me = (req as any).userId as string | undefined;
    const isAdmin = (req as any).userRole === 'admin' || ((req as any).userRoles || []).includes('admin');
    if (!rec.found || (!isAdmin && rec.uploadedBy !== me)) {
      return res.status(isAdmin ? 404 : 403).json({
        success: false,
        message: 'You can delete only files you uploaded yourself. Check you chose the right file, or ask the person who added it.',
        error: { code: 'FILE_NOT_YOURS', message: 'You can delete only files you uploaded yourself. Check you chose the right file, or ask the person who added it.' },
      });
    }

    if (await UploadedFileService.isInUse(key)) {
      const message = 'This file is still shown on a saved record, so it was kept. To remove a profile or listing photo, take it off on that screen and save. Health records, bills and certificates keep their files.';
      return res.status(409).json({ success: false, message, error: { code: 'FILE_IN_USE', message } });
    }
    if (!(await UploadedFileService.destroy(key))) {
      const message = 'The file could not be deleted just now. Please try again in a few minutes.';
      return res.status(503).json({ success: false, message, error: { code: 'FILE_DELETE_FAILED', message } });
    }
    logger.info(`File deleted: ${key}`);
    return res.json({ message: 'File deleted successfully.' });
  }
}
