import { sharedClient } from '../core'

/** Where a vet is working, closing and opening a clinic (backend routes/practice-lifecycle.routes.ts). */
export const practiceLifecycleApi = {
  async getMyPractices() {
    return (await sharedClient.get('/me/practices')).data
  },
  async setWorkingPractice(hospitalId: string | null) {
    return (await sharedClient.put('/me/working-practice', { hospitalId })).data
  },
  async closeClinic(hospitalId: string, reason: string) {
    return (await sharedClient.post(`/hospitals/${hospitalId}/close`, { reason })).data
  },
  async reopenClinic(hospitalId: string) {
    return (await sharedClient.post(`/hospitals/${hospitalId}/reopen`, {})).data
  },
  /** VPR-118: a clinic changes hands. */
  async getClinicSale(hospitalId: string) {
    return (await sharedClient.get(`/hospitals/${hospitalId}/sale`)).data
  },
  async startClinicSale(hospitalId: string) {
    return (await sharedClient.post(`/hospitals/${hospitalId}/sale`, {})).data
  },
  async cancelClinicSale(hospitalId: string) {
    return (await sharedClient.delete(`/hospitals/${hospitalId}/sale`)).data
  },
  async previewClinicSale(code: string) {
    return (await sharedClient.post('/clinic-sales/preview', { code })).data
  },
  async acceptClinicSale(code: string) {
    return (await sharedClient.post('/clinic-sales/accept', { code })).data
  },
  async adminListClinicSales() {
    return (await sharedClient.get('/admin/clinic-sales')).data
  },
  async adminDecideClinicSale(transferId: string, approve: boolean, note: string) {
    return (await sharedClient.post(`/admin/clinic-sales/${transferId}/decision`, { approve, note })).data
  },
}
