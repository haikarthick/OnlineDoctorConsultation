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
}
