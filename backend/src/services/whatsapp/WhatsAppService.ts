import database from '../../utils/database';
import logger from '../../utils/logger';
import { maskPhone, normalizePhone } from '../sms/phone';
import { getWhatsAppSettings } from './WhatsAppConfig';
import { WA_ADAPTERS } from './providers';
import { WA_TEMPLATES, blanks, templateFor } from './templates';

export interface WhatsAppOutcome { status: 'sent' | 'logged' | 'skipped' | 'failed'; reason?: string }

/**
 * WhatsApp reminders (VPR-098). The in-app note and the email always go; WhatsApp is on top, only to a person who said yes to it themselves,
 * only for the reminders in templates.ts, and only within the clinic's monthly allowance (the platform pays per message). Never throws.
 */
class WhatsAppService {
  private async record(to: string, template: string, provider: string, status: WhatsAppOutcome['status'], hospitalId?: string | null, messageId?: string, error?: string) {
    try {
      await database.query(
        `INSERT INTO whatsapp_log (to_masked, template, provider, status, provider_message_id, error, hospital_id) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [maskPhone(to), template, provider, status, messageId || null, error || null, hospitalId || null]);
    } catch (err: any) { logger.warn('Could not write whatsapp_log', { error: err.message }); }
  }

  async send(rawTo: string, template: string, values: Record<string, unknown>, language: string | null | undefined, hospitalId?: string | null): Promise<WhatsAppOutcome> {
    const s = await getWhatsAppSettings();
    const to = normalizePhone(rawTo);
    const skip = async (reason: string): Promise<WhatsAppOutcome> => { await this.record(to || rawTo, template, s.provider, 'skipped', hospitalId, undefined, reason); return { status: 'skipped', reason }; };
    if (!to) return skip('That is not a valid mobile number.');
    if (!s.enabled) return skip('WhatsApp is switched off.');
    const templateName = s.get(`whatsapp.template.${template}`) || (s.provider === 'log' ? template : '');
    if (!templateName) return skip(`The approved template for "${WA_TEMPLATES[template].about}" is not entered.`);
    const result = await WA_ADAPTERS[s.provider]({ to, templateName, language: language && s.languages.includes(language) ? language : 'en', blanks: blanks(template, values) }, s);
    if (!result.ok && result.notSetUp) return skip(result.error || 'WhatsApp is not set up.');
    if (!result.ok) {
      logger.warn('WhatsApp send failed', { provider: s.provider, template, to: maskPhone(to), error: result.error });
      await this.record(to, template, s.provider, 'failed', hospitalId, undefined, result.error);
      return { status: 'failed', reason: result.error };
    }
    const status = s.provider === 'log' ? 'logged' : 'sent';
    await this.record(to, template, s.provider, status, hospitalId, result.messageId);
    return { status };
  }

  /** Called for every notification; does something only when it is one of the WhatsApp reminders and the person agreed. */
  async forNotification(userId: string, metadata: any): Promise<void> {
    const body = metadata?.i18n?.body;
    const template = templateFor(body?.code);
    if (!template || metadata?.email === false) return;
    if (!(await getWhatsAppSettings()).enabled) return;
    const who = (await database.query(
      `SELECT phone_e164 AS phone, language FROM users
        WHERE id = $1 AND is_active = true AND whatsapp_reminders = true AND desk_unclaimed IS NOT TRUE AND phone_e164 IS NOT NULL`, [userId])).rows[0];
    if (!who) return;
    const hospitalId = metadata?.hospitalId || null;
    if (hospitalId) {
      const { default: ClinicPlanService } = await import('../ClinicPlanService');
      if (!(await ClinicPlanService.whatsAppRoom(hospitalId))) {
        await this.record(who.phone, template, (await getWhatsAppSettings()).provider, 'skipped', hospitalId, undefined, 'The monthly WhatsApp allowance of the clinic is used up.');
        return;
      }
    }
    await this.send(who.phone, template, body.params || {}, who.language, hospitalId);
  }
}

export default new WhatsAppService();
