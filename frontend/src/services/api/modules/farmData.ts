import { sharedClient } from '../core'

// EN-04 farm data - backend routes/farm-data.routes.ts and the Places routes in catalog-and-roles.routes.ts (migration 090).
export type Lang = 'en' | 'hi' | 'kn' | 'ml' | 'ta' | 'te'
export type Texts = Partial<Record<Lang, string | null>>

export interface ReportableDisease { id: string; name: string; otherNames: string[]; spreadsToPeople: boolean; isActive: boolean }
export interface MedicineRule { id: string; name: string; otherNames: string[]; appliesTo: 'all' | 'food'; basis: string | null; isActive: boolean }
export interface Antimicrobial { id: string; name: string; otherNames: string[]; drugClass: string; highestPriority: boolean; isActive: boolean }
/** Admin > Master Data > Protected wildlife (migration 171, backend services/WildlifeAdminService.ts) */
export interface WildlifeNoteText { locale: Lang; title: string | null; body: string | null; updatedAt: string | null }
export interface WildlifeOtherName { name: string; reason: string | null; builtIn: boolean; active: boolean }
export interface WildlifeSpecies { id: string; code: string; label: string; legalHold: string | null; isActive: boolean }
export interface WildlifeBreed { id: string; speciesId: string; speciesLabel: string; name: string; legalHold: string | null; speciesHeld: boolean; isActive: boolean }
export interface WildlifeAdminView { note: WildlifeNoteText[]; otherNames: WildlifeOtherName[]; species: WildlifeSpecies[]; breeds: WildlifeBreed[] }
export interface Place {
  code: number; name: string; labelHi: string | null; labelKn: string | null; labelMl: string | null
  labelTa: string | null; labelTe: string | null; isActive: boolean
}
export interface StatePlace extends Place { isUnionTerritory: boolean; dampMonths?: number[] | null }
export interface DistrictPlace extends Place { stateCode: number }

export interface NearPrice { ingredientId: string; pricePerKg: number; owners: number; fromMonth: string; toMonth: string }
export type PlaceNames = Pick<Place, 'name' | 'labelHi' | 'labelKn' | 'labelMl' | 'labelTa' | 'labelTe'>
export interface NearPrices { district: string | null; districtPlace?: PlaceNames | null; days: number; minOwners: number; items: NearPrice[] }

export interface FodderEntry {
  id: string; stateCode: number; state: string | null; month: number; action: 'sow' | 'buy'; season: string | null
  ingredient: { id: string; label: string; labelKey?: string | null; labelHi?: string | null; labelKn?: string | null
    labelMl?: string | null; labelTa?: string | null; labelTe?: string | null; models: string[] }
  notes: Texts; source: string; createdAt: string; withdrawnAt: string | null
}
export interface DistrictAdvice {
  id: string; stateCode: number; state: string | null; districtCode: number; district: string | null
  speciesCodes: string[]; titles: Texts; actions: Texts; source: string; sourceDate: string; peopleRisk: boolean
  validUntil: string; version: number; createdAt: string; withdrawnAt: string | null; affectsYou?: boolean; told?: number
}

export const farmDataApi = {
  // ─── Places (official LGD list) ───
  async listStates(): Promise<StatePlace[]> {
    return (await sharedClient.get('/master-data/places/states')).data?.data || []
  },
  async listDistricts(stateCode: number): Promise<DistrictPlace[]> {
    return (await sharedClient.get('/master-data/places/districts', { params: { stateCode } })).data?.data || []
  },
  async listReportableDiseases(): Promise<ReportableDisease[]> {
    return (await sharedClient.get('/master-data/reportable-diseases')).data?.data || []
  },
  async adminGetWildlife(): Promise<WildlifeAdminView> {
    return (await sharedClient.get('/admin/master-data/wildlife')).data?.data
  },
  async adminSaveWildlifeNote(data: { locale: Lang; title: string; body: string }) {
    return (await sharedClient.put('/admin/master-data/wildlife/note', data)).data
  },
  async adminSetWildlifeName(data: { name: string; reason?: string | null; active: boolean }) {
    return (await sharedClient.put('/admin/master-data/wildlife/names', data)).data
  },
  /** namesOff: the item's own other names no longer refused; stillRefused: other names of the same animal still refused */
  async adminSetWildlifeHold(data: { kind: 'species' | 'breed'; id: string; reason: string | null; note?: string | null }): Promise<{ namesOff: string[]; stillRefused: string[] }> {
    return (await sharedClient.put('/admin/master-data/wildlife/hold', data)).data?.data || { namesOff: [], stillRefused: [] }
  },
  async adminListReportableDiseases(): Promise<ReportableDisease[]> {
    return (await sharedClient.get('/admin/master-data/reportable-diseases')).data?.data || []
  },
  async adminAddReportableDisease(data: Omit<ReportableDisease, 'id' | 'isActive'>) {
    return (await sharedClient.post('/admin/master-data/reportable-diseases', data)).data
  },
  async adminUpdateReportableDisease(id: string, data: Omit<ReportableDisease, 'id' | 'name'>) {
    return (await sharedClient.put(`/admin/master-data/reportable-diseases/${id}`, data)).data
  },
  async getAntimicrobials(): Promise<Antimicrobial[]> {
    return (await sharedClient.get('/antimicrobials')).data?.data || []
  },
  async getFarmAntibiotics(enterpriseId: string) {
    return (await sharedClient.get(`/enterprises/${enterpriseId}/antibiotics`)).data?.data || null
  },
  async getAnimalAntibiotics(animalId: string) {
    return (await sharedClient.get(`/animals/${animalId}/antibiotics`)).data?.data || []
  },
  async getClinicAntibioticUse(hospitalId: string, month: string) {
    return (await sharedClient.get(`/hospitals/${hospitalId}/antibiotic-use`, { params: { month } })).data?.data
  },
  async adminListAntimicrobials(): Promise<Antimicrobial[]> {
    return (await sharedClient.get('/admin/master-data/antimicrobials')).data?.data || []
  },
  async adminAddAntimicrobial(data: Omit<Antimicrobial, 'id' | 'isActive'>) {
    return (await sharedClient.post('/admin/master-data/antimicrobials', data)).data
  },
  async adminUpdateAntimicrobial(id: string, data: Omit<Antimicrobial, 'id' | 'name'>) {
    return (await sharedClient.put(`/admin/master-data/antimicrobials/${id}`, data)).data
  },
  async adminListMedicineRules(): Promise<MedicineRule[]> {
    return (await sharedClient.get('/admin/master-data/medicine-rules')).data?.data || []
  },
  async adminAddMedicineRule(data: Omit<MedicineRule, 'id' | 'isActive'>) {
    return (await sharedClient.post('/admin/master-data/medicine-rules', data)).data
  },
  async adminUpdateMedicineRule(id: string, data: Omit<MedicineRule, 'id' | 'name'>) {
    return (await sharedClient.put(`/admin/master-data/medicine-rules/${id}`, data)).data
  },
  async adminListStates(): Promise<StatePlace[]> {
    return (await sharedClient.get('/admin/master-data/places/states')).data?.data || []
  },
  async adminListDistricts(stateCode: number): Promise<DistrictPlace[]> {
    return (await sharedClient.get('/admin/master-data/places/districts', { params: { stateCode } })).data?.data || []
  },
  async adminAddDistrict(data: { code: number; stateCode: number; name: string } & Record<string, string | number | null>) {
    return (await sharedClient.post('/admin/master-data/places/districts', data)).data
  },
  async adminUpdatePlace(kind: 'states' | 'districts', code: number, data: Record<string, string | number[] | null>) {
    return (await sharedClient.put(`/admin/master-data/places/${kind}/${code}`, data)).data
  },
  async adminSetPlaceActive(kind: 'states' | 'districts', code: number, active: boolean) {
    const op = active ? 'restore' : 'archive'
    return (await sharedClient.patch(`/admin/master-data/places/${kind}/${code}/${op}`, {})).data
  },

  // ─── What a farm sees ───
  async feedPricesNearYou(enterpriseId: string, ingredientIds: string[]): Promise<NearPrices> {
    return (await sharedClient.get(`/enterprises/${enterpriseId}/feed-prices`, { params: { ingredientIds: ingredientIds.join(',') } })).data?.data
  },
  async findFeedByBarcode(enterpriseId: string, code: string): Promise<{ code: string | null; feed: any | null }> {
    return (await sharedClient.get(`/enterprises/${enterpriseId}/feed/by-barcode`, { params: { code } })).data?.data
  },
  async farmFodderCalendar(enterpriseId: string): Promise<{ state: string | null; statePlace?: PlaceNames | null; missing: 'state' | null; items: FodderEntry[] }> {
    return (await sharedClient.get(`/enterprises/${enterpriseId}/fodder-calendar`)).data?.data
  },
  async farmDistrictAdvice(enterpriseId: string): Promise<{ district: string | null; districtPlace?: PlaceNames | null; missing: 'district' | null; items: DistrictAdvice[] }> {
    return (await sharedClient.get(`/enterprises/${enterpriseId}/district-advice`)).data?.data
  },

  // ─── Admin: farm advice ───
  async adminListFodder(stateCode?: number): Promise<FodderEntry[]> {
    return (await sharedClient.get('/admin/farm-advice/fodder', { params: stateCode ? { stateCode } : {} })).data?.data?.items || []
  },
  async adminAddFodder(data: { stateCode: number; month: number; action: 'sow' | 'buy'; ingredientId: string; season?: string | null; notes: Texts; source: string }) {
    return (await sharedClient.post('/admin/farm-advice/fodder', data)).data?.data as FodderEntry
  },
  async adminWithdrawFodder(id: string) {
    return (await sharedClient.delete(`/admin/farm-advice/fodder/${id}`)).data
  },
  async adminListOutbreaks(includeEnded = false): Promise<DistrictAdvice[]> {
    return (await sharedClient.get('/admin/farm-advice/outbreaks', { params: includeEnded ? { all: '1' } : {} })).data?.data?.items || []
  },
  async adminAddOutbreak(data: Record<string, unknown>) {
    return (await sharedClient.post('/admin/farm-advice/outbreaks', data)).data?.data as DistrictAdvice
  },
  async adminUpdateOutbreak(id: string, data: Record<string, unknown>) {
    return (await sharedClient.put(`/admin/farm-advice/outbreaks/${id}`, data)).data?.data as DistrictAdvice
  },
  async adminWithdrawOutbreak(id: string) {
    return (await sharedClient.delete(`/admin/farm-advice/outbreaks/${id}`)).data
  },

  // ─── Device keys ───
  async issueDeviceKey(sensorId: string): Promise<{ key: string; address: string }> {
    return (await sharedClient.post(`/iot/sensors/${sensorId}/key`, {})).data?.data
  },
  async stopDevice(sensorId: string) {
    return (await sharedClient.post(`/iot/sensors/${sensorId}/stop`, {})).data
  },
}
