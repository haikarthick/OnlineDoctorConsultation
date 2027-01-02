import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import config from '../config';
import database from '../utils/database';
import logger from '../utils/logger';
import { formRefusal } from '../utils/formRefusal';
import AccessSessionService, { Actor } from '../services/AccessSessionService';
import { actStore } from '../utils/actAsContext';

export interface AuthRequest extends Request {
  userId?: string;
  userRole?: string;
  userRoles?: string[];
  token?: string;
  /** Set only while an admin has this person's account open (view or act). `userId` is then the PERSON, so every gate sees the person. */
  actor?: Actor;
}

/** No token, or one that is expired or not ours: one plain sentence saying what to do (CLAUDE.md: users never see error codes). */
const signedOut = (res: Response) => {
  const message = 'You are not signed in, or your sign-in has ended, so this was not done. Sign in and try again.';
  return res.status(401).json({ success: false, message, error: { message, code: 'AU_SIGNED_OUT' } });
};

export const authMiddleware = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return signedOut(res);
    }

    const token = authHeader.substring(7);
    const decoded = jwt.verify(token, config.jwt.secret, { algorithms: ['HS256'] }) as any;

    // An admin access token (view as / act as) is only a pointer to a session row: the session, its time, and the admin must all still be good (EN-16).
    let actor: Actor | undefined;
    if (decoded.act) {
      const resolved = await AccessSessionService.resolve(decoded);
      if (!resolved.ok) {
        const message = 'Your admin access session ended. Sign in again to continue.';
        return res.status(401).json({ success: false, message, error: { message, code: 'AU_ACCESS_ENDED' } });
      }
      actor = resolved.actor;
    }

    // Verify the user actually exists in the database and fetch all roles
    // sessions_revoked_at: set when an admin signs the person out everywhere (migration 073). A database that has not got the column
    // yet (42703) answers exactly as before, so a late migration can never lock everyone out.
    let userCheck: { rows: any[] };
    try {
      userCheck = await database.query('SELECT id, role, sessions_revoked_at, account_status, phone, email FROM users WHERE id = $1', [decoded.userId]);
    } catch (e: any) {
      if (e?.code !== '42703') throw e;
      userCheck = await database.query('SELECT id, role FROM users WHERE id = $1', [decoded.userId]);
    }
    if (userCheck.rows.length === 0) {
      logger.warn('Token references non-existent user', { userId: decoded.userId });
      return res.status(401).json({ error: 'User no longer exists. Please register again.' });
    }
    // A closed account hears that it is closed (what happened and what to do), not the generic signed-out sentence archiving also causes.
    const accountStatus = userCheck.rows[0].account_status;
    if (accountStatus === 'archived' && actor?.mode !== 'view') {
      const message = 'This account is closed, so this could not be done and nothing was changed. Contact support to open it again.';
      return res.status(403).json({ success: false, message, error: { message, code: 'AU_ACCOUNT_ARCHIVED' } });
    }
    const revokedAt = userCheck.rows[0].sessions_revoked_at ? new Date(userCheck.rows[0].sessions_revoked_at).getTime() : 0;
    if (!actor && revokedAt && typeof decoded.iat === 'number' && decoded.iat < Math.floor(revokedAt / 1000)) {
      return res.status(401).json({ error: 'You were signed out on all your devices. Please sign in again.' });
    }

    // A paused account (frozen or suspended by the platform team) is stopped on every request, not only at sign-in, so a token
    // issued before the pause stops working at once and clinic or farm access that came with the account stops with it.
    if ((accountStatus === 'frozen' || accountStatus === 'suspended') && actor?.mode !== 'view') {
      const message = 'Your account is paused right now, so this could not be done and nothing was changed. Contact support to open it again.';
      return res.status(403).json({ success: false, message, error: { message, code: 'AU_ACCOUNT_PAUSED' } });
    }

    req.userId = decoded.userId;
    req.userRole = userCheck.rows[0].role; // Use DB role (source of truth) instead of JWT claim
    req.token = token;
    if (actor) {
      req.actor = actor;
      const denied = AccessSessionService.denial(actor, userCheck.rows[0].role, req.method, req.originalUrl, req.body, userCheck.rows[0]);
      const path = req.originalUrl.split('?')[0];
      if (denied) {
        const message = denied.code === 'AU_VIEW_ONLY'
          ? 'This is a view-only session. Nothing can be changed here.'
          : 'This cannot be done while an administrator is acting for you. Ask the person to do it themselves.';
        void AccessSessionService.event(actor.sessionId, actor.adminId, 'denied', req.method, path, 403, req.ip);
        return res.status(denied.status).json({ success: false, message, error: { message, code: denied.code } });
      }
      res.on('finish', () => { void AccessSessionService.event(actor!.sessionId, actor!.adminId, 'request', req.method, path, res.statusCode, req.ip); });
    }

    // Fetch secondary roles (P4-HIGH1) - non-blocking, falls back to primary role only.
    // user_roles is ADDITIVE (init.sql §46: "does not replace users.role"), so the effective set
    // is the UNION of the primary role and every secondary role. Returning only the user_roles
    // rows would silently strip the primary role's permissions from GET /permissions/my the
    // moment a user gains any secondary role (e.g. a pet_owner who registers a grooming
    // business is granted 'groomer' and would otherwise lose access to their own animals).
    try {
      const rolesRes = await database.query(
        `SELECT role FROM user_roles WHERE user_id = $1`,
        [decoded.userId]
      );
      req.userRoles = [...new Set<string>([
        userCheck.rows[0].role,
        ...rolesRes.rows.map((r: any) => r.role),
      ])];
    } catch {
      req.userRoles = [userCheck.rows[0].role];
    }

    if (actor?.mode === 'act') { const sessionId = actor.sessionId; return actStore.run({ sessionId }, () => next()); }
    next();
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError) {
      // Expired, tampered or from another server: to the person this is simply "you are not signed in any more".
      logger.warn('Invalid token', { error: error.message });
      return signedOut(res);
    }
    // Anything else (the database did not answer, a session lookup failed) is not the person's sign-in being wrong:
    // never tell them to sign in again for our fault, and never show the technical text.
    logger.error('Sign-in check failed', { error: (error as any)?.message });
    const message = 'We could not check your sign-in just now, so nothing was done. Please try again in a moment.';
    return res.status(503).json({ success: false, message, error: { message, code: 'AU_CHECK_FAILED' } });
  }
};

export const roleMiddleware = (allowedRoles: string[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    // Multi-role support (P4-HIGH1): a user's primary role (users.role) is always
    // authoritative, and any secondary roles granted via user_roles also grant access.
    const grantedRoles = req.userRoles && req.userRoles.length > 0
      ? req.userRoles
      : (req.userRole ? [req.userRole] : []);
    const hasAccess = !!req.userRole && (
      allowedRoles.includes(req.userRole) || grantedRoles.some(r => allowedRoles.includes(r))
    );
    if (!hasAccess) {
      // Said in words, not a bare code: what happened, why, and what to do (the screen shows this sentence as it is).
      return res.status(403).json({
        success: false,
        message: 'Your account does not have access to this action. If you need it, ask the owner or an administrator to give you the right role.',
        error: { message: 'Your account does not have access to this action. If you need it, ask the owner or an administrator to give you the right role.', code: 'FORBIDDEN_ROLE' },
      });
    }
    next();
  };
};

export const requestLogger = (req: Request, res: Response, next: NextFunction) => {
  const start = Date.now();
  const requestId = req.get('x-request-id') || `${Date.now()}-${Math.random()}`;

  req.headers['x-request-id'] = requestId;

  res.on('finish', () => {
    const duration = Date.now() - start;
    logger.info('HTTP Request', {
      requestId,
      method: req.method,
      path: req.path,
      statusCode: res.statusCode,
      duration: `${duration}ms`
    });
  });

  next();
};

export const validateBody = (schema: any) => {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { error, value } = schema.validate(req.body, { abortEarly: false, stripUnknown: true });
      if (error) {
        // Never Joi's technical text: the person is told which fields to fix, in their own language (utils/formRefusal.ts).
        const refusal = formRefusal(error.details);
        logger.info('Form refused', { path: req.path, details: error.details.map((d: any) => d.message) });
        return res.status(400).json({ success: false, message: refusal.message, error: refusal });
      }
      req.body = value;
      next();
    } catch (err) {
      next(err);
    }
  };
};
