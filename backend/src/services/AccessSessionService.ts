import { actMayWrite } from './actAsPolicy';
import database from '../utils/database';
import logger from '../utils/logger';
import { SecurityUtils } from '../utils/security';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../utils/errors';

/**
 * Admin "view as" and "act as" (EN-16, owner decisions 2026-12-16 and the eight defaults of 2026-12-19).
 *
 * An admin opens a person's account only with a reason and their OWN password again, for a short time, in one browser tab, and the person
 * is told. "View as" is read-only; "act as" works as the person but never touches money, identity, consent or (for a vet) the legal records.
 * Every request is written to an append-only, hash-chained log. The token is only a pointer: the session row in the database is the truth.
 */
export const VIEW_MINUTES = 60;
export const ACT_MINUTES = 30;
export const REASON_CATEGORIES = ['asked_by_phone', 'complaint', 'data_fix', 'verification', 'other'] as const;
const LOCK_AFTER = 5;
const LOCK_MINUTES = 15;

export interface Actor { adminId: string; sessionId: string; mode: 'view' | 'act'; adminName: string }

/** The sentence a person reads for the admin who opened their account (owner default Q4). */
export const supportLabel = (firstName: string | null | undefined) => `Platform support${firstName ? ` (${firstName})` : ''}`;

class AccessSessionService {
  async start(input: {
    adminId: string; personId: string; mode: 'view' | 'act'; category: string; reason: string; password: string;
    informedByPhone?: boolean; ip?: string; userAgent?: string;
  }): Promise<{ token: string; session: any }> {
    const { adminId, personId, mode } = input;
    if (mode !== 'view' && mode !== 'act') throw new ValidationError('Choose view or act.', undefined, 'ADM_ACCESS_MODE');

    const admin = (await database.query(`SELECT id, role, account_status, password_hash, first_name, last_name FROM users WHERE id = $1`, [adminId])).rows[0];
    if (!admin || admin.role !== 'admin' || admin.account_status !== 'active') throw new ForbiddenError('Only an active administrator can open a person\'s account.', 'ADMIN_ONLY');

    // five wrong passwords in a row lock the start for fifteen minutes, and every failure is recorded
    const failures = Number((await database.query(
      `SELECT COUNT(*) AS n FROM admin_access_events WHERE admin_id = $1 AND kind = 'start_failed' AND at > NOW() - INTERVAL '${LOCK_MINUTES} minutes'`, [adminId])).rows[0]?.n || 0);
    if (failures >= LOCK_AFTER) throw new ForbiddenError(`Too many wrong passwords. Wait ${LOCK_MINUTES} minutes before opening an account again.`, 'ADM_ACCESS_LOCKED');
    // The one password check with the one lockout (CPW-029): wrong tries here and on Change password count together.
    const PasswordChangeService = (await import('./auth/PasswordChangeService')).default;
    try {
      await PasswordChangeService.checkOwnPassword(adminId, String(input.password || ''), 'admin_access',
        { message: 'That password is not right. Nothing was started.', code: 'ADM_ACCESS_PASSWORD' }, { ip: input.ip });
    } catch (e) {
      if (e instanceof ValidationError) await this.event(null, adminId, 'start_failed', null, null, null, input.ip);
      throw e;
    }

    const reason = String(input.reason || '').trim();
    if (reason.length < 15) throw new ValidationError('Write the reason in at least 15 characters. It is kept in the access log.', undefined, 'ADM_ACCESS_REASON');
    const category = (REASON_CATEGORIES as readonly string[]).includes(input.category) ? input.category : 'other';

    if (personId === adminId) throw new ValidationError('You cannot open your own account this way.', undefined, 'ADM_ACCESS_SELF');
    const person = (await database.query(`SELECT id, email, phone, role, account_status, first_name, last_name, language FROM users WHERE id = $1`, [personId])).rows[0];
    if (!person) throw new NotFoundError('User', personId, 'ADM_USER_NOT_FOUND');
    if (person.role === 'admin' || person.role === 'corporate_admin' || person.role === 'support') {
      throw new ForbiddenError('An administrator account cannot be opened this way.', 'ADM_ACCESS_TARGET_ADMIN');
    }
    if (mode === 'act' && person.account_status !== 'active') {
      throw new ConflictError('Act as is only for an active account. Use view, or open the account again first.', undefined, 'ADM_ACCESS_NOT_ACTIVE');
    }

    // a person with no email and no phone cannot be told: only with a recorded "informed by phone" line (owner default Q6)
    const hasEmail = !!person.email && !/@placeholder\.local$|\.invalid$/i.test(person.email);
    const hasPhone = !!String(person.phone || '').trim();
    const informed = !!input.informedByPhone;
    if (mode === 'act' && !hasEmail && !hasPhone && !informed) {
      throw new ConflictError('This person has no email or mobile number, so they cannot be told. Tick "person informed by phone" once you have told them.', undefined, 'ADM_ACCESS_NO_CONTACT');
    }

    // an expired session that was never closed must not block a new one
    await database.query(`UPDATE admin_access_sessions SET ended_at = NOW(), ended_reason = 'expired' WHERE person_id = $1 AND ended_at IS NULL AND expires_at <= NOW()`, [personId]);
    const minutes = mode === 'act' ? ACT_MINUTES : VIEW_MINUTES;
    // Say "already open" before inserting, so the common case is a plain answer and not a logged database error; the unique index below stays as the backstop for a race.
    const open = await database.query('SELECT 1 FROM admin_access_sessions WHERE person_id = $1 AND ended_at IS NULL LIMIT 1', [personId]);
    if (open.rows.length > 0) throw new ConflictError('This account is already open in another admin session. Wait until it ends.', undefined, 'ADM_ACCESS_OPEN');
    let session: any;
    try {
      session = (await database.query(
        `INSERT INTO admin_access_sessions (admin_id, person_id, mode, reason_category, reason, informed_by_phone, expires_at, ip_address, user_agent)
         VALUES ($1, $2, $3, $4, $5, $6, NOW() + ($7 || ' minutes')::interval, $8, $9)
         RETURNING id, mode, started_at AS "startedAt", expires_at AS "expiresAt"`,
        [adminId, personId, mode, category, reason, informed, String(minutes), input.ip || null, (input.userAgent || '').slice(0, 300) || null])).rows[0];
    } catch (err: any) {
      if (err?.code === '23505') throw new ConflictError('This account is already open in another admin session. Wait until it ends.', undefined, 'ADM_ACCESS_OPEN');
      throw err;
    }
    await this.event(session.id, adminId, 'start', null, null, null, input.ip);

    if (mode === 'act') await this.tellPersonStarted(person, session, supportLabel(admin.first_name));

    const token = SecurityUtils.generateToken({ userId: personId, role: person.role, act: { sid: session.id, admin: adminId, mode } }, `${minutes}m`);
    logger.info('Admin access opened', { sessionId: session.id, adminId, personId, mode });
    return {
      token,
      session: { ...session, person: { id: person.id, firstName: person.first_name, lastName: person.last_name, role: person.role, language: person.language, accountStatus: person.account_status },
                 admin: { id: admin.id, firstName: admin.first_name, lastName: admin.last_name } },
    };
  }

  private async tellPersonStarted(person: any, session: any, label: string): Promise<void> {
    try {
      const NotificationService = (await import('./NotificationService')).default;
      const until = new Date(session.expiresAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
      const params = { who: label, until };
      await NotificationService.createNotification(person.id, 'system', 'Support is working in your account',
        `${label} is working in your account to help you. It ends by ${until}. If you did not ask for this, contact support.`, 'in_app',
        { email: true, i18n: { title: { code: 'NOTIF_ACCESS_STARTED_TITLE', params }, body: { code: 'NOTIF_ACCESS_STARTED_BODY', params } } });
      await database.query(`UPDATE admin_access_sessions SET person_notified_at = NOW() WHERE id = $1`, [session.id]);
    } catch (err: any) {
      logger.warn('Could not tell the person that support opened their account', { personId: person.id, error: err?.message });
    }
  }

  /** Called by authMiddleware for every request that carries an access token. Returns who is acting, or why not. */
  async resolve(decoded: any): Promise<{ ok: true; actor: Actor; person: any } | { ok: false; reason: 'ended' }> {
    const sid = decoded?.act?.sid;
    if (!sid) return { ok: false, reason: 'ended' };
    const r = await database.query(
      `SELECT s.id, s.mode, s.admin_id, s.person_id, s.expires_at, s.ended_at, s.started_at,
              a.role AS admin_role, a.account_status AS admin_status, a.sessions_revoked_at AS admin_revoked, a.first_name AS admin_first,
              p.role AS person_role, p.account_status AS person_status, p.sessions_revoked_at AS person_revoked
         FROM admin_access_sessions s JOIN users a ON a.id = s.admin_id JOIN users p ON p.id = s.person_id WHERE s.id = $1`, [sid]);
    const s = r.rows[0];
    if (!s || s.ended_at || new Date(s.expires_at).getTime() <= Date.now() || s.person_id !== decoded.userId || s.admin_id !== decoded.act.admin
        || s.mode !== decoded.act.mode || s.admin_role !== 'admin' || s.admin_status !== 'active') {
      if (s && !s.ended_at) await this.end(sid, new Date(s.expires_at).getTime() <= Date.now() ? 'expired' : 'admin_changed').catch(() => undefined);
      return { ok: false, reason: 'ended' };
    }
    const adminRevoked = s.admin_revoked ? Math.floor(new Date(s.admin_revoked).getTime() / 1000) : 0;
    const personRevoked = s.person_revoked ? new Date(s.person_revoked).getTime() : 0;
    if ((adminRevoked && typeof decoded.iat === 'number' && decoded.iat < adminRevoked) || (personRevoked > new Date(s.started_at).getTime() && s.mode === 'act')) {
      await this.end(sid, 'signed_out').catch(() => undefined);
      return { ok: false, reason: 'ended' };
    }
    if (s.mode === 'act' && s.person_status !== 'active') {
      await this.end(sid, 'person_paused').catch(() => undefined);
      return { ok: false, reason: 'ended' };
    }
    return { ok: true, actor: { adminId: s.admin_id, sessionId: s.id, mode: s.mode, adminName: s.admin_first }, person: { role: s.person_role } };
  }

  async end(sessionId: string, endedReason: string): Promise<void> {
    const r = await database.query(
      `UPDATE admin_access_sessions SET ended_at = NOW(), ended_reason = $2 WHERE id = $1 AND ended_at IS NULL
        RETURNING admin_id, person_id, mode`, [sessionId, endedReason]);
    if (!r.rows.length) return;
    await this.event(sessionId, r.rows[0].admin_id, 'end', null, endedReason, null, null);
    if (r.rows[0].mode === 'act') await this.tellPersonEnded(sessionId, r.rows[0].person_id);
  }

  private async tellPersonEnded(sessionId: string, personId: string): Promise<void> {
    try {
      const counts = (await database.query(`SELECT COUNT(*)::int AS n FROM act_as_writes WHERE session_id = $1`, [sessionId])).rows[0]?.n || 0;
      const NotificationService = (await import('./NotificationService')).default;
      const params = { count: String(counts) };
      await NotificationService.createNotification(personId, 'system', 'Support finished working in your account',
        `Support finished working in your account. Records added or changed: ${counts}.`, 'in_app',
        { email: true, i18n: { title: { code: 'NOTIF_ACCESS_ENDED_TITLE', params }, body: { code: 'NOTIF_ACCESS_ENDED_BODY', params } } });
    } catch (err: any) {
      logger.warn('Could not tell the person that support finished', { personId, error: err?.message });
    }
  }

  async event(sessionId: string | null, adminId: string | null, kind: string, method: string | null, path: string | null, status: number | null, ip?: string | null): Promise<void> {
    try {
      await database.query(
        `INSERT INTO admin_access_events (session_id, admin_id, kind, method, path, status, ip_address) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [sessionId, adminId, kind, method, path ? path.slice(0, 300) : null, status, ip || null]);
    } catch (err: any) {
      logger.error('Admin access event could not be written', { kind, error: err?.message });
    }
  }

  /** The admin's list: who opened whose account, why, for how long, how many requests and writes. */
  async list(filter: { personId?: string; adminId?: string; mode?: string; from?: string; to?: string; limit?: number; offset?: number; max?: number }): Promise<{ items: any[]; total: number }> {
    const where: string[] = []; const params: any[] = [];
    const isDay = (v?: string) => !!v && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v);
    if (filter.personId) { params.push(filter.personId); where.push(`s.person_id = $${params.length}`); }
    if (filter.adminId) { params.push(filter.adminId); where.push(`s.admin_id = $${params.length}`); }
    // design 3.6: filter by kind and by day (the India day, as every other date on the platform)
    if (filter.mode === 'view' || filter.mode === 'act') { params.push(filter.mode); where.push(`s.mode = $${params.length}`); }
    if (isDay(filter.from)) { params.push(filter.from); where.push(`app_date(s.started_at) >= $${params.length}::date`); }
    if (isDay(filter.to)) { params.push(filter.to); where.push(`app_date(s.started_at) <= $${params.length}::date`); }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const limit = Math.min(Math.max(Number(filter.limit) || 50, 1), filter.max || 200); const offset = Math.max(Number(filter.offset) || 0, 0);
    const total = Number((await database.query(`SELECT COUNT(*) AS n FROM admin_access_sessions s ${w}`, params)).rows[0]?.n || 0);
    const items = (await database.query(
      `SELECT s.id, s.mode, s.reason_category AS "reasonCategory", s.reason, s.informed_by_phone AS "informedByPhone", s.started_at AS "startedAt", s.expires_at AS "expiresAt",
              app_date(s.started_at)::text AS "startedDay",
              s.ended_at AS "endedAt", s.ended_reason AS "endedReason", s.person_notified_at AS "personNotifiedAt",
              a.first_name || ' ' || a.last_name AS "adminName", p.first_name || ' ' || p.last_name AS "personName", p.email AS "personEmail", p.role AS "personRole",
              (SELECT COUNT(*)::int FROM admin_access_events e WHERE e.session_id = s.id AND e.kind = 'request') AS requests,
              (SELECT COUNT(*)::int FROM act_as_writes w WHERE w.session_id = s.id) AS writes
         FROM admin_access_sessions s JOIN users a ON a.id = s.admin_id JOIN users p ON p.id = s.person_id
         ${w} ORDER BY s.started_at DESC LIMIT ${limit} OFFSET ${offset}`, params)).rows;
    return { items, total };
  }

  /** What a person sees about admins who opened their account: date, kind, reason category, first name only (owner default Q4). */
  async historyForPerson(personId: string): Promise<any[]> {
    const r = await database.query(
      `SELECT s.id, s.mode, s.reason_category AS "reasonCategory", s.started_at AS "startedAt", s.ended_at AS "endedAt", a.first_name AS "adminFirstName"
         FROM admin_access_sessions s JOIN users a ON a.id = s.admin_id WHERE s.person_id = $1 ORDER BY s.started_at DESC LIMIT 50`, [personId]);
    return r.rows.map((x: any) => ({ id: x.id, mode: x.mode, reasonCategory: x.reasonCategory, startedAt: x.startedAt, endedAt: x.endedAt, by: supportLabel(x.adminFirstName) }));
  }

  /** What an access session may NOT do (one table, tested). Returns the refusal code, or null when the request may go ahead. */
  denial(actor: Actor, personRole: string, method: string, path: string, body: any, person: { phone?: string | null; email?: string | null } = {}): { code: string; status: number } | null {
    const p = path.replace(/^\/api(?:\/v\d+)?/, '').split('?')[0];
    const m = method.toUpperCase();
    // ending the session is always allowed, and reading who is acting
    if (p === '/access/end' || p === '/access/session') return null;
    if (/^\/(?:admin|access)(?:\/|$)/.test(p)) return { code: 'AU_ACT_AS_DENIED', status: 403 };
    // the person's conversations with the assistant are theirs: neither read nor continued by support (VPR-235)
    if (/^\/ai-copilot(?:\/|$)/.test(p)) return { code: 'AU_ACT_AS_DENIED', status: 403 };
    if (actor.mode === 'view') return ['GET', 'HEAD', 'OPTIONS'].includes(m) ? null : { code: 'AU_VIEW_ONLY', status: 403 };
    if (['GET', 'HEAD', 'OPTIONS'].includes(m)) return null;
    // act: only what actAsPolicy names, so money, identity, consent, AI, a vet's clinical acts and every future route stay closed
    // the profile form always sends the mobile number, so only a CHANGE of the number or the email is refused
    const changes = (k: 'phone' | 'email') => body?.[k] !== undefined && String(body[k] ?? '').trim() !== String(person[k] ?? '').trim();
    if (p === '/auth/profile' && (changes('phone') || changes('email'))) return { code: 'AU_ACT_AS_DENIED', status: 403 };
    if (!actMayWrite(personRole, m, p)) return { code: 'AU_ACT_AS_DENIED', status: 403 };
    return null;
  }
}

export default new AccessSessionService();
