/**
 * Learn's "not found" refusals in plain words (CLAUDE.md: the server sends a user-readable message). The screen shows its own
 * translated sentence for the code; this English one is for anyone reading the API. Ids are never put into the message.
 */
import { NotFoundError } from '../../utils/errors';

const WORDS: Record<string, string> = {
  LRN_NOT_SIGNED_IN: 'We could not find your account. Sign in again and try once more.',
  LRN_POST_NOT_FOUND: 'This post is not there, or it is not yours to open. Go back to your Learn desk to see your posts.',
  LRN_PAGE_NOT_FOUND: 'This Learn page is not here. The address may be wrong or the post is no longer published. Search Learn or go back to all posts.',
  LRN_CATEGORY_NOT_FOUND: 'This category is not there any more. Reload the list and try again.',
  LRN_TOPIC_NOT_FOUND: 'This topic is not there any more. Reload the list and try again.',
  LRN_REPORT_NOT_FOUND: 'This report is not there any more. Reload the list and try again.',
  LRN_COMMENT_NOT_FOUND: 'This comment is not there any more. Reload the post and try again.',
  LRN_REVISION_NOT_FOUND: 'This version of the post is not there. Reload the list of versions and try again.',
  LRN_PERSON_NOT_FOUND: 'This person was not found. Search for them again.',
};

export function learnNotFound(resource: string, code: keyof typeof WORDS | string): NotFoundError {
  const e = new NotFoundError(resource, undefined, code);
  e.message = WORDS[code] || 'This was not found. Reload the page and try again.';
  e.details = { resource };
  return e;
}
