import database from '../utils/database';
import { normalizePhone, looksLikePhone, maskPhone } from './sms/phone';

const ARCHIVED_REUSE_MESSAGE = 'An account with these details was closed. Contact support to open it again, and tell them which email or mobile number you used.';
export const PHONE_TAKEN_MESSAGE = 'That mobile number is already registered. Sign in with it, or use a different number.';
import { v4 as uuidv4 } from 'uuid';
import { User, UserCreateDTO } from '../models/types';
import SecurityUtils from '../utils/security';
import { DatabaseError, ConflictError, AppError, ValidationError } from '../utils/errors';
import logger from '../utils/logger';

// A number typed on the profile is not proof of holding it: a changed number loses its "verified" mark (farm invitations
// sent to a number are matched only to a verified one, FarmInvitationService).
function oldE164Changed(data: any, oldE164: string | null): boolean {
  return data.phone !== undefined && (data.phoneE164 ?? null) !== oldE164;
}

export class UserService {
  async createUser(userData: UserCreateDTO & {
    licenseNumber?: string;
    yearsOfExperience?: number;
    specializations?: string[];
    qualifications?: string[];
    clinicName?: string;
    consultationFee?: number;
  }): Promise<User> {
    try {
      const userId = uuidv4();
      const passwordHash = await SecurityUtils.hashPassword(userData.password);

      // Roles that require admin approval before they can access the platform
      const pendingRoles = ['veterinarian', 'corporate_admin'];
      const accountStatus = pendingRoles.includes(userData.role) ? 'pending_approval' : 'active';
      const isActive = accountStatus === 'active';

      // The same mobile number cannot belong to two accounts (it is a login identifier).
      const phoneE164 = await this.phoneForStorage(userData.phone);
      const result = await database.query(
        `INSERT INTO users (id, email, first_name, last_name, role, phone, password_hash, is_active, account_status, phone_e164, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW(), NOW())
         RETURNING id, email, first_name as "firstName", last_name as "lastName", role, phone,
                   is_active as "isActive", account_status as "accountStatus",
                   created_at as "createdAt", updated_at as "updatedAt"`,
        [userId, userData.email, userData.firstName, userData.lastName,
         userData.role, userData.phone, passwordHash, isActive, accountStatus, phoneE164]
      );

      if (result.rows.length === 0) {
        throw new DatabaseError('Failed to create user');
      }

      // For vets: create vet_profile immediately so admin can review license details
      if (userData.role === 'veterinarian' && userData.licenseNumber) {
        await database.query(
          `INSERT INTO vet_profiles (user_id, license_number, years_of_experience, specializations, qualifications, clinic_name, consultation_fee, is_verified, is_available)
           VALUES ($1, $2, $3, $4, $5, $6, $7, false, false)
           ON CONFLICT (user_id) DO NOTHING`,
          [
            userId,
            userData.licenseNumber,
            userData.yearsOfExperience || 0,
            userData.specializations || [],
            userData.qualifications || [],
            userData.clinicName || '',
            userData.consultationFee || 0,
          ]
        ).catch((e: any) => logger.warn('vet_profile create failed (non-fatal)', { error: e.message }));
      }

      logger.info('User created', { userId, email: userData.email, role: userData.role, accountStatus });
      return result.rows[0];
    } catch (error: any) {
      if (error.code === '23505') {
        if (String(error.constraint || error.message || '').includes('phone_e164')) throw new ConflictError(PHONE_TAKEN_MESSAGE, undefined, 'AU_PHONE_TAKEN');
        const closed = await database.query(`SELECT 1 FROM users WHERE lower(email) = lower($1) AND account_status = 'archived' LIMIT 1`, [userData.email]).catch(() => ({ rows: [] as any[] }));
        if (closed.rows.length > 0) throw new ConflictError(ARCHIVED_REUSE_MESSAGE, undefined, 'AU_ACCOUNT_CLOSED_REUSE');
        throw new ConflictError('Email already exists', undefined, 'AU_EMAIL_TAKEN');
      }
      if (error instanceof ConflictError) throw error;
      throw new DatabaseError('Error creating user', { originalError: error.message });
    }
  }

  async getUserById(userId: string): Promise<User | null> {
    try {
      const result = await database.query(
        `SELECT id, email, first_name as "firstName", last_name as "lastName", role, phone, village,
                is_active as "isActive", account_status as "accountStatus",
                created_at as "createdAt", updated_at as "updatedAt"
         FROM users WHERE id = $1`,
        [userId]
      );
      return result.rows[0] || null;
    } catch (error) {
      throw new DatabaseError('Error fetching user', { originalError: error });
    }
  }

  /**
   * The mobile number in its one stored form, or null when none was given. Throws a plain sentence when
   * it is not a usable mobile number or already belongs to another account.
   */
  async phoneForStorage(phone: string | null | undefined, exceptUserId?: string): Promise<string | null> {
    if (phone === undefined || phone === null || String(phone).trim() === '') return null;
    const e164 = normalizePhone(phone);
    if (!e164) throw new ValidationError('Please enter a valid mobile number, for example 98765 43210.', undefined, 'AU_PHONE_INVALID');
    const owner = await database.query(`SELECT id, account_status FROM users WHERE phone_e164 = $1 LIMIT 1`, [e164]);
    if (owner.rows.length && owner.rows[0].id !== exceptUserId) {
      if (owner.rows[0].account_status === 'archived') throw new ConflictError(ARCHIVED_REUSE_MESSAGE, undefined, 'AU_ACCOUNT_CLOSED_REUSE');
      throw new ConflictError(PHONE_TAKEN_MESSAGE, undefined, 'AU_PHONE_TAKEN');
    }
    // VPR-045: a number kept as another family's contact number is theirs too
    const contact = await database.query(`SELECT user_id FROM user_contact_phones WHERE phone_e164 = $1`, [e164]);
    if (contact.rows.length && contact.rows[0].user_id !== exceptUserId) throw new ConflictError(PHONE_TAKEN_MESSAGE, undefined, 'AU_PHONE_TAKEN');
    return e164;
  }

  /** Sign-in: the person may type their email or their mobile number. */
  async getUserByIdentifier(identifier: string): Promise<User | null> {
    if (looksLikePhone(identifier)) {
      const e164 = normalizePhone(identifier);
      if (!e164) return null;
      const result = await database.query(
        `SELECT id, email, first_name as "firstName", last_name as "lastName", role, phone,
                password_hash as "passwordHash", is_active as "isActive", account_status as "accountStatus",
                created_at as "createdAt", updated_at as "updatedAt"
           FROM users WHERE phone_e164 = $1`, [e164]);
      return result.rows[0] || null;
    }
    return this.getUserByEmail(identifier);
  }

  async getUserByEmail(email: string): Promise<User | null> {
    try {
      const query = `
        SELECT id, email, first_name as "firstName", last_name as "lastName", role, phone,
               password_hash as "passwordHash", is_active as "isActive",
               account_status as "accountStatus",
               created_at as "createdAt", updated_at as "updatedAt"
        FROM users WHERE LOWER(email) = LOWER($1)
        ORDER BY created_at, id LIMIT 1
      `;

      const result = await database.query(query, [email]);
      return result.rows[0] || null;
    } catch (error: any) {
      // Log the actual DB error so it appears in Render logs for diagnosis
      const pgCode = error.code || 'unknown';
      const pgMsg = error.message || String(error);
      logger.error('getUserByEmail DB error', { email, pgCode, pgMsg });
      throw new DatabaseError('Error fetching user by email', { originalError: pgMsg, pgCode });
    }
  }

  async updateUser(userId: string, updates: Partial<User>): Promise<User> {
    try {
      const { passwordHash, ...dataToUpdate } = updates;
      // A changed phone number keeps its normalised copy (the login identifier) in step.
      let oldE164: string | null = null;
      if ((dataToUpdate as any).phone !== undefined) {
        (dataToUpdate as any).phoneE164 = await this.phoneForStorage((dataToUpdate as any).phone, userId);
        oldE164 = (await database.query(`SELECT phone_e164 FROM users WHERE id = $1`, [userId])).rows[0]?.phone_e164 ?? null;
      }
      const fields = Object.keys(dataToUpdate).map((key, idx) => {
        const snakeKey = key.replace(/([A-Z])/g, '_$1').toLowerCase();
        return `${snakeKey} = $${idx + 2}`;
      });

      const values = Object.values(dataToUpdate);
      const query = `
        UPDATE users SET ${fields.join(', ')}, updated_at = NOW()${oldE164Changed(dataToUpdate, oldE164) ? ', phone_verified_at = NULL' : ''}
        WHERE id = $1
        RETURNING id, email, first_name as "firstName", last_name as "lastName", role, phone, 
                  is_active as "isActive", created_at as "createdAt", updated_at as "updatedAt"
      `;

      const result = await database.query(query, [userId, ...values]);
      if (result.rows.length === 0) {
        throw new Error('User not found');
      }

      logger.info('User updated', { userId });
      const newE164 = (dataToUpdate as any).phoneE164 ?? null;
      if (oldE164 && oldE164 !== newE164) await this.tellNumberChanged(userId, oldE164, newE164);
      return result.rows[0];
    } catch (error) {
      if (error instanceof ConflictError || error instanceof ValidationError) throw error;
      throw new DatabaseError('Error updating user', { originalError: error });
    }
  }

  /**
   * VPR-047: the family number changed. The account, its animals and its records stay as they are; the person is told in the app
   * and the OLD number is told by SMS (when the admin has SMS on), so a change nobody asked for is noticed. Never blocks the change.
   */
  private async tellNumberChanged(userId: string, oldE164: string, newE164: string | null): Promise<void> {
    try {
      const NotificationService = (await import('./NotificationService')).default;
      const SmsService = (await import('./SmsService')).default;
      const phone = newE164 ? maskPhone(newE164) : '-';
      const params = { phone };
      await NotificationService.createNotification(userId, 'system', 'Your family number was changed',
        `The number you sign in with is now ${phone}. Your animals and records stay as they were. If you did not change it, open Settings and change your password.`,
        'in_app', { email: true, link: '/settings#security', i18n: { title: { code: 'NOTIF_NUMBER_CHANGED_TITLE', params }, body: { code: 'NOTIF_NUMBER_CHANGED_BODY', params } } });
      await SmsService.send({ to: oldE164, template: 'number_changed', vars: { phone } });
    } catch (err: any) {
      logger.warn('Could not tell the person about the number change', { userId, error: err?.message });
    }
  }

  async listUsers(role?: string, limit: number = 10, offset: number = 0): Promise<{ users: User[]; total: number }> {
    try {
      let query = 'SELECT id, email, first_name as "firstName", last_name as "lastName", role, phone, is_active as "isActive", created_at as "createdAt", updated_at as "updatedAt" FROM users';
      const params: any[] = [];

      if (role) {
        query += ' WHERE role = $1';
        params.push(role);
      }

      query += ` ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
      params.push(limit, offset);

      const countQuery = `SELECT COUNT(*) as count FROM users${role ? ' WHERE role = $1' : ''}`;
      const countParams = role ? [role] : [];

      const [usersResult, countResult] = await Promise.all([
        database.query(query, params),
        database.query(countQuery, countParams)
      ]);

      return {
        users: usersResult.rows,
        total: parseInt(countResult.rows[0].count, 10)
      };
    } catch (error) {
      throw new DatabaseError('Error listing users', { originalError: error });
    }
  }
}

export default new UserService();
