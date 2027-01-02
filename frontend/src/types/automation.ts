// ─── Supply Chain & Traceability ────────────────────────────
export interface ProductBatch {
  id: string
  enterpriseId: string
  batchNumber: string
  productType: string
  description?: string
  quantity: number
  unit: string
  sourceAnimalIds: string[]
  sourceGroupId?: string
  productionDate?: string
  expiryDate?: string
  qualityGrade?: string
  certifications: string[]
  currentHolder?: string
  status: 'in_production' | 'quality_check' | 'in_transit' | 'delivered' | 'recalled'
  createdAt: string
  groupName?: string
}

export interface TraceabilityEvent {
  id: string
  enterpriseId: string
  batchId?: string
  animalId?: string
  eventType: string
  title: string
  description?: string
  location?: string
  gpsLat?: number
  gpsLng?: number
  recordedBy?: string
  verifiedBy?: string
  verificationHash?: string
  metadata: Record<string, any>
  eventDate: string
  createdAt: string
  recordedByName?: string
  batchNumber?: string
  animalName?: string
}

// ─── Workforce & Tasks ──────────────────────────────────────
export interface WorkforceTask {
  id: string
  enterpriseId: string
  title: string
  description?: string
  taskType: string
  priority: 'low' | 'medium' | 'high' | 'critical'
  status: 'pending' | 'in_progress' | 'completed' | 'cancelled'
  assignedTo?: string
  createdBy: string
  locationId?: string
  animalId?: string
  groupId?: string
  checklist: { label: string; done: boolean }[]
  dueDate?: string
  startedAt?: string
  completedAt?: string
  estimatedHours?: number
  actualHours?: number
  notes?: string
  createdAt: string
  assignedToName?: string
  createdByName?: string
  animalName?: string
  groupName?: string
  locationName?: string
}

export interface ShiftSchedule {
  id: string
  enterpriseId: string
  userId: string
  shiftDate: string
  startTime: string
  endTime: string
  roleOnShift?: string
  locationId?: string
  status: 'scheduled' | 'active' | 'completed' | 'cancelled' | 'no_show'
  checkInAt?: string
  checkOutAt?: string
  notes?: string
  createdAt: string
  userName?: string
  locationName?: string
}

// ─── Report Builder ─────────────────────────────────────────
export interface ReportTemplate {
  id: string
  enterpriseId?: string
  name: string
  description?: string
  reportType: string
  config: Record<string, any>
  columns: string[]
  filters: Record<string, any>
  grouping: string[]
  isSystem: boolean
  createdBy?: string
  createdAt: string
}

export interface GeneratedReport {
  id: string
  enterpriseId: string
  templateId?: string
  name: string
  reportType: string
  format: 'json' | 'csv' | 'pdf'
  parameters: Record<string, any>
  resultData: Record<string, any>
  rowCount: number
  fileUrl?: string
  status: 'completed' | 'failed' | 'processing'
  generatedBy: string
  generatedAt: string
  expiresAt?: string
  generatedByName?: string
}

// ═══════════════════════════════════════════════════════════════
// Next-Generation Innovative Features
// ═══════════════════════════════════════════════════════════════

// ─── AI Veterinary Copilot ───────────────────────────────────
export interface AIChatSession {
  id: string
  enterpriseId?: string
  userId: string
  animalId?: string
  title: string
  contextType: 'general' | 'animal' | 'enterprise' | 'emergency'
  status: 'active' | 'archived'
  messageCount: number
  lastMessageAt?: string
  animalName?: string
  species?: string
  breed?: string
  enterpriseName?: string
  createdAt: string
  updatedAt: string
}

export interface AIChatMessage {
  id: string
  sessionId: string
  role: 'user' | 'assistant' | 'system'
  content: string
  confidence?: number
  sources?: string[]
  tokensUsed?: number
  createdAt: string
}

export interface DrugInteractionResult {
  drugs: string[]
  interactions: { drug1: string; drug2: string; severity: string; note: string }[]
  hasInteractions: boolean
}

export interface SymptomAnalysisResult {
  symptoms: string[]
  species: string
  findings: { symptom: string; response: string; confidence: number; sources: string[] }[]
  overallUrgency: string
  disclaimer: string
}

// ─── Digital Twin & Simulator ────────────────────────────────
/** The farm as its own records describe it (backend services/digitalTwin/snapshot.ts). null = not recorded yet. */
export interface FarmSnapshot {
  asOf: string
  headCount: number
  individualAnimals: number
  batchHead: number
  bySpecies: { species: string; count: number }[]
  groups: number
  locations: number
  capacity: number | null
  team: number
  workers: number
  vaccinationRecords: number
  vaccinatedHead: number
  vaccinationCoverage: number | null
  openHealthCases: number
  milkLitresPerDay: number | null
  milkDaysRecorded: number
  feedKgPerDay: number | null
  feedDaysRecorded: number
  feedStockKg: number | null
  feedDaysLeft: number | null
  avgDailyGainKg: number | null
  animalsWeighed: number
  monthlyIncome: number | null
  monthlyCost: number | null
  financeMonths: number
  netChangePerMonth: number | null
  populationEvents: number
}

export type ScenarioType = 'disease_spread' | 'resource_optimization' | 'financial_forecast' | 'capacity_planning'

export interface DigitalTwin {
  id: string
  enterpriseId: string
  name: string
  twinType: 'farm' | 'herd' | 'facility' | 'supply_chain'
  description?: string | null
  currentState: Partial<FarmSnapshot>
  syncStatus?: string | null
  lastSyncedAt?: string | null
  creatorName?: string | null
  simulationCount?: number
  createdAt: string
  updatedAt: string
}

export interface SimulationRun {
  id: string
  twinId: string
  enterpriseId: string
  name: string
  scenarioType: ScenarioType | string
  parameters: Record<string, number>
  inputState: Partial<FarmSnapshot>
  /** Only on a single plan (not in lists). */
  resultData?: {
    rows: Record<string, number | boolean | null>[]
    summary: Record<string, number | null>
    totalRows: number
    inputs?: Record<string, { value: number; source: 'records' | 'entered' | 'assumption' }>
  }
  outcomeSummary: Record<string, number | null>
  status: 'pending' | 'running' | 'completed' | 'failed'
  durationMs?: number | null
  twinName?: string | null
  createdAt: string
}

export interface DigitalTwinDashboard {
  summary: { totalTwins: number; totalSimulations: number }
  byScenarioType: { scenarioType: string; total: number }[]
  recentSimulations: SimulationRun[]
  farmNow: FarmSnapshot
  assumptions: Partial<Record<ScenarioType, Record<string, number>>>
}

