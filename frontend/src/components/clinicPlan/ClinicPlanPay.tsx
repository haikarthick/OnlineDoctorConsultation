import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { useSettings } from '../../context/SettingsContext'
import { BottomSheet } from '../mobile/BottomSheet'
import { runGatewayFlow, GatewayCancelled, GatewayUnavailable } from '../../utils/gatewayCheckout'
import { viewOnlyLock } from '../../hooks/useViewOnly'

interface Quote { price: number; creditUsed: number; taxPercent: number; taxAmount: number; amount: number }
interface Props { hospitalId: string; plan: { id: string; name: string } | null; cycle: 'monthly' | 'annually'; onClose: () => void; onPaid: (view: any, message: string) => void }

/** VPR-112: the owner sees exactly what the server will charge (price, credit, GST), then pays through the platform gateway. */
const ClinicPlanPay: React.FC<Props> = ({ hospitalId, plan, cycle, onClose, onPaid }) => {
  const { t } = useTranslation()
  const { formatCurrency, formatDate } = useSettings()
  const [quote, setQuote] = useState<Quote | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const planId = plan?.id
  useEffect(() => {
    if (!planId) return
    let live = true
    setQuote(null); setError('')
    apiService.getClinicPlanQuote(hospitalId, planId, cycle)
      .then((r: any) => { if (live) setQuote(r.data) })
      .catch((err: unknown) => { if (live) setError(userMessage(err, 'clinicPlan.quoteFailed')) })
    return () => { live = false }
  }, [hospitalId, planId, cycle])

  const pay = async () => {
    if (!plan) return
    setBusy(true); setError('')
    try {
      const start = (await apiService.startClinicPlanCheckout(hospitalId, plan.id, cycle)).data
      const done = start.paid ? start : await runGatewayFlow(start, (body) => apiService.confirmClinicPlanCheckout(hospitalId, start.checkoutId, body),
        { name: 'waytovet', description: t('clinicPlan.payTitle', { plan: plan.name }) })
      const view = done.view
      onPaid(view, t('clinicPlan.paid', { plan: plan.name, date: view?.endsAt ? formatDate(view.endsAt) : '' }))
    } catch (err) {
      if (err instanceof GatewayCancelled) setError(t('clinicPlan.payCancelled'))
      else if (err instanceof GatewayUnavailable) setError(t('clinicPlan.payUnavailable'))
      else setError(userMessage(err, 'clinicPlan.failed'))
    } finally { setBusy(false) }
  }

  return (
    <BottomSheet open={!!plan} title={plan ? t('clinicPlan.payTitle', { plan: plan.name }) : ''} onClose={() => { if (!busy) onClose() }}>
      <div className="record-sheet">
        <p className="cd-help">{t(cycle === 'annually' ? 'clinicPlan.cycleYear' : 'clinicPlan.cycleMonth')}</p>
        {!quote && !error && <div className="loading-spinner" />}
        {quote && (
          <dl className="cpl-bill">
            <div><dt>{t('clinicPlan.payPrice')}</dt><dd>{formatCurrency(quote.price)}</dd></div>
            {quote.creditUsed > 0 && <div><dt>{t('clinicPlan.payCredit')}</dt><dd>- {formatCurrency(quote.creditUsed)}</dd></div>}
            <div><dt>{t('clinicPlan.payGst', { rate: quote.taxPercent })}</dt><dd>{formatCurrency(quote.taxAmount)}</dd></div>
            <div className="is-total"><dt>{t('clinicPlan.payTotal')}</dt><dd>{formatCurrency(quote.amount)}</dd></div>
          </dl>
        )}
        {error && <div className="record-sheet-error" role="alert">{error}</div>}
        <div className="record-sheet-buttons">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>{t('clinicPlan.cancel')}</button>
          {quote && (
            <button type="button" className="btn-primary" disabled={busy} onClick={pay} {...viewOnlyLock()}>
              {busy ? t('clinicPlan.paying') : quote.amount <= 0 ? t('clinicPlan.payCovered') : t('clinicPlan.payButton', { amount: formatCurrency(quote.amount) })}
            </button>
          )}
        </div>
      </div>
    </BottomSheet>
  )
}

export default ClinicPlanPay
