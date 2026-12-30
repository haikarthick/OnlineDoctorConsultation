import { Router, Request, Response } from 'express';
import { asyncHandler } from '../utils/errorHandler';
import SeoService from '../services/SeoService';

/**
 * HP-017 / GR-03: robots.txt and sitemap.xml for the public site. Vercel rewrites /robots.txt and /sitemap.xml here
 * (frontend/vercel.json); a same-origin deployment answers them from app.ts. Cached briefly at the edge.
 */
const router = Router();

export async function sendRobots(_req: Request, res: Response): Promise<void> {
  res.set('Content-Type', 'text/plain; charset=utf-8').set('Cache-Control', 'public, max-age=3600').send(await SeoService.robots());
}
export async function sendSitemap(_req: Request, res: Response): Promise<void> {
  res.set('Content-Type', 'application/xml; charset=utf-8').set('Cache-Control', 'public, max-age=3600').send(await SeoService.sitemap());
}

router.get('/public/robots.txt', asyncHandler(sendRobots));
router.get('/public/sitemap.xml', asyncHandler(sendSitemap));

export default router;
