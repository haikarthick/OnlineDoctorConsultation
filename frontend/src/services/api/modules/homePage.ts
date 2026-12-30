import axios from 'axios'
import { sharedClient, API_BASE_URL } from '../core'

/** The public home page and Admin > Home page and brand (backend routes/home-page.routes.ts, services/HomePageService.ts). */
export interface PublicHome {
  brand: {
    name: string; legalName: string; address: string; city: string; state: string; cin: string; gstin: string
    email: string; phone: string; website: string; grievanceName: string; grievanceEmail: string
    social: Partial<Record<'facebook' | 'instagram' | 'youtube' | 'x' | 'linkedin' | 'whatsapp', string>>
  }
  /** messaging: SMS or WhatsApp really sends (a provider account is entered); paymentsLive: the gateway is live, not demo. */
  features: Record<'grooming' | 'practice' | 'publicPages' | 'payments' | 'nutrition' | 'farmRecords' | 'whatsapp' | 'sms' | 'methane' | 'devices' | 'messaging' | 'paymentsLive', boolean>
  /** Only the numbers that are switched on and have reached their minimum; a missing one is never shown. */
  stats: Partial<Record<'listings' | 'sellers' | 'vets' | 'cities' | 'farms', number>>
  testimonials: Array<{ id: string; quote: string; personName: string; personRole: string | null; place: string | null; language: string }>
  directoryMin: number
}
export interface HomeTestimonial {
  id: string; quote: string; personName: string; personRole: string | null; place: string | null; language: string
  consentConfirmed: boolean; consentNote: string | null; published: boolean; sortOrder: number; createdAt: string; updatedAt: string
}

export const homePageApi = {
  async getPublicHome(): Promise<{ data: PublicHome }> {
    // plain axios with no sign-in handling: a visitor has no account (same as the public marketplace calls)
    return (await axios.get('/public/home', { baseURL: API_BASE_URL })).data
  },
  async getBrandSettings() {
    return (await sharedClient.get('/admin/brand-settings')).data
  },
  async saveBrandSettings(changes: Record<string, string>) {
    return (await sharedClient.put('/admin/brand-settings', { changes })).data
  },
  async getHomeOptions() {
    return (await sharedClient.get('/admin/home-options')).data
  },
  async saveHomeOptions(changes: Record<string, string>) {
    return (await sharedClient.put('/admin/home-options', { changes })).data
  },
  async getHomeLiveCounts(): Promise<{ data: Record<string, number> }> {
    return (await sharedClient.get('/admin/home-live-counts')).data
  },
  async listHomeTestimonials(): Promise<{ data: HomeTestimonial[] }> {
    return (await sharedClient.get('/admin/home-testimonials')).data
  },
  async createHomeTestimonial(t: Partial<HomeTestimonial>): Promise<{ data: HomeTestimonial }> {
    return (await sharedClient.post('/admin/home-testimonials', t)).data
  },
  async updateHomeTestimonial(id: string, t: Partial<HomeTestimonial>): Promise<{ data: HomeTestimonial }> {
    return (await sharedClient.put(`/admin/home-testimonials/${id}`, t)).data
  },
  async deleteHomeTestimonial(id: string) {
    return (await sharedClient.delete(`/admin/home-testimonials/${id}`)).data
  },
}
