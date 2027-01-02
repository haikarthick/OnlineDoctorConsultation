import apiService from '../services/api'
import { runGatewayFlow } from './gatewayCheckout'

/**
 * Runs the full grooming payment: creates a gateway checkout, then either auto-confirms (demo)
 * or opens the Razorpay widget and confirms on success. Resolves with the confirmation result
 * (incl. invoiceNumber) or rejects/aborts. The gateway mechanics are shared (utils/gatewayCheckout).
 */
export async function payGroomingOrderFlow(orderId: string, deposit = false): Promise<any> {
  const res = await apiService.createGroomingCheckout(orderId, deposit)
  return runGatewayFlow(res?.data || res, (body) => apiService.confirmGroomingPayment(orderId, body), { name: 'waytovet Grooming', description: 'Grooming & Spa service' })
}

/**
 * Pays an order's outstanding balance - the remainder after a deposit, or extra work the customer
 * approved mid-service. Same gateway mechanics, different endpoints and its own payments row.
 */
export async function payGroomingBalanceFlow(orderId: string): Promise<any> {
  const res = await apiService.createGroomingBalanceCheckout(orderId)
  return runGatewayFlow(res?.data || res, (body) => apiService.confirmGroomingBalancePayment(orderId, body), { name: 'waytovet Grooming', description: 'Grooming balance due' })
}
