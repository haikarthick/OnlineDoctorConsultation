import { sharedClient } from '../core'

/** The medicine shelf of a clinic outside a hospital network (backend routes/clinic-stock.routes.ts). */
export const clinicStockApi = {
  async getClinicStock(hospitalId: string) {
    return (await sharedClient.get(`/hospitals/${hospitalId}/stock`)).data
  },
  async addClinicStockItem(hospitalId: string, data: Record<string, unknown>) {
    return (await sharedClient.post(`/hospitals/${hospitalId}/stock`, data)).data
  },
  async changeClinicStockItem(hospitalId: string, itemId: string, data: Record<string, unknown>) {
    return (await sharedClient.put(`/hospitals/${hospitalId}/stock/${itemId}`, data)).data
  },
  async receiveClinicStock(hospitalId: string, itemId: string, data: Record<string, unknown>) {
    return (await sharedClient.post(`/hospitals/${hospitalId}/stock/${itemId}/receive`, data)).data
  },
  async adjustClinicStock(hospitalId: string, itemId: string, data: Record<string, unknown>) {
    return (await sharedClient.post(`/hospitals/${hospitalId}/stock/${itemId}/adjust`, data)).data
  },
  async openClinicStockBatch(hospitalId: string, itemId: string, batchId: string) {
    return (await sharedClient.post(`/hospitals/${hospitalId}/stock/${itemId}/batches/${batchId}/open`, {})).data
  },
  async removeClinicStockItem(hospitalId: string, itemId: string) {
    return (await sharedClient.post(`/hospitals/${hospitalId}/stock/${itemId}/remove`, {})).data
  },
  async getClinicStockHistory(hospitalId: string, itemId: string) {
    return (await sharedClient.get(`/hospitals/${hospitalId}/stock/${itemId}/history`)).data
  },
  async getMyClinicVaccines() {
    return (await sharedClient.get('/my/clinic-vaccines')).data
  },
  async getClinicStockForAnimal(hospitalId: string, animalId: string) {
    return (await sharedClient.get(`/hospitals/${hospitalId}/stock/for-animal`, { params: { animal: animalId } })).data
  },
}
