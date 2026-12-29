/**
 * HospitalDocumentController
 *
 * Routes handled:
 *   POST   /vet-hospitals/:id/documents          - upload a document (vet owner)
 *   GET    /vet-hospitals/:id/documents          - list docs for a hospital
 *   PUT    /vet-hospitals/:id/documents/:docId/review  - admin review (approve/reject)
 *   GET    /vet-hospitals/admin/pending          - admin: list hospitals pending verification
 */

import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import HospitalDocumentService from '../services/HospitalDocumentService';
import VetHospitalService from '../services/VetHospitalService';
import { ForbiddenError, ValidationError, NotFoundError } from '../utils/errors';
import type { DocType } from '../services/HospitalDocumentService';
import { REQUIRED_DOC_TYPES } from '../services/HospitalDocumentService';
import storage, { readPrivateFile } from '../utils/storage';
import database from '../utils/database';

class HospitalDocumentController {

  // ── Upload document ──────────────────────────────────────
  async uploadDocument(req: AuthRequest, res: Response): Promise<void> {
    const { id: hospitalId } = req.params;
    if (!(await VetHospitalService.isAdminOrOwner(hospitalId, req.userId!, req.userRole!))) {
      throw new ForbiddenError('Only the hospital owner or medical director can upload compliance documents', 'HOSP_DOC_UPLOAD_ROLE');
    }
    const { docType, expiryDate } = req.body as { docType: DocType; expiryDate?: string };

    if (!docType || !REQUIRED_DOC_TYPES.includes(docType)) {
      throw new ValidationError(
        `docType must be one of: ${REQUIRED_DOC_TYPES.join(', ')}`, undefined, 'GEN_MISSING'
      );
    }

    let fileUrl: string;
    let fileName: string;

    // multer .any() populates req.files (array), not req.file
    const uploadedFile = req.file || (req.files as Express.Multer.File[] | undefined)?.[0];

    if (uploadedFile) {
      // Actual file upload via multipart/form-data
      const stored = await storage.save(uploadedFile, `hospital-docs/${hospitalId}`);
      fileUrl = stored.url;
      fileName = uploadedFile.originalname;
    } else if (req.body.fileUrl) {
      // A pre-uploaded file must be one of this app's own stored files - never any address someone types
      const own = String(req.body.fileUrl);
      if (!/^https:\/\/res\.cloudinary\.com\//.test(own) && !/\/uploads\//.test(own)) {
        throw new ValidationError('Upload the document file itself from the Documents tab.', undefined, 'HSP_DOC_FILE_REQUIRED');
      }
      fileUrl = own;
      fileName = req.body.fileName || 'document';
    } else {
      throw new ValidationError('Provide a file (multipart) or a fileUrl in the body', undefined, 'GEN_MISSING');
    }

    const doc = await HospitalDocumentService.uploadDocument(
      hospitalId,
      req.userId!,
      { docType, fileName, fileUrl, expiryDate: expiryDate || null },
    );
    res.status(201).json({ success: true, data: doc });
  }

  // ── List documents for a hospital ───────────────────────
  async listDocuments(req: AuthRequest, res: Response): Promise<void> {
    const { id: hospitalId } = req.params;
    if (req.userRole !== 'admin') {
      const role = await VetHospitalService.getMemberRole(hospitalId, req.userId!);
      if (!role) throw new ForbiddenError('You are not a member of this hospital', 'HOSP_NOT_MEMBER');
    }
    const docs = await HospitalDocumentService.getDocuments(hospitalId);
    res.json({ success: true, data: docs });
  }

  // ── Open one document's file (S6): members of the hospital and the platform admin only ──
  async downloadDocument(req: AuthRequest, res: Response): Promise<void> {
    const { id: hospitalId, docId } = req.params;
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const missing = () => { throw new NotFoundError('This document could not be found. Open the Documents tab again.', undefined, 'HSP_DOC_MISSING'); };
    if (!uuid.test(hospitalId) || !uuid.test(docId)) missing();
    if (req.userRole !== 'admin') {
      const role = await VetHospitalService.getMemberRole(hospitalId, req.userId!);
      if (!role) throw new ForbiddenError('You are not a member of this hospital', 'HOSP_NOT_MEMBER');
    }
    const row = await database.query(
      'SELECT file_url, file_name FROM hospital_documents WHERE id = $1 AND hospital_id = $2', [docId, hospitalId]);
    if (!row.rows[0]) missing();
    const file = await readPrivateFile(row.rows[0].file_url);
    if (!file) throw new NotFoundError('The file for this document is no longer stored. Upload it again from the Documents tab.', undefined, 'HSP_DOC_FILE_GONE');
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data: blob:; style-src 'unsafe-inline'; sandbox");
    res.setHeader('Content-Disposition', `inline; filename="${String(row.rows[0].file_name || 'document').replace(/[^\w.\- ]/g, '_')}"`);
    res.send(file.body);
  }

  // ── Admin: review a document ─────────────────────────────
  async reviewDocument(req: AuthRequest, res: Response): Promise<void> {
    if (req.userRole !== 'admin') throw new ForbiddenError('Admin only', 'ADMIN_ONLY');
    const { docId } = req.params;
    const { status, rejectionReason } = req.body;
    if (!['approved', 'rejected'].includes(status)) {
      throw new ValidationError('status must be "approved" or "rejected"', undefined, 'GEN_MISSING');
    }
    const doc = await HospitalDocumentService.reviewDocument(docId, req.userId!, {
      status, rejectionReason,
    });
    res.json({ success: true, data: doc });
  }

  // ── Admin: list hospitals pending verification ───────────
  async listPendingVerification(req: AuthRequest, res: Response): Promise<void> {
    if (req.userRole !== 'admin') throw new ForbiddenError('Admin only', 'ADMIN_ONLY');
    const { status, limit, offset } = req.query as any;
    const result = await HospitalDocumentService.listPendingVerification({
      status, limit: parseInt(limit) || 20, offset: parseInt(offset) || 0,
    });
    res.json({ success: true, data: result });
  }
}

export default new HospitalDocumentController();
