import { Request, Response, NextFunction } from 'express';

/**
 * Paging values from the address are cleaned once, for every list (launch audit L19). A negative, fractional or
 * non-numeric `limit`, `offset`, `page` or `pageSize` used to reach SQL and fail as a server error
 * ("LIMIT must not be negative"); now it is dropped, so the list falls back to its usual page. A `limit` or
 * `pageSize` above 500 becomes 500 - no screen asks for more, and routes with a smaller cap keep their own.
 */
export const MAX_PAGE_SIZE = 500;
const SIZE_KEYS = ['limit', 'pageSize', 'perPage'];
const POSITION_KEYS = ['offset', 'page'];

export function pagingLimits(req: Request, _res: Response, next: NextFunction): void {
  const q = req.query as Record<string, unknown>;
  if (q && typeof q === 'object') {
    for (const key of [...SIZE_KEYS, ...POSITION_KEYS]) {
      if (!(key in q)) continue;
      const raw = q[key];
      const n = typeof raw === 'string' && /^\d{1,9}$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
      if (!Number.isFinite(n) || (SIZE_KEYS.includes(key) && n < 1) || (key === 'page' && n < 1)) { delete q[key]; continue; }
      q[key] = String(SIZE_KEYS.includes(key) ? Math.min(n, MAX_PAGE_SIZE) : n);
    }
  }
  next();
}
