import { sharedClient } from '../core'

export const medicalRecordsApi = {
  // ─── Prescriptions ────────────────────────────────────────
  async createPrescription(data: {
    consultationId?: string; petOwnerId?: string; animalId?: string;
    medications: { name: string; dosage: string; frequency: string; duration: string; instructions?: string }[];
    instructions: string; validUntil?: string; diagnosis?: string; followUpDate?: string; courseStartOn?: string
  }) {
    const response = await sharedClient.post('/prescriptions', data)
    return response.data
  },

  /** The pharmacist's review(s) of a prescription: decision, reason or suggested change, who and when. */
  async prescriptionReviews(id: string) {
    const response = await sharedClient.get(`/prescriptions/${id}/reviews`)
    return response.data
  },

  async getPrescription(id: string) {
    const response = await sharedClient.get(`/prescriptions/${id}`)
    return response.data
  },

  async getMyPrescriptions(params?: { limit?: number; offset?: number }) {
    const response = await sharedClient.get('/prescriptions/me', { params })
    return response.data
  },

  async listGroupPrescriptions(groupId: string, params?: { limit?: number; offset?: number }) {
    const response = await sharedClient.get(`/prescriptions/group/${groupId}`, { params })
    return response.data
  },

  async getPrescriptionsByAnimal(animalId: string, params?: { limit?: number; offset?: number }) {
    const response = await sharedClient.get(`/prescriptions/animal/${animalId}`, { params })
    return response.data
  },

  async getVetPharmacyStats() {
    const response = await sharedClient.get('/vet/pharmacy-stats')
    return response.data
  },

  async getConsultationsByAnimal(animalId: string, params?: { limit?: number; offset?: number }) {
    const response = await sharedClient.get(`/consultations/animal/${animalId}`, { params })
    return response.data
  },

  async getPrescriptionsByConsultation(consultationId: string) {
    const response = await sharedClient.get(`/prescriptions/consultation/${consultationId}`)
    return response.data
  },

  async deactivatePrescription(id: string, body?: { lastDoseOn?: string | null; noDoseGiven?: boolean }) {
    const response = await sharedClient.put(`/prescriptions/${id}/deactivate`, body || {})
    return response.data
  },

  async listPatients(params?: { limit?: number; search?: string }) {
    const response = await sharedClient.get('/prescriptions/patients', { params })
    return response.data
  },

  // ─── Veterinary Certificates ──────────────────────────────
  async createCertificate(data: {
    certificateType: string; animalId?: string; petOwnerId?: string;
    consultationId?: string; bookingId?: string; enterpriseId?: string;
    examinationDate?: string; clinicalFindings?: string; diagnosis?: string;
    treatmentSummary?: string; recommendations?: string;
    vaccinationDetails?: object; travelDetails?: object;
    breedingDetails?: object; valuationDetails?: object; movementDetails?: object; herdDetails?: object;
    groupId?: string; cycleId?: string;
    validUntil?: string; notes?: string;
  }) {
    const response = await sharedClient.post('/certificates', data)
    return response.data
  },

  async getMyCertificates(params?: { limit?: number; offset?: number; type?: string; status?: string; animalId?: string; search?: string }) {
    const response = await sharedClient.get('/certificates/me', { params })
    return response.data
  },

  async getCertificate(id: string) {
    const response = await sharedClient.get(`/certificates/${id}`)
    return response.data
  },

  async getCertificatesByAnimal(animalId: string) {
    const response = await sharedClient.get(`/certificates/animal/${animalId}`)
    return response.data
  },

  async updateCertificate(id: string, data: {
    examinationDate?: string; clinicalFindings?: string; diagnosis?: string;
    treatmentSummary?: string; recommendations?: string;
    vaccinationDetails?: object; travelDetails?: object;
    breedingDetails?: object; valuationDetails?: object; movementDetails?: object; herdDetails?: object;
    groupId?: string; cycleId?: string;
    validUntil?: string; notes?: string; animalId?: string; petOwnerId?: string; consultationId?: string;
  }) {
    const response = await sharedClient.put(`/certificates/${id}`, data)
    return response.data
  },

  async issueCertificate(id: string) {
    const response = await sharedClient.put(`/certificates/${id}/issue`)
    return response.data
  },

  async revokeCertificate(id: string, reason: string) {
    const response = await sharedClient.put(`/certificates/${id}/revoke`, { reason })
    return response.data
  },

  async deleteCertificate(id: string) {
    const response = await sharedClient.delete(`/certificates/${id}`)
    return response.data
  },

  // ─── Animals ──────────────────────────────────────────────
  async createAnimal(data: Record<string, unknown>) {
    const response = await sharedClient.post('/animals', data)
    return response.data
  },

  async getAnimal(id: string) {
    const response = await sharedClient.get(`/animals/${id}`)
    return response.data
  },

  async listAnimals(params?: { limit?: number; offset?: number; view?: string; ownerId?: string }) {
    const response = await sharedClient.get('/animals', { params })
    return response.data
  },

  async bulkImportAnimals(animals: Record<string, unknown>[], enterpriseId?: string) {
    const response = await sharedClient.post('/animals/bulk-import', { animals, ...(enterpriseId ? { enterpriseId } : {}) })
    return response.data
  },

  async searchAnimalByUniqueId(uid: string) {
    const response = await sharedClient.get('/animals/search/by-uid', { params: { uid } })
    return response.data
  },

  /** The owner records that the animal has died, or corrects it. */
  async setAnimalDied(id: string, data: { died: boolean; date?: string }) {
    const response = await sharedClient.put(`/animals/${id}/life-status`, data)
    return response.data
  },

  /** Handing an animal to a new owner (VPR-056): the owner's side. */
  async animalHandover(id: string) {
    const response = await sharedClient.get(`/animals/${id}/handover`)
    return response.data
  },

  async startAnimalHandover(id: string) {
    const response = await sharedClient.post(`/animals/${id}/handover`, {})
    return response.data
  },

  async cancelAnimalHandover(id: string) {
    const response = await sharedClient.delete(`/animals/${id}/handover`)
    return response.data
  },

  /** The new owner's side: the code is the proof. */
  async previewAnimalHandover(code: string) {
    const response = await sharedClient.post('/animal-handovers/preview', { code })
    return response.data
  },

  async acceptAnimalHandover(code: string) {
    const response = await sharedClient.post('/animal-handovers/accept', { code })
    return response.data
  },

  async updateAnimal(id: string, data: Record<string, unknown>) {
    const response = await sharedClient.put(`/animals/${id}`, data)
    return response.data
  },

  async deleteAnimal(id: string) {
    const response = await sharedClient.delete(`/animals/${id}`)
    return response.data
  },

  // ─── Vet Profiles ─────────────────────────────────────────
  async getMyVetProfile() {
    const response = await sharedClient.get('/vet-profiles/me')
    return response.data
  },

  async listVets(params?: {
    limit?: number; offset?: number; specialization?: string;
    language?: string; acceptsEmergency?: string; availableOnly?: string;
    minRating?: number; minFee?: number; maxFee?: number;
    search?: string; sortBy?: string; sortOrder?: string;
    /** admin only: also vets whose registration is not checked yet (HP-035) */
    includeUnchecked?: string;
  }) {
    const response = await sharedClient.get('/vet-profiles', { params })
    return response.data
  },

  async getVetProfile(userId: string) {
    const response = await sharedClient.get(`/vet-profiles/${userId}`)
    return response.data
  },

  async updateVetProfile(data: Record<string, unknown>) {
    const response = await sharedClient.put('/vet-profiles', data)
    return response.data
  },

  // ─── Medical Records ──────────────────────────────────────
  /**
   * A record has ONE subject: animalId OR groupId. Group records carry the batch facts
   * (head count treated, affected, mortality) - a 5,000-bird flock is one record, not 5,000.
   */
  async createMedicalRecord(data: { recordType: string; title: string; content: string; animalId?: string; groupId?: string; cycleId?: string; eventDate?: string; headCountTreated?: number; affectedCount?: number; mortalityCount?: number; consultationId?: string; veterinarianId?: string; severity?: string; medications?: any[]; attachments?: any[]; isConfidential?: boolean; followUpDate?: string; tags?: string[]; userId?: string }) {
    const response = await sharedClient.post('/medical-records', data)
    return response.data
  },

  /** Admin, Medical records, Clinic visits (VPR-161) */
  async adminListClinicVisits(params?: { search?: string; limit?: number; offset?: number }) {
    const response = await sharedClient.get('/admin/clinic-visits', { params })
    return response.data?.data
  },

  async listMedicalRecords(params?: { limit?: number; offset?: number; animalId?: string; groupId?: string; recordType?: string; status?: string; severity?: string; search?: string }) {
    const response = await sharedClient.get('/medical-records', { params })
    return response.data
  },

  async getMedicalRecord(id: string) {
    const response = await sharedClient.get(`/medical-records/${id}`)
    return response.data
  },

  /** A saved record is never edited in place: it is corrected by an addendum (a new dated note on the record). */
  async listRecordAddenda(recordId: string) {
    const response = await sharedClient.get(`/medical-records/${recordId}/addenda`)
    return response.data
  },

  async addRecordAddendum(recordId: string, note: string) {
    const response = await sharedClient.post(`/medical-records/${recordId}/addenda`, { note })
    return response.data
  },

  async deleteMedicalRecord(id: string) {
    const response = await sharedClient.delete(`/medical-records/${id}`)
    return response.data
  },

  async getMedicalStats(params?: { animalId?: string }) {
    const response = await sharedClient.get('/medical-records/stats', { params })
    return response.data
  },

  async getMedicalAuditLog(params?: { recordId?: string; recordType?: string; action?: string; limit?: number; offset?: number }) {
    const response = await sharedClient.get('/medical-records/audit', { params })
    return response.data
  },

  // ─── Vaccinations ─────────────────────────────────────────
  /** animalId OR groupId - see createMedicalRecord. */
  async createVaccination(data: { animalId?: string; groupId?: string; cycleId?: string; headCountTreated?: number; vaccineName: string; dateAdministered: string; vaccineType?: string; batchNumber?: string; manufacturer?: string; nextDueDate?: string; siteOfAdministration?: string; dosage?: string; reactionNotes?: string; certificateNumber?: string }) {
    const response = await sharedClient.post('/vaccinations', data)
    return response.data
  },

  async listVaccinations(animalId: string, params?: { limit?: number; offset?: number }) {
    const response = await sharedClient.get(`/vaccinations/animal/${animalId}`, { params })
    return response.data
  },

  /** A wrong vaccination is marked "entered by mistake" (reason required); it stays in the history but leaves counts and the passport. */
  async markVaccinationMistake(id: string, reason: string) {
    const response = await sharedClient.post(`/vaccinations/${id}/mistake`, { reason })
    return response.data
  },

  // ─── One animal, two records (VPR-049) ─────────────────────
  async getMergeSuggestions() {
    return (await sharedClient.get('/animal-merge/suggestions')).data?.data || []
  },
  async mergeAnimals(keepId: string, otherId: string, confirmNetworks = false) {
    return (await sharedClient.post(`/animals/${keepId}/merge`, { otherId, confirmNetworks })).data
  },
  async dismissMerge(animalId: string, otherId: string) {
    return (await sharedClient.post(`/animals/${animalId}/merge/dismiss`, { otherId })).data
  },

  // ─── Weight History ───────────────────────────────────────
  async addWeight(data: { animalId: string; weight: number; unit?: string; notes?: string }) {
    const response = await sharedClient.post('/weight-history', data)
    return response.data
  },

  async listWeightHistory(animalId: string, params?: { limit?: number }) {
    const response = await sharedClient.get(`/weight-history/animal/${animalId}`, { params })
    return response.data
  },

  // ─── Allergies ────────────────────────────────────────────
  async createAllergy(data: { animalId: string; allergen: string; reaction?: string; severity?: string; identifiedDate?: string; notes?: string }) {
    const response = await sharedClient.post('/allergies', data)
    return response.data
  },

  async listAllergies(animalId: string) {
    const response = await sharedClient.get(`/allergies/animal/${animalId}`)
    return response.data
  },

  async markAllergyMistake(id: string, reason: string) {
    const response = await sharedClient.post(`/allergies/${id}/mistake`, { reason })
    return response.data
  },

  // ─── Lab Results ──────────────────────────────────────────
  async createLabResult(data: { animalId: string; testName: string; testDate: string; testCategory?: string; resultValue?: string; normalRange?: string; unit?: string; status?: string; interpretation?: string; labName?: string; isAbnormal?: boolean; notes?: string }) {
    const response = await sharedClient.post('/lab-results', data)
    return response.data
  },

  async listLabResults(animalId: string, params?: { limit?: number; offset?: number }) {
    const response = await sharedClient.get(`/lab-results/animal/${animalId}`, { params })
    return response.data
  },

  async updateLabResult(id: string, data: Record<string, unknown>) {
    const response = await sharedClient.put(`/lab-results/${id}`, data)
    return response.data
  },

  // ─── Medical Timeline ────────────────────────────────────
  async getAnimalTimeline(animalId: string, params?: { limit?: number; types?: string; dateFrom?: string; dateTo?: string }) {
    const response = await sharedClient.get(`/timeline/animal/${animalId}`, { params })
    return response.data
  },

  // ─── Notifications ────────────────────────────────────────
  async listNotifications(params?: { limit?: number; offset?: number; unreadOnly?: boolean }) {
    const response = await sharedClient.get('/notifications', { params })
    return response.data
  },

  async markNotificationRead(id: string) {
    const response = await sharedClient.put(`/notifications/${id}/read`)
    return response.data
  },

  async markAllNotificationsRead() {
    const response = await sharedClient.put('/notifications/read-all')
    return response.data
  }

}
