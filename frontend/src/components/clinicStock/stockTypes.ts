export const STOCK_UNITS = ['tablet', 'capsule', 'ml', 'mg', 'g', 'ampoule', 'vial', 'dose', 'bottle', 'piece']
export const STOCK_KINDS = ['medicine', 'vaccine', 'diet', 'supplement'] as const

export interface StockBatch { id: string; itemId: string; batch?: string | null; quantity: number; expiry?: string | null; openedOn?: string | null; discardOn?: string | null; supplier?: string | null; expired: boolean; soon: boolean }
export interface StockItem {
  id: string; name: string; genericName?: string | null; strength?: string | null; unit: string; kind: typeof STOCK_KINDS[number]; price: number; taxRate: number; lowAt: number
  packName?: string | null; unitsPerPack?: number | null; daysAfterOpening?: number | null; controlled: boolean; milkDays?: number | null; meatDays?: number | null; manufacturer?: string | null
  left: number; low: boolean; soon: boolean; batches: StockBatch[]
}
export interface StockMove { id: string; kind: string; change: number; batch?: string | null; reason?: string | null; at: string; by?: string; receiptNo?: number | null }
