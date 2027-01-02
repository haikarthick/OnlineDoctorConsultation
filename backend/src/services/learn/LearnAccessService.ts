import database from '../../utils/database';
import { ForbiddenError } from '../../utils/errors';
import { learnNotFound } from './learnErrors';
import { VET_CHECKED_SQL } from '../VetProfileService';

/**
 * The ONE place that decides what a person may do in Learn (BLG-045, BLG-046; CLAUDE.md "one service decides, every route
 * names it"). Owner decisions 2027-01-02:
 *  - anyone signed in may write (no invitation); the admin can stop a person writing;
 *  - an editor approves before anything is public;
 *  - a checked vet's own health post needs no second vet;
 *  - the platform admin can publish anything without any approval (the post is then labelled "not reviewed by a vet").
 * Capabilities (vet reviewer, editor, publisher) are given to a person by the admin; they never replace the platform role.
 */
export type Capability = 'vet_reviewer' | 'editor' | 'publisher';

export interface LearnActor {
  userId: string;
  isAdmin: boolean;
  isCheckedVet: boolean;
  caps: Set<Capability>;
  writingStopped: { at: string; reason: string | null } | null;
  termsAccepted: boolean;
}

export interface PostAccessRow {
  id: string;
  author_id: string;
  status: string;
  is_health: boolean;
  requested_reviewer_id: string | null;
  translation_state: string;
}

class LearnAccessService {
  /** Who this person is for Learn, read fresh every time (a capability ended or a vet check withdrawn counts at once). */
  async actor(userId: string): Promise<LearnActor> {
    const r = await database.query(
      `SELECT u.role,
              EXISTS (SELECT 1 FROM vet_profiles vp WHERE vp.user_id = u.id AND ${VET_CHECKED_SQL('vp')}) AS vet_checked,
              (u.role = 'veterinarian' OR EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = u.id AND ur.role = 'veterinarian')) AS is_vet,
              COALESCE((SELECT array_agg(c.capability) FROM learn_capabilities c WHERE c.user_id = u.id AND c.ended_at IS NULL), '{}') AS caps,
              lc.writing_stopped_at, lc.writing_stopped_reason, lc.terms_accepted_at
         FROM users u LEFT JOIN learn_contributors lc ON lc.user_id = u.id
        WHERE u.id = $1`, [userId]);
    const row = r.rows[0];
    if (!row) throw learnNotFound('User', 'LRN_NOT_SIGNED_IN');
    const isCheckedVet = !!(row.is_vet && row.vet_checked);
    const caps = new Set<Capability>((row.caps || []) as Capability[]);
    // A vet reviewer whose registration check was withdrawn no longer reviews (BLG-052).
    if (!isCheckedVet) caps.delete('vet_reviewer');
    return {
      userId,
      isAdmin: row.role === 'admin',
      isCheckedVet,
      caps,
      writingStopped: row.writing_stopped_at ? { at: row.writing_stopped_at, reason: row.writing_stopped_reason } : null,
      termsAccepted: !!row.terms_accepted_at,
    };
  }

  isEditor(a: LearnActor): boolean { return a.isAdmin || a.caps.has('editor') || a.caps.has('publisher'); }
  isReviewer(a: LearnActor): boolean { return a.isCheckedVet && (a.caps.has('vet_reviewer') || a.isAdmin); }

  /** Writing at all: stopped writers are told why (BLG-056). */
  assertCanWrite(a: LearnActor): void {
    if (a.writingStopped) {
      throw new ForbiddenError(
        `Writing for Learn was stopped for your account${a.writingStopped.reason ? `: ${a.writingStopped.reason}` : '.'} Your published posts stay. Contact support if you think this is a mistake.`,
        'LRN_WRITING_STOPPED', { reason: a.writingStopped.reason || '' });
    }
  }

  async post(postId: string): Promise<PostAccessRow> {
    if (!/^[0-9a-f-]{36}$/i.test(postId)) throw learnNotFound('Post', 'LRN_POST_NOT_FOUND');
    const r = await database.query(
      `SELECT id, author_id, status, is_health, requested_reviewer_id, translation_state FROM learn_posts WHERE id = $1`, [postId]);
    if (!r.rows[0]) throw learnNotFound('Post', 'LRN_POST_NOT_FOUND');
    return r.rows[0];
  }

  /** May this person open the post on the desk? Author, editors, the admin, and vet reviewers for posts sent for review. */
  canView(a: LearnActor, p: PostAccessRow): boolean {
    if (p.author_id === a.userId || this.isEditor(a)) return true;
    if (this.isReviewer(a) && ['in_review', 'changes_requested', 'approved', 'scheduled', 'published'].includes(p.status)) return true;
    return p.requested_reviewer_id === a.userId;
  }

  /** May this person change the words? The author while it is theirs to change; editors always. */
  canEdit(a: LearnActor, p: PostAccessRow): boolean {
    if (this.isEditor(a)) return true;
    if (p.author_id !== a.userId || a.writingStopped) return false;
    return ['draft', 'changes_requested', 'published', 'approved', 'in_review'].includes(p.status);
  }

  async assertView(userId: string, postId: string): Promise<{ actor: LearnActor; post: PostAccessRow }> {
    const [actor, post] = await Promise.all([this.actor(userId), this.post(postId)]);
    // Never say whether someone else's draft exists.
    if (!this.canView(actor, post)) throw learnNotFound('Post', 'LRN_POST_NOT_FOUND');
    return { actor, post };
  }

  async assertEdit(userId: string, postId: string): Promise<{ actor: LearnActor; post: PostAccessRow }> {
    const { actor, post } = await this.assertView(userId, postId);
    this.assertCanWrite(actor);
    if (!this.canEdit(actor, post)) {
      throw new ForbiddenError('This post is not yours to change, so nothing was saved. Ask an editor if it needs a correction.', 'LRN_NOT_YOURS');
    }
    return { actor, post };
  }

  assertEditor(a: LearnActor): void {
    if (!this.isEditor(a)) {
      throw new ForbiddenError('Only a Learn editor can do this, so nothing was changed. Send the post for review and an editor will take it from there.', 'LRN_EDITOR_ONLY');
    }
  }

  assertReviewer(a: LearnActor, p: PostAccessRow): void {
    if (!a.isCheckedVet) {
      throw new ForbiddenError('Only a vet whose registration waytovet has checked can review health content, so nothing was changed.', 'LRN_REVIEW_VET_ONLY');
    }
    if (!this.isReviewer(a) && p.requested_reviewer_id !== a.userId) {
      throw new ForbiddenError('You have not been asked to review this post, so nothing was changed. An editor can add you as its reviewer.', 'LRN_REVIEW_NOT_ASKED');
    }
    if (p.author_id === a.userId) {
      throw new ForbiddenError('You wrote this post, so you cannot also review it. As a checked vet, your own post can be published without a second vet.', 'LRN_REVIEW_OWN');
    }
  }

  assertAdmin(a: LearnActor): void {
    if (!a.isAdmin) throw new ForbiddenError('Only the admin can do this, so nothing was changed.', 'LRN_ADMIN_ONLY');
  }
}

export default new LearnAccessService();
