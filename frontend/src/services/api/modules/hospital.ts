import { sharedClient } from '../core'

export const hospitalApi = {
  // ─── Vaccine Protocols ────────────────────────────────────────
  async adminListVaccineProtocols(filters: { species?: string; category?: string; country?: string; activeOnly?: boolean } = {}) {
    const response = await sharedClient.get('/admin/vaccine-protocols', { params: filters })
    return response.data
  },
  /** VPR-135: which vet checked each plan's values, and whether it changed since. */
  async adminVaccinePlanChecks() {
    return (await sharedClient.get('/admin/vaccine-plan-checks')).data
  },
  async adminRecordVaccinePlanCheck(protocolId: string, body: { vetName: string; registration: string; checkedOn: string; note?: string }) {
    return (await sharedClient.post(`/admin/vaccine-plan-checks/${protocolId}`, body)).data
  },

  async adminCreateVaccineProtocol(data: any) {
    const response = await sharedClient.post('/admin/vaccine-protocols', data)
    return response.data
  },

  async adminUpdateVaccineProtocol(id: string, data: any) {
    const response = await sharedClient.put(`/admin/vaccine-protocols/${id}`, data)
    return response.data
  },

  async adminArchiveVaccineProtocol(id: string) {
    const response = await sharedClient.patch(`/admin/vaccine-protocols/${id}/archive`, {})
    return response.data
  },

  async adminRestoreVaccineProtocol(id: string) {
    const response = await sharedClient.patch(`/admin/vaccine-protocols/${id}/restore`, {})
    return response.data
  },

  async getVaccineProtocolChanges(id: string) {
    const response = await sharedClient.get(`/admin/vaccine-protocols/${id}/changes`)
    return response.data
  },

  async addVaccineProtocolChange(id: string, data: any) {
    const response = await sharedClient.post(`/admin/vaccine-protocols/${id}/changes`, data)
    return response.data
  },

  async listVaccineProtocols(filters: { species?: string; category?: string; activeOnly?: boolean } = {}) {
    const response = await sharedClient.get('/vaccine-protocols', { params: filters })
    return response.data
  },

  // ─── Master Data (admin CRUD) ──────────────────────────────────
  async adminListMasterSpecies() { return (await sharedClient.get('/admin/master-data/species')).data },
  async adminCreateMasterSpecies(data: any) { return (await sharedClient.post('/admin/master-data/species', data)).data },
  async adminUpdateMasterSpecies(id: string, data: any) { return (await sharedClient.put(`/admin/master-data/species/${id}`, data)).data },
  async adminArchiveMasterSpecies(id: string) { return (await sharedClient.patch(`/admin/master-data/species/${id}/archive`, {})).data },
  async adminRestoreMasterSpecies(id: string) { return (await sharedClient.patch(`/admin/master-data/species/${id}/restore`, {})).data },
  async adminDeleteMasterSpecies(id: string) { return (await sharedClient.delete(`/admin/master-data/species/${id}`)).data },

  async adminListMasterBreeds(speciesId?: string) { return (await sharedClient.get('/admin/master-data/breeds', { params: speciesId ? { speciesId } : {} })).data },
  async adminCreateMasterBreed(data: any) { return (await sharedClient.post('/admin/master-data/breeds', data)).data },
  async adminUpdateMasterBreed(id: string, data: any) { return (await sharedClient.put(`/admin/master-data/breeds/${id}`, data)).data },
  async adminArchiveMasterBreed(id: string) { return (await sharedClient.patch(`/admin/master-data/breeds/${id}/archive`, {})).data },
  async adminRestoreMasterBreed(id: string) { return (await sharedClient.patch(`/admin/master-data/breeds/${id}/restore`, {})).data },
  async adminDeleteMasterBreed(id: string) { return (await sharedClient.delete(`/admin/master-data/breeds/${id}`)).data },

  async adminListMasterAnimalClasses(speciesId?: string) { return (await sharedClient.get('/admin/master-data/animal-classes', { params: speciesId ? { speciesId } : {} })).data },
  async adminCreateMasterAnimalClass(data: any) { return (await sharedClient.post('/admin/master-data/animal-classes', data)).data },
  async adminUpdateMasterAnimalClass(id: string, data: any) { return (await sharedClient.put(`/admin/master-data/animal-classes/${id}`, data)).data },
  async adminArchiveMasterAnimalClass(id: string) { return (await sharedClient.patch(`/admin/master-data/animal-classes/${id}/archive`, {})).data },
  async adminRestoreMasterAnimalClass(id: string) { return (await sharedClient.patch(`/admin/master-data/animal-classes/${id}/restore`, {})).data },
  async adminDeleteMasterAnimalClass(id: string) { return (await sharedClient.delete(`/admin/master-data/animal-classes/${id}`)).data },

  // Farm profile: group types + record types (migration 043)
  async adminListMasterGroupTypes(params: { speciesId?: string; farmSegment?: string } = {}) { return (await sharedClient.get('/admin/master-data/group-types', { params })).data },
  async adminCreateMasterGroupType(data: any) { return (await sharedClient.post('/admin/master-data/group-types', data)).data },
  async adminUpdateMasterGroupType(id: string, data: any) { return (await sharedClient.put(`/admin/master-data/group-types/${id}`, data)).data },
  async adminArchiveMasterGroupType(id: string) { return (await sharedClient.patch(`/admin/master-data/group-types/${id}/archive`, {})).data },
  async adminRestoreMasterGroupType(id: string) { return (await sharedClient.patch(`/admin/master-data/group-types/${id}/restore`, {})).data },
  async adminDeleteMasterGroupType(id: string) { return (await sharedClient.delete(`/admin/master-data/group-types/${id}`)).data },
  async adminListMasterRecordTypes() { return (await sharedClient.get('/admin/master-data/record-types')).data },
  async adminUpdateMasterRecordType(id: string, data: any) { return (await sharedClient.put(`/admin/master-data/record-types/${id}`, data)).data },
  async adminArchiveMasterRecordType(id: string) { return (await sharedClient.patch(`/admin/master-data/record-types/${id}/archive`, {})).data },
  async adminRestoreMasterRecordType(id: string) { return (await sharedClient.patch(`/admin/master-data/record-types/${id}/restore`, {})).data },

  async adminListMasterMarketplaceCategories() { return (await sharedClient.get('/admin/master-data/marketplace/categories')).data },
  async adminCreateMasterMarketplaceCategory(data: any) { return (await sharedClient.post('/admin/master-data/marketplace/categories', data)).data },
  async adminUpdateMasterMarketplaceCategory(id: string, data: any) { return (await sharedClient.put(`/admin/master-data/marketplace/categories/${id}`, data)).data },
  async adminArchiveMasterMarketplaceCategory(id: string) { return (await sharedClient.patch(`/admin/master-data/marketplace/categories/${id}/archive`, {})).data },
  async adminRestoreMasterMarketplaceCategory(id: string) { return (await sharedClient.patch(`/admin/master-data/marketplace/categories/${id}/restore`, {})).data },
  async adminDeleteMasterMarketplaceCategory(id: string) { return (await sharedClient.delete(`/admin/master-data/marketplace/categories/${id}`)).data },

  async adminListMasterMarketplaceConditions() { return (await sharedClient.get('/admin/master-data/marketplace/conditions')).data },
  async adminCreateMasterMarketplaceCondition(data: any) { return (await sharedClient.post('/admin/master-data/marketplace/conditions', data)).data },
  async adminUpdateMasterMarketplaceCondition(id: string, data: any) { return (await sharedClient.put(`/admin/master-data/marketplace/conditions/${id}`, data)).data },
  async adminArchiveMasterMarketplaceCondition(id: string) { return (await sharedClient.patch(`/admin/master-data/marketplace/conditions/${id}/archive`, {})).data },
  async adminRestoreMasterMarketplaceCondition(id: string) { return (await sharedClient.patch(`/admin/master-data/marketplace/conditions/${id}/restore`, {})).data },
  async adminDeleteMasterMarketplaceCondition(id: string) { return (await sharedClient.delete(`/admin/master-data/marketplace/conditions/${id}`)).data },

  async getAnimalVaccineAssignments(animalId: string) {
    const response = await sharedClient.get(`/animals/${animalId}/vaccine-assignments`)
    return response.data
  },

  /** Rabies after a bite (VPR-135): the course starts on the bite date; vaccinated = had a valid rabies vaccination. */
  async startRabiesAfterBite(animalId: string, data: { biteDate: string; vaccinated: boolean }) {
    const response = await sharedClient.post(`/animals/${animalId}/rabies-after-bite`, data)
    return response.data
  },

  async assignVaccineProtocol(animalId: string, data: { protocolId: string; notes?: string }) {
    const response = await sharedClient.post(`/animals/${animalId}/vaccine-assignments`, data)
    return response.data
  },

  async waiveVaccineProtocol(animalId: string, protocolId: string, reason: string) {
    const response = await sharedClient.patch(`/animals/${animalId}/vaccine-assignments/${protocolId}/waive`, { reason })
    return response.data
  },

  async getAnimalVaccineSchedule(animalId: string) {
    const response = await sharedClient.get(`/vaccine-schedule/animal/${animalId}`)
    return response.data
  },

  async markVaccineDoseAdministered(scheduleId: string, data: { vaccinationRecordId: string; administeredAt?: string }) {
    const response = await sharedClient.patch(`/vaccine-schedule/${scheduleId}/administer`, data)
    return response.data
  },

  async getVaccinationPassport(animalId: string) {
    const response = await sharedClient.get(`/vaccination-passport/animal/${animalId}`)
    return response.data
  },

  async getGroupVaccinationPassport(groupId: string) {
    const response = await sharedClient.get(`/vaccination-passport/group/${groupId}`)
    return response.data
  },

  async getVaccinationComplianceSummary(filters: { enterpriseId?: string; species?: string } = {}) {
    const response = await sharedClient.get('/vaccination-passport/compliance-summary', { params: filters })
    return response.data
  },

  async logVaccineCertificateDownload(data: { animalId: string; vaccinationRecordId?: string; certificateType?: string; fileName?: string }) {
    const response = await sharedClient.post('/vaccine-certificate-log', data)
    return response.data
  },

  async getAnimalCertificateLogs(animalId: string) {
    const response = await sharedClient.get(`/vaccine-certificate-log/animal/${animalId}`)
    return response.data
  },


  async checkAnimalAccess(animalId: string) {
    const response = await sharedClient.get(`/animals/${animalId}/access-check`)
    return response.data
  },
  // ─── Hospital Networks ──────────────────────────────────────────
  async listHospitalNetworks(filters: { isApproved?: boolean; isActive?: boolean } = {}) {
    const response = await sharedClient.get('/hospital-networks', { params: filters })
    return response.data
  },
  async createHospitalNetwork(data: Record<string, any>) {
    const response = await sharedClient.post('/hospital-networks', data)
    return response.data
  },
  async updateHospitalNetwork(id: string, data: Record<string, any>) {
    const response = await sharedClient.put(`/hospital-networks/${id}`, data)
    return response.data
  },
  async approveHospitalNetwork(id: string) {
    const response = await sharedClient.post(`/hospital-networks/${id}/approve`)
    return response.data
  },

  async deactivateNetwork(networkId: string): Promise<any> {
    const response = await sharedClient.patch(`/hospital-networks/${networkId}/deactivate`)
    return response.data
  },
  async getNetworkAuditLogs(networkId: string, filters: { page?: number; limit?: number; recordType?: string; accessGranted?: boolean; animalId?: string } = {}) {
    const response = await sharedClient.get(`/hospital-networks/${networkId}/audit-logs`, { params: filters })
    return response.data
  },
  /**
   * Network CONFIGURATION change trail (who changed roles/members/settings),
   * distinct from getNetworkAuditLogs above which is the patient-record ACCESS
   * trail. Requires the viewAuditLogs network action.
   */
  async getNetworkSecurityAudit(networkId: string, params: { limit?: number; offset?: number } = {}) {
    const response = await sharedClient.get(`/hospital-networks/${networkId}/security-audit`, { params })
    return response.data
  },
  async getNetworkDashboard(networkId: string) {
    const response = await sharedClient.get(`/hospital-networks/${networkId}/dashboard`)
    return response.data
  },
  /** What the signed-in person may do in this network (the server's own permission matrix). */
  async getMyNetworkActions(networkId: string) {
    const response = await sharedClient.get(`/hospital-networks/${networkId}/my-actions`)
    return response.data
  },
  async listNetworkHospitals(networkId: string, limit = 100) {
    const response = await sharedClient.get(`/hospital-networks/${networkId}/hospitals`, { params: { limit } })
    return response.data
  },
  /** The public-safe profile of an approved network (no sign-in needed). */
  async getNetworkPublicProfile(networkId: string) {
    const response = await sharedClient.get(`/hospital-networks/${networkId}/public`)
    return response.data
  },
  async assignHospitalToNetwork(networkId: string, hospitalId: string) {
    const response = await sharedClient.post(`/hospital-networks/${networkId}/hospitals/${hospitalId}`)
    return response.data
  },
  async listNetworkMembers(networkId: string) {
    const response = await sharedClient.get(`/hospital-networks/${networkId}/members`)
    return response.data
  },
  async addNetworkMember(networkId: string, data: { userId: string; networkRole: string; hospitalId?: string; notes?: string; validUntil?: string }) {
    const response = await sharedClient.post(`/hospital-networks/${networkId}/members`, data)
    return response.data
  },
  async removeNetworkMember(networkId: string, userId: string) {
    const response = await sharedClient.delete(`/hospital-networks/${networkId}/members/${userId}`)
    return response.data
  },
  async updateNetworkMember(networkId: string, userId: string, data: { networkRole?: string; hospitalId?: string; department?: string }) {
    const response = await sharedClient.put(`/hospital-networks/${networkId}/members/${userId}`, data)
    return response.data
  },

  async enrollAnimalInNetwork(networkId: string, data: { animalId: string; hospitalId?: string; notes?: string }) {
    const response = await sharedClient.post(`/hospital-networks/${networkId}/enroll-animal`, data)
    return response.data
  },
  async searchNetworkPatients(networkId: string, q: string) {
    const response = await sharedClient.get(`/hospital-networks/${networkId}/search-patients`, { params: { q } })
    return response.data
  },
  async getAllEnrollments(networkId: string) {
    const response = await sharedClient.get(`/hospital-networks/${networkId}/all-enrollments`)
    return response.data
  },
  async inviteWalkInPatient(networkId: string, data: Record<string, any>) {
    const response = await sharedClient.post(`/hospital-networks/${networkId}/invite-walkin`, data)
    return response.data
  },
  /** Walk-in invitations waiting for the signed-in person (found by their own email). */
  async myWalkInInvites() {
    const response = await sharedClient.get('/hospital-networks/walkin-invites/mine')
    return response.data
  },
  /** The invitation behind a link, for the page that asks "accept?". */
  async walkInInvitePreview(token: string) {
    const response = await sharedClient.get(`/hospital-networks/walkin-invites/by-token/${encodeURIComponent(token)}`)
    return response.data
  },
  /** Accepting links the person to the hospital's invitation; it shares no animal data. */
  async acceptWalkInInvite(token: string) {
    const response = await sharedClient.post('/hospital-networks/walkin-invites/accept', { token })
    return response.data
  },
  async registerWalkInPatientDirect(networkId: string, data: {
    hospitalId: string; patientName: string; patientPhone?: string; patientEmail?: string; patientAddress?: string;
    animalName: string; animalSpecies: string; animalBreed?: string;
    animalGender?: string; animalClass?: string; animalDob?: string; animalWeight?: number;
    animalColor?: string; animalMicrochipId?: string; animalRegistrationNumber?: string;
    animalIsNeutered?: boolean | null; animalMedicalNotes?: string; animalAvatarUrl?: string;
    animalInsuranceProvider?: string; animalInsurancePolicyNumber?: string; animalInsuranceExpiry?: string;
    animalEarTagId?: string;
    reasonForVisit?: string;
    consentCollected?: boolean;
    consentMethod?: string;
  }) {
    const response = await sharedClient.post(`/hospital-networks/${networkId}/register-walkin`, data)
    return response.data
  },
  /** VPR-055: add who the owner is of an emergency animal the desk registered without one. */
  async nameEmergencyOwner(hospitalId: string, ownerId: string, data: { name: string; phone?: string; email?: string }) {
    const response = await sharedClient.put(`/hospitals/${hospitalId}/desk/emergency-owners/${ownerId}`, data)
    return response.data
  },

  async registerWalkInStandalone(hospitalId: string, data: {
    patientName: string; patientPhone?: string; patientEmail?: string; patientAddress?: string;
    animalName: string; animalSpecies: string; animalBreed?: string;
    animalGender?: string; animalClass?: string; animalDob?: string; animalWeight?: number;
    animalColor?: string; animalMicrochipId?: string; animalRegistrationNumber?: string;
    animalIsNeutered?: boolean | null; animalMedicalNotes?: string; animalAvatarUrl?: string;
    animalInsuranceProvider?: string; animalInsurancePolicyNumber?: string; animalInsuranceExpiry?: string;
    animalEarTagId?: string;
    emergency?: boolean;
  }) {
    const response = await sharedClient.post(`/hospitals/${hospitalId}/register-walkin`, data)
    return response.data
  },
  async deskLookup(hospitalId: string, q: string) {
    const response = await sharedClient.get(`/hospitals/${hospitalId}/desk/lookup`, { params: { q } })
    return response.data
  },
  // Receipts, dues and the day's money of a clinic outside a network. The clinic's own record: no platform payment is involved.
  async getClinicDay(hospitalId: string, date: string) {
    const response = await sharedClient.get(`/hospitals/${hospitalId}/visits`, { params: { date } })
    return response.data
  },
  /** The key makes a retry (a receipt sent again after the phone lost signal) safe: the server writes it once (VPR-139). */
  async createClinicReceipt(hospitalId: string, data: Record<string, unknown>, idempotencyKey?: string) {
    const response = await sharedClient.post(`/hospitals/${hospitalId}/visits`, data, idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : undefined)
    return response.data
  },
  /** VPR-138: the clinic's village rounds and vaccination camps. */
  async listClinicRounds(hospitalId: string) {
    const response = await sharedClient.get(`/hospitals/${hospitalId}/rounds`)
    return response.data
  },
  async startClinicRound(hospitalId: string, data: { kind: string; village: string; roundDate?: string; visitCharge?: number; notes?: string }) {
    const response = await sharedClient.post(`/hospitals/${hospitalId}/rounds`, data)
    return response.data
  },
  async closeClinicRound(hospitalId: string, roundId: string) {
    const response = await sharedClient.post(`/hospitals/${hospitalId}/rounds/${roundId}/close`, {})
    return response.data
  },
  async exportClinicReceipts(hospitalId: string, from: string, to: string) {
    const response = await sharedClient.get(`/hospitals/${hospitalId}/visits/export`, { params: { from, to } })
    return response.data
  },
  async getClinicDues(hospitalId: string) {
    const response = await sharedClient.get(`/hospitals/${hospitalId}/visits/dues`)
    return response.data
  },
  async remindClinicDue(hospitalId: string, ownerId: string) {
    const response = await sharedClient.post(`/hospitals/${hospitalId}/visits/dues/remind`, { ownerId })
    return response.data
  },
  async getClinicReceipt(hospitalId: string, visitId: string) {
    const response = await sharedClient.get(`/hospitals/${hospitalId}/visits/${visitId}`)
    return response.data
  },
  async addClinicPayment(hospitalId: string, visitId: string, data: { amount: number; mode: string; kind?: string; reason?: string }, idempotencyKey?: string) {
    const response = await sharedClient.post(`/hospitals/${hospitalId}/visits/${visitId}/payments`, data, idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : undefined)
    return response.data
  },
  async cancelClinicReceipt(hospitalId: string, visitId: string, reason: string) {
    const response = await sharedClient.post(`/hospitals/${hospitalId}/visits/${visitId}/cancel`, { reason })
    return response.data
  },
  async getDrugRegister(hospitalId: string, month: string) {
    const response = await sharedClient.get(`/hospitals/${hospitalId}/drug-register`, { params: { month } })
    return response.data
  },
  async addDrugEntry(hospitalId: string, data: Record<string, unknown>) {
    const response = await sharedClient.post(`/hospitals/${hospitalId}/drug-register`, data)
    return response.data
  },
  async getClinicConsents(hospitalId: string, animal: string) {
    const response = await sharedClient.get(`/hospitals/${hospitalId}/consents`, { params: { animal } })
    return response.data
  },
  async signClinicConsent(hospitalId: string, data: Record<string, unknown>) {
    const response = await sharedClient.post(`/hospitals/${hospitalId}/consents`, data)
    return response.data
  },
  async getMyClinicConsents(animal: string) {
    const response = await sharedClient.get('/my/clinic-consents', { params: { animal } })
    return response.data
  },
  /** The family's own receipts from clinics. */
  async getMyClinicReceipts(animal?: string) {
    const response = await sharedClient.get('/my/clinic-receipts', { params: { animal } })
    return response.data
  },
  async getMyClinicReceipt(visitId: string) {
    const response = await sharedClient.get(`/my/clinic-receipts/${visitId}`)
    return response.data
  },
  /** The day's appointments for the clinic desk (clinics outside a network). */
  async getDeskAppointments(hospitalId: string, day: 'today' | 'tomorrow') {
    const response = await sharedClient.get(`/hospitals/${hospitalId}/desk/appointments`, { params: { day } })
    return response.data
  },
  /** Animals this vet asked to see again and has not seen since. */
  async getRechecks() {
    const response = await sharedClient.get('/vet/rechecks')
    return response.data
  },
  async remindRecheck(recheckOf: string) {
    const response = await sharedClient.post('/vet/rechecks/remind', { recheckOf })
    return response.data
  },
  // VPR-049: other records of this patient's owner at the clinic, and asking the owner whether two are one animal
  async getClinicTwins(hospitalId: string, animalId: string) {
    return (await sharedClient.get(`/hospitals/${hospitalId}/past-patients/${animalId}/twins`)).data?.data || []
  },
  async proposeAnimalMerge(hospitalId: string, animalId: string, otherId: string, reason: string) {
    return (await sharedClient.post(`/hospitals/${hospitalId}/merge-proposals`, { animalId, otherId, reason })).data
  },
  async getPastPatients(hospitalId: string, q: string, page: number, quietMonths?: number) {
    const response = await sharedClient.get(`/hospitals/${hospitalId}/past-patients`, { params: { q, page, quietMonths: quietMonths || undefined } })
    return response.data
  },

  async exportPastPatients(hospitalId: string) {
    const response = await sharedClient.get(`/hospitals/${hospitalId}/past-patients/export`)
    return response.data
  },

  async getPastPatientRecords(hospitalId: string, animalId: string) {
    const response = await sharedClient.get(`/hospitals/${hospitalId}/past-patients/${animalId}/records`)
    return response.data
  },

  async deskCheckIn(hospitalId: string, ticket: string) {
    const response = await sharedClient.post(`/hospitals/${hospitalId}/desk/check-in`, { ticket })
    return response.data
  },
  async getAnimalAccess(animalId: string) {
    const response = await sharedClient.get(`/animals/${animalId}/access`)
    return response.data
  },
  async stopClinicAccess(animalId: string, hospitalId: string) {
    const response = await sharedClient.post(`/animals/${animalId}/clinic-visits/${hospitalId}/stop`, {})
    return response.data
  },
  async refuseClinicVisit(animalId: string, hospitalId: string) {
    const response = await sharedClient.post(`/animals/${animalId}/clinic-visits/${hospitalId}/refuse`, {})
    return response.data
  },
  async acceptEnrollment(contextId: string, consentScope?: string) {
    const response = await sharedClient.post(`/hospital-networks/enrollments/${contextId}/accept`, { consentScope })
    return response.data
  },
  async declineEnrollment(contextId: string) {
    const response = await sharedClient.post(`/hospital-networks/enrollments/${contextId}/decline`, {})
    return response.data
  },
  async getMyNetworkEnrollments() {
    const response = await sharedClient.get('/my-network-enrollments')
    return response.data
  }

}
