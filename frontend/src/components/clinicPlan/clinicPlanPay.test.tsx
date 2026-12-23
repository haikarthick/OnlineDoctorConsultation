import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import ClinicPlanPay from './ClinicPlanPay'
import ClinicPlanPayments from './ClinicPlanPayments'

/** VPR-112 / 114: the owner sees what the server will charge, pays in demo mode, and a closed window is said in words. */
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string, o?: Record<string, unknown>) => (o && Object.keys(o).length ? `${k}:${JSON.stringify(o)}` : k) }) }))
vi.mock('../../context/SettingsContext', () => ({ useSettings: () => ({ formatDate: (d: string) => `D:${String(d).slice(0, 10)}`, formatCurrency: (n: number) => `Rs${n}` }) }))

const quote = vi.fn(); const start = vi.fn(); const confirm = vi.fn(); const invoice = vi.fn()
const api = { getClinicPlanQuote: (...a: unknown[]) => quote(...a), startClinicPlanCheckout: (...a: unknown[]) => start(...a), confirmClinicPlanCheckout: (...a: unknown[]) => confirm(...a), getClinicPlanInvoice: (...a: unknown[]) => invoice(...a) }
vi.mock('../../services/api', () => ({ default: new Proxy({}, { get: (_t, k: string) => (api as any)[k] }) }))

const plan = { id: 'p1', name: 'Clinic' }
beforeEach(() => {
  vi.clearAllMocks()
  quote.mockResolvedValue({ data: { price: 999, creditUsed: 150, taxPercent: 18, taxAmount: 152.82, amount: 1001.82 } })
  start.mockResolvedValue({ data: { paid: false, checkoutId: 'k1', mode: 'demo', gatewayOrderId: 'demo_order_1', amount: 1001.82 } })
  confirm.mockResolvedValue({ data: { paid: true, view: { endsAt: '2027-01-23' } } })
})

describe('ClinicPlanPay', () => {
  it('shows price, credit, GST and the total from the server, then pays and reports the end date', async () => {
    const onPaid = vi.fn()
    render(<ClinicPlanPay hospitalId="h1" plan={plan} cycle="monthly" onClose={vi.fn()} onPaid={onPaid} />)
    expect(await screen.findByText('Rs999')).toBeTruthy()
    expect(screen.getByText('- Rs150')).toBeTruthy()
    expect(screen.getByText('Rs152.82')).toBeTruthy()
    expect(quote).toHaveBeenCalledWith('h1', 'p1', 'monthly')
    fireEvent.click(screen.getByText(/clinicPlan.payButton/))
    await waitFor(() => expect(onPaid).toHaveBeenCalled())
    expect(start).toHaveBeenCalledWith('h1', 'p1', 'monthly')
    expect(confirm).toHaveBeenCalledWith('h1', 'k1', { gatewayOrderId: 'demo_order_1' })
    expect(onPaid.mock.calls[0][1]).toContain('D:2027-01-23')
  })

  it('when credit covers it all, the button says so and no gateway opens', async () => {
    quote.mockResolvedValue({ data: { price: 999, creditUsed: 999, taxPercent: 18, taxAmount: 0, amount: 0 } })
    start.mockResolvedValue({ data: { paid: true, view: { endsAt: '2027-01-23' } } })
    const onPaid = vi.fn()
    render(<ClinicPlanPay hospitalId="h1" plan={plan} cycle="monthly" onClose={vi.fn()} onPaid={onPaid} />)
    fireEvent.click(await screen.findByText('clinicPlan.payCovered'))
    await waitFor(() => expect(onPaid).toHaveBeenCalled())
    expect(confirm).not.toHaveBeenCalled()
  })

  it('a refusal from the server is shown in words, never as a code', async () => {
    start.mockRejectedValue({ response: { status: 409, data: { success: false, message: 'Paying in the app is switched off just now.', error: { code: 'DESK_PLAN_ONLINE_OFF' } } } })
    render(<ClinicPlanPay hospitalId="h1" plan={plan} cycle="monthly" onClose={vi.fn()} onPaid={vi.fn()} />)
    fireEvent.click(await screen.findByText(/clinicPlan.payButton/))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).not.toMatch(/409|status code/)
  })
})

describe('ClinicPlanPayments', () => {
  it('lists plan payments and opens a plan invoice with its lines worded on the screen', async () => {
    invoice.mockResolvedValue({ data: { invoiceNumber: 'SUB/2026-27/00001', issuer: { name: 'waytovet Platform' }, recipient: { name: 'Asha Clinic' },
      lines: [{ kind: 'plan', plan: 'Clinic', cycle: 'monthly', description: 'x', amount: 999 }, { kind: 'credit', description: 'y', amount: -150 }],
      subtotal: 849, taxAmount: 152.82, total: 1001.82, taxRate: 18, sacCode: '998599', issuedAt: '2026-12-23' } })
    render(<ClinicPlanPayments hospitalId="h1" payments={[{ id: 'y1', paidAt: '2026-12-23', cycle: 'monthly', amount: 1001.82, creditUsed: 150, mode: 'online', until: '2027-01-23', plan: 'Clinic', invoiceId: 'i1', invoiceNumber: 'SUB/2026-27/00001' }]} />)
    expect(screen.getByText('clinicPlan.paymentsTitle')).toBeTruthy()
    fireEvent.click(screen.getByText('clinicPlan.invoice'))
    expect(await screen.findByText('clinicPlan.lineCredit')).toBeTruthy()
    expect(screen.getByText(/clinicPlan.linePlan/)).toBeTruthy()
    expect(invoice).toHaveBeenCalledWith('h1', 'i1')
  })

  it('shows nothing when the clinic has no plan payments', () => {
    const { container } = render(<ClinicPlanPayments hospitalId="h1" payments={[]} />)
    expect(container.innerHTML).toBe('')
  })
})
