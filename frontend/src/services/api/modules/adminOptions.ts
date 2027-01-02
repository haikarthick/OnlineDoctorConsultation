import { sharedClient } from '../core'

/** Admin > Settings > Features and Grooming rules (backend routes/admin-options.routes.ts, services/AdminOptions.ts). */
export const adminOptionsApi = {
  async getFeatureSwitches() {
    return (await sharedClient.get('/admin/feature-switches')).data
  },
  async saveFeatureSwitches(changes: Record<string, string>) {
    return (await sharedClient.put('/admin/feature-switches', { changes })).data
  },
  async getGroomingRules() {
    return (await sharedClient.get('/admin/grooming-rules')).data
  },
  async saveGroomingRules(changes: Record<string, string>) {
    return (await sharedClient.put('/admin/grooming-rules', { changes })).data
  },
  async getLearnRules() {
    return (await sharedClient.get('/admin/learn-rules')).data
  },
  async saveLearnRules(changes: Record<string, string>) {
    return (await sharedClient.put('/admin/learn-rules', { changes })).data
  },
}
