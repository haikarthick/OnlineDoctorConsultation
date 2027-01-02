import { sharedClient } from '../core'

/** Legal erasure (VPR-238; backend routes/privacy-erasure.routes.ts): the person's own request, and the admin queue. */
export const privacyApi = {
  async accountErasureStatus() {
    return (await sharedClient.get('/auth/account/erasure')).data
  },
  async requestAccountErasure(password: string, reason?: string) {
    return (await sharedClient.post('/auth/account/erasure', { password, reason: reason || '' })).data
  },
  async withdrawAccountErasure() {
    return (await sharedClient.delete('/auth/account/erasure')).data
  },
  async adminErasureRequests() {
    return (await sharedClient.get('/admin/erasure-requests')).data
  },
  async adminStartErasure(who: string, note: string) {
    return (await sharedClient.post('/admin/erasure-requests', { who, note })).data
  },
  async adminEraseAccount(requestId: string, checkedBy: string, reference: string, note: string) {
    return (await sharedClient.post(`/admin/erasure-requests/${requestId}/erase`, { checkedBy, reference, note })).data
  },
  async adminRefuseErasure(requestId: string, note: string) {
    return (await sharedClient.post(`/admin/erasure-requests/${requestId}/refuse`, { note })).data
  },
}
