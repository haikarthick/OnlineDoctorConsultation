import { Request, Response, NextFunction } from 'express';
import database from '../utils/database';
import { asyncHandler } from '../utils/errorHandler';
import { CodedError } from '../utils/errors';
import { CLINIC_DOCTOR_SQL, CLINIC_TEAM_SQL } from '../services/ClinicRoleMatrix';

const MEMBER_SQL = `SELECT (h.is_network_branch IS TRUE OR h.branch_network_id IS NOT NULL
          OR EXISTS (SELECT 1 FROM hospital_network_hospitals j WHERE j.hospital_id = h.id AND j.is_active = true)) AS branch,
          (h.closed_at IS NOT NULL) AS closed
     FROM vet_hospitals h
    WHERE h.id = $1 AND (h.is_active = true OR (h.closed_at IS NOT NULL AND h.owner_id = $2)) AND ${CLINIC_TEAM_SQL('h', '$2')}`;
const CLOSED = 'This clinic is closed, so nothing new can be added. Its receipts and records stay here to read and download. You can open the clinic again in My Hospital, Settings.';

/** What a clinic that has since joined a hospital network may still do on its own clinic screens: read its history, and collect old dues. */
const BRANCH_MAY = [
  (m: string) => m === 'GET',
  (m: string, p: string) => m === 'POST' && p === '/hospitals/:hospitalId/visits/:visitId/payments',
  (m: string, p: string) => m === 'POST' && p === '/hospitals/:hospitalId/visits/dues/remind',
];
const NOW_BRANCH = 'This clinic is now part of a hospital network, so new visits, receipts, papers and stock changes are made on the network\'s desk and pharmacy. The clinic\'s earlier receipts, papers and stock stay here to read, and old dues can still be collected.';

const deskGate = (keepsHistory: boolean) => asyncHandler(async (req: Request, _res: Response, next: NextFunction) => {
  const id = req.params.hospitalId;
  const row = /^[0-9a-f-]{36}$/i.test(String(id)) ? (await database.query(MEMBER_SQL, [id, (req as any).userId])).rows[0] : undefined;
  if (!row) throw new CodedError(403, 'HOSP_NOT_MEMBER', 'You are not a member of this hospital');
  // VPR-117: a closed clinic is read-only for its owner
  if (row.closed && req.method !== 'GET') throw new CodedError(403, 'DESK_CLINIC_CLOSED', CLOSED);
  if (row.branch) {
    // VPR-115: a clinic that became a network branch keeps its own records; new desk work moves to the network's own rules
    const path = String((req as any).route?.path || '');
    if (!keepsHistory || !BRANCH_MAY.some(f => f(req.method, path))) throw new CodedError(403, 'DESK_NOW_BRANCH', NOW_BRANCH);
  }
  next();
});

/**
 * The people who run the desk of a clinic outside any hospital network: its owner, its doctors, its receptionist, nurse and other staff.
 * Networks have their own desk and consent rules. A clinic that has since joined a network keeps reading its own history here and can
 * still collect old dues; anything new is refused in words (VPR-115).
 */
export const requireStandaloneDesk = deskGate(true);

/** The same people, for what only a clinic outside a network has at all (its plan): a network branch is refused in words. */
export const requireStandaloneOnly = deskGate(false);

/** After requireStandaloneDesk: only the person who owns the clinic (its plan is theirs to choose). */
export const requireClinicOwner = asyncHandler(async (req: Request, _res: Response, next: NextFunction) => {
  const r = await database.query(`SELECT 1 FROM vet_hospitals WHERE id = $1 AND owner_id = $2`, [req.params.hospitalId, (req as any).userId]);
  if (!r.rows.length) throw new CodedError(403, 'DESK_OWNER_ONLY', "Only the clinic's owner can see and change its plan. Ask the owner.");
  next();
});

/** After requireStandaloneDesk: only the clinic's owner and its working doctors (the drug register is theirs to keep). */
export const requireClinicDoctor = asyncHandler(async (req: Request, _res: Response, next: NextFunction) => {
  const r = await database.query(
    `SELECT 1 FROM vet_hospitals h WHERE h.id = $1 AND ${CLINIC_DOCTOR_SQL('h', '$2')}`,
    [req.params.hospitalId, (req as any).userId]);
  if (!r.rows.length) throw new CodedError(403, 'DESK_DOCTOR_ONLY', "Only the clinic's doctors can open the drug register. Ask the doctor.");
  next();
});
