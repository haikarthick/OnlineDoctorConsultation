import { CodedError } from '../utils/errors';
import { Router, Request, Response } from 'express';
import UserServiceForPhone from '../services/UserService';
import { authMiddleware, roleMiddleware, validateBody } from '../middleware/auth';
import { resolveNetworkAccess } from '../middleware/networkAccess';
import { asyncHandler } from '../utils/errorHandler';
import database from '../utils/database';
import logger from '../utils/logger';
import { checkSeatLimit } from './network-subscriptions.routes';
import { acceptStaffInviteSchema } from '../middleware/validation';
import { assertNetworkHospital } from '../services/hospitalNetwork/networkHospitals';
import { businessToday } from '../utils/businessDate';
import { getFrontendUrl } from '../config';

const router = Router();

// HOSPITAL STAFF INVITES (invite-only registration for hospital_staff role)
// ─────────────────────────────────────────────────────────────────────────────

router.get('/hospital-staff-invites/token/:token', asyncHandler(async (req: Request, res: Response) => {
  const db = (await import('../utils/database')).default;
  const result = await db.query(
    `SELECT hsi.*, hn.name AS "networkName", vh.name AS "hospitalName" FROM hospital_staff_invites hsi JOIN hospital_networks hn ON hn.id=hsi.network_id LEFT JOIN vet_hospitals vh ON vh.id=hsi.hospital_id WHERE hsi.invite_token=$1`,
    [req.params.token]
  );
  if (result.rows.length === 0) throw new CodedError(404, 'HN_INVITE_NOT_FOUND', 'This invitation link was not found. Check that you opened the whole link from the email, or ask for a new invitation.');
  const invite = result.rows[0];
  if (invite.status !== 'pending') throw new CodedError(400, 'HN_INVITE_INVALID', 'This invitation link is no longer valid: it has expired or was already used. Ask the person who invited you to send a new one.');
  if (new Date(invite.expires_at) < new Date()) {
    await db.query(`UPDATE hospital_staff_invites SET status='expired' WHERE invite_token=$1`, [req.params.token]);
    throw new CodedError(400, 'HN_INVITE_INVALID', 'This invitation link is no longer valid: it has expired or was already used. Ask the person who invited you to send a new one.');
  }
  res.json({ success: true, data: { email: invite.invitee_email, name: invite.invitee_name, position: invite.staff_position, networkName: invite.networkName, hospitalName: invite.hospitalName } });
}));

// VPR-197: one real transaction on one connection (BEGIN/COMMIT through the pool could land on different connections), the invite and the
// network's subscription row locked so two people accepting at once cannot both take the last seat, the email compared without case,
// and every refusal said in words with a code; an unexpected failure goes to the shared handler, which never shows technical text.
router.post('/hospital-staff-invites/accept', validateBody(acceptStaffInviteSchema), asyncHandler(async (req: Request, res: Response) => {
  const { token, first_name, last_name, phone, password } = req.body;
  const bcrypt = require('bcryptjs');
  const password_hash = await bcrypt.hash(password, 12);
  const phoneE164 = await UserServiceForPhone.phoneForStorage(phone).catch(() => null);
  let newUser: { id: string; email: string };
  try {
    newUser = await database.transaction(async (client: any) => {
      const inviteResult = await client.query(`SELECT * FROM hospital_staff_invites WHERE invite_token=$1 AND status='pending' AND expires_at>NOW() FOR UPDATE`, [token]);
      if (inviteResult.rows.length === 0) throw new CodedError(400, 'HN_INVITE_INVALID', 'This invitation link is no longer valid: it has expired or was already used. Ask the person who invited you to send a new one.');
      const invite = inviteResult.rows[0];
      const existing = await client.query(`SELECT id FROM users WHERE LOWER(email)=LOWER($1)`, [invite.invitee_email]);
      if (existing.rows.length > 0) throw new CodedError(409, 'HN_INVITE_EMAIL_TAKEN', 'An account with this email already exists. Sign in with it instead, or ask for the invitation to be sent to another email.');

      // the subscription row is the lock: a second accept for the same network waits here until the first one has committed
      const sub = await client.query(`SELECT seat_limit FROM network_subscriptions WHERE network_id = $1 FOR UPDATE`, [invite.network_id]);
      if (sub.rows.length > 0 && sub.rows[0].seat_limit !== null) {
        const used = await client.query(
          `SELECT COUNT(*) AS n FROM hospital_network_members hnm WHERE hnm.network_id = $1 AND hnm.is_active = true AND (hnm.valid_until IS NULL OR hnm.valid_until > NOW())`,
          [invite.network_id]);
        if (parseInt(used.rows[0].n, 10) >= parseInt(sub.rows[0].seat_limit, 10)) {
          throw new CodedError(403, 'HN_INVITE_SEATS_FULL', 'This hospital network has no free places for new staff right now, so the account was not created. Ask the network administrator to free a place or add more.');
        }
      }

      // Derive system role from invited staff_position - pharmacist gets dedicated role
      const staffPositionRoleMap: Record<string, string> = { pharmacist: 'pharmacist' };
      const assignedRole = staffPositionRoleMap[invite.staff_position] || 'hospital_staff';
      // network_role must satisfy the DB check constraint - always 'hospital_staff' for position-based invites
      const networkRole = 'hospital_staff';
      const userResult = await client.query(
        `INSERT INTO users (email, first_name, last_name, phone, role, password_hash, phone_e164) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, email`,
        [invite.invitee_email, first_name, last_name, phone || '', assignedRole, password_hash, phoneE164]
      );
      const user = userResult.rows[0];
      await client.query(`INSERT INTO hospital_network_members (network_id, user_id, network_role, hospital_id, granted_by) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (network_id, user_id) DO NOTHING`,
        [invite.network_id, user.id, networkRole, invite.hospital_id, invite.invited_by]);
      if (invite.hospital_id) {
        const existingPos = await client.query(`SELECT id FROM staff_positions WHERE hospital_id=$1 AND user_id=$2`, [invite.hospital_id, user.id]);
        if (existingPos.rows.length === 0) {
          await client.query(`INSERT INTO staff_positions (hospital_id, user_id, position) VALUES ($1,$2,$3)`, [invite.hospital_id, user.id, invite.staff_position]);
        }
      }
      await client.query(`UPDATE hospital_staff_invites SET status='accepted', accepted_at=NOW(), accepted_user_id=$1 WHERE id=$2`, [user.id, invite.id]);
      return user;
    });
  } catch (err: any) {
    // two accepts for the same email at once: the unique email index answers the second, which hears the same plain sentence
    if (err?.code === '23505') throw new CodedError(409, 'HN_INVITE_EMAIL_TAKEN', 'An account with this email already exists. Sign in with it instead, or ask for the invitation to be sent to another email.');
    throw err;
  }

  // §17.2: record provable policy consent for the invited user (context 'invite')
  try {
    const LegalService = (await import('../services/LegalService')).default;
    await LegalService.recordAcceptances({
      userId: newUser.id,
      userEmail: newUser.email,
      docTypes: ['terms', 'privacy'],
      context: 'invite',
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  } catch (consentErr: any) {
    logger.error('Policy acceptance recording failed at invite accept', { userId: newUser.id, error: consentErr.message });
  }

  res.status(201).json({ success: true, message: 'Account created successfully. You can now log in.' });
}));

// Send a staff invite via email
router.post('/hospital-networks/:id/staff-invites', authMiddleware, roleMiddleware(['admin', 'corporate_admin', 'veterinarian', 'hospital_staff']), asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as any;
  const db = (await import('../utils/database')).default;
  // Verify caller has appropriate network role for the (admin-configurable) inviteStaff action
  const access = await resolveNetworkAccess(req.params.id, authReq.userId, authReq.userRole, 'inviteStaff');
  if (!access.allowed) {
    if (access.reason === 'not_member') return res.status(404).json({ success: false, message: 'That hospital network was not found. Choose a network from your list.', error: { message: 'That hospital network was not found. Choose a network from your list.', code: 'HSP_NETWORK_NOT_FOUND' } });
    return res.status(403).json({ success: false, message: 'Only corporate admins and hospital directors can send staff invites', error: { message: 'Only corporate admins and hospital directors can send staff invites', code: 'NET_INVITES_ADMIN' } });
  }

  // The seat cap of the network's plan (this check used to live only on an unused duplicate route, so the live one never enforced it).
  const seat = await checkSeatLimit(req.params.id, db);
  if (!seat.allowed) {
    if (seat.status === 'suspended') throw new CodedError(403, 'HN_NETWORK_SUSPENDED', 'This network has been suspended, so no one new can be added. Contact platform support.');
    throw new CodedError(403, 'HN_SEAT_LIMIT', `Your plan allows ${seat.limit} people and ${seat.used} are already in this network. Ask the platform admin to upgrade the plan, or remove someone first.`, { used: seat.used, limit: seat.limit });
  }

  const { inviteeEmail, inviteeName = '', staffPosition, hospitalId, expiresInHours = 72 } = req.body;
  if (!inviteeEmail || !staffPosition) {
    return res.status(400).json({ success: false, message: 'Enter the person\'s email address and choose their position.', error: { message: 'Enter the person\'s email address and choose their position.', code: 'HN_INVITE_FIELDS' } });
  }

  const builtInPositions = ['nurse','technician','receptionist','lab_tech','radiologist','anesthesiologist','pharmacist','intern','admin_staff'];
  if (!builtInPositions.includes(staffPosition)) {
    // Allow custom roles defined for this network
    const customRoleRes = await db.query(
      `SELECT role_key FROM network_custom_roles WHERE network_id = $1 AND role_key = $2 AND is_active = true`,
      [req.params.id, staffPosition]
    );
    if (customRoleRes.rows.length === 0) {
      return res.status(400).json({ success: false, message: 'Choose the person\'s position from the list.', error: { message: 'Choose the person\'s position from the list.', code: 'HN_INVITE_POSITION' } });
    }
  }

  // Check if email is already an active member
  const existingUser = await db.query(
    `SELECT u.id FROM users u
     JOIN hospital_network_members hnm ON hnm.user_id = u.id
     WHERE LOWER(u.email) = LOWER($1) AND hnm.network_id = $2 AND hnm.is_active = true
       AND (hnm.valid_until IS NULL OR hnm.valid_until > NOW())`,
    [inviteeEmail, req.params.id]
  );
  if (existingUser.rows.length > 0) {
    return res.status(409).json({ success: false, message: 'This person is already a member of this network, so no invitation is needed.', error: { message: 'This person is already a member of this network, so no invitation is needed.', code: 'HN_INVITE_MEMBER' } });
  }

  if (hospitalId) await assertNetworkHospital(req.params.id, hospitalId);

  // Check for existing pending invite
  const existingInvite = await db.query(
    `SELECT id FROM hospital_staff_invites WHERE LOWER(invitee_email) = LOWER($1) AND network_id = $2 AND status = 'pending' AND expires_at > NOW()`,
    [inviteeEmail, req.params.id]
  );
  if (existingInvite.rows.length > 0) {
    return res.status(409).json({ success: false, message: 'An invitation to this email address is already waiting. Resend or cancel it in the invitations list.', error: { message: 'An invitation to this email address is already waiting. Resend or cancel it in the invitations list.', code: 'HN_INVITE_PENDING' } });
  }

  const crypto = await import('crypto');
  const token = crypto.randomBytes(48).toString('hex');
  const expiresAt = new Date(Date.now() + expiresInHours * 60 * 60 * 1000).toISOString();

  const result = await db.query(
    `INSERT INTO hospital_staff_invites (network_id, hospital_id, invited_by, invitee_email, invitee_name, staff_position, invite_token, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id, invite_token AS "inviteToken", invitee_email AS "inviteeEmail", invitee_name AS "inviteeName", staff_position AS "staffPosition", expires_at AS "expiresAt"`,
    [req.params.id, hospitalId || null, authReq.userId, inviteeEmail, inviteeName, staffPosition, token, expiresAt]
  );

  const invite = result.rows[0];

  // Send email invitation (non-fatal)
  try {
    const emailService = (await import('../services/EmailService')).default;
    const networkResult = await db.query(`SELECT name FROM hospital_networks WHERE id = $1`, [req.params.id]);
    const networkName = networkResult.rows[0]?.name ?? 'the hospital network';
    const inviteUrl = `${getFrontendUrl()}/accept-staff-invite?token=${token}`;
    await emailService.send({
      to: inviteeEmail,
      subject: `You've been invited to join ${networkName} as ${staffPosition}`,
      text: `Hi ${inviteeName},\n\nYou have been invited to join ${networkName} as a ${staffPosition}.\n\nAccept your invitation here: ${inviteUrl}\n\nThis invitation expires in ${expiresInHours} hours.\n\nIf you did not expect this invitation, you can safely ignore this email.`,
      html: `<p>Hi <strong>${inviteeName}</strong>,</p><p>You have been invited to join <strong>${networkName}</strong> as a <strong>${staffPosition}</strong>.</p><p><a href="${inviteUrl}" style="background:#2563eb;color:#fff;padding:10px 20px;text-decoration:none;border-radius:6px;display:inline-block;">Accept Invitation</a></p><p>This invitation expires in ${expiresInHours} hours.</p><p>If you did not expect this invitation, you can safely ignore this email.</p>`,
    }).catch((err: any) => logger.warn('Staff invite email failed to send', { error: err.message }));
  } catch (emailErr: any) {
    logger.warn('Staff invite email setup failed', { error: emailErr.message });
  }

  // H6: In-app notification if invitee already has an account
  try {
    const inviteeUser = await db.query(`SELECT id FROM users WHERE LOWER(email) = LOWER($1)`, [inviteeEmail]);
    if (inviteeUser.rows.length > 0) {
      const NotificationService = (await import('../services/NotificationService')).default;
      const networkRes = await db.query(`SELECT name FROM hospital_networks WHERE id = $1`, [req.params.id]);
      const netName = networkRes.rows[0]?.name ?? 'a hospital network';
      await NotificationService.createNotification(
        inviteeUser.rows[0].id, 'system',
        `Invitation to join ${netName}`,
        `You have been invited to join ${netName} as ${staffPosition}. Check your network invitations.`,
        'in_app', { networkId: req.params.id, type: 'staff_invite', email: false }
      );
    }
  } catch (notifErr: any) {
    logger.warn('Staff invite in-app notification failed (non-blocking)', { networkId: req.params.id, error: notifErr.message });
  }

  res.status(201).json({ success: true, data: invite, message: 'Invitation sent successfully' });
}));

router.get('/hospital-networks/:id/staff-invites', authMiddleware, roleMiddleware(['admin', 'corporate_admin', 'veterinarian', 'hospital_staff']), asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as any;
  const db = (await import('../utils/database')).default;
  // Secondary check: verify caller has appropriate network role for the (admin-configurable) inviteStaff action
  const access = await resolveNetworkAccess(req.params.id, authReq.userId, authReq.userRole, 'inviteStaff');
  if (!access.allowed) {
    if (access.reason === 'not_member') return res.status(404).json({ success: false, message: 'That hospital network was not found. Choose a network from your list.', error: { message: 'That hospital network was not found. Choose a network from your list.', code: 'HSP_NETWORK_NOT_FOUND' } });
    return res.status(403).json({ success: false, message: 'Only corporate admins and hospital directors can view invites', error: { message: 'Only corporate admins and hospital directors can view invites', code: 'NET_INVITES_ADMIN' } });
  }
  const result = await db.query(
    `SELECT hsi.*, u.first_name AS "inviterFirstName", u.last_name AS "inviterLastName", vh.name AS "hospitalName"
     FROM hospital_staff_invites hsi
     JOIN users u ON u.id = hsi.invited_by
     LEFT JOIN vet_hospitals vh ON vh.id = hsi.hospital_id
     WHERE hsi.network_id = $1
       AND hsi.status = 'pending'
       AND hsi.expires_at > NOW()
     ORDER BY hsi.created_at DESC`,
    [req.params.id]
  );
  res.json({ success: true, data: result.rows });
}));

router.delete('/hospital-networks/:id/staff-invites/:inviteId', authMiddleware, roleMiddleware(['admin', 'corporate_admin', 'veterinarian', 'hospital_staff']), asyncHandler(async (req: Request, res: Response) => {
  const authReq = req as any;
  const db = (await import('../utils/database')).default;
  // Secondary check: verify caller has appropriate network role for the (admin-configurable) inviteStaff action
  const access = await resolveNetworkAccess(req.params.id, authReq.userId, authReq.userRole, 'inviteStaff');
  if (!access.allowed) {
    if (access.reason === 'not_member') return res.status(404).json({ success: false, message: 'That hospital network was not found. Choose a network from your list.', error: { message: 'That hospital network was not found. Choose a network from your list.', code: 'HSP_NETWORK_NOT_FOUND' } });
    return res.status(403).json({ success: false, message: 'Only corporate admins and hospital directors can manage invites', error: { message: 'Only corporate admins and hospital directors can manage invites', code: 'NET_INVITES_ADMIN' } });
  }
  await db.query(`UPDATE hospital_staff_invites SET status='revoked', updated_at=NOW() WHERE id=$1 AND network_id=$2 AND status='pending'`, [req.params.inviteId, req.params.id]);
  res.json({ success: true });
}));

// G10 - Export audit logs as CSV
router.get('/hospital-networks/:id/audit-logs/export', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const networkId = req.params.id;
  const userId = (req as any).userId;
  const userRole = (req as any).userRole;

  // Was previously "any member" - hospital_staff has viewAuditLogs=false in the matrix
  // and should not be able to pull the raw clinical-access audit log via this endpoint.
  const access = await resolveNetworkAccess(networkId, userId, userRole, 'viewAuditLogs');
  if (!access.allowed) {
    if (access.reason === 'not_member') return res.status(404).json({ success: false, message: 'That hospital network was not found. Choose a network from your list.', error: { message: 'That hospital network was not found. Choose a network from your list.', code: 'HSP_NETWORK_NOT_FOUND' } });
    return res.status(403).json({ success: false, message: 'Your role in this network cannot see the activity log. Ask the network admin if you need it.', error: { message: 'Your role in this network cannot see the activity log. Ask the network admin if you need it.', code: 'HN_AUDIT_ROLE' } });
  }

  const result = await database.query(
    `SELECT cal.id, cal.accessed_by,
            COALESCE(u.first_name || ' ' || u.last_name, 'Unknown') as accessor_name,
            cal.animal_id, COALESCE(a.name, 'Unknown') as animal_name,
            cal.record_type, cal.access_type, cal.access_granted,
            cal.denial_reason, cal.ip_address, cal.accessed_at
     FROM clinical_data_access_log cal
     LEFT JOIN users u ON u.id = cal.accessed_by
     LEFT JOIN animals a ON a.id = cal.animal_id
     WHERE cal.accessor_network_id = $1
     ORDER BY cal.accessed_at DESC
     LIMIT 5000`,
    [networkId]
  );

  const headers = 'ID,Accessor,Animal,Record Type,Access Type,Granted,Denial Reason,IP Address,Timestamp\n';
  const rows = result.rows.map((r: any) =>
    `"${r.id}","${r.accessor_name}","${r.animal_name}","${r.record_type || ''}","${r.access_type || ''}","${r.access_granted}","${(r.denial_reason || '').replace(/"/g, '""')}","${r.ip_address || ''}","${r.accessed_at}"`
  ).join('\n');

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename=audit-log-${networkId.slice(0,8)}-${businessToday()}.csv`);
  res.send(headers + rows);
}));


export default router;
