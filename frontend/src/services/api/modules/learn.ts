import { sharedClient } from '../core'

/** Learn: reading (no account needed) and the writing desk (backend routes/learn.routes.ts, docs/LEARN_PLAN.md). */
export interface LearnListParams {
  lang?: string; all?: boolean; category?: string; species?: string; breed?: string; animalClass?: string; disease?: string; topic?: string;
  audience?: string; type?: string; reviewed?: boolean; q?: string; sort?: string; page?: number; from?: string; to?: string
}

export const learnApi = {
  // ── Reading ──
  async learnCategories(lang: string) {
    return (await sharedClient.get('/public/learn/categories', { params: { lang } })).data
  },
  async learnTopics() {
    return (await sharedClient.get('/public/learn/topics')).data
  },
  async learnArchive(lang: string) {
    return (await sharedClient.get('/public/learn/archive', { params: { lang } })).data
  },
  async learnPosts(params: LearnListParams) {
    const clean: Record<string, string | number> = {}
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '' && v !== false) clean[k] = v === true ? 'true' : (v as string | number)
    return (await sharedClient.get('/public/learn/posts', { params: clean })).data
  },
  async learnPost(lang: string, slug: string) {
    return (await sharedClient.get(`/public/learn/posts/${encodeURIComponent(lang)}/${encodeURIComponent(slug)}`)).data
  },
  /** Counting a read never gets in the way of reading. */
  async learnView(id: string) {
    try { await sharedClient.post(`/public/learn/posts/${id}/view`, {}) } catch { /* best-effort */ }
  },
  async learnVote(id: string, helpful: boolean, reason?: string | null) {
    return (await sharedClient.post(`/public/learn/posts/${id}/vote`, { helpful, reason: reason || null })).data
  },
  async learnReport(id: string, body: { reason: string; details?: string; contact?: string }) {
    return (await sharedClient.post(`/public/learn/posts/${id}/report`, body)).data
  },
  async learnSaved() {
    return (await sharedClient.get('/learn/saved')).data
  },
  async learnSetSaved(id: string, on: boolean) {
    return (await sharedClient.put(`/learn/saved/${id}`, { on })).data
  },

  // ── The writer ──
  async learnMe() {
    return (await sharedClient.get('/learn/me')).data
  },
  async learnSaveMe(body: { acceptTerms?: boolean; bylineMode?: string; bylineDescriptor?: string | null; district?: string | null; bio?: string | null; authorPage?: boolean }) {
    return (await sharedClient.put('/learn/me', body)).data
  },
  async learnDesk(params: { box?: string; status?: string; type?: string; language?: string; categoryId?: string; search?: string; sort?: string; page?: number }) {
    return (await sharedClient.get('/learn/desk', { params })).data
  },
  async learnReviewers() {
    return (await sharedClient.get('/learn/reviewers')).data
  },
  async learnCreatePost(body: Record<string, unknown>) {
    return (await sharedClient.post('/learn/posts', body)).data
  },
  async learnGetPost(id: string) {
    return (await sharedClient.get(`/learn/posts/${id}`)).data
  },
  async learnSavePost(id: string, body: Record<string, unknown>) {
    return (await sharedClient.put(`/learn/posts/${id}`, body)).data
  },
  async learnDeletePost(id: string) {
    return (await sharedClient.delete(`/learn/posts/${id}`)).data
  },
  async learnKeepVersion(id: string, note?: string) {
    return (await sharedClient.post(`/learn/posts/${id}/versions`, { note: note || '' })).data
  },
  async learnRevisions(id: string) {
    return (await sharedClient.get(`/learn/posts/${id}/revisions`)).data
  },
  async learnRevision(id: string, revisionId: string) {
    return (await sharedClient.get(`/learn/posts/${id}/revisions/${revisionId}`)).data
  },
  async learnRestoreRevision(id: string, revisionId: string, revision: number) {
    return (await sharedClient.post(`/learn/posts/${id}/revisions/${revisionId}/restore`, { revision })).data
  },
  async learnSubmit(id: string, body: { reviewerId?: string | null; note?: string }) {
    return (await sharedClient.post(`/learn/posts/${id}/submit`, body)).data
  },
  async learnComment(id: string, body: { blockId?: string | null; body: string }) {
    return (await sharedClient.post(`/learn/posts/${id}/comments`, body)).data
  },
  async learnResolveComment(id: string, commentId: string) {
    return (await sharedClient.post(`/learn/posts/${id}/comments/${commentId}/resolve`, {})).data
  },
  async learnRequestChanges(id: string, comments: { blockId?: string | null; body: string }[]) {
    return (await sharedClient.post(`/learn/posts/${id}/request-changes`, { comments })).data
  },
  async learnVetReview(id: string) {
    return (await sharedClient.post(`/learn/posts/${id}/vet-review`, {})).data
  },
  async learnPublish(id: string, body: { at?: string | null; withoutVetReview?: boolean; updateNote?: string | null }) {
    return (await sharedClient.post(`/learn/posts/${id}/publish`, body)).data
  },
  async learnCancelSchedule(id: string) {
    return (await sharedClient.post(`/learn/posts/${id}/cancel-schedule`, {})).data
  },
  async learnArchivePost(id: string, reason: string, replacedBy?: string | null) {
    return (await sharedClient.post(`/learn/posts/${id}/archive`, { reason, replacedBy: replacedBy || null })).data
  },
  async learnRestorePost(id: string) {
    return (await sharedClient.post(`/learn/posts/${id}/restore`, {})).data
  },
  async learnHoldPost(id: string, reason: string) {
    return (await sharedClient.post(`/learn/posts/${id}/hold`, { reason })).data
  },
  async learnCheckTranslation(id: string) {
    return (await sharedClient.post(`/learn/posts/${id}/check-translation`, {})).data
  },

  /** A Learn video: stored on waytovet, length limit from Admin > Learn (never a link to another site). */
  async uploadLearnVideo(file: File, onProgress?: (percent: number) => void) {
    const formData = new FormData()
    formData.append('file', file)
    return (await sharedClient.post('/files/upload-learn-video', formData, {
      headers: { 'Content-Type': undefined },
      timeout: 10 * 60 * 1000,
      onUploadProgress: e => { if (onProgress && e.total) onProgress(Math.round((e.loaded / e.total) * 100)) },
    })).data
  },

  // ── People (admin) ──
  async learnPeople(search = '') {
    return (await sharedClient.get('/learn/people', { params: { search } })).data
  },
  async learnGrant(userId: string, capability: string) {
    return (await sharedClient.post(`/learn/people/${userId}/capabilities`, { capability })).data
  },
  async learnEndCapability(userId: string, capability: string, reason: string) {
    return (await sharedClient.post(`/learn/people/${userId}/capabilities/end`, { capability, reason })).data
  },
  async learnSetWriting(userId: string, stop: boolean, reason: string) {
    return (await sharedClient.post(`/learn/people/${userId}/writing`, { stop, reason })).data
  },

  // ── Admin lists (categories, topics, reports) ──
  async learnAdminCategories() {
    return (await sharedClient.get('/learn/admin/categories')).data
  },
  async learnAdminSaveCategory(body: { id?: string; slug?: string; parentId?: string | null; labels?: Record<string, string>; isHealth?: boolean; sortOrder?: number; isActive?: boolean }) {
    return body.id ? (await sharedClient.put(`/learn/admin/categories/${body.id}`, body)).data : (await sharedClient.post('/learn/admin/categories', body)).data
  },
  async learnAdminMergeCategory(id: string, intoId: string) {
    return (await sharedClient.post(`/learn/admin/categories/${id}/merge`, { intoId })).data
  },
  async learnAdminTopics() {
    return (await sharedClient.get('/learn/admin/topics')).data
  },
  async learnAdminSaveTopic(body: { id?: string; slug?: string; labels?: Record<string, string>; isActive?: boolean }) {
    return body.id ? (await sharedClient.put(`/learn/admin/topics/${body.id}`, body)).data : (await sharedClient.post('/learn/admin/topics', body)).data
  },
  async learnAdminMergeTopic(id: string, intoId: string) {
    return (await sharedClient.post(`/learn/admin/topics/${id}/merge`, { intoId })).data
  },
  async learnAdminReports(status = 'open') {
    return (await sharedClient.get('/learn/admin/reports', { params: { status } })).data
  },
  async learnAdminUpdateReport(id: string, body: { status: string; outcome?: string }) {
    return (await sharedClient.post(`/learn/admin/reports/${id}`, body)).data
  },
  async learnAdminStats() {
    return (await sharedClient.get('/learn/admin/stats')).data
  },
}
