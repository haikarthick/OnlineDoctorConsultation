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
  /** VPR-112: pay for a plan in the app. The server works out the amount (credit and GST included). */
  async getClinicPlanQuote(hospitalId: string, planId: string, cycle: string) {
    return (await sharedClient.get(`/hospitals/${hospitalId}/plan/quote`, { params: { planId, cycle } })).data
  },
  async startClinicPlanCheckout(hospitalId: string, planId: string, cycle: string) {
    return (await sharedClient.post(`/hospitals/${hospitalId}/plan/checkout`, { planId, cycle })).data
  },
  async confirmClinicPlanCheckout(hospitalId: string, checkoutId: string, body: Record<string, unknown>) {
    return (await sharedClient.post(`/hospitals/${hospitalId}/plan/checkout/${checkoutId}/confirm`, body)).data
  },
  async getClinicPlanInvoice(hospitalId: string, invoiceId: string) {
    return (await sharedClient.get(`/hospitals/${hospitalId}/plan/invoices/${invoiceId}`)).data
  },
  /** Admin > Settings > Clinics and privacy. */
  async getPracticeRules() {
    return (await sharedClient.get('/admin/practice-rules')).data
  },
  async savePracticeRules(changes: Record<string, string>) {
    return (await sharedClient.put('/admin/practice-rules', { changes })).data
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
