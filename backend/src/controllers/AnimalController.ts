import { vetClientSql, liveBookingSql, grantingConsultationSql, ownerSinceSql } from '../services/vetClientRule';
import { Response } from 'express';
import FarmAccessService from '../services/FarmAccessService';
import AnimalAccessService from '../services/AnimalAccessService';
import { AuthRequest } from '../middleware/auth';
import AnimalService from '../services/AnimalService';
import { ValidationError, ForbiddenError, CodedError } from '../utils/errors';
import database from '../utils/database';
import AnimalGroupService from '../services/AnimalGroupService';
import logger from '../utils/logger';

export class AnimalController {
  /**
   * A farm and a group are tenant data. The caller must own the farm or be an active member of it
   * (or be a platform admin), and a group must belong to the farm it is paired with. Before this
   * check anyone could file an animal under any farm or group id they knew.
   */
  private async assertPlacementAllowed(req: AuthRequest, enterpriseId?: string | null, groupId?: string | null): Promise<void> {
    if (!enterpriseId && !groupId) return;
    if (req.userRole === 'admin') return;
    // Putting an animal on a farm or in a group changes that farm: it needs a role that records
    // (services/FarmAccessService.ts) - a viewer or farm vet cannot.
    const actor = { userId: req.userId!, role: req.userRole };
    if (enterpriseId) await FarmAccessService.assert(enterpriseId, actor, 'record');
    if (groupId) {
      const grp = await database.query(`SELECT enterprise_id FROM animal_groups WHERE id = $1`, [groupId]);
      if (grp.rows.length === 0) throw new ValidationError('That group was not found. Choose a group from the list.', undefined, 'AN_GROUP_GONE');
      await FarmAccessService.assert(grp.rows[0].enterprise_id, actor, 'record');
      if (enterpriseId && grp.rows[0].enterprise_id !== enterpriseId) {
        throw new ValidationError('That group belongs to a different farm. Choose a group from the selected farm.', undefined, 'AN_GROUP_OTHER_FARM');
      }
    }
  }

  async createAnimal(req: AuthRequest, res: Response): Promise<void> {
    // The body has been through createAnimalSchema (unknown keys stripped), so the whole of it is
    // passed on. This used to copy a fixed subset, which silently dropped the animal's class,
    // sire, dam and breeding status - and would have dropped every production field too.
    const body = req.body;
    if (!body.name || !body.species) throw new ValidationError('Name and species are required', undefined, 'AN_NAME_SPECIES');
    await this.assertPlacementAllowed(req, body.enterpriseId, body.groupId);

    const animal = await AnimalService.createAnimal(req.userId!, {
      ...body,
      enterpriseId: body.enterpriseId || undefined,
      groupId: body.groupId || undefined,
    });

    // Placing the animal in a group also opens its batch-membership window (batch groups) and
    // refreshes the head count the right way for the group's mode. The previous inline SQL
    // recounted animal rows, which resets a batch flock's headcount to zero.
    if (body.groupId) {
      try {
        await AnimalGroupService.assignAnimal(body.groupId, animal.id);
      } catch (err: any) {
        logger.warn('Animal created but group assignment follow-up failed', { animalId: animal.id, groupId: body.groupId, error: err.message });
      }
    }

    res.status(201).json({ success: true, data: animal });
  }

  async getAnimal(req: AuthRequest, res: Response): Promise<void> {
    const animal = await AnimalService.getAnimal(req.params.id);
    if (animal.ownerId !== req.userId && req.userRole !== 'admin') {
      // A vet sees an animal only when there is a reason: an appointment (or consultation) with them for it, being
      // the vet of the farm it lives on, or an access path the hospital-network check already granted.
      const decision = (req as any).animalAccessDecision;
      const networkGranted = !!(decision && decision.isPrivate && decision.allowed);
      // The one platform rule (farm team, connected vet, network, consent) - so a farm's manager or worker can open
      // the farm's animals too, not only its owner.
      const shared = !decision?.isPrivate
        && (await AnimalAccessService.check({ userId: req.userId!, role: req.userRole, roles: req.userRoles }, animal.id, 'read')).allowed;
      if (!shared && (req.userRole !== 'veterinarian' || !(networkGranted || await this.vetHasReasonToSee(req.userId as string, animal)))) {
        throw new ForbiddenError('You can open this animal only if it is yours or you have a confirmed appointment about it. Confirm the appointment, ask the owner to book you, or check that you opened the right animal.', 'ANIMAL_OPEN_NEEDS_BOOKING');
      }
    }
    res.json({ success: true, data: animal });
  }

  /** A booking or consultation (not cancelled) with this vet for the animal, or the vet is the farm vet of its farm. */
  private async vetHasReasonToSee(vetId: string, animal: { id: string; enterpriseId?: string | null }): Promise<boolean> {
    const r = await database.query(
      `SELECT 1 WHERE
         EXISTS (SELECT 1 FROM bookings b WHERE b.veterinarian_id = $1 AND b.animal_id = $2
                  AND ${liveBookingSql('b')} AND ${ownerSinceSql('b', '$2')})
         OR EXISTS (SELECT 1 FROM consultations c WHERE c.veterinarian_id = $1 AND c.animal_id = $2 AND ${grantingConsultationSql('c')} AND ${ownerSinceSql('c', '$2')})`,
      [vetId, animal.id]
    );
    if (r.rows.length > 0) return true;
    if (animal.enterpriseId) return (await FarmAccessService.roleOf(animal.enterpriseId, vetId)) === 'farm_vet';
    return false;
  }

  async listAnimals(req: AuthRequest, res: Response): Promise<void> {
    const isAdminOrVet = req.userRole === 'admin' || req.userRole === 'veterinarian';
    const limit = Math.min(parseInt(req.query.limit as string) || 20, isAdminOrVet ? 500 : 200);
    const offset = parseInt(req.query.offset as string) || 0;
    const ownerId = req.query.ownerId as string;

    // An admin, or a vet who has a booking or consultation with this owner (standalone prescription), may list the
    // owner's animals. Any other vet used to be able to list ANY owner's animals by passing ?ownerId=.
    if (ownerId && isAdminOrVet) {
      let visitVetId: string | undefined;
      if (req.userRole !== 'admin') {
        const link = await database.query(`SELECT 1 WHERE ${vetClientSql('$1', '$2')}`, [req.userId, ownerId]);
        // not a client: only the animals seen at this vet's clinic, if there are any
        if (!link.rows.length) visitVetId = req.userId;
      }
      const result = await AnimalService.listAnimalsByOwner(ownerId, limit, offset, visitVetId);
      if (visitVetId && !result.total) {
        throw new ForbiddenError("You can see a family's animals after you have confirmed an appointment with them, or while they are your clinic's patients. Confirm their booking, check them in at the desk, or search by the animal's ID card.", 'CLIENT_ANIMALS_NEED_BOOKING');
      }
      res.json({ success: true, data: result });
      return;
    }

    let result;
    if (req.userRole === 'veterinarian') {
      const view = req.query.view as string;
      if (view === 'patients') {
        // Vets see animals they've consulted with
        // Only animals this vet has seen. (It used to fall back to EVERY animal on the platform when the vet had
        // none - a new vet saw all owners' animals.)
        result = await AnimalService.listAnimalsByVeterinarian(req.userId!, limit, offset);
      } else {
        // Default: vet's own personal pets
        result = await AnimalService.listAnimalsByOwner(req.userId!, limit, offset);
      }
    } else if (req.userRole === 'admin') {
      result = await AnimalService.listAllAnimals(limit, offset);
    } else if (req.userRole === 'hospital_staff' || req.userRole === 'corporate_admin') {
      result = await AnimalService.listAnimalsForNetworkStaff(req.userId!, limit, offset);
    } else {
      // Pet owners/farmers see their own animals
      result = await AnimalService.listAnimalsByOwner(req.userId!, limit, offset);
    }
    res.json({ success: true, data: result });
  }

  async searchByUniqueId(req: AuthRequest, res: Response): Promise<void> {
    const uid = (req.query.uid as string || '').trim();
    if (!uid) throw new ValidationError('Type the ID card number first.', undefined, 'AN_TYPE_CARD');
    // ONE refusal for "no such card" and "not shared with you": the answer never tells a stranger whether the animal exists.
    const notShared = () => new CodedError(404, 'AL_NOT_SHARED', 'We could not open an animal with this ID card number. Check the number, or ask the owner to share the animal with you.');
    const animal: any = await AnimalService.searchByUniqueId(uid);
    if (!animal) throw notShared();
    // H15: the one platform rule decides, for every role including vets and hospital staff - "any vet" is never enough. A clinic reaches
    // an animal by its card only when the owner booked it, shared it with the hospital, or enrolled it. The owner's email is never handed out.
    const access = await AnimalAccessService.check({ userId: req.userId!, role: req.userRole, roles: req.userRoles }, animal.id, 'read');
    if (!access.allowed) throw notShared();
    if (req.userRole !== 'admin') delete animal.ownerEmail;
    res.json({ success: true, data: animal });
  }

  async updateAnimal(req: AuthRequest, res: Response): Promise<void> {
    const animal = await AnimalService.getAnimal(req.params.id);
    if (animal.ownerId !== req.userId && req.userRole !== 'admin') {
      throw new ForbiddenError('You do not have permission to update this animal', 'ANIMAL_UPDATE_DENIED');
    }
    // Veterinarians can only update their own animals (ownerId check above covers this)
    const placementTouched = req.body.groupId !== undefined || req.body.enterpriseId !== undefined;
    let previousGroupId: string | null = null;
    if (placementTouched) {
      await this.assertPlacementAllowed(req, req.body.enterpriseId || undefined, req.body.groupId || undefined);
      const prev = await database.query('SELECT group_id FROM animals WHERE id = $1', [req.params.id]);
      previousGroupId = prev.rows[0]?.group_id ?? null;
    }
    const updated = await AnimalService.updateAnimal(req.params.id, req.body);
    if (placementTouched) {
      const newGroupId: string | null = req.body.groupId || null;
      try {
        if (newGroupId) await AnimalGroupService.assignAnimal(newGroupId, req.params.id);
        // The group it left must recount too.
        if (previousGroupId && previousGroupId !== newGroupId) await AnimalGroupService.removeAnimal(previousGroupId, req.params.id);
      } catch (err: any) {
        logger.warn('Animal updated but group follow-up failed', { animalId: req.params.id, error: err.message });
      }
    }
    res.json({ success: true, data: updated });
  }

  async deleteAnimal(req: AuthRequest, res: Response): Promise<void> {
    const animal = await AnimalService.getAnimal(req.params.id);
    if (animal.ownerId !== req.userId && req.userRole !== 'admin') {
      throw new ForbiddenError('You do not have permission to delete this animal', 'ANIMAL_DELETE_DENIED');
    }
    // Veterinarians can only delete their own animals (ownerId check above covers this)
    await AnimalService.deleteAnimal(req.params.id);
    res.json({ success: true, message: 'Animal removed' });
  }
}

export default new AnimalController();
