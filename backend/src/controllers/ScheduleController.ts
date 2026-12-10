import { Request, Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import ScheduleService from '../services/ScheduleService';
import { ForbiddenError, ValidationError } from '../utils/errors';

class ScheduleController {
  async createSchedule(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    if (authReq.userRole !== 'veterinarian' && authReq.userRole !== 'admin') {
      throw new ForbiddenError('Only veterinarians can manage schedules', 'SCHEDULE_VET_ONLY');
    }

    const vetId = req.body.veterinarianId || authReq.userId!;
    const schedule = await ScheduleService.createSchedule(vetId, req.body);
    res.status(201).json({ success: true, data: schedule });
  }

  async getSchedules(req: Request, res: Response) {
    const vetId = req.params.vetId || (req as AuthRequest).userId!;
    const schedules = await ScheduleService.getSchedules(vetId);
    res.json({ success: true, data: schedules });
  }

  async updateSchedule(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    if (authReq.userRole !== 'veterinarian' && authReq.userRole !== 'admin') {
      throw new ForbiddenError('Only veterinarians can manage schedules', 'SCHEDULE_VET_ONLY');
    }

    const schedule = await ScheduleService.updateSchedule(req.params.id, authReq.userId!, req.body);
    res.json({ success: true, data: schedule });
  }

  async deleteSchedule(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    if (authReq.userRole !== 'veterinarian' && authReq.userRole !== 'admin') {
      throw new ForbiddenError('Only veterinarians can manage schedules', 'SCHEDULE_VET_ONLY');
    }

    await ScheduleService.deleteSchedule(req.params.id, authReq.userId!);
    res.json({ success: true, message: 'Schedule deleted' });
  }

  async getAvailability(req: Request, res: Response) {
    const { vetId, date } = req.params;
    if (!date) throw new ValidationError('Date parameter is required (YYYY-MM-DD)', undefined, 'GEN_MISSING');
    
    const availability = await ScheduleService.getAvailability(vetId, date);
    res.json({ success: true, data: availability });
  }

  async searchByAvailability(req: Request, res: Response) {
    const { date, timeFrom, timeTo, specialization, language, acceptsEmergency,
            minRating, maxFee, search, limit, offset } = req.query as Record<string, string>;

    if (!date) throw new ValidationError('date parameter is required (YYYY-MM-DD)', undefined, 'GEN_MISSING');

    const result = await ScheduleService.searchVetsByAvailability({
      date,
      timeFrom:          timeFrom          || undefined,
      timeTo:            timeTo            || undefined,
      specialization:    specialization    || undefined,
      language:          language          || undefined,
      acceptsEmergency:  acceptsEmergency === 'true' ? true : undefined,
      minRating:         minRating  ? Number(minRating)  : undefined,
      maxFee:            maxFee     ? Number(maxFee)     : undefined,
      search:            search             || undefined,
      limit:             limit      ? Number(limit)      : 20,
      offset:            offset     ? Number(offset)     : 0,
    });

    res.json({ success: true, data: result });
  }

  // ── Date Overrides ────────────────────────────────────────
  async createDateOverride(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    if (authReq.userRole !== 'veterinarian' && authReq.userRole !== 'admin') {
      throw new ForbiddenError('Only veterinarians can manage availability', 'SCHEDULE_VET_ONLY');
    }
    const vetId = req.body.veterinarianId || authReq.userId!;
    const override = await ScheduleService.createDateOverride(vetId, req.body, authReq.userId!);
    res.status(201).json({ success: true, data: override });
  }

  async bulkCreateDateOverrides(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    if (authReq.userRole !== 'veterinarian' && authReq.userRole !== 'admin') {
      throw new ForbiddenError('Only veterinarians can manage availability', 'SCHEDULE_VET_ONLY');
    }
    const vetId = req.body.veterinarianId || authReq.userId!;
    const { dates, overrideType, startTime, endTime, slotDuration, reason } = req.body;
    const overrides = await ScheduleService.bulkCreateDateOverrides(
      vetId, dates, overrideType, { startTime, endTime, slotDuration, reason }, authReq.userId!);
    res.status(201).json({ success: true, data: overrides });
  }

  async listDateOverrides(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    const vetId = req.params.vetId || authReq.userId!;
    const { fromDate, toDate } = req.query as any;
    const overrides = await ScheduleService.listDateOverrides(vetId, fromDate, toDate);
    res.json({ success: true, data: overrides });
  }

  async deleteDateOverride(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    if (authReq.userRole !== 'veterinarian' && authReq.userRole !== 'admin') {
      throw new ForbiddenError('Only veterinarians can manage availability', 'SCHEDULE_VET_ONLY');
    }
    await ScheduleService.deleteDateOverride(req.params.id, authReq.userRole === 'admin' ? null : authReq.userId!);
    res.json({ success: true, message: 'Date override deleted' });
  }

  // ── Blocked Slots ─────────────────────────────────────────
  async createBlockedSlot(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    if (authReq.userRole !== 'veterinarian' && authReq.userRole !== 'admin') {
      throw new ForbiddenError('Only veterinarians can manage time blocks', 'SCHEDULE_VET_ONLY');
    }
    const vetId = req.body.veterinarianId || authReq.userId!;
    const block = await ScheduleService.createBlockedSlot(vetId, req.body);
    res.status(201).json({ success: true, data: block });
  }

  async listBlockedSlots(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    const vetId = req.params.vetId || authReq.userId!;
    const blocks = await ScheduleService.listBlockedSlots(vetId);
    res.json({ success: true, data: blocks });
  }

  async deleteBlockedSlot(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    if (authReq.userRole !== 'veterinarian' && authReq.userRole !== 'admin') {
      throw new ForbiddenError('Only veterinarians can manage time blocks', 'SCHEDULE_VET_ONLY');
    }
    await ScheduleService.deleteBlockedSlot(req.params.id, authReq.userRole === 'admin' ? null : authReq.userId!);
    res.json({ success: true, message: 'Blocked slot deleted' });
  }

  // ── Monthly Calendar Summary ──────────────────────────────
  async getMonthlyAvailability(req: Request, res: Response) {
    // The vet's own schedule screen asks for 'me'. It reached the database as the text "me" and
    // Postgres rejected it as a bad uuid, so a vet's calendar tab answered 500 every time.
    const requested = req.params.vetId;
    const vetId = !requested || requested === 'me' ? (req as AuthRequest).userId! : requested;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(vetId)) {
      throw new ValidationError('That veterinarian could not be found. Go back and pick the veterinarian again.', undefined, 'MD_VET_NOT_FOUND');
    }
    const year = Number(req.query.year);
    const month = Number(req.query.month);
    if (!year || !month) throw new ValidationError('year and month query params are required', undefined, 'GEN_MISSING');
    const summary = await ScheduleService.getMonthlyAvailabilitySummary(vetId, year, month);
    const me = req as AuthRequest;
    const mayReadReasons = vetId === me.userId || me.userRole === 'admin';
    res.json({ success: true, data: mayReadReasons ? summary : summary.map(({ reason: _private, ...day }) => day) });
  }
}

export default new ScheduleController();
