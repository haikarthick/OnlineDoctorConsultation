import { Router, Request, Response } from 'express';
import { authMiddleware } from '../middleware/auth';
import { requireAnimal, requireAnimalRefs } from '../middleware/recordAccess';
import { asyncHandler } from '../utils/errorHandler';
import AnimalMergeService from '../services/AnimalMergeService';

/**
 * Two records of one animal become one (VPR-049). Both animals are gated on the route (H15); the service then allows
 * only the owner of BOTH, of the same species; an animal in a hospital network needs `confirmNetworks` (the owner was
 * shown which networks will see both). The person is always the signed-in one.
 */
const router = Router();
const uid = (req: Request) => (req as any).userId as string;
const other = (req: Request) => String(req.body?.otherId || '');

router.get('/animal-merge/suggestions', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await AnimalMergeService.suggestions(uid(req)) });
}));

// the animal in the path is the one kept; otherId is folded into it
router.post('/animals/:animalId/merge', authMiddleware, requireAnimal('params:animalId'), requireAnimalRefs('otherId'), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await AnimalMergeService.merge(uid(req), req.params.animalId, other(req), req.body?.confirmNetworks === true) });
}));

router.post('/animals/:animalId/merge/dismiss', authMiddleware, requireAnimal('params:animalId'), requireAnimalRefs('otherId'), asyncHandler(async (req: Request, res: Response) => {
  await AnimalMergeService.dismiss(uid(req), req.params.animalId, other(req));
  res.json({ success: true });
}));

export default router;
