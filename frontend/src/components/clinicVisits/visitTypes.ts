import type { RxLineWithdrawalData } from '../prescription/RxLineWithdrawal'

export const PAY_MODES = ['cash', 'upi', 'card', 'other'] as const
export const TAX_RATES = [0, 5, 12, 18, 28]

export interface VisitRow {
  id: string; receiptNo: number; visitDate: string; total: number; paid: number; due: number; cancelledAt?: string | null
  animalId?: string; animalName?: string; species?: string; ownerId: string; ownerName?: string; clinicName?: string
}
export interface VisitLine { kind: 'service' | 'medicine' | 'other'; description: string; quantity: number; unitPrice: number; amount: number; taxRate: number }
export interface VisitPayment { kind: 'payment' | 'correction'; amount: number; mode: string; reason?: string | null; recordedAt: string; recordedBy?: string }
export interface VisitMedicine { name: string; dosage?: string; frequency?: string; duration?: string; route?: string; withdrawal?: RxLineWithdrawalData | null }
export interface Receipt extends VisitRow {
  hospitalId: string; subtotal: number; discount: number; tax: number; gstin?: string | null; nextVisitDate?: string | null; notes?: string | null; cancelReason?: string | null
  broughtByName?: string | null; broughtByPhone?: string | null; broughtByRelation?: string | null; animalUniqueId?: string; earTagId?: string; vaccinesDue?: Array<{ name: string; date: string }>; familyNumber?: string | null
  letterhead?: { name?: string; tagline?: string; address?: string; phone?: string; email?: string; registrationNumber?: string; logoUrl?: string } | null
  lines: VisitLine[]; payments: VisitPayment[]; medicines: VisitMedicine[]
}

export interface DraftLine { kind: 'service' | 'medicine' | 'other'; description: string; quantity: string; unitPrice: string; taxRate: string; itemId?: string }

/** The name a shelf item shows in the receipt's picker: one string, so typing it exactly is choosing it. */
export const shelfLabel = (i: { name: string; strength?: string | null }) => (i.strength ? `${i.name} ${i.strength}` : i.name)

/** What the form shows while typing. The server works the real figures out again; both round each line to the paisa. */
export function draftTotal(lines: DraftLine[], discount: string): { subtotal: number; total: number } {
  const num = (v: string, empty: number) => (v.trim() === '' ? empty : Number(v))
  const subtotal = lines.filter(l => l.description.trim()).reduce((n, l) => n + Math.round(num(l.quantity, 1) * num(l.unitPrice, 0) * 100), 0) / 100
  return { subtotal, total: Math.round((subtotal - num(discount, 0)) * 100) / 100 }
}
