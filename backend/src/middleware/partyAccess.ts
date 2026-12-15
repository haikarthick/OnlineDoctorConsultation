import { Response, NextFunction } from 'express';
import database from '../utils/database';
import { AuthRequest } from './auth';
import { checkAnimalAccess } from './hospitalDataIsolation';
import AnimalAccessService, { ANIMAL_NO_ACCESS_MESSAGE } from '../services/AnimalAccessService';
import FarmAccessService from '../services/FarmAccessService';
import { vetClientSql, liveConsultationSql, grantingConsultationSql } from '../services/vetClientRule';

/**
 * Gates for ids that are NOT an animal or a farm: a consultation, a video session, a prescription, and the records one
 * document may point at. An id being hard to guess is not a gate. A missing id and someone else's id get the same
 * refusal, so ids cannot be probed.
 */
export const CONSULTATION_NO_ACCESS_MESSAGE =
  'We could not find that consultation among yours, so nothing was opened or changed. Open it from your appointments list.';
export const PRESCRIPTION_NOT_YOURS_MESSAGE =
  'Only the doctor who wrote this prescription can stop it, so nothing was changed. Ask that doctor, or contact support.';
export const LINK_NOT_YOURS_MESSAGE =
  'Something this entry is linked to (an appointment, consultation, batch cycle or person) does not belong with this animal or group, so nothing was saved. Open the form again from the right animal or group.';
export const SCHEDULE_NOT_YOURS_MESSAGE =
  "A doctor's days off and schedule are private to that doctor, so nothing was opened or changed. Sign in as that doctor, or ask an administrator.";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const asId = (v: unknown): string | null => (typeof v === 'string' && UUID.test(v) ? v : null);
const isAdmin = (req: AuthRequest) => req.userRole === 'admin' || (req.userRoles || []).includes('admin');
const actor = (req: AuthRequest) => ({ userId: req.userId!, role: req.userRole, roles: req.userRoles });

function refuse(res: Response, message: string, code: string) {
  return res.status(403).json({ success: false, message, error: { message, code } });
}

type Gate = (req: AuthRequest, res: Response, next: NextFunction) => Promise<unknown>;

/** Signed in, then admins pass; everyone else is decided by `allows`. */
function gate(message: string, code: string, allows: (req: AuthRequest) => Promise<boolean>): Gate {
  return async (req, res, next) => {
    if (!req.userId) return res.status(401).json({ success: false, message: 'Please sign in again.' });
    if (!isAdmin(req) && !(await allows(req))) return refuse(res, message, code);
    next();
  };
}

async function isConsultationParty(consultationId: string, userId: string): Promise<boolean> {
  const r = await database.query(
    'SELECT 1 FROM consultations WHERE id = $1 AND (user_id = $2 OR veterinarian_id = $2)', [consultationId, userId]
  );
  return r.rows.length > 0;
}

/** Only the patient and the doctor of the consultation. */
export function requireConsultationParty(source: 'params:consultationId' | 'body:consultationId'): Gate {
  const [where, key] = source.split(':') as ['params' | 'body', string];
  return gate(CONSULTATION_NO_ACCESS_MESSAGE, 'CONSULTATION_ACCESS_DENIED', async (req) => {
    const id = asId(where === 'params' ? req.params[key] : req.body?.[key]);
    return !!id && isConsultationParty(id, req.userId!);
  });
}

/** A video session belongs to its consultation's two people; a session with no consultation, to its two participants. */
export function requireSessionParty(idParam = 'id'): Gate {
  return gate(CONSULTATION_NO_ACCESS_MESSAGE, 'CONSULTATION_ACCESS_DENIED', async (req) => {
    const id = asId(req.params[idParam]);
    if (!id) return false;
    const r = await database.query('SELECT consultation_id, host_user_id, participant_user_id FROM video_sessions WHERE id = $1', [id]);
    const s = r.rows[0];
    if (!s) return false;
    if (s.consultation_id) return isConsultationParty(s.consultation_id, req.userId!);
    return s.host_user_id === req.userId || s.participant_user_id === req.userId;
  });
}

export function requirePrescriptionAuthor(idParam = 'id'): Gate {
  return gate(PRESCRIPTION_NOT_YOURS_MESSAGE, 'PRESCRIPTION_ACCESS_DENIED', async (req) => {
    const id = asId(req.params[idParam]);
    if (!id) return false;
    const r = await database.query('SELECT 1 FROM prescriptions WHERE id = $1 AND veterinarian_id = $2', [id, req.userId]);
    return r.rows.length > 0;
  });
}

/** A doctor's schedule, days off and blocked time are theirs: others neither write them nor read them (admins may). */
export function requireOwnSchedule(): Gate {
  return gate(SCHEDULE_NOT_YOURS_MESSAGE, 'SCHEDULE_ACCESS_DENIED', async (req) => {
    const named = req.body?.veterinarianId || req.params?.vetId;
    return !named || named === req.userId;
  });
}

/**
 * The records an entry points at must belong with its subject: a batch cycle to the group (or the animal's group), and a
 * consultation to the caller or to the same animal / group.
 */
export function requireLinkedRefs(options: { ownConsultationDecidedByService?: boolean } = {}): Gate {
  // A prescription is written FROM the doctor's own appointment, which can name an animal or group the screen does not
  // repeat; the prescription service reads the subject from it and answers RX_APPOINTMENT_MISMATCH in words when the
  // screen's animal or group is a different one. Every other document keeps the strict rule.
  const ownOk = options.ownConsultationDecidedByService === true;
  return gate(LINK_NOT_YOURS_MESSAGE, 'LINK_ACCESS_DENIED', async (req) => {
    const body = req.body || {};
    const animalId = asId(body.animalId);
    const groupId = asId(body.groupId);
    if (body.cycleId) {
      const cycleId = asId(body.cycleId);
      if (!cycleId) return false;
      const r = await database.query(
        `SELECT 1 FROM group_cycles gc WHERE gc.id = $1
            AND (gc.group_id = $2::uuid OR ($2::uuid IS NULL AND gc.group_id = (SELECT group_id FROM animals WHERE id = $3::uuid)))`,
        [cycleId, groupId, animalId]
      );
      if (!r.rows.length) return false;
    }
    if (body.consultationId) {
      const consultationId = asId(body.consultationId);
      if (!consultationId) return false;
      // About this animal or its herd; or one that names nothing, which the caller is on and the subject's owner or
      // farm team asked for. Another client's consultation can never be attached.
      const r = await database.query(
        `SELECT 1 FROM consultations c WHERE c.id = $1 AND (
              c.animal_id = $3::uuid
           OR c.group_id = $4::uuid
           OR c.group_id = (SELECT a.group_id FROM animals a WHERE a.id = $3::uuid)
           OR c.animal_id IN (SELECT a.id FROM animals a WHERE a.group_id = $4::uuid)
           OR (c.animal_id IS NULL AND c.group_id IS NULL AND (c.user_id = $2 OR c.veterinarian_id = $2) AND (
                  c.user_id = (SELECT a.owner_id FROM animals a WHERE a.id = $3::uuid)
               OR EXISTS (SELECT 1 FROM enterprises e
                    WHERE e.id = COALESCE((SELECT a.enterprise_id FROM animals a WHERE a.id = $3::uuid),
                                          (SELECT g.enterprise_id FROM animal_groups g WHERE g.id = $4::uuid))
                      AND (e.owner_id = c.user_id OR EXISTS (SELECT 1 FROM enterprise_members m
                             WHERE m.enterprise_id = e.id AND m.user_id = c.user_id AND m.is_active = true)))))
           OR ($5::boolean AND c.veterinarian_id = $2))`,
        [consultationId, req.userId, animalId, groupId, ownOk]
      );
      if (!r.rows.length) return false;
    }
    return true;
  });
}

interface Subject { ownerId: string | null; enterpriseId: string | null; groupId: string | null }

/** May this vet write a clinical document about this animal? The private-animal rule first, then a connection to it. */
async function vetMayWriteFor(req: AuthRequest, animalId: string, subject: Subject, consultationId: string | null): Promise<boolean> {
  const isolation = await checkAnimalAccess(req.userId!, req.userRole || '', animalId);
  if ((await AnimalAccessService.check(actor(req), animalId, 'write')).allowed) return true;
  if (isolation.isPrivate || !subject.ownerId) return false;
  // Another animal of a client of theirs.
  if ((await database.query(`SELECT 1 WHERE ${vetClientSql('$1', '$2')}`, [req.userId, subject.ownerId])).rows.length) return true;
  // An appointment that names no animal, made by someone on the animal's own farm.
  if (!consultationId || !subject.enterpriseId) return false;
  const c = (await database.query(
    `SELECT c.user_id FROM consultations c WHERE c.id = $1 AND c.veterinarian_id = $2
        AND c.animal_id IS NULL AND c.group_id IS NULL AND ${grantingConsultationSql('c')}`,
    [consultationId, req.userId]
  )).rows[0];
  return !!c && !!(await FarmAccessService.roleOf(subject.enterpriseId, c.user_id));
}

/**
 * For a document a vet writes ABOUT someone's animal or herd (prescription, certificate). Everything it names - animal,
 * group, owner, farm, consultation, appointment - is checked, not only the animal. `table` is given on an edit, so the
 * values already saved are checked together with the new ones.
 */
export function requireVetSubject(existing?: 'vet_certificates'): Gate {
  return async (req, res, next) => {
    if (!req.userId) return res.status(401).json({ success: false, message: 'Please sign in again.' });
    if (isAdmin(req)) return next();
    const body = req.body || {};
    let saved: any = {};
    if (existing) {
      const id = asId(req.params.id);
      saved = (id && (await database.query(
        'SELECT animal_id, group_id, pet_owner_id, enterprise_id FROM vet_certificates WHERE id = $1 AND veterinarian_id = $2', [id, req.userId]
      )).rows[0]) || null;
      if (!saved) return refuse(res, LINK_NOT_YOURS_MESSAGE, 'LINK_ACCESS_DENIED');
    }
    const pick = (field: string, column: string) => (body[field] !== undefined ? body[field] : saved[column]) || null;
    const named = {
      animalId: pick('animalId', 'animal_id'), groupId: pick('groupId', 'group_id'),
      petOwnerId: pick('petOwnerId', 'pet_owner_id'), enterpriseId: pick('enterpriseId', 'enterprise_id'),
      consultationId: body.consultationId || null, bookingId: body.bookingId || null,
    };
    if (Object.values(named).some((v) => v !== null && !asId(v))) return refuse(res, LINK_NOT_YOURS_MESSAGE, 'LINK_ACCESS_DENIED');
    // Written from the doctor's own appointment with no animal or group on the screen: the appointment's subject is the
    // one that gets checked below (the prescription service reads the same subject from it).
    if (!named.animalId && !named.groupId && named.consultationId) {
      const own = (await database.query('SELECT animal_id, group_id FROM consultations WHERE id = $1 AND veterinarian_id = $2', [named.consultationId, req.userId])).rows[0];
      if (own?.animal_id) named.animalId = own.animal_id;
      else if (own?.group_id) named.groupId = own.group_id;
    }

    let subject: Subject = { ownerId: null, enterpriseId: null, groupId: null };
    if (named.animalId) {
      const a = (await database.query('SELECT owner_id, enterprise_id, group_id FROM animals WHERE id = $1', [named.animalId])).rows[0];
      subject = { ownerId: a?.owner_id || null, enterpriseId: a?.enterprise_id || null, groupId: a?.group_id || null };
      if (!a || !(await vetMayWriteFor(req, named.animalId, subject, named.consultationId))) {
        return refuse(res, ANIMAL_NO_ACCESS_MESSAGE, 'ANIMAL_ACCESS_DENIED');
      }
      if (named.groupId && named.groupId !== subject.groupId) {
        const sameFarm = !!subject.enterpriseId && (await database.query(
          'SELECT 1 FROM animal_groups WHERE id = $1 AND enterprise_id = $2', [named.groupId, subject.enterpriseId])).rows.length > 0;
        if (!sameFarm || !(await FarmAccessService.vetMayPrescribeForGroup(req.userId, named.groupId))) return refuse(res, LINK_NOT_YOURS_MESSAGE, 'LINK_ACCESS_DENIED');
      }
    } else if (named.groupId) {
      const g = (await database.query(
        'SELECT e.owner_id, g.enterprise_id FROM animal_groups g JOIN enterprises e ON e.id = g.enterprise_id WHERE g.id = $1', [named.groupId]
      )).rows[0];
      subject = { ownerId: g?.owner_id || null, enterpriseId: g?.enterprise_id || null, groupId: named.groupId };
      // A prescription for a group has its own coded refusal in the service; a certificate is refused here.
      if (existing !== undefined || body.certificateType) {
        if (!g || !(await FarmAccessService.vetMayPrescribeForGroup(req.userId, named.groupId))) return refuse(res, LINK_NOT_YOURS_MESSAGE, 'LINK_ACCESS_DENIED');
      }
    }

    const no = () => refuse(res, LINK_NOT_YOURS_MESSAGE, 'LINK_ACCESS_DENIED');
    // The service decides who a prescription is addressed to; a certificate keeps the owner it is given, so check it.
    const isCertificate = existing !== undefined || !!body.certificateType;
    const onSubjectFarm = async (userId: string) => !!subject.enterpriseId && !!(await FarmAccessService.roleOf(subject.enterpriseId, userId));
    const isClient = async (userId: string) => (await database.query(`SELECT 1 WHERE ${vetClientSql('$1', '$2')}`, [req.userId, userId])).rows.length > 0;
    if (isCertificate && named.petOwnerId && named.petOwnerId !== subject.ownerId
      && !(await onSubjectFarm(named.petOwnerId)) && !((named.animalId || named.groupId) ? false : await isClient(named.petOwnerId))) return no();
    if (isCertificate && named.enterpriseId && named.enterpriseId !== subject.enterpriseId) {
      const mine = await FarmAccessService.roleOf(named.enterpriseId, req.userId);
      const theirs = !named.animalId && !named.groupId && !!named.petOwnerId && !!(await FarmAccessService.roleOf(named.enterpriseId, named.petOwnerId));
      if (!mine && !theirs) return no();
    }
    if (named.consultationId) {
      const r = await database.query(
        `SELECT 1 FROM consultations c WHERE c.id = $1 AND c.veterinarian_id = $2 AND ${liveConsultationSql('c')}`,
        [named.consultationId, req.userId]
      );
      if (!r.rows.length) return no();
    }
    if (named.bookingId) {
      const r = await database.query('SELECT 1 FROM bookings WHERE id = $1 AND veterinarian_id = $2', [named.bookingId, req.userId]);
      if (!r.rows.length) return no();
    }
    next();
  };
}
