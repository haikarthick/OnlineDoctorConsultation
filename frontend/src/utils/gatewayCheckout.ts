/**
 * The ONE way the app takes a payment through the gateway the server chose (demo, Razorpay test or live): grooming orders and clinic plans
 * both come through here. The server works out every amount; this only opens the gateway and hands its answer back to the server.
 */

/** The person closed the gateway window: not an error, nothing was charged. */
export class GatewayCancelled extends Error {
  constructor() { super('cancelled'); this.name = 'GatewayCancelled' }
}
/** The gateway's script could not load (offline, blocked): say so and let the person try again. */
export class GatewayUnavailable extends Error {
  constructor() { super('unavailable'); this.name = 'GatewayUnavailable' }
}

/** Loads Razorpay checkout.js once; resolves when window.Razorpay is available. */
function loadRazorpayScript(): Promise<boolean> {
  return new Promise((resolve) => {
    if ((window as any).Razorpay) return resolve(true)
    const existing = document.querySelector('script[src*="checkout.razorpay.com"]')
    if (existing) { existing.addEventListener('load', () => resolve(true)); existing.addEventListener('error', () => resolve(false)); return }
    const s = document.createElement('script')
    s.src = 'https://checkout.razorpay.com/v1/checkout.js'
    s.onload = () => resolve(true); s.onerror = () => resolve(false)
    document.body.appendChild(s)
  })
}

export interface GatewayStart { mode: string; gatewayOrderId?: string | null; checkoutPayload?: any }

/**
 * `start` is what the server answered when the checkout was made. Demo confirms at once; otherwise the Razorpay window opens and its
 * answer is confirmed on the server. Resolves with the confirm answer's data.
 */
export async function runGatewayFlow(start: GatewayStart, confirm: (body: any) => Promise<any>, labels: { name: string; description: string }): Promise<any> {
  if (start.mode === 'demo') return (await confirm({ gatewayOrderId: start.gatewayOrderId })).data
  const payload = start.checkoutPayload || {}
  const loaded = await loadRazorpayScript()
  if (!loaded || !(window as any).Razorpay || !payload.orderId) throw new GatewayUnavailable()
  return new Promise((resolve, reject) => {
    const rzp = new (window as any).Razorpay({
      key: payload.keyId, amount: payload.amountPaise, currency: payload.currency || 'INR', order_id: payload.orderId,
      name: labels.name, description: labels.description,
      handler: async (r: any) => {
        try {
          const out = await confirm({ gatewayOrderId: r.razorpay_order_id, gatewayPaymentId: r.razorpay_payment_id, gatewaySignature: r.razorpay_signature })
          resolve(out.data)
        } catch (e) { reject(e) }
      },
      modal: { ondismiss: () => reject(new GatewayCancelled()) },
      theme: { color: '#4F46E5' },
    })
    rzp.open()
  })
}
