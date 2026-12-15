import { Request, Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import VideoSessionService from '../services/VideoSessionService';
import { ForbiddenError, ValidationError } from '../utils/errors';
import database from '../utils/database';
import logger from '../utils/logger';

class VideoSessionController {
  // Helper: check if a user is authorized for a session (host, participant, or part of the linked consultation)
  private async isAuthorized(userId: string, userRole: string, session: any): Promise<boolean> {
    if (userRole === 'admin') return true;
    if (session.hostUserId === userId || session.participantUserId === userId) return true;
    // Also check if user is part of the linked consultation
    if (session.consultationId) {
      try {
        const cResult = await database.query(
          'SELECT user_id, veterinarian_id FROM consultations WHERE id = $1',
          [session.consultationId]
        );
        if (cResult.rows.length > 0) {
          const c = cResult.rows[0];
          if (c.user_id === userId || c.veterinarian_id === userId) return true;
        }
      } catch { /* ignore */ }
    }
    return false;
  }

  async createSession(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    const { consultationId, participantUserId } = req.body;

    if (!consultationId || !participantUserId) {
      throw new ValidationError('consultationId and participantUserId are required', undefined, 'GEN_MISSING');
    }

    // Prevent duplicate sessions: return existing active/waiting session
    const existing = await VideoSessionService.getSessionByConsultation(consultationId);
    if (existing && (existing.status === 'active' || existing.status === 'waiting')) {
      return res.status(200).json({ success: true, data: existing });
    }

    const c = (await database.query('SELECT user_id, veterinarian_id FROM consultations WHERE id = $1', [consultationId])).rows[0];
    const other: string = !c ? participantUserId : c.user_id === authReq.userId ? c.veterinarian_id : c.user_id;

    const session = await VideoSessionService.createSession(authReq.userId!, {
      consultationId,
      participantUserId: other
    });
    res.status(201).json({ success: true, data: session });
  }

  async getSession(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    const session = await VideoSessionService.getSession(req.params.id);

    const authorized = await this.isAuthorized(authReq.userId!, authReq.userRole!, session);
    if (!authorized) {
      throw new ForbiddenError('Not authorized to view this session', 'VIDEO_NOT_YOURS');
    }

    res.json({ success: true, data: session });
  }

  async getSessionByConsultation(req: Request, res: Response) {
    const session = await VideoSessionService.getSessionByConsultation(req.params.consultationId);
    res.json({ success: true, data: session });
  }

  async startSession(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    const session = await VideoSessionService.getSession(req.params.id);

    const authorized = await this.isAuthorized(authReq.userId!, authReq.userRole!, session);
    if (!authorized) {
      throw new ForbiddenError('Not authorized to start this session', 'VIDEO_NOT_YOURS');
    }

    const started = await VideoSessionService.startSession(req.params.id);
    res.json({ success: true, data: started });
  }

  async endSession(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    const session = await VideoSessionService.getSession(req.params.id);

    const authorized = await this.isAuthorized(authReq.userId!, authReq.userRole!, session);
    if (!authorized) {
      throw new ForbiddenError('Not authorized to end this session', 'VIDEO_NOT_YOURS');
    }

    const ended = await VideoSessionService.endSession(req.params.id, req.body?.recordingUrl);
    res.json({ success: true, data: ended });
  }

  async sendMessage(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    const { message, messageType } = req.body;

    if (!message) throw new ValidationError('Message is required', undefined, 'GEN_MISSING');

    // Look up actual user name from DB
    let senderName = 'User';
    try {
      const userResult = await database.query(
        'SELECT first_name, last_name, role FROM users WHERE id = $1',
        [authReq.userId]
      );
      if (userResult.rows.length > 0) {
        const u = userResult.rows[0];
        const prefix = u.role === 'veterinarian' ? 'Dr. ' : '';
        senderName = `${prefix}${u.first_name} ${u.last_name}`.trim();
      }
    } catch { /* fallback to 'User' */ }

    const chatMessage = await VideoSessionService.addChatMessage(
      req.params.id, authReq.userId!, senderName, message, messageType || 'text'
    );
    res.status(201).json({ success: true, data: chatMessage });
  }

  async getMessages(req: Request, res: Response) {
    // The route names requireSessionParty: only the consultation's two people reach a session.
    const messages = await VideoSessionService.getChatMessages(req.params.id);
    res.json({ success: true, data: messages });
  }

  // ─── WebRTC Signaling ──────────────────────────────────────
  async sendSignal(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    const { type, data } = req.body;
    if (!type || !data) {
      throw new ValidationError('type and data are required', undefined, 'GEN_MISSING');
    }
    VideoSessionService.sendSignal(req.params.id, authReq.userId!, type, data);
    res.json({ success: true });
  }

  async getSignals(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    const signals = VideoSessionService.getSignals(req.params.id, authReq.userId!);
    res.json({ success: true, data: signals });
  }
}

export default new VideoSessionController();
