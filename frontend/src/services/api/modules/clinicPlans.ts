import { sharedClient } from '../core'

/** Plans of clinics outside a hospital network, and Admin -> SMS Settings -> WhatsApp (backend routes/clinic-plans.routes.ts). */
export const clinicPlansApi = {
  async getClinicStaffNotes(hospitalId: string) {
    return (await sharedClient.get(`/hospitals/${hospitalId}/staff-notes`)).data
  },
  async setClinicStaffNotes(hospitalId: string, allow: boolean) {
    return (await sharedClient.put(`/hospitals/${hospitalId}/staff-notes`, { allow })).data
  },
  async getClinicPlan(hospitalId: string) {
    return (await sharedClient.get(`/hospitals/${hospitalId}/plan`)).data
  },
  async startClinicTrial(hospitalId: string, planId: string) {
    return (await sharedClient.post(`/hospitals/${hospitalId}/plan/trial`, { planId })).data
  },
  async askForClinicPlan(hospitalId: string, planId: string, cycle: string) {
    return (await sharedClient.post(`/hospitals/${hospitalId}/plan/request`, { planId, cycle })).data
  },
  async adminListClinicPlans() {
    return (await sharedClient.get('/admin/clinic-subscriptions')).data
  },
  async adminSetClinicPlan(hospitalId: string, data: Record<string, unknown>) {
    return (await sharedClient.put(`/admin/clinic-subscriptions/${hospitalId}`, data)).data
  },
  async adminAddClinicPlanPayment(hospitalId: string, data: Record<string, unknown>) {
    return (await sharedClient.post(`/admin/clinic-subscriptions/${hospitalId}/payments`, data)).data
  },
  async getWhatsAppSettings() {
    return (await sharedClient.get('/admin/whatsapp-settings')).data
  },
  /** `changes` maps setting keys to new values; a blank secret keeps the current one. */
  async saveWhatsAppSettings(changes: Record<string, string | null>) {
    return (await sharedClient.put('/admin/whatsapp-settings', { changes })).data
  },
  async testWhatsApp(to: string, template: string) {
    return (await sharedClient.post('/admin/whatsapp-settings/test', { to, template })).data
  },
}
