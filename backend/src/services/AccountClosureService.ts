import database from '../utils/database';
import logger from '../utils/logger';
import PasswordChangeService from './auth/PasswordChangeService';
import { ConflictError, ForbiddenError, ValidationError } from '../utils/errors';
import AccountStatusService from './AccountStatusService';
import EmailService from './EmailService';

/**
 * "Close my account" (VPR-221, EN-16). The person closes their own account from Settings. Closing only ARCHIVES it (see
 * AccountStatusService): nothing is deleted. It is refused, in words, while something involving another person or money is still open;
 * `blockers()` lists each open thing with the screen that clears it, so the person always knows what to do next.
 */
export interface ClosureBlocker { kind: string; count: number; link: string }

const OPEN_GROOMING = `('pending_provider_acceptance','confirmed','provider_assigned','checked_in','en_route','intake_done','in_progress','awaiting_approval','quality_check','ready_for_pickup','returning','disputed','payment_pending')`;

const MAIL: Record<string, { subject: string; body: string }> = {
  en: { subject: 'Your account is closed', body: 'Your account is closed. Your animals, health records, payments and invoices are kept safely and nothing was deleted. To open it again, contact support and say which email you used.' },
  hi: { subject: 'आपका खाता बंद हो गया है', body: 'आपका खाता बंद कर दिया गया है। आपके पशु, स्वास्थ्य रिकॉर्ड, भुगतान और चालान सुरक्षित रखे गए हैं और कुछ भी हटाया नहीं गया। इसे फिर खोलने के लिए सहायता से संपर्क करें और बताएं कि आपने कौन सा ईमेल इस्तेमाल किया था।' },
  kn: { subject: 'ನಿಮ್ಮ ಖಾತೆ ಮುಚ್ಚಲಾಗಿದೆ', body: 'ನಿಮ್ಮ ಖಾತೆಯನ್ನು ಮುಚ್ಚಲಾಗಿದೆ. ನಿಮ್ಮ ಪ್ರಾಣಿಗಳು, ಆರೋಗ್ಯ ದಾಖಲೆಗಳು, ಪಾವತಿಗಳು ಮತ್ತು ಇನ್‌ವಾಯ್ಸ್‌ಗಳು ಸುರಕ್ಷಿತವಾಗಿವೆ, ಏನನ್ನೂ ಅಳಿಸಲಾಗಿಲ್ಲ. ಮತ್ತೆ ತೆರೆಯಲು ಬೆಂಬಲವನ್ನು ಸಂಪರ್ಕಿಸಿ ಮತ್ತು ನೀವು ಬಳಸಿದ ಇಮೇಲ್ ಹೇಳಿ.' },
  ml: { subject: 'നിങ്ങളുടെ അക്കൗണ്ട് അടച്ചു', body: 'നിങ്ങളുടെ അക്കൗണ്ട് അടച്ചിരിക്കുന്നു. നിങ്ങളുടെ മൃഗങ്ങൾ, ആരോഗ്യ രേഖകൾ, പേയ്മെന്റുകൾ, ഇൻവോയ്സുകൾ എന്നിവ സുരക്ഷിതമായി സൂക്ഷിച്ചിട്ടുണ്ട്, ഒന്നും ഇല്ലാതാക്കിയിട്ടില്ല. വീണ്ടും തുറക്കാൻ പിന്തുണയെ ബന്ധപ്പെട്ട് നിങ്ങൾ ഉപയോഗിച്ച ഇമെയിൽ പറയുക.' },
  ta: { subject: 'உங்கள் கணக்கு மூடப்பட்டது', body: 'உங்கள் கணக்கு மூடப்பட்டுள்ளது. உங்கள் விலங்குகள், சுகாதாரப் பதிவுகள், கட்டணங்கள், விலைப்பட்டியல்கள் பாதுகாப்பாக உள்ளன, எதுவும் நீக்கப்படவில்லை. மீண்டும் திறக்க ஆதரவைத் தொடர்பு கொண்டு நீங்கள் பயன்படுத்திய மின்னஞ்சலைச் சொல்லுங்கள்.' },
  te: { subject: 'మీ ఖాతా మూసివేయబడింది', body: 'మీ ఖాతా మూసివేయబడింది. మీ జంతువులు, ఆరోగ్య రికార్డులు, చెల్లింపులు, ఇన్వాయిస్‌లు భద్రంగా ఉన్నాయి, ఏదీ తొలగించబడలేదు. మళ్లీ తెరవడానికి మద్దతును సంప్రదించి మీరు ఉపయోగించిన ఇమెయిల్ చెప్పండి.' },
};

class AccountClosureService {
  /** Everything still open that stops a person closing their own account. Empty list = free to close. */
  async blockers(userId: string): Promise<ClosureBlocker[]> {
    const q = async (sql: string): Promise<number> => Number((await database.query(sql, [userId])).rows[0]?.n || 0);
    const out: ClosureBlocker[] = [];
    const add = (kind: string, count: number, link: string) => { if (count > 0) out.push({ kind, count, link }); };

    add('clinic_team', await q(`SELECT COUNT(*) AS n FROM vet_hospitals h JOIN staff_positions sp ON sp.hospital_id = h.id AND sp.is_active = true AND sp.user_id <> h.owner_id
                                 WHERE h.owner_id = $1 AND h.is_active = true`), '/vet-hospitals/manage');
    add('clinic_doctors', await q(`SELECT COUNT(*) AS n FROM vet_hospitals h JOIN hospital_doctors d ON d.hospital_id = h.id AND d.is_active = true AND d.doctor_id <> h.owner_id
                                    WHERE h.owner_id = $1 AND h.is_active = true`), '/vet-hospitals/manage');
    add('farm_team', await q(`SELECT COUNT(*) AS n FROM enterprises e JOIN enterprise_members m ON m.enterprise_id = e.id AND m.is_active = true AND m.user_id <> e.owner_id
                               WHERE e.owner_id = $1 AND e.is_active = true`), '/enterprises');
    add('bookings_upcoming', await q(`SELECT COUNT(*) AS n FROM bookings WHERE (pet_owner_id = $1 OR veterinarian_id = $1) AND status IN ('pending','confirmed','rescheduled')
                                       AND scheduled_date >= app_today()`), '/my-bookings'); // any upcoming one: a vet is waiting for it, however far ahead
    add('payout_pending', await q(`SELECT (SELECT COUNT(*) FROM withdrawal_requests WHERE doctor_id = $1 AND status IN ('requested','approved'))
                                        + (SELECT COUNT(*) FROM wallet_withdrawal_requests WHERE user_id = $1 AND status IN ('requested','approved')) AS n`), '/wallet');
    add('wallet_balance', await q(`SELECT COUNT(*) AS n FROM wallets WHERE user_id = $1 AND balance > 0`), '/wallet');
    add('earnings_unsettled', await q(`SELECT COUNT(*) AS n FROM doctor_earnings WHERE doctor_id = $1 AND status IN ('clearing','available','locked')`), '/wallet');
    add('payments_open', await q(`SELECT COUNT(*) AS n FROM payments WHERE (user_id = $1 OR payer_id = $1 OR payee_id = $1) AND status = 'processing'`), '/payments');
    add('marketplace_orders', await q(`SELECT COUNT(*) AS n FROM marketplace_orders WHERE (buyer_id = $1 OR seller_id = $1) AND status IN ('pending','reserved')`), '/marketplace');
    add('marketplace_bids', await q(`SELECT COUNT(*) AS n FROM marketplace_bids WHERE bidder_id = $1 AND status = 'active'`), '/marketplace');
    add('grooming_orders', await q(`SELECT COUNT(*) AS n FROM grooming_orders WHERE pet_owner_id = $1 AND status IN ${OPEN_GROOMING}`), '/grooming/my-orders');
    return out;
  }

  async closeOwn(userId: string, password: string, reason?: string): Promise<void> {
    const r = await database.query(`SELECT role, email, first_name, language, password_hash FROM users WHERE id = $1`, [userId]);
    const u = r.rows[0];
    if (!u) throw new ForbiddenError('Your account was not found.', 'FORBIDDEN');
    if (u.role === 'admin') throw new ForbiddenError('An administrator account cannot be closed from Settings.', 'AU_CLOSE_ADMIN');
    if (!password) throw new ValidationError('Type your password to close the account.', undefined, 'AU_CLOSE_WRONG_PASSWORD');
    // the one password check with the one lockout (CPW-029)
    await PasswordChangeService.checkOwnPassword(userId, String(password), 'close_account',
      { message: 'That password is not right. Nothing was changed.', code: 'AU_CLOSE_WRONG_PASSWORD' });
    const blockers = await this.blockers(userId);
    if (blockers.length > 0) {
      throw new ConflictError('Your account could not be closed yet because something is still open. Nothing was changed.', { blockers }, 'AU_CLOSE_BLOCKED');
    }
    const why = String(reason || '').trim().slice(0, 500) || 'Closed by the account holder';
    await AccountStatusService.archive(userId, why, null);
    const mail = MAIL[u.language as string] || MAIL.en;
    try {
      await EmailService.send({ to: u.email, subject: mail.subject, html: `<div style="font-family:system-ui,sans-serif;max-width:560px;margin:0 auto;padding:2rem;"><p>${mail.body}</p></div>` });
    } catch (err: any) {
      logger.warn('Account closed email could not be sent', { userId, error: err?.message });
    }
  }

  /**
   * "Download my data": the person's own records, one section at a time, so the route can stream the file and never
   * holds the whole of a big account in memory (design 4: streamed, never stored). Never the password hash, tokens or
   * other people's messages.
   */
  async *exportSections(userId: string): AsyncGenerator<[string, unknown]> {
    const one = async (sql: string, params: unknown[] = [userId]) => (await database.query(sql, params)).rows;
    yield ['exportedAt', new Date().toISOString()];
    yield ['profile', (await one(`SELECT id, email, first_name, last_name, phone, role, village, language, created_at FROM users WHERE id = $1`))[0]];
    const animals = await one(`SELECT * FROM animals WHERE owner_id = $1`);
    const ids = animals.map((a: any) => a.id);
    yield ['animals', animals];
    const byAnimal = async (table: string) => (ids.length ? one(`SELECT * FROM ${table} WHERE animal_id = ANY($1::uuid[])`, [ids]) : []);
    yield ['medicalRecords', await byAnimal('medical_records')];
    yield ['vaccinations', await byAnimal('vaccination_records')];
    yield ['prescriptions', await one(`SELECT * FROM prescriptions WHERE pet_owner_id = $1`)];
    yield ['bookings', await one(`SELECT * FROM bookings WHERE pet_owner_id = $1`)];
    yield ['consultations', await one(`SELECT * FROM consultations WHERE user_id = $1`)];
    yield ['payments', await one(`SELECT * FROM payments WHERE user_id = $1 OR payer_id = $1 OR payee_id = $1`)];
    yield ['notifications', await one(`SELECT title, message, created_at FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1000`)];
  }

  /** The same export gathered into one object (tests and small callers). */
  async exportOwn(userId: string): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    for await (const [k, v] of this.exportSections(userId)) out[k] = v;
    return out;
  }
}

export default new AccountClosureService();
