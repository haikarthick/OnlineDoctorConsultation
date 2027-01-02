import { Router, Request, Response, NextFunction } from 'express';
import Joi from 'joi';
import jwt from 'jsonwebtoken';
import { authMiddleware, AuthRequest, validateBody } from '../middleware/auth';
import { asyncHandler } from '../utils/errorHandler';
import config from '../config';
import LearnPostService from '../services/learn/LearnPostService';
import LearnPublicService from '../services/learn/LearnPublicService';
import LearnAdminService from '../services/learn/LearnAdminService';
import { isLearnEnabled } from '../services/learn/learnSettings';
import { LANGS } from '../services/learn/blocks';

/**
 * Learn (WP-25..30, docs/LEARN_PLAN.md): articles, vet-checked guides, how-tos, photo stories, videos and stories.
 *  - /public/learn/*  no account needed; only published posts, only their live version. Switched off with blog.enabled.
 *  - /learn/*         the writing desk (anyone signed in may write, owner 2027-01-02) and the reader's saved posts.
 * Every permission question is answered by LearnAccessService inside the services; no route checks a role itself.
 */
const router = Router();
const uid = (req: Request) => (req as AuthRequest).userId as string;

const NOT_FOUND = { success: false, code: 'LRN_PAGE_NOT_FOUND', message: 'There is no Learn page at this address. It may have moved or been switched off.' };
async function learnOn(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try { if (await isLearnEnabled()) return next(); } catch { /* answer as if there were no page */ }
  res.status(404).json({ ...NOT_FOUND, error: { code: 'LRN_PAGE_NOT_FOUND', message: NOT_FOUND.message } });
}
/** The desk while Learn is switched off: staff are told, nothing is written. */
async function deskOn(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try { if (await isLearnEnabled()) return next(); } catch { /* fall through */ }
  const message = 'Learn is switched off right now, so nothing can be written or published. Your drafts are kept.';
  res.status(403).json({ success: false, message, error: { code: 'LRN_SWITCHED_OFF', message } });
}
/** Public routes know the reader when they are signed in (to show Saved), but never need it. */
function optionalUser(req: Request, _res: Response, next: NextFunction): void {
  const h = req.headers.authorization;
  if (h && h.startsWith('Bearer ')) {
    try {
      const d = jwt.verify(h.slice(7), config.jwt.secret, { algorithms: ['HS256'] }) as any;
      if (d?.userId && !d.act) (req as AuthRequest).userId = d.userId;
    } catch { /* read as a signed-out reader */ }
  }
  next();
}
const cachePublic = (res: Response) => res.set('Cache-Control', 'public, max-age=120, stale-while-revalidate=600');
const bool = (v: unknown) => v === 'true' || v === '1' || v === true;

// ── Public reading ───────────────────────────────────────────────────────────
router.get('/public/learn/categories', learnOn, asyncHandler(async (req: Request, res: Response) => {
  cachePublic(res);
  res.json({ success: true, data: await LearnPublicService.categories(String(req.query.lang || 'en')) });
}));
router.get('/public/learn/topics', learnOn, asyncHandler(async (_req: Request, res: Response) => {
  cachePublic(res);
  res.json({ success: true, data: await LearnPublicService.topics() });
}));
router.get('/public/learn/archive', learnOn, asyncHandler(async (req: Request, res: Response) => {
  cachePublic(res);
  res.json({ success: true, data: await LearnPublicService.archive(String(req.query.lang || 'en')) });
}));
router.get('/public/learn/posts', learnOn, asyncHandler(async (req: Request, res: Response) => {
  const q = req.query as Record<string, string>;
  // Search results change with every word typed: not cached at the edge.
  if (q.q) res.set('Cache-Control', 'no-store'); else cachePublic(res);
  res.json({ success: true, data: await LearnPublicService.list({
    lang: q.lang, allLanguages: bool(q.all), category: q.category, species: q.species, breed: q.breed, animalClass: q.animalClass,
    disease: q.disease, topic: q.topic, audience: q.audience, type: q.type, reviewed: bool(q.reviewed), q: q.q, sort: q.sort,
    page: Number(q.page) || 1, from: q.from, to: q.to,
  }) });
}));
router.get('/public/learn/posts/:lang/:slug', learnOn, optionalUser, asyncHandler(async (req: Request, res: Response) => {
  if (!(LANGS as readonly string[]).includes(req.params.lang)) { res.status(404).json(NOT_FOUND); return; }
  const r: any = await LearnPublicService.post(req.params.lang, req.params.slug);
  const me = uid(req);
  if (r.kind === 'post') {
    if (me) { res.set('Cache-Control', 'private, no-store'); r.post.saved = await LearnPublicService.isSaved(me, r.post.id); }
    else cachePublic(res);
  } else res.set('Cache-Control', 'public, max-age=60');
  res.json({ success: true, data: r });
}));

const voteSchema = Joi.object({ helpful: Joi.boolean().required(), reason: Joi.string().valid('unclear', 'wrong', 'outdated', 'not_my_animal').allow(null, '') });
const reportSchema = Joi.object({
  reason: Joi.string().valid('wrong_advice', 'copyright', 'consent', 'privacy', 'child', 'offensive', 'other').required()
    .messages({ 'any.required': 'Choose what is wrong with this post.', 'any.only': 'Choose what is wrong with this post.' }),
  details: Joi.string().trim().max(1000).allow(''),
  contact: Joi.string().trim().max(120).allow(''),
});
router.post('/public/learn/posts/:id/view', learnOn, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await LearnPublicService.view(req.params.id, { ip: req.ip, agent: req.get('user-agent') }) });
}));
router.post('/public/learn/posts/:id/vote', learnOn, optionalUser, validateBody(voteSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: 'Thank you. Your answer helps us improve this page.',
    data: await LearnPublicService.vote(req.params.id, req.body, { ip: req.ip, agent: req.get('user-agent'), userId: uid(req) }) });
}));
router.post('/public/learn/posts/:id/report', learnOn, optionalUser, validateBody(reportSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: 'Thank you. We will look at this within 24 hours and act on it.',
    data: await LearnPublicService.report(req.params.id, req.body, { userId: uid(req) }) });
}));

// ── The reader's saved posts ─────────────────────────────────────────────────
router.get('/learn/saved', authMiddleware, learnOn, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await LearnPublicService.saved(uid(req)) });
}));
router.put('/learn/saved/:id', authMiddleware, learnOn, validateBody(Joi.object({ on: Joi.boolean().required() })), asyncHandler(async (req: Request, res: Response) => {
  const data = await LearnPublicService.save(uid(req), req.params.id, req.body.on);
  res.json({ success: true, message: data.saved ? 'Saved. Find it under Saved in Learn.' : 'Removed from your saved posts.', data });
}));

// ── The writer ───────────────────────────────────────────────────────────────
const meSchema = Joi.object({
  acceptTerms: Joi.boolean(),
  bylineMode: Joi.string().valid('full_name', 'first_name_district', 'descriptor'),
  bylineDescriptor: Joi.string().trim().max(80).allow('', null),
  district: Joi.string().trim().max(80).allow('', null),
  bio: Joi.string().trim().max(400).allow('', null),
  authorPage: Joi.boolean(),
});
router.get('/learn/me', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: { ...(await LearnPostService.me(uid(req))), enabled: await isLearnEnabled() } });
}));
router.put('/learn/me', authMiddleware, deskOn, validateBody(meSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: 'Saved.', data: await LearnPostService.saveMe(uid(req), req.body) });
}));

// ── The desk ─────────────────────────────────────────────────────────────────
router.get('/learn/desk', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const q = req.query as Record<string, string>;
  res.json({ success: true, data: await LearnPostService.desk(uid(req), {
    box: q.box, status: q.status, type: q.type, language: q.language, categoryId: q.categoryId, search: q.search, sort: q.sort, page: Number(q.page) || 1,
  }) });
}));
router.get('/learn/reviewers', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await LearnPostService.reviewers(uid(req)) });
}));

const patchSchema = Joi.object({
  title: Joi.string().allow('').max(120),
  summary: Joi.string().allow('').max(200),
  slug: Joi.string().allow('', null).max(120),
  coverUrl: Joi.string().allow('', null).max(600),
  coverAlt: Joi.string().allow('', null).max(200),
  body: Joi.array().max(300),
  sources: Joi.array().max(30),
  postType: Joi.string().max(20),
  categoryId: Joi.string().allow(null).max(40),
  audience: Joi.string().max(20),
  language: Joi.string().max(5),
  aiAssisted: Joi.boolean(),
  tags: Joi.array().items(Joi.object({ kind: Joi.string().max(16).required(), refId: Joi.string().max(64).required() })).max(40),
  revision: Joi.number().integer(),
});
router.post('/learn/posts', authMiddleware, deskOn, validateBody(patchSchema), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, message: 'Draft started. It is saved as you write.', data: await LearnPostService.create(uid(req), req.body) });
}));
router.get('/learn/posts/:id', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await LearnPostService.get(uid(req), req.params.id) });
}));
router.put('/learn/posts/:id', authMiddleware, deskOn, validateBody(patchSchema.keys({ revision: Joi.number().integer().required().messages({ 'any.required': 'The page is out of date. Open the post again.' }) })), asyncHandler(async (req: Request, res: Response) => {
  const { revision, ...patch } = req.body;
  res.json({ success: true, message: 'Saved.', data: await LearnPostService.save(uid(req), req.params.id, patch, revision) });
}));
router.delete('/learn/posts/:id', authMiddleware, deskOn, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: 'The draft was deleted.', data: await LearnPostService.deleteDraft(uid(req), req.params.id) });
}));

const noteSchema = Joi.object({ note: Joi.string().trim().max(300).allow('') });
router.post('/learn/posts/:id/versions', authMiddleware, deskOn, validateBody(noteSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: 'This version was kept. You can bring it back at any time.', data: await LearnPostService.saveVersion(uid(req), req.params.id, req.body.note) });
}));
router.get('/learn/posts/:id/revisions', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await LearnPostService.revisions(uid(req), req.params.id) });
}));
router.get('/learn/posts/:id/revisions/:revisionId', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await LearnPostService.revision(uid(req), req.params.id, req.params.revisionId) });
}));
router.post('/learn/posts/:id/revisions/:revisionId/restore', authMiddleware, deskOn, validateBody(Joi.object({ revision: Joi.number().integer().required() })), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: 'That version is back as your working copy. Readers see the change only when it is published.',
    data: await LearnPostService.restoreRevision(uid(req), req.params.id, req.params.revisionId, req.body.revision) });
}));

router.post('/learn/posts/:id/submit', authMiddleware, deskOn, validateBody(Joi.object({ reviewerId: Joi.string().allow(null, '').max(40), note: Joi.string().trim().max(300).allow('') })), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: 'Sent for review. You will be told when it is checked.', data: await LearnPostService.submit(uid(req), req.params.id, req.body) });
}));
const commentSchema = Joi.object({ blockId: Joi.string().allow(null, '').max(40), body: Joi.string().trim().min(2).max(1000).required().messages({ 'any.required': 'Write the comment first.', 'string.empty': 'Write the comment first.', 'string.min': 'Write the comment first.' }) });
router.post('/learn/posts/:id/comments', authMiddleware, deskOn, validateBody(commentSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: 'Comment added.', data: await LearnPostService.comment(uid(req), req.params.id, req.body) });
}));
router.post('/learn/posts/:id/comments/:commentId/resolve', authMiddleware, deskOn, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: 'Marked as done.', data: await LearnPostService.resolveComment(uid(req), req.params.id, req.params.commentId) });
}));
router.post('/learn/posts/:id/request-changes', authMiddleware, deskOn, validateBody(Joi.object({ comments: Joi.array().items(commentSchema).max(50) })), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: 'Sent back to the writer with your comments.', data: await LearnPostService.requestChanges(uid(req), req.params.id, req.body) });
}));
router.post('/learn/posts/:id/vet-review', authMiddleware, deskOn, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: 'Thank you. Your review is recorded and your name shows on the post.', data: await LearnPostService.vetReview(uid(req), req.params.id) });
}));
const publishSchema = Joi.object({ at: Joi.string().isoDate().allow(null, ''), withoutVetReview: Joi.boolean(), updateNote: Joi.string().trim().max(300).allow('', null) });
router.post('/learn/posts/:id/publish', authMiddleware, deskOn, validateBody(publishSchema), asyncHandler(async (req: Request, res: Response) => {
  const data = await LearnPostService.publish(uid(req), req.params.id, req.body);
  res.json({ success: true, message: data.post.status === 'scheduled' ? 'Scheduled. It goes live at the time you chose.' : 'Published. It is live on waytovet now.', data });
}));
router.post('/learn/posts/:id/cancel-schedule', authMiddleware, deskOn, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: 'The schedule was cancelled.', data: await LearnPostService.cancelSchedule(uid(req), req.params.id) });
}));
const reasonSchema = Joi.object({ reason: Joi.string().trim().max(300).allow(''), replacedBy: Joi.string().allow(null, '').max(40) });
router.post('/learn/posts/:id/archive', authMiddleware, deskOn, validateBody(reasonSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: 'Archived. Old links lead to the replacement or the category.', data: await LearnPostService.archive(uid(req), req.params.id, req.body) });
}));
router.post('/learn/posts/:id/restore', authMiddleware, deskOn, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: 'The post is back.', data: await LearnPostService.restore(uid(req), req.params.id) });
}));
router.post('/learn/posts/:id/hold', authMiddleware, deskOn, validateBody(reasonSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: 'Hidden while it is checked. Readers are told the page is being checked.', data: await LearnPostService.hold(uid(req), req.params.id, req.body) });
}));
router.post('/learn/posts/:id/check-translation', authMiddleware, deskOn, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: 'Marked as checked. The "translated automatically" label is gone.', data: await LearnPostService.checkTranslation(uid(req), req.params.id) });
}));

// ── People (the admin gives reviewer / editor / publisher, and can stop a person writing) ──
router.get('/learn/people', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await LearnPostService.people(uid(req), { search: String(req.query.search || '') }) });
}));
const capSchema = Joi.object({ capability: Joi.string().valid('vet_reviewer', 'editor', 'publisher').required() });
router.post('/learn/people/:userId/capabilities', authMiddleware, validateBody(capSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: 'Given. The person is told.', data: await LearnPostService.grant(uid(req), req.params.userId, req.body.capability) });
}));
router.post('/learn/people/:userId/capabilities/end', authMiddleware, validateBody(capSchema.keys({ reason: Joi.string().trim().max(300).allow('') })), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: 'Ended. The person is told.', data: await LearnPostService.endCapability(uid(req), req.params.userId, req.body.capability, req.body.reason) });
}));
router.post('/learn/people/:userId/writing', authMiddleware, validateBody(Joi.object({ stop: Joi.boolean().required(), reason: Joi.string().trim().max(300).allow('') })), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: req.body.stop ? 'Writing stopped. The person is told why.' : 'Writing is open to the person again.',
    data: await LearnPostService.stopWriting(uid(req), req.params.userId, req.body.reason, req.body.stop) });
}));

// ── Admin > Learn (English-only screen): categories, topics, reports, numbers ──
const labelsSchema = Joi.object({ en: Joi.string().trim().max(80).allow(''), hi: Joi.string().trim().max(80).allow(''), kn: Joi.string().trim().max(80).allow(''),
  ml: Joi.string().trim().max(80).allow(''), ta: Joi.string().trim().max(80).allow(''), te: Joi.string().trim().max(80).allow('') });
const categorySchema = Joi.object({ id: Joi.string().max(40), slug: Joi.string().trim().max(80).required(), parentId: Joi.string().allow(null, '').max(40),
  labels: labelsSchema.required(), isHealth: Joi.boolean(), sortOrder: Joi.number().integer().min(0).max(9999), isActive: Joi.boolean() });
const topicSchema = Joi.object({ id: Joi.string().max(40), slug: Joi.string().trim().max(80).required(), labels: labelsSchema.required(), isActive: Joi.boolean() });
const mergeSchema = Joi.object({ intoId: Joi.string().max(40).required() });
router.get('/learn/admin/categories', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await LearnAdminService.categories(uid(req)) });
}));
router.post('/learn/admin/categories', authMiddleware, validateBody(categorySchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: 'Category added.', data: await LearnAdminService.saveCategory(uid(req), null, req.body) });
}));
router.put('/learn/admin/categories/:id', authMiddleware, validateBody(categorySchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: 'Category saved.', data: await LearnAdminService.saveCategory(uid(req), req.params.id, req.body) });
}));
router.post('/learn/admin/categories/:id/merge', authMiddleware, validateBody(mergeSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: 'Merged. Its posts moved and its old address leads to the other category.', data: await LearnAdminService.mergeCategory(uid(req), req.params.id, req.body.intoId) });
}));
router.get('/learn/admin/topics', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await LearnAdminService.topics(uid(req)) });
}));
router.post('/learn/admin/topics', authMiddleware, validateBody(topicSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: 'Topic added.', data: await LearnAdminService.saveTopic(uid(req), null, req.body) });
}));
router.put('/learn/admin/topics/:id', authMiddleware, validateBody(topicSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: 'Topic saved.', data: await LearnAdminService.saveTopic(uid(req), req.params.id, req.body) });
}));
router.post('/learn/admin/topics/:id/merge', authMiddleware, validateBody(mergeSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: 'Merged. Posts with the old topic now carry the other one.', data: await LearnAdminService.mergeTopic(uid(req), req.params.id, req.body.intoId) });
}));
router.get('/learn/admin/reports', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await LearnAdminService.reports(uid(req), String(req.query.status || 'open')) });
}));
router.post('/learn/admin/reports/:id', authMiddleware, validateBody(Joi.object({ status: Joi.string().required(), outcome: Joi.string().trim().max(500).allow('') })), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, message: 'Saved.', data: await LearnAdminService.updateReport(uid(req), req.params.id, req.body) });
}));
router.get('/learn/admin/stats', authMiddleware, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await LearnAdminService.stats(uid(req)) });
}));

export default router;
