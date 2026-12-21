import { Request, Response, NextFunction } from 'express';
import database from '../utils/database';
import { asyncHandler } from '../utils/errorHandler';
import { CodedError } from '../utils/errors';

/**
 * The people who run the desk of a clinic outside any hospital network: its owner, its doctors, its receptionist, nurse and other staff.
 * Networks have their own desk and consent rules, so a hospital inside one never passes here.
 */
export const requireStandaloneDesk = asyncHandler(async (req: Request, _res: Response, next: NextFunction) => {
  const id = req.params.hospitalId;
  const member = /^[0-9a-f-]{36}$/i.test(String(id)) && (await database.query(
    `SELECT 1 FROM vet_hospitals h
      WHERE h.id = $1 AND h.is_active = true AND h.is_network_branch IS NOT TRUE
        AND NOT EXISTS (SELECT 1 FROM hospital_network_hospitals j WHERE j.hospital_id = h.id AND j.is_active = true)
        AND (h.owner_id = $2
          OR EXISTS (SELECT 1 FROM hospital_doctors d WHERE d.hospital_id = h.id AND d.doctor_id = $2 AND d.is_active = true AND (d.ends_at IS NULL OR d.ends_at > NOW()))
          OR EXISTS (SELECT 1 FROM staff_positions s WHERE s.hospital_id = h.id AND s.user_id = $2 AND s.is_active = true))`,
    [id, (req as any).userId])).rows.length > 0;
  if (!member) throw new CodedError(403, 'HOSP_NOT_MEMBER', 'You are not a member of this hospital');
  next();
});
