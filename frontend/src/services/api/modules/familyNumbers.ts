import { sharedClient } from '../core'

/** The family number: other contact numbers, the desk's copy for families it registered, joining two accounts (backend routes/family-numbers.routes.ts). */
export const familyNumbersApi = {
  async getContactPhones() {
    return (await sharedClient.get('/me/contact-phones')).data
  },
  async addContactPhone(body: { phone: string; label?: string }) {
    return (await sharedClient.post('/me/contact-phones', body)).data
  },
  async removeContactPhone(id: string) {
    return (await sharedClient.delete(`/me/contact-phones/${id}`)).data
  },
  async getDeskContactPhones(hospitalId: string, ownerId: string) {
    return (await sharedClient.get(`/hospitals/${hospitalId}/desk/owners/${ownerId}/contact-phones`)).data
  },
  async addDeskContactPhone(hospitalId: string, ownerId: string, body: { phone: string; label?: string }) {
    return (await sharedClient.post(`/hospitals/${hospitalId}/desk/owners/${ownerId}/contact-phones`, body)).data
  },
  async setDeskMainNumber(hospitalId: string, ownerId: string, phone: string) {
    return (await sharedClient.put(`/hospitals/${hospitalId}/desk/owners/${ownerId}/main-number`, { phone })).data
  },
  async mergeMyAccount(body: { identifier: string; password: string }) {
    return (await sharedClient.post('/me/merge-account', body)).data
  },
  async adminMergeUsers(body: { keepId: string; dropId: string; reason: string }) {
    return (await sharedClient.post('/admin/users/merge', body)).data
  },
}
