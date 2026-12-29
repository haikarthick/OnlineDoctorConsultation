/**
 * Storage Abstraction Layer
 *
 * Provides a unified interface for file storage with two backends:
 * 1. LocalStorage      - saves to disk (default, development)
 * 2. CloudinaryStorage - production (images + video, see render.yaml)
 *
 * Switch backends via the STORAGE_DRIVER env var ('local' | 'cloudinary').
 */

import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import config, { getBackendUrl } from '../config';
import logger from './logger';

// ── Types ─────────────────────────────────────────────────────

export interface StoredFile {
  /** Original client filename */
  originalName: string;
  /** Server-side filename (unique) */
  fileName: string;
  /** MIME type */
  mimeType: string;
  /** Size in bytes */
  size: number;
  /** Public URL or relative path to reach the file */
  url: string;
  /** Storage key (path or S3 key) */
  key: string;
  /** Video duration in seconds - only set by drivers that can report it (Cloudinary) */
  duration?: number;
  /** Automated screening result, only when MEDIA_MODERATION is set and the upload was screened (Cloudinary) */
  moderation?: 'approved' | 'rejected' | 'pending';
}

/**
 * Folders whose uploads are screened when MEDIA_MODERATION is set. Marketplace photos are shown to the public;
 * medical photos (wounds, surgery, post-mortems) are NOT screened - an automated "graphic content" check would
 * wrongly flag exactly the pictures a vet needs to see.
 */
export const MODERATED_FOLDER_PREFIXES = ['marketplace'];

/**
 * Folders holding documents nobody may open by link alone (S6, launch 2026-12-29): a clinic's KYC papers (PAN, Aadhaar,
 * bank, licences). Cloudinary stores them as 'authenticated' assets and the local driver's /uploads path refuses them;
 * they are read back only through a signed-in route that checks who is asking (readPrivateFile below).
 */
export const PRIVATE_FOLDER_PREFIXES = ['hospital-docs'];
export function isPrivateFolder(folder: string): boolean {
  return PRIVATE_FOLDER_PREFIXES.some(p => folder === p || folder.startsWith(p + '/'));
}

export function shouldModerate(folder: string, isVideo: boolean, setting: string | undefined): boolean {
  return !!setting && !isVideo && MODERATED_FOLDER_PREFIXES.some(p => folder === p || folder.startsWith(p + '/'));
}

/** Cloudinary returns `moderation: [{ kind, status }]` on an upload that was screened. Rejected wins over pending wins over approved. */
export function summarizeModeration(moderation: unknown): 'approved' | 'rejected' | 'pending' | undefined {
  if (!Array.isArray(moderation) || moderation.length === 0) return undefined;
  const statuses = moderation.map((m: any) => String(m?.status || '').toLowerCase());
  if (statuses.includes('rejected')) return 'rejected';
  if (statuses.includes('pending')) return 'pending';
  if (statuses.includes('approved')) return 'approved';
  return undefined;
}

export interface StorageDriver {
  save(file: Express.Multer.File, folder: string): Promise<StoredFile>;
  /** Returns true if the asset was deleted (or never existed), false if deletion failed. */
  delete(key: string): Promise<boolean>;
  getUrl(key: string): string;
}

// ── Local Storage Driver ──────────────────────────────────────

const UPLOAD_ROOT = path.resolve(
  process.env.UPLOAD_DIR || path.join(__dirname, '..', '..', 'uploads')
);

class LocalStorage implements StorageDriver {
  constructor() {
    // Ensure base upload directory exists
    if (!fs.existsSync(UPLOAD_ROOT)) {
      fs.mkdirSync(UPLOAD_ROOT, { recursive: true });
    }
  }

  async save(file: Express.Multer.File, folder: string): Promise<StoredFile> {
    const dir = path.resolve(UPLOAD_ROOT, folder);
    // Guard against path traversal - resolved dir must stay inside UPLOAD_ROOT
    if (!dir.startsWith(UPLOAD_ROOT + path.sep) && dir !== UPLOAD_ROOT) {
      throw new Error('Invalid upload path');
    }
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const ext = path.extname(file.originalname);
    const uniqueName = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${ext}`;
    const destPath = path.join(dir, uniqueName);

    // multer memory-storage: file.buffer is available
    if (file.buffer) {
      fs.writeFileSync(destPath, file.buffer);
    } else if (file.path) {
      // disk-storage: move from temp to permanent location
      fs.renameSync(file.path, destPath);
    }

    const key = `${folder}/${uniqueName}`;
    return {
      originalName: file.originalname,
      fileName: uniqueName,
      mimeType: file.mimetype,
      size: file.size,
      url: `${getBackendUrl()}/uploads/${key}`,
      key,
    };
  }

  async delete(key: string): Promise<boolean> {
    const filePath = path.join(UPLOAD_ROOT, key);
    try {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
      return true;
    } catch (err: any) {
      logger.warn(`Local file delete failed for key=${key}: ${err.message}`);
      return false;
    }
  }

  getUrl(key: string): string {
    return `${getBackendUrl()}/uploads/${key}`;
  }
}

// ── Cloudinary Storage Driver ──────────────────────────────────
// Free-tier friendly: images are auto-optimized (format/quality/size-capped)
// on upload, videos are stored with auto quality so delivery adapts to the
// viewer's connection. Resource type (image vs video) is inferred from the
// upload folder - callers append '/video' for video uploads - so delete()
// knows which Cloudinary API to call without changing the StorageDriver
// interface.

const VIDEO_FOLDER_MARKER = '/video';

class CloudinaryStorage implements StorageDriver {
  private cloudinary: typeof import('cloudinary').v2;

  constructor() {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { v2 } = require('cloudinary');
    this.cloudinary = v2;

    if (process.env.CLOUDINARY_URL) {
      // SDK auto-parses CLOUDINARY_URL (cloudinary://key:secret@cloud_name) - nothing else to do.
      this.cloudinary.config({ secure: true });
    } else {
      this.cloudinary.config({
        cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
        api_key: process.env.CLOUDINARY_API_KEY,
        api_secret: process.env.CLOUDINARY_API_SECRET,
        secure: true,
      });
    }
    logger.info(`Cloudinary storage driver initialised - cloud=${this.cloudinary.config().cloud_name || '(from CLOUDINARY_URL)'}`);
  }

  /** A private document: stored as an 'authenticated' asset, unchanged (no resize), and never given a public link. */
  private async savePrivate(file: Express.Multer.File, folder: string): Promise<StoredFile> {
    const result: any = await new Promise((resolve, reject) => {
      const uploadStream = this.cloudinary.uploader.upload_stream({
        folder, resource_type: 'image', type: 'authenticated',
        public_id: `${Date.now()}-${crypto.randomBytes(8).toString('hex')}`,
      }, (err: any, res: any) => { if (err) reject(err); else resolve(res); });
      uploadStream.end(file.buffer);
    });
    return {
      originalName: file.originalname,
      fileName: `${result.public_id}.${result.format}`,
      mimeType: file.mimetype,
      size: file.size,
      url: result.secure_url,
      key: result.public_id,
    };
  }

  /** A short-lived download link for a stored asset (private or public), made on the server for one signed-in request. */
  signedDownloadUrl(storedUrl: string): string | null {
    const m = storedUrl.match(/res\.cloudinary\.com\/[^/]+\/(image|video|raw)\/(upload|authenticated|private)\/(?:s--[^/]+--\/)?(?:v\d+\/)?(.+)\.([a-zA-Z0-9]+)$/);
    if (!m) return null;
    const [, resourceType, type, publicId, format] = m;
    return this.cloudinary.utils.private_download_url(publicId, format, {
      resource_type: resourceType, type, expires_at: Math.floor(Date.now() / 1000) + 300,
    });
  }

  private isVideo(folder: string, mimetype: string): boolean {
    return folder.endsWith(VIDEO_FOLDER_MARKER) || mimetype.startsWith('video/');
  }

  async save(file: Express.Multer.File, folder: string): Promise<StoredFile> {
    const isVideo = this.isVideo(folder, file.mimetype);
    const resourceType = isVideo ? 'video' : 'image';
    if (isPrivateFolder(folder)) return this.savePrivate(file, folder);

    const uploadOptions: Record<string, any> = {
      folder,
      resource_type: resourceType,
      // Unique, filesystem-safe public_id - Cloudinary would otherwise derive
      // one from the original filename, which can collide or leak PII.
      public_id: `${Date.now()}-${crypto.randomBytes(8).toString('hex')}`,
    };
    if (isVideo) {
      // q_auto adapts bitrate/quality to the viewer's connection on delivery.
      uploadOptions.transformation = [{ quality: 'auto', fetch_format: 'auto' }];
    } else {
      // Cap the longest side at 1600px (matches the resize target proven out
      // by Craigslist/Facebook for user-submitted photos) and auto-optimize
      // format/quality so mobile viewers on slow connections aren't stuck
      // downloading full-resolution originals.
      uploadOptions.transformation = [
        { width: 1600, height: 1600, crop: 'limit' },
        { quality: 'auto', fetch_format: 'auto' },
      ];
    }

    // Optional automated screening (a Cloudinary moderation add-on, e.g. MEDIA_MODERATION=aws_rek). Off unless set.
    if (shouldModerate(folder, isVideo, process.env.MEDIA_MODERATION)) uploadOptions.moderation = process.env.MEDIA_MODERATION;

    const result: any = await new Promise((resolve, reject) => {
      const uploadStream = this.cloudinary.uploader.upload_stream(uploadOptions, (err: any, res: any) => {
        if (err) reject(err); else resolve(res);
      });
      uploadStream.end(file.buffer);
    });

    return {
      originalName: file.originalname,
      fileName: `${result.public_id}.${result.format}`,
      mimeType: file.mimetype,
      size: result.bytes,
      url: result.secure_url,
      key: result.public_id,
      duration: typeof result.duration === 'number' ? result.duration : undefined,
      moderation: summarizeModeration(result.moderation),
    };
  }

  async delete(key: string): Promise<boolean> {
    const resourceType = key.includes(VIDEO_FOLDER_MARKER) ? 'video' : 'image';
    try {
      await this.cloudinary.uploader.destroy(key, { resource_type: resourceType });
      return true;
    } catch (err: any) {
      logger.warn(`Cloudinary delete failed for key=${key}: ${err.message}`);
      return false;
    }
  }

  getUrl(key: string): string {
    const resourceType = key.includes(VIDEO_FOLDER_MARKER) ? 'video' : 'image';
    return this.cloudinary.url(key, { resource_type: resourceType, secure: true });
  }
}

// ── URL → storage key ─────────────────────────────────────────
// The DB stores full delivery URLs (marketplace_listings.images/video_url), not raw
// storage keys - callers that need to delete an asset (e.g. MarketplaceService cleaning
// up removed/replaced media) must reverse the URL back into a key first. Cloudinary
// delivery URLs are always shaped
// https://res.cloudinary.com/<cloud>/<image|video>/upload/v<version>/<public_id>.<ext>
// (this app always sets an explicit public_id on upload - see CloudinaryStorage.save -
// so <public_id> here includes the folder path exactly as stored in the DB `key`/`url`
// pair). Returns null for anything that doesn't match (legacy local /uploads/ paths,
// empty/undefined) - callers should treat null as "nothing to delete."
export function extractStorageKeyFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  // Greedy capture + mandatory trailing extension so the LAST dot-extension is stripped
  // correctly (a lazy capture with an optional extension group would never backtrack into
  // stripping it, since "match zero characters of the optional group" always succeeds
  // first - leaving the extension incorrectly inside the returned key).
  const match = url.match(/res\.cloudinary\.com\/[^/]+\/(?:image|video)\/upload\/v\d+\/(.+)\.[a-zA-Z0-9]+$/);
  return match ? match[1] : null;
}

// ── Factory ───────────────────────────────────────────────────

const KNOWN_DRIVERS = ['local', 'cloudinary'];

function createStorageDriver(): StorageDriver {
  const raw = process.env.STORAGE_DRIVER;
  const driver = (raw || 'local').toLowerCase();

  if (raw && !KNOWN_DRIVERS.includes(driver)) {
    // A typo'd STORAGE_DRIVER (e.g. "clodinary") would otherwise silently fall through to
    // LocalStorage - on Render's ephemeral disk that means uploads work fine until the
    // next deploy/restart wipes them, with zero error signal until a user notices missing
    // images days later. Loud at boot beats silent data loss.
    logger.error(`STORAGE_DRIVER="${raw}" is not a recognized driver (expected one of: ${KNOWN_DRIVERS.join(', ')}) - falling back to 'local'. On an ephemeral-disk host this means uploaded files WILL be lost on the next deploy/restart.`);
  } else if (!raw) {
    logger.warn(`STORAGE_DRIVER is not set - defaulting to 'local'. On an ephemeral-disk host (e.g. Render free tier) uploaded files will be lost on the next deploy/restart; set STORAGE_DRIVER=cloudinary there instead.`);
  }

  switch (driver) {
    case 'cloudinary':
      return new CloudinaryStorage();
    case 'local':
    default:
      return new LocalStorage();
  }
}

const storage: StorageDriver = createStorageDriver();

/**
 * Reads back a stored file for a route that has ALREADY checked who is asking. Only this app's own storage is read: a
 * local /uploads/ path inside the upload folder, or a res.cloudinary.com asset of this account - never any other address
 * (no server-side fetch of a URL someone typed). Returns null when the file is not there.
 */
export async function readPrivateFile(storedUrl: string | null | undefined): Promise<{ body: Buffer; contentType: string } | null> {
  if (!storedUrl) return null;
  const local = storedUrl.match(/\/uploads\/(.+)$/);
  if (local && !/^https:\/\/res\.cloudinary\.com\//.test(storedUrl)) {
    const filePath = path.resolve(UPLOAD_ROOT, decodeURIComponent(local[1]));
    if (!filePath.startsWith(UPLOAD_ROOT + path.sep) || !fs.existsSync(filePath)) return null;
    const ext = path.extname(filePath).toLowerCase();
    const types: Record<string, string> = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
    return { body: fs.readFileSync(filePath), contentType: types[ext] || 'application/octet-stream' };
  }
  if (/^https:\/\/res\.cloudinary\.com\//.test(storedUrl) && storage instanceof CloudinaryStorage) {
    const url = storage.signedDownloadUrl(storedUrl);
    if (!url) return null;
    const r = await fetch(url);
    if (!r.ok) return null;
    return { body: Buffer.from(await r.arrayBuffer()), contentType: r.headers.get('content-type') || 'application/octet-stream' };
  }
  return null;
}

export default storage;
