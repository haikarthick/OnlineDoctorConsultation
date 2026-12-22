import { sharedClient } from '../core'

/** Public vet and clinic pages, the vet's and clinic's own switch, admin take-down, clinic visit reviews (backend routes/public-pages.routes.ts). */
export const publicPagesApi = {
  async getPublicVet(slug: string) {
    return (await sharedClient.get(`/public/vets/${encodeURIComponent(slug)}`)).data
  },
  async getPublicClinic(slug: string) {
    return (await sharedClient.get(`/public/clinics/${encodeURIComponent(slug)}`)).data
  },
  /** the public certificate check (GR-14): number and check code, no account */
  async checkCertificate(number: string, code: string) {
    return (await sharedClient.get(`/public/certificates/${encodeURIComponent(number)}/check`, { params: { code } })).data
  },
  async getVetDirectory(params: { city?: string; species?: string } = {}) {
    return (await sharedClient.get('/public/vets', { params })).data
  },
  async getMyPublicPage() {
    return (await sharedClient.get('/me/public-page')).data
  },
  async setMyPublicPage(body: { on?: boolean; districts?: string[] }) {
    return (await sharedClient.put('/me/public-page', body)).data
  },
  async getClinicPublicPage(hospitalId: string) {
    return (await sharedClient.get(`/hospitals/${hospitalId}/public-page`)).data
  },
  async setClinicPublicPage(hospitalId: string, on: boolean) {
    return (await sharedClient.put(`/hospitals/${hospitalId}/public-page`, { on })).data
  },
  async getAdminPublicPages(q = '') {
    return (await sharedClient.get('/admin/public-pages', { params: { q } })).data
  },
  async setAdminPublicPageDown(kind: 'vet' | 'clinic', id: string, down: boolean, reason: string) {
    return (await sharedClient.put(`/admin/public-pages/${kind}/${id}`, { down, reason })).data
  },
  async getReviewableVisits() {
    return (await sharedClient.get('/reviews/reviewable-visits')).data
  },
  async createVisitReview(body: { visitId: string; rating: number; comment?: string; isPublic?: boolean }) {
    return (await sharedClient.post('/reviews/visit', body)).data
  },
}
