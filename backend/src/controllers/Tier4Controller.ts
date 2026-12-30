/**
 * Controller: Next-Generation Innovative Modules
 * AI Vet Copilot, Digital Twin, Marketplace, Sustainability, Wellness, Geospatial
 */
import { WithdrawalConfirmError, CodedError, AppError } from '../utils/errors';
import { Request, Response } from 'express';
import aiCopilotService from '../services/AiCopilotService';
import digitalTwinService from '../services/DigitalTwinService';
import marketplaceService from '../services/MarketplaceService';
import monetizationService from '../services/MarketplaceMonetizationService';
import engagementService from '../services/MarketplaceEngagementService';
import sustainabilityService from '../services/SustainabilityService';
import wellnessService from '../services/WellnessService';
import geospatialService from '../services/GeospatialService';
import enterpriseService from '../services/EnterpriseService';
import FarmAccessService from '../services/FarmAccessService';
import { ForbiddenError } from '../utils/errors';
import logger from '../utils/logger';
import { sendCaughtError } from '../utils/errorHandler';

/**
 * E18: a refusal the service wrote for the person keeps its 4xx; a fault (database, programming error) is a 500 and never
 * "check what you entered". Postgres errors carry a SQLSTATE code / severity; JS faults are TypeError and friends.
 */
export function isServerFault(err: any): boolean {
  if (!err || err instanceof AppError) return false;
  if (typeof err.severity === 'string' || (typeof err.code === 'string' && /^[0-9A-Z]{5}$/.test(err.code))) return true;
  return err instanceof TypeError || err instanceof ReferenceError || err instanceof RangeError || err instanceof SyntaxError;
}

function refuse(res: Response, err: any, status: number): void {
  if (err instanceof AppError || isServerFault(err)) { sendCaughtError(res, err); return; }
  res.status(status).json({ error: { message: err?.message } });
}

async function ensureAccess(req: Request, res: Response, enterpriseId: string): Promise<boolean> {
  // One rule for every farm screen (services/FarmAccessService.ts): a viewer only looks.
  try {
    await FarmAccessService.assert(enterpriseId, { userId: (req as any).userId, role: (req as any).userRole }, FarmAccessService.actionForMethod(req.method));
    return true;
  } catch (err: any) {
    if (err instanceof ForbiddenError) {
      res.status(403).json({ success: false, message: err.message, error: { message: err.message, code: err.errorCode, ...(err.params && { params: err.params }) } });
      return false;
    }
    throw err;
  }
}

class Tier4Controller {

  // ═══════════════════ AI Veterinary Copilot ═══════════════════

  async listChatSessions(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const data = await aiCopilotService.listSessions(userId, req.query);
      res.json({ data });
    } catch (err: any) { logger.error('listChatSessions failed', { error: err.message, userId: (req as any).userId }); sendCaughtError(res, err); }
  }

  async createChatSession(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const data = await aiCopilotService.createSession({ ...req.body, userId });
      res.status(201).json({ data });
    } catch (err: any) { logger.error('createChatSession failed', { error: err.message, userId: (req as any).userId, body: req.body }); sendCaughtError(res, err); }
  }

  async getChatSession(req: Request, res: Response) {
    try {
      const data = await aiCopilotService.getSession(req.params.id);
      if (!data) return res.status(404).json({ error: { message: 'Session not found' } });
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async deleteChatSession(req: Request, res: Response) {
    try {
      await aiCopilotService.deleteSession(req.params.id);
      res.json({ data: { success: true } });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async listChatMessages(req: Request, res: Response) {
    try {
      const data = await aiCopilotService.listMessages(req.params.sessionId);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async sendChatMessage(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const data = await aiCopilotService.sendMessage(req.params.sessionId, userId, req.body.content);
      res.status(201).json({ data });
    } catch (err: any) { logger.error('sendChatMessage failed', { error: err.message, sessionId: req.params.sessionId }); sendCaughtError(res, err); }
  }

  async checkDrugInteractions(req: Request, res: Response) {
    try {
      const data = await aiCopilotService.checkDrugInteractions(req.body.drugs || []);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async analyzeSymptoms(req: Request, res: Response) {
    try {
      const data = await aiCopilotService.analyzeSymptoms(req.body.symptoms || [], req.body.species);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async analyzeScan(req: Request, res: Response) {
    try {
      const file = req.file;
      if (!file) {
        return res.status(400).json({ error: { message: 'No image file uploaded. Please attach a scan/X-ray/MRI image.' } });
      }
      const imageBase64 = file.buffer.toString('base64');
      const mimeType = file.mimetype;
      const context = {
        species: req.body.species,
        scanType: req.body.scanType,
        bodyPart: req.body.bodyPart,
        notes: req.body.notes,
      };
      const data = await aiCopilotService.analyzeScan(imageBase64, mimeType, context);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  // ═══════════════════ Digital Twin & Simulator ═══════════════════

  async listDigitalTwins(req: Request, res: Response) {
    try {
      const { enterpriseId } = req.params;
      if (!await ensureAccess(req, res, enterpriseId)) return;
      const data = await digitalTwinService.listTwins(enterpriseId, req.query);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async createDigitalTwin(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const data = await digitalTwinService.createTwin({ ...req.body, enterpriseId: req.params.enterpriseId, createdBy: userId });
      res.status(201).json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async updateDigitalTwin(req: Request, res: Response) {
    try {
      const data = await digitalTwinService.updateTwin(req.params.id, req.body);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async deleteDigitalTwin(req: Request, res: Response) {
    try {
      await digitalTwinService.deleteTwin(req.params.id);
      res.json({ data: { success: true } });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async listSimulations(req: Request, res: Response) {
    try {
      const { enterpriseId } = req.params;
      if (!await ensureAccess(req, res, enterpriseId)) return;
      const data = await digitalTwinService.listSimulations(enterpriseId, req.query);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async runSimulation(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const data = await digitalTwinService.runSimulation({ ...req.body, enterpriseId: req.params.enterpriseId, createdBy: userId });
      res.status(201).json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async getSimulation(req: Request, res: Response) {
    try {
      const data = await digitalTwinService.getSimulation(req.params.id);
      if (!data) return res.status(404).json({ success: false, message: 'That plan is no longer on this farm. Reload the page to see the current list.', error: { message: 'That plan is no longer on this farm. Reload the page to see the current list.', code: 'DT_PLAN_NOT_FOUND' } });
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async deleteSimulation(req: Request, res: Response) {
    try {
      await digitalTwinService.deleteSimulation(req.params.id);
      res.json({ data: { success: true } });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async getDigitalTwinDashboard(req: Request, res: Response) {
    try {
      const { enterpriseId } = req.params;
      if (!await ensureAccess(req, res, enterpriseId)) return;
      const data = await digitalTwinService.getDashboard(enterpriseId);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  // ═══════════════════ Public Marketplace (no auth) ═══════════════════

  async publicListMarketplaceListings(req: Request, res: Response) {
    try {
      const data = await marketplaceService.listPublicListings(req.query);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async publicGetMarketplaceListing(req: Request, res: Response) {
    try {
      const data = await marketplaceService.getPublicListing(req.params.id);
      if (!data) return res.status(404).json({ error: { message: 'Listing not found' } });
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async publicGetMarketplaceStats(req: Request, res: Response) {
    try {
      const data = await marketplaceService.getPublicStats();
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  // ═══════════════════ Marketplace & Auctions ═══════════════════

  async listMarketplaceListings(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const isAdmin = (req as any).userRole === 'admin';
      // Approval visibility is derived from the caller's identity, never from query params
      const { includeUnapproved: _ignored, ...filters } = req.query as any;
      const data = await marketplaceService.listListings(filters, userId, isAdmin);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async getMarketplaceListing(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const isAdmin = (req as any).userRole === 'admin';
      const data = await marketplaceService.getListing(req.params.id, userId, isAdmin);
      if (!data) return res.status(404).json({ error: { message: 'Listing not found' } });
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async createMarketplaceListing(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const data = await marketplaceService.createListing({ ...req.body, sellerId: userId });
      res.status(201).json({ data });
    } catch (err: any) {
      // A withdrawal warning is answered in words (the screen asks the seller to confirm), not as a server error.
      if (err instanceof WithdrawalConfirmError) { res.status(409).json({ success: false, message: err.message, error: { message: err.message, code: err.errorCode, params: err.params } }); return; }
      sendCaughtError(res, err);
    }
  }

  async updateMarketplaceListing(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const isAdmin = (req as any).userRole === 'admin';
      const data = await marketplaceService.updateListing(req.params.id, req.body, userId, isAdmin);
      res.json({ data });
    } catch (err: any) {
      refuse(res, err, /only edit your own|not found/i.test(err.message) ? (err.message.includes('not found') ? 404 : 403) : 400);
    }
  }

  async deleteMarketplaceListing(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const isAdmin = (req as any).userRole === 'admin';
      await marketplaceService.deleteListing(req.params.id, userId, isAdmin);
      res.json({ data: { success: true } });
    } catch (err: any) {
      refuse(res, err, /only delete your own/i.test(err.message) ? 403 : err.message.includes('not found') ? 404 : 400);
    }
  }

  async listMarketplaceBids(req: Request, res: Response) {
    try {
      const data = await marketplaceService.listBids(req.params.listingId);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async placeMarketplaceBid(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const data = await marketplaceService.placeBid({ ...req.body, listingId: req.params.listingId, bidderId: userId });
      res.status(201).json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async listMarketplaceOrders(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const role = (req.query.role as string) || 'buyer';
      const data = await marketplaceService.listOrders(userId, role as any);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async createMarketplaceOrder(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const data = await marketplaceService.createOrder({ ...req.body, buyerId: userId });
      res.status(201).json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  // ── Deal handshake (free classifieds - settlement happens off-platform) ──

  async confirmMarketplaceDeal(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const data = await marketplaceService.confirmDeal(req.params.id, userId, req.body.paymentMethod);
      res.json({ data });
    } catch (err: any) {
      // A coded refusal (the animal cannot change owner yet) keeps its own status and code, so the screen says why in the person's language.
      if (err instanceof AppError) return res.status(err.statusCode).json({ success: false, code: err.errorCode, message: err.message, error: { code: err.errorCode, message: err.message } });
      refuse(res, err, /not part of this deal/i.test(err.message) ? 403 : err.message.includes('not found') ? 404 : 400);
    }
  }

  async cancelMarketplaceDeal(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const data = await marketplaceService.cancelDeal(req.params.id, userId, req.body.reason);
      res.json({ data });
    } catch (err: any) {
      refuse(res, err, /not part of this deal/i.test(err.message) ? 403 : err.message.includes('not found') ? 404 : 400);
    }
  }

  async getMarketplaceDashboard(req: Request, res: Response) {
    try {
      const data = await marketplaceService.getDashboard(req.query);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  // ── Admin Marketplace Controls ──

  async adminListMarketplaceListings(req: Request, res: Response) {
    try {
      const data = await marketplaceService.adminListAllListings(req.query);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async adminApproveMarketplaceListing(req: Request, res: Response) {
    try {
      const data = await marketplaceService.adminApproveListing(req.params.id, req.body.notes);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async adminRejectMarketplaceListing(req: Request, res: Response) {
    try {
      const data = await marketplaceService.adminRejectListing(req.params.id, req.body.reason);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async adminToggleHotDeal(req: Request, res: Response) {
    try {
      const data = await marketplaceService.adminToggleHotDeal(req.params.id, req.body.isHotDeal);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async adminToggleFeatured(req: Request, res: Response) {
    try {
      const data = await marketplaceService.adminToggleFeatured(req.params.id, req.body.featured);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async getMarketplaceStats(req: Request, res: Response) {
    try {
      const data = await marketplaceService.getMarketplaceStats();
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async getMarketPrices(req: Request, res: Response) {
    try {
      const data = await marketplaceService.getMarketPrices(req.query);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  // ═══════════════════ Marketplace Engagement (Phase 3) ═══════════════════

  private static engagementErrorCode(msg: string): number {
    if (/not part of this conversation|your own listing/i.test(msg)) return 403;
    if (/not found/i.test(msg)) return 404;
    return 400;
  }

  // ── Messaging ──
  async startMarketplaceThread(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const thread = await engagementService.getOrCreateThread(req.params.listingId, userId);
      // If a first message is supplied, send it in the same call
      if (req.body.message && String(req.body.message).trim()) {
        await engagementService.sendMessage(thread.id, userId, String(req.body.message));
      }
      res.status(201).json({ data: thread });
    } catch (err: any) { refuse(res, err, Tier4Controller.engagementErrorCode(err.message)); }
  }

  async listMarketplaceThreads(req: Request, res: Response) {
    try {
      const data = await engagementService.listThreads((req as any).userId);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async getMarketplaceThreadMessages(req: Request, res: Response) {
    try {
      const data = await engagementService.getMessages(req.params.id, (req as any).userId);
      res.json({ data });
    } catch (err: any) { refuse(res, err, Tier4Controller.engagementErrorCode(err.message)); }
  }

  async sendMarketplaceMessage(req: Request, res: Response) {
    try {
      const data = await engagementService.sendMessage(req.params.id, (req as any).userId, req.body.message);
      res.status(201).json({ data });
    } catch (err: any) { refuse(res, err, Tier4Controller.engagementErrorCode(err.message)); }
  }

  async getMarketplaceUnreadCount(req: Request, res: Response) {
    try {
      const unread = await engagementService.getUnreadCount((req as any).userId);
      res.json({ data: { unread } });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  // ── Favorites ──
  async addMarketplaceFavorite(req: Request, res: Response) {
    try {
      const data = await engagementService.addFavorite((req as any).userId, req.params.listingId);
      res.status(201).json({ data });
    } catch (err: any) { refuse(res, err, err.message.includes('not found') ? 404 : 400); }
  }

  async removeMarketplaceFavorite(req: Request, res: Response) {
    try {
      const data = await engagementService.removeFavorite((req as any).userId, req.params.listingId);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async listMarketplaceFavorites(req: Request, res: Response) {
    try {
      const data = await engagementService.listFavorites((req as any).userId);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async getMarketplaceFavoriteIds(req: Request, res: Response) {
    try {
      const ids = await engagementService.getFavoriteIds((req as any).userId);
      res.json({ data: { ids } });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  // ── Saved searches ──
  async listMarketplaceSavedSearches(req: Request, res: Response) {
    try {
      const data = await engagementService.listSavedSearches((req as any).userId);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async createMarketplaceSavedSearch(req: Request, res: Response) {
    try {
      const { name, filters, alertsEnabled } = req.body;
      const data = await engagementService.createSavedSearch((req as any).userId, name, filters || {}, alertsEnabled ?? true);
      res.status(201).json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async updateMarketplaceSavedSearch(req: Request, res: Response) {
    try {
      const data = await engagementService.updateSavedSearch(req.params.id, (req as any).userId, req.body);
      res.json({ data });
    } catch (err: any) { refuse(res, err, err.message.includes('not found') ? 404 : 400); }
  }

  async deleteMarketplaceSavedSearch(req: Request, res: Response) {
    try {
      const data = await engagementService.deleteSavedSearch(req.params.id, (req as any).userId);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  // ── Reports (trust & safety) ──
  async revealMarketplaceContact(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const data = await marketplaceService.revealContact(req.params.listingId, userId, req.body?.channel === 'whatsapp' ? 'whatsapp' : 'call');
      res.json({ data });
    } catch (err: any) {
      // Only messages written for the user are passed on; anything else (a database error) stays in the log
      if (!err.userFacing) {
        logger.error('revealMarketplaceContact failed', { error: err.message });
        return res.status(500).json({ error: { message: 'We could not show the phone number right now. Please try again in a moment.' } });
      }
      refuse(res, err, /not found/i.test(err.message) ? 404 : /a lot of seller/i.test(err.message) ? 429 : 400);
    }
  }

  async listMarketplaceContactViews(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const isAdmin = (req as any).userRole === 'admin';
      const data = await marketplaceService.listContactViews(req.params.listingId, userId, isAdmin);
      res.json({ data });
    } catch (err: any) {
      if (!err.userFacing) {
        logger.error('listMarketplaceContactViews failed', { error: err.message });
        return res.status(500).json({ error: { message: 'We could not load this list right now. Please try again in a moment.' } });
      }
      refuse(res, err, /not found/i.test(err.message) ? 404 : 403);
    }
  }

  async reportMarketplaceListing(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const data = await engagementService.createReport(userId, req.params.listingId, req.body.reason, req.body.details);
      res.status(201).json({ data });
    } catch (err: any) {
      if (err instanceof CodedError) return sendCaughtError(res, err);
      refuse(res, err, /already reported|your own listing/i.test(err.message) ? 400 : err.message.includes('not found') ? 404 : 400);
    }
  }

  async adminListMarketplaceReports(req: Request, res: Response) {
    try {
      const data = await engagementService.adminListReports(req.query);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async adminResolveMarketplaceReport(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const data = await engagementService.adminResolveReport(req.params.id, userId, req.body.status, req.body.resolution, req.body.videoReason);
      res.json({ data });
    } catch (err: any) { if (err instanceof CodedError) return sendCaughtError(res, err); refuse(res, err, err.message.includes('not found') ? 404 : 400); }
  }

  // ── Interlink / referral config ──
  async getMarketplaceConfig(req: Request, res: Response) {
    try {
      const data = await engagementService.getConfig();
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  // ═══════════════════ Sustainability & Carbon ═══════════════════

  async listSustainabilityMetrics(req: Request, res: Response) {
    try {
      const { enterpriseId } = req.params;
      if (!await ensureAccess(req, res, enterpriseId)) return;
      const data = await sustainabilityService.listMetrics(enterpriseId, req.query);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async createSustainabilityMetric(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const data = await sustainabilityService.createMetric({ ...req.body, enterpriseId: req.params.enterpriseId, recordedBy: userId });
      res.status(201).json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async updateSustainabilityMetric(req: Request, res: Response) {
    try {
      const data = await sustainabilityService.updateMetric(req.params.id, req.body);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async deleteSustainabilityMetric(req: Request, res: Response) {
    try {
      await sustainabilityService.deleteMetric(req.params.id);
      res.json({ data: { success: true } });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async listSustainabilityGoals(req: Request, res: Response) {
    try {
      const { enterpriseId } = req.params;
      if (!await ensureAccess(req, res, enterpriseId)) return;
      const data = await sustainabilityService.listGoals(enterpriseId);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async createSustainabilityGoal(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const data = await sustainabilityService.createGoal({ ...req.body, enterpriseId: req.params.enterpriseId, createdBy: userId });
      res.status(201).json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async updateSustainabilityGoal(req: Request, res: Response) {
    try {
      const data = await sustainabilityService.updateGoal(req.params.id, req.body);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async deleteSustainabilityGoal(req: Request, res: Response) {
    try {
      await sustainabilityService.deleteGoal(req.params.id);
      res.json({ data: { success: true } });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async getCarbonFootprint(req: Request, res: Response) {
    try {
      const { enterpriseId } = req.params;
      if (!await ensureAccess(req, res, enterpriseId)) return;
      const data = await sustainabilityService.estimateCarbonFootprint(enterpriseId);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async getSustainabilityDashboard(req: Request, res: Response) {
    try {
      const { enterpriseId } = req.params;
      if (!await ensureAccess(req, res, enterpriseId)) return;
      const data = await sustainabilityService.getDashboard(enterpriseId);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  // ═══════════════════ Client Portal & Wellness ═══════════════════

  async listWellnessScorecards(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const data = await wellnessService.listScorecards(userId, req.query);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async createWellnessScorecard(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const data = await wellnessService.createScorecard({ ...req.body, ownerId: userId, assessedBy: userId });
      res.status(201).json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async listWellnessReminders(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const data = await wellnessService.listReminders(userId, req.query);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async createWellnessReminder(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const data = await wellnessService.createReminder({ ...req.body, ownerId: userId });
      res.status(201).json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async completeReminder(req: Request, res: Response) {
    try {
      const data = await wellnessService.completeReminder(req.params.id);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async snoozeReminder(req: Request, res: Response) {
    try {
      const data = await wellnessService.snoozeReminder(req.params.id, req.body.until);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async deleteWellnessReminder(req: Request, res: Response) {
    try {
      await wellnessService.deleteReminder(req.params.id);
      res.json({ data: { success: true } });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async getWellnessDashboard(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const data = await wellnessService.getDashboard(userId);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  // ═══════════════════ Geospatial Analytics ═══════════════════

  async listGeofenceZones(req: Request, res: Response) {
    try {
      const { enterpriseId } = req.params;
      if (!await ensureAccess(req, res, enterpriseId)) return;
      const data = await geospatialService.listZones(enterpriseId, req.query);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async createGeofenceZone(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const data = await geospatialService.createZone({ ...req.body, enterpriseId: req.params.enterpriseId, createdBy: userId });
      res.status(201).json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async updateGeofenceZone(req: Request, res: Response) {
    try {
      const data = await geospatialService.updateZone(req.params.id, req.body);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async deleteGeofenceZone(req: Request, res: Response) {
    try {
      await geospatialService.deleteZone(req.params.id);
      res.json({ data: { success: true } });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async listGeospatialEvents(req: Request, res: Response) {
    try {
      const { enterpriseId } = req.params;
      if (!await ensureAccess(req, res, enterpriseId)) return;
      const data = await geospatialService.listEvents(enterpriseId, req.query);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async createGeospatialEvent(req: Request, res: Response) {
    try {
      const data = await geospatialService.createEvent({ ...req.body, enterpriseId: req.params.enterpriseId });
      res.status(201).json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async getHeatmapData(req: Request, res: Response) {
    try {
      const { enterpriseId } = req.params;
      if (!await ensureAccess(req, res, enterpriseId)) return;
      const data = await geospatialService.getHeatmapData(enterpriseId, req.query);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async getMovementTrail(req: Request, res: Response) {
    try {
      const data = await geospatialService.getMovementTrail(req.params.animalId, req.query);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async getGeospatialDashboard(req: Request, res: Response) {
    try {
      const { enterpriseId } = req.params;
      if (!await ensureAccess(req, res, enterpriseId)) return;
      const data = await geospatialService.getDashboard(enterpriseId);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  // ═══════════════════ Marketplace Monetization ═══════════════════

  async getMonetizationSettings(req: Request, res: Response) {
    try {
      const data = await monetizationService.getAllSettings();
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async updateMonetizationSetting(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const data = await monetizationService.updateSetting(req.params.key, req.body, userId);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async listMarketplacePlans(req: Request, res: Response) {
    try {
      const includeInactive = (req as any).userRole === 'admin';
      const data = await monetizationService.listPlans(includeInactive);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async createMarketplacePlan(req: Request, res: Response) {
    try {
      const data = await monetizationService.createPlan(req.body);
      res.status(201).json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async updateMarketplacePlan(req: Request, res: Response) {
    try {
      const data = await monetizationService.updatePlan(req.params.id, req.body);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async deleteMarketplacePlan(req: Request, res: Response) {
    try {
      const data = await monetizationService.deletePlan(req.params.id);
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async createMarketplaceInquiry(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const data = await monetizationService.createInquiry(req.params.listingId, userId, req.body.message || '');
      res.status(201).json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async listMarketplaceInquiries(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const role = req.query.role === 'seller' ? 'seller' : 'buyer';
      const data = await monetizationService.listInquiries(userId, role as 'buyer' | 'seller');
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async respondToMarketplaceInquiry(req: Request, res: Response) {
    try {
      const userId = (req as any).userId;
      const data = await monetizationService.respondToInquiry(req.params.id, userId, req.body.revealContact ?? false);
      // Someone else's inquiry and a made-up id are refused the same way: the person is told what to do, not whether it exists.
      if (!data) return res.status(403).json({ success: false, error: { code: 'MP_INQUIRY_NOT_YOURS', message: 'This inquiry is not on one of your listings, so it cannot be answered from your account.' } });
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async getMonetizationDashboard(req: Request, res: Response) {
    try {
      const data = await monetizationService.getRevenueDashboard();
      res.json({ data });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  // ── Auction Feature Toggle ──

  async getAuctionEnabled(req: Request, res: Response) {
    try {
      const enabled = await marketplaceService.getAuctionEnabled();
      res.json({ data: { enabled } });
    } catch (err: any) { sendCaughtError(res, err); }
  }

  async setAuctionEnabled(req: Request, res: Response) {
    try {
      const enabled = req.body.enabled === true;
      await marketplaceService.setAuctionEnabled(enabled);
      res.json({ data: { enabled } });
    } catch (err: any) { sendCaughtError(res, err); }
  }
}

export default new Tier4Controller();
