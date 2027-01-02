import crypto from 'crypto';
import database from '../utils/database';
import logger from '../utils/logger';
import { CodedError } from '../utils/errors';
import PasswordChangeService from './auth/PasswordChangeService';
import NotificationService from './NotificationService';
import EmailService from './EmailService';
import AccountClosureService from './AccountClosureService';
import AccountStatusService from './AccountStatusService';
import { practiceRule } from './PracticeRules';

/**
 * Legal erasure (VPR-238; owner 2026-12-23 "use the defaults", docs/modules/practice-defaults-2026-12-23.md). Archive is not erasure.
 *
 * A person asks from their account page (Admin > Settings > Clinics and privacy decides whether they can), or an admin records a written
 * request. It waits `privacy.erasure.waitDays` days, and the person can withdraw it. The admin then records the legal check (who checked
 * it, a reference) and erases. Erasing never deletes a row: 43 cascade rules would take other people's records with it. It replaces the
 * person's name, email, phone, village and photo with neutral text, ends their sign-in, sessions and sharing, takes their listings down,
 * clears their farm's contact details and their AI chats, and keeps the animal health records clinics must keep, without the person's
 * identity. Only pet owner and farmer accounts: a vet's signed prescriptions and a clinic's records must keep who wrote them.
 */
const ROLES = new Set(['pet_owner', 'farmer']);
const isId = (v: unknown) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));
const day = (d: Date | string) => new Date(d).toISOString().slice(0, 10);

/** The last email, sent to the old address just before it is erased. */
const MAIL: Record<string, { subject: string; body: string }> = {
  en: { subject: 'Your personal details were erased', body: 'As you asked, your name, email, phone and photo were erased from waytovet and you can no longer sign in. Animal health records that clinics must keep remain, without your name. This is the last email we send to this address.' },
  hi: { subject: 'आपकी निजी जानकारी मिटा दी गई', body: 'आपके अनुरोध पर waytovet से आपका नाम, ईमेल, फ़ोन और फ़ोटो मिटा दिए गए हैं और अब आप साइन इन नहीं कर सकते। क्लिनिक को जो पशु स्वास्थ्य रिकॉर्ड रखने होते हैं, वे आपके नाम के बिना रहते हैं। इस पते पर यह हमारा आख़िरी ईमेल है।' },
  kn: { subject: 'ನಿಮ್ಮ ವೈಯಕ್ತಿಕ ವಿವರಗಳನ್ನು ಅಳಿಸಲಾಗಿದೆ', body: 'ನಿಮ್ಮ ಕೋರಿಕೆಯಂತೆ waytovet ನಿಂದ ನಿಮ್ಮ ಹೆಸರು, ಇಮೇಲ್, ಫೋನ್ ಮತ್ತು ಫೋಟೋ ಅಳಿಸಲಾಗಿದೆ, ಇನ್ನು ನೀವು ಸೈನ್ ಇನ್ ಮಾಡಲು ಸಾಧ್ಯವಿಲ್ಲ. ಕ್ಲಿನಿಕ್‌ಗಳು ಇಡಬೇಕಾದ ಪ್ರಾಣಿ ಆರೋಗ್ಯ ದಾಖಲೆಗಳು ನಿಮ್ಮ ಹೆಸರಿಲ್ಲದೆ ಉಳಿಯುತ್ತವೆ. ಈ ವಿಳಾಸಕ್ಕೆ ಇದು ನಮ್ಮ ಕೊನೆಯ ಇಮೇಲ್.' },
  ml: { subject: 'നിങ്ങളുടെ വ്യക്തിഗത വിവരങ്ങൾ മായ്ച്ചു', body: 'നിങ്ങൾ ആവശ്യപ്പെട്ടതുപോലെ waytovet-ൽ നിന്ന് നിങ്ങളുടെ പേര്, ഇമെയിൽ, ഫോൺ, ഫോട്ടോ എന്നിവ മായ്ച്ചു, ഇനി സൈൻ ഇൻ ചെയ്യാനാവില്ല. ക്ലിനിക്കുകൾ സൂക്ഷിക്കേണ്ട മൃഗാരോഗ്യ രേഖകൾ നിങ്ങളുടെ പേരില്ലാതെ തുടരും. ഈ വിലാസത്തിലേക്കുള്ള ഞങ്ങളുടെ അവസാന ഇമെയിലാണിത്.' },
  ta: { subject: 'உங்கள் தனிப்பட்ட விவரங்கள் அழிக்கப்பட்டன', body: 'நீங்கள் கேட்டபடி waytovet-இலிருந்து உங்கள் பெயர், மின்னஞ்சல், தொலைபேசி, புகைப்படம் அழிக்கப்பட்டன, இனி நீங்கள் உள்நுழைய முடியாது. கிளினிக்குகள் வைத்திருக்க வேண்டிய விலங்கு சுகாதாரப் பதிவுகள் உங்கள் பெயர் இல்லாமல் இருக்கும். இந்த முகவரிக்கு இது எங்கள் கடைசி மின்னஞ்சல்.' },
  te: { subject: 'మీ వ్యక్తిగత వివరాలు తొలగించబడ్డాయి', body: 'మీరు కోరినట్లు waytovet నుండి మీ పేరు, ఇమెయిల్, ఫోన్, ఫోటో తొలగించబడ్డాయి, ఇక మీరు సైన్ ఇన్ చేయలేరు. క్లినిక్‌లు ఉంచాల్సిన జంతు ఆరోగ్య రికార్డులు మీ పేరు లేకుండా ఉంటాయి. ఈ చిరునామాకు ఇది మా చివరి ఇమెయిల్.' },
};

class ErasureService {
  private async rules() {
    return { selfRequest: await practiceRule.bool('privacy.erasure.selfRequest'), waitDays: Math.max(0, await practiceRule.num('privacy.erasure.waitDays') || 0) };
  }

  private waiting(userId: string) {
    return database.query(
      `SELECT id, source, reason, requested_at AS "requestedAt", due_at AS "dueAt" FROM erasure_requests WHERE user_id = $1 AND status = 'waiting'`, [userId]).then(r => r.rows[0] || null);
  }

  /** What the person's account page shows. */
  async status(userId: string, role: string) {
    const r = await this.rules();
    return { allowed: ROLES.has(role), selfRequest: r.selfRequest, waitDays: r.waitDays, request: await this.waiting(userId) };
  }

  async request(userId: string, password: unknown, reason: unknown) {
    const r = await this.rules();
    if (!r.selfRequest) throw new CodedError(403, 'AU_ERASE_SELF_OFF', 'Erasure is not asked for here at the moment. Write to support from the Help page and say which email you use; they handle it.');
    const u = (await database.query(`SELECT role, password_hash FROM users WHERE id = $1`, [userId])).rows[0];
    if (!u || !ROLES.has(u.role)) throw new CodedError(403, 'AU_ERASE_ROLE', 'Erasure here is for pet owner and farmer accounts. A vet\'s or a clinic\'s records must keep who wrote them; write to support to talk it through.');
    // the one password check with the one lockout (CPW-029)
    await PasswordChangeService.checkOwnPassword(userId, password, 'erasure', { message: 'That password is not right. Nothing was changed.', code: 'AU_CLOSE_WRONG_PASSWORD' });
    await this.refuseIfOpen(userId);
    const ins = await database.query(
      `INSERT INTO erasure_requests (user_id, source, reason, requested_by, due_at) VALUES ($1, 'self', $2, $1, NOW() + ($3::int * INTERVAL '1 day'))
       ON CONFLICT DO NOTHING RETURNING id, due_at AS "dueAt"`, [userId, String(reason ?? '').trim().slice(0, 500) || null, r.waitDays]);
    if (!ins.rows.length) throw new CodedError(409, 'AU_ERASE_OPEN', 'You already asked for erasure. It is shown on this page, with the day it can happen; you can withdraw it there.');
    await this.audit(userId, 'erasure_requested', userId, { request: ins.rows[0].id, source: 'self' });
    await this.tell(userId, 'REQUESTED', { date: day(ins.rows[0].dueAt) });
    return ins.rows[0];
  }

  async withdraw(userId: string) {
    const r = await database.query(`UPDATE erasure_requests SET status = 'withdrawn', decided_at = NOW(), decided_by = $1 WHERE user_id = $1 AND status = 'waiting' RETURNING id`, [userId]);
    if (!r.rows.length) throw new CodedError(404, 'AU_ERASE_NONE', 'No erasure request is waiting, so nothing was changed. Reload the page to see where it stands.');
    await this.audit(userId, 'erasure_withdrawn', userId, { request: r.rows[0].id });
    return { withdrawn: true };
  }

  // ── admin (English screens) ──

  async adminList() {
    const r = await database.query(
      `SELECT e.id, e.status, e.source, e.reason, e.requested_at AS "requestedAt", e.due_at AS "dueAt", (e.due_at <= NOW()) AS ready,
              e.checked_by_name AS "checkedBy", e.check_reference AS reference, e.decided_at AS "decidedAt", e.decided_note AS note,
              u.id AS "userId", concat_ws(' ', u.first_name, u.last_name) AS name, u.email, u.phone, u.role, u.account_status AS "accountStatus"
         FROM erasure_requests e JOIN users u ON u.id = e.user_id
        ORDER BY (e.status = 'waiting') DESC, e.due_at ASC, e.requested_at DESC LIMIT 300`);
    return { requests: r.rows, ...(await this.rules()) };
  }

  /** A written request (a letter, an email to support) recorded by an admin. It waits the same days. */
  async adminStart(adminId: string, emailOrPhone: unknown, note: unknown) {
    const who = String(emailOrPhone ?? '').trim();
    const why = String(note ?? '').trim();
    if (why.length < 5) throw new CodedError(400, 'ADM_REASON_SHORT', 'Write a reason of at least 5 characters. It is kept in the person\'s history.');
    const u = who ? (await database.query(`SELECT id, role FROM users WHERE lower(email) = lower($1) OR phone = $1 OR phone_e164 = $1 LIMIT 1`, [who])).rows[0] : null;
    if (!u) throw new CodedError(404, 'ADM_USER_NOT_FOUND', 'No account has that email or phone. Check it with the person.');
    if (!ROLES.has(u.role)) throw new CodedError(403, 'AU_ERASE_ROLE', 'Erasure here is for pet owner and farmer accounts. A vet\'s or a clinic\'s records must keep who wrote them.');
    const { waitDays } = await this.rules();
    const ins = await database.query(
      `INSERT INTO erasure_requests (user_id, source, reason, requested_by, due_at) VALUES ($1, 'admin', $2, $3, NOW() + ($4::int * INTERVAL '1 day'))
       ON CONFLICT DO NOTHING RETURNING id, due_at AS "dueAt"`, [u.id, why.slice(0, 1000), adminId, waitDays]);
    if (!ins.rows.length) throw new CodedError(409, 'AU_ERASE_OPEN', 'This person already has an erasure request waiting. It is in the list.');
    await this.audit(adminId, 'erasure_requested', u.id, { request: ins.rows[0].id, source: 'admin' });
    await this.tell(u.id, 'REQUESTED', { date: day(ins.rows[0].dueAt) });
    return ins.rows[0];
  }

  async adminRefuse(adminId: string, requestId: string, note: unknown) {
    const why = String(note ?? '').trim();
    if (why.length < 5) throw new CodedError(400, 'ADM_REASON_SHORT', 'Write a reason of at least 5 characters. It is kept in the person\'s history.');
    const r = isId(requestId) ? await database.query(
      `UPDATE erasure_requests SET status = 'refused', decided_by = $2, decided_at = NOW(), decided_note = $3 WHERE id = $1 AND status = 'waiting' RETURNING user_id`,
      [requestId, adminId, why.slice(0, 1000)]) : { rows: [] as any[] };
    if (!r.rows.length) throw new CodedError(404, 'AU_ERASE_NONE', 'This erasure request is not waiting any more. Reload the list.');
    await this.audit(adminId, 'erasure_refused', r.rows[0].user_id, { request: requestId, reason: why });
    await this.tell(r.rows[0].user_id, 'REFUSED', { reason: why });
    return { refused: true };
  }

  /** The erasure itself, once, after the wait and the recorded legal check. */
  async adminErase(adminId: string, requestId: string, checkedBy: unknown, reference: unknown, note: unknown) {
    const by = String(checkedBy ?? '').trim();
    const ref = String(reference ?? '').trim();
    if (by.length < 3 || ref.length < 3) throw new CodedError(400, 'ADM_ERASE_CHECK', 'Write who checked this request legally and a reference (a letter, ticket or file number). Both are kept in the record.');
    const e = isId(requestId) ? (await database.query(`SELECT * FROM erasure_requests WHERE id = $1`, [requestId])).rows[0] : null;
    if (!e || e.status !== 'waiting') throw new CodedError(404, 'AU_ERASE_NONE', 'This erasure request is not waiting any more. Reload the list.');
    if (new Date(e.due_at).getTime() > Date.now()) throw new CodedError(409, 'ADM_ERASE_TOO_EARLY', `This request waits until ${day(e.due_at)}, so the person can still withdraw it. Erase it on or after that day.`, { date: day(e.due_at) });
    const blockers = await AccountClosureService.blockers(e.user_id);
    if (blockers.length) throw new CodedError(409, 'ADM_ERASE_BLOCKED', `Something involving another person or money is still open for this account (${blockers.map(b => b.kind).join(', ')}). Settle it first; nothing was changed.`);
    const u = (await database.query(`SELECT id, email, language, account_status, role FROM users WHERE id = $1`, [e.user_id])).rows[0];
    if (!u || !ROLES.has(u.role)) throw new CodedError(403, 'AU_ERASE_ROLE', 'Erasure here is for pet owner and farmer accounts.');
    // archive first (one place pauses the person's farm and clinic seats and ends sign-in), then replace what identifies them
    if (u.account_status !== 'archived') await AccountStatusService.archive(u.id, `Erasure request ${ref}`, adminId);
    const mail = MAIL[u.language as string] || MAIL.en;
    const oldEmail = u.email;
    await database.transaction(async (c: any) => {
      const lock = (await c.query(`SELECT status FROM erasure_requests WHERE id = $1 FOR UPDATE`, [e.id])).rows[0];
      if (!lock || lock.status !== 'waiting') throw new CodedError(404, 'AU_ERASE_NONE', 'This erasure request is not waiting any more. Reload the list.');
      const neutral = `erased-${crypto.randomBytes(6).toString('hex')}@erased.invalid`;
      await c.query(
        `UPDATE users SET first_name = 'Erased', last_name = 'person', email = $2, phone = NULL, phone_e164 = NULL, phone_verified_at = NULL, avatar_url = NULL,
                village = NULL, whatsapp_reminders = false, whatsapp_consent_at = NULL, email_notifications = false,
                password_hash = $3, is_active = false, sessions_revoked_at = NOW(), erased_at = NOW(), updated_at = NOW()
          WHERE id = $1`, [u.id, neutral, `erased:${crypto.randomBytes(24).toString('hex')}`]);
      await c.query(`DELETE FROM refresh_tokens WHERE user_id = $1`, [u.id]);
      await c.query(`DELETE FROM sessions WHERE user_id = $1`, [u.id]);
      await c.query(`UPDATE patient_data_consent SET is_active = false, revoked_at = NOW(), revoked_reason = 'owner erased' WHERE owner_id = $1 AND is_active = true`, [u.id]);
      await c.query(`UPDATE group_share_codes SET cancelled_at = NOW() WHERE created_by = $1 AND cancelled_at IS NULL AND redeemed_at IS NULL`, [u.id]);
      await c.query(`UPDATE batch_shares s SET stopped_at = NOW(), stopped_by = $2 FROM enterprises e WHERE e.id = s.enterprise_id AND e.owner_id = $1 AND s.stopped_at IS NULL`, [u.id, adminId]);
      await c.query(`UPDATE marketplace_listings SET status = 'expired', contact_phone = NULL, updated_at = NOW() WHERE seller_id = $1 AND status IN ('active', 'reserved', 'pending_closure')`, [u.id]);
      await c.query(`UPDATE enterprises SET phone = NULL, email = NULL, address = NULL, gps_latitude = NULL, gps_longitude = NULL, updated_at = NOW() WHERE owner_id = $1`, [u.id]);
      await c.query(`UPDATE ai_chat_messages SET content = '' WHERE session_id IN (SELECT id FROM ai_chat_sessions WHERE user_id = $1)`, [u.id]);
      await c.query(`UPDATE ai_chat_sessions SET title = NULL WHERE user_id = $1`, [u.id]);
      await c.query(`UPDATE notifications SET title = 'Erased', message = '' WHERE user_id = $1`, [u.id]);
      await c.query(
        `UPDATE erasure_requests SET status = 'erased', checked_by_name = $2, check_reference = $3, decided_by = $4, decided_at = NOW(), decided_note = $5 WHERE id = $1`,
        [e.id, by.slice(0, 150), ref.slice(0, 200), adminId, String(note ?? '').trim().slice(0, 1000) || null]);
      await c.query(`INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, 'account_erased', 'users', 'user', $2, $3)`,
        [adminId, u.id, JSON.stringify({ request: e.id, checkedBy: by, reference: ref })]);
    });
    await AccountStatusService.log(u.id, 'archived', 'archived', `Erased (request ${e.id}, check ${ref})`, adminId);
    try {
      await EmailService.send({ to: oldEmail, subject: mail.subject, html: `<div style="font-family:system-ui,sans-serif;max-width:560px;margin:0 auto;padding:2rem;"><p>${mail.body}</p></div>` });
    } catch (err: any) { logger.warn('Erasure email could not be sent', { request: e.id, error: err?.message }); }
    logger.info('Account erased', { request: e.id, adminId });
    return { erased: true };
  }

  private async refuseIfOpen(userId: string) {
    const blockers = await AccountClosureService.blockers(userId);
    if (blockers.length) throw new CodedError(409, 'AU_ERASE_BLOCKED', 'Something involving another person or money is still open. Close it first (the list above shows each one and where to clear it); nothing was changed.');
  }

  private audit(actor: string, action: string, userId: string, details: Record<string, unknown>) {
    return database.query(`INSERT INTO audit_logs (user_id, action, resource, entity_type, entity_id, details) VALUES ($1, $2, 'users', 'user', $3, $4)`,
      [actor, action, userId, JSON.stringify(details)]).catch((err: any) => logger.warn('Erasure audit line failed', { action, error: err?.message }));
  }

  private async tell(userId: string, what: 'REQUESTED' | 'REFUSED', params: Record<string, string>) {
    const words = {
      REQUESTED: ['Your erasure request is recorded', `Your personal details will be erased on or after ${params.date || ''}. Until then you can sign in, download your data and withdraw the request from Settings, Close my account.`],
      REFUSED: ['Your erasure request was not carried out', `The platform team did not erase your details: ${params.reason || ''} Your account is unchanged. Write to support if you have questions.`],
    }[what];
    const codes = { REQUESTED: ['NOTIF_ERASURE_REQUESTED_TITLE', 'NOTIF_ERASURE_REQUESTED_BODY'], REFUSED: ['NOTIF_ERASURE_REFUSED_TITLE', 'NOTIF_ERASURE_REFUSED_BODY'] }[what];
    await NotificationService.createNotification(userId, 'system', words[0], words[1], 'in_app', {
      type: 'erasure', email: true, i18n: { title: { code: codes[0], params }, body: { code: codes[1], params } },
    }).catch((err: any) => logger.warn('Erasure notice failed', { what, error: err?.message }));
  }
}

export default new ErasureService();
