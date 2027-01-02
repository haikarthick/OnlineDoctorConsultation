import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { useSettings } from '../../context/SettingsContext'
import { BottomSheet } from '../mobile/BottomSheet'

export interface PlanPayment { id: string; paidAt: string; cycle: string; amount: number; creditUsed: number; mode: string; until: string; plan: string; invoiceId?: string | null; invoiceNumber?: string | null }
interface Line { kind?: 'plan' | 'credit'; plan?: string; cycle?: string; description: string; amount: number }
interface Invoice {
  invoiceNumber: string; issuer: { name?: string; gstin?: string | null }; recipient: { name?: string; owner?: string; city?: string | null; address?: string | null; gstin?: string | null }
  lines: Line[]; subtotal: number; taxAmount: number; total: number; taxRate: number; sacCode: string; issuedAt: string
}
const PAGE = 6

/** The clinic's plan payments (never desk receipts) and the platform invoice of each, to print (VPR-112). */
const ClinicPlanPayments: React.FC<{ hospitalId: string; payments: PlanPayment[] }> = ({ hospitalId, payments }) => {
  const { t } = useTranslation()
  const { formatCurrency, formatDate } = useSettings()
  const [all, setAll] = useState(false)
  const [invoice, setInvoice] = useState<Invoice | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  if (!payments.length) return null

  const open = async (p: PlanPayment) => {
    if (!p.invoiceId) return
    setBusy(p.id); setError('')
    try { setInvoice((await apiService.getClinicPlanInvoice(hospitalId, p.invoiceId)).data) }
    catch (err) { setError(userMessage(err, 'clinicPlan.invoiceFailed')) }
    finally { setBusy('') }
  }
  const lineText = (l: Line) => (l.kind === 'plan'
    ? t('clinicPlan.linePlan', { plan: l.plan, period: t(l.cycle === 'annually' ? 'clinicPlan.cycleYear' : 'clinicPlan.cycleMonth') })
    : l.kind === 'credit' ? t('clinicPlan.lineCredit') : l.description)
  const shown = all ? payments : payments.slice(0, PAGE)
  return (
    <section className="cd-panel">
      <h3>{t('clinicPlan.paymentsTitle')}</h3>
      {error && <p className="cd-note is-error" role="alert">{error}</p>}
      <ul className="cd-list">
        {shown.map(p => (
          <li key={p.id} className="cd-row">
            <div className="cd-who">
              <strong>{formatDate(p.paidAt)} · {p.plan}, {t(p.cycle === 'annually' ? 'clinicPlan.cycleYear' : 'clinicPlan.cycleMonth')}</strong>
              <span className="cd-line">
                {formatCurrency(p.amount)} · {t(`clinicPlan.modes.${p.mode}`, { defaultValue: p.mode })}
                {p.creditUsed > 0 ? ` · ${t('clinicPlan.creditUsedLine', { amount: formatCurrency(p.creditUsed) })}` : ''}
              </span>
              <span className="cd-line">{t('clinicPlan.paidUntil', { date: formatDate(p.until) })}</span>
            </div>
            {p.invoiceId && <button type="button" className="cd-action" disabled={busy === p.id} onClick={() => open(p)}>{t('clinicPlan.invoice')}</button>}
          </li>
        ))}
      </ul>
      {!all && payments.length > PAGE && <button type="button" className="cd-more" onClick={() => setAll(true)}>{t('clinicPlan.showAll', { count: payments.length })}</button>}
      <BottomSheet open={!!invoice} title={invoice ? t('clinicPlan.invoiceTitle', { number: invoice.invoiceNumber }) : ''} onClose={() => setInvoice(null)}>
        {invoice && (
          <div className="record-sheet cpl-invoice">
            <p className="cd-help">{formatDate(invoice.issuedAt)}</p>
            <div className="cpl-parties">
              <div><strong>{t('clinicPlan.invoiceFrom')}</strong><span>{invoice.issuer.name}</span>{invoice.issuer.gstin && <span>GSTIN {invoice.issuer.gstin}</span>}</div>
              <div><strong>{t('clinicPlan.invoiceTo')}</strong><span>{invoice.recipient.name}</span>{invoice.recipient.owner && <span>{invoice.recipient.owner}</span>}
                {(invoice.recipient.address || invoice.recipient.city) && <span>{[invoice.recipient.address, invoice.recipient.city].filter(Boolean).join(', ')}</span>}
                {invoice.recipient.gstin && <span>GSTIN {invoice.recipient.gstin}</span>}</div>
            </div>
            <dl className="cpl-bill">
              {invoice.lines.map((l, i) => <div key={i}><dt>{lineText(l)}</dt><dd>{formatCurrency(l.amount)}</dd></div>)}
              <div><dt>{t('clinicPlan.invoiceTaxable')}</dt><dd>{formatCurrency(invoice.subtotal)}</dd></div>
              <div><dt>{t('clinicPlan.payGst', { rate: invoice.taxRate })} · SAC {invoice.sacCode}</dt><dd>{formatCurrency(invoice.taxAmount)}</dd></div>
              <div className="is-total"><dt>{t('clinicPlan.invoiceTotal')}</dt><dd>{formatCurrency(invoice.total)}</dd></div>
            </dl>
            <div className="record-sheet-buttons">
              <button type="button" className="btn-secondary" onClick={() => setInvoice(null)}>{t('clinicPlan.close')}</button>
              <button type="button" className="btn-primary" onClick={() => window.print()}>{t('clinicPlan.print')}</button>
            </div>
          </div>
        )}
      </BottomSheet>
    </section>
  )
}

export default ClinicPlanPayments
