import { useState, useEffect, useCallback } from 'react'
import { fetchAllPages } from '../utils/fetchAllPages'
import { useTranslation } from 'react-i18next'
import apiService from '../services/api'
import { useSettings } from '../context/SettingsContext'
import './ModulePage.css'
import '../styles/modules.css'
import { appLocale } from '../utils/appLocale'
import { userMessage } from '../utils/userMessage'

/**
 * Payments & Receipts page (docs/PAYMENT_MODULE_PLAN.md §10 - patient/farmer).
 * Lists the user's payments with status and opens a printable receipt.
 */
export default function PaymentsHistory() {
  const { t } = useTranslation()
  const { formatCurrency } = useSettings()
  const [payments, setPayments] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [receipt, setReceipt] = useState<any>(null)
  const [receiptLoading, setReceiptLoading] = useState(false)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    setLoading(true); setError('')
    // U25: every payment, not only the first 50.
    fetchAllPages((limit, offset) => apiService.listPayments({ limit, offset }).then((resp: any) => {
      const data = resp?.data || resp
      const list = data?.payments || data?.items || data || []
      return Array.isArray(list) ? list : []
    }), 50)
      .then((list: any[]) => setPayments(list))
      .catch((err: unknown) => setError(userMessage(err, 'common.failedToLoad')))
      .finally(() => setLoading(false))
  }, [reload])

  const openReceipt = useCallback(async (paymentId: string) => {
    try {
      setReceiptLoading(true)
      const resp: any = await apiService.getPaymentReceipt(paymentId)
      const data = resp?.data || resp
      // §7: attach the GST invoice snapshot when one exists
      try {
        const invResp: any = await apiService.getInvoiceByPayment(paymentId)
        const inv = invResp?.data
        if (inv) data.invoice = inv
      } catch { /* invoice optional */ }
      setReceipt(data)
      setError('')
    } catch (err) { setError(userMessage(err, 'common.failedToLoad')) } finally {
      setReceiptLoading(false)
    }
  }, [])

  const statusBadge = (status: string) => {
    const colors: Record<string, { bg: string; fg: string }> = {
      completed: { bg: '#dcfce7', fg: '#15803d' },
      partially_refunded: { bg: '#fef9c3', fg: '#a16207' },
      refunded: { bg: '#dbeafe', fg: '#1d4ed8' },
      pending: { bg: '#fef3c7', fg: '#b45309' },
      created: { bg: '#f3f4f6', fg: '#6b7280' },
      expired: { bg: '#f3f4f6', fg: '#6b7280' },
      failed: { bg: '#fee2e2', fg: '#b91c1c' },
      transferred: { bg: '#ede9fe', fg: '#6d28d9' },
    }
    const c = colors[status] || colors.created
    return (
      <span style={{ background: c.bg, color: c.fg, padding: '3px 10px', borderRadius: 999, fontSize: 12, fontWeight: 600 }}>
        {t(`payment.status.${status}`, status)}
      </span>
    )
  }

  return (
    <div className="module-page">
      <div className="page-header">
        <div>
          <h1>{t('paymentsPage.title')}</h1>
          <p className="page-subtitle">{t('paymentsPage.subtitle')}</p>
        </div>
      </div>

      {error && (
        <div className="cd-note is-error" role="alert">
          <span>{error}</span>{' '}
          <button type="button" className="btn btn-sm btn-outline" onClick={() => setReload(n => n + 1)}>{t('common.retry')}</button>
        </div>
      )}
      {loading ? (
        <div className="loading-container"><div className="loading-spinner" /><p>{t('common.loading')}</p></div>
      ) : error && payments.length === 0 ? null : payments.length === 0 ? (
        <div className="si-71785fd4">
          <div className="si-fc4388e2">💳</div>
          <p>{t('paymentsPage.empty')}</p>
        </div>
      ) : (
        <div className="si-2a57fba0">
          {payments.map((p) => (
            <div key={p.id} className="si-59aaa11e">
              <div className="si-8b796880">
                <div className="si-1ad73044">
                  {formatCurrency(parseFloat(String(p.amount)))}
                  {p.paymentSource === 'pharmacy' && (
                    <span style={{ marginLeft: 8, background: '#ede9fe', color: '#6d28d9', padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 600 }}>
                      💊 {p.pharmacyName || t('paymentsPage.pharmacy')}
                    </span>
                  )}
                </div>
                <div className="si-c3b93ebb">
                  {p.createdAt ? new Date(p.createdAt).toLocaleString(appLocale()) : '-'}
                  {p.transactionId ? ` · ${p.transactionId}` : ''}
                </div>
                {parseFloat(String(p.refundAmount || 0)) > 0 && (
                  <div className="si-e55a7786">
                    {t('paymentsPage.refunded')}: {formatCurrency(parseFloat(String(p.refundAmount)))}
                  </div>
                )}
              </div>
              <div className="si-98d3a741">
                {statusBadge(p.status)}
                {['completed', 'partially_refunded', 'refunded'].includes(p.status) && (
                  <button className="btn btn-outline si-efbe533c"
                    onClick={() => openReceipt(p.id)} disabled={receiptLoading}>
                    {t('paymentsPage.viewReceipt')}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Receipt modal (print-friendly) */}
      {receipt && (
        <div className="si-9f028f26" onClick={() => setReceipt(null)}>
          <div className="si-7c046c3b" onClick={(e) => e.stopPropagation()}>
            <div className="si-9442077b">
              <h2 className="si-44087c4b">{t('paymentsPage.receiptTitle')}</h2>
              <div className="si-c3b93ebb">{receipt.transactionId || receipt.id}</div>
            </div>
            <div className="si-134fc453">
              <div className="si-34ec0bf0"><span className="si-23033f05">{t('paymentsPage.patient')}</span><strong>{receipt.patientName || '-'}</strong></div>
              {receipt.paymentSource === 'pharmacy' ? (
                <div className="si-34ec0bf0"><span className="si-23033f05">{t('paymentsPage.pharmacy')}</span><strong>{receipt.pharmacyName || '-'}</strong></div>
              ) : (
                <div className="si-34ec0bf0"><span className="si-23033f05">{t('paymentsPage.doctor')}</span><strong>{receipt.doctorName || '-'}</strong></div>
              )}
              {receipt.animalName && (
                <div className="si-34ec0bf0"><span className="si-23033f05">{t('paymentsPage.animal')}</span><strong>{receipt.animalName}</strong></div>
              )}
              {Array.isArray(receipt.medicationLines) && receipt.medicationLines.length > 0 && (
                <div className="si-34ec0bf0" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                  <span className="si-23033f05">{t('paymentsPage.medications')}</span>
                  <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                    {receipt.medicationLines.map((li: any, idx: number) => (
                      <li key={idx} style={{ fontSize: 13 }}>
                        {li.name} - {li.quantity} {li.unit} × {formatCurrency(parseFloat(String(li.unitPrice || 0)))} = <strong>{formatCurrency(parseFloat(String(li.lineTotal || 0)))}</strong>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="si-34ec0bf0"><span className="si-23033f05">{t('paymentsPage.date')}</span><strong>{receipt.paidAt ? new Date(receipt.paidAt).toLocaleString(appLocale()) : '-'}</strong></div>
              {parseFloat(String(receipt.walletAmountUsed || 0)) > 0 && (
                <div className="si-34ec0bf0"><span className="si-23033f05">{t('payment.walletApplied')}</span><strong>{formatCurrency(parseFloat(String(receipt.walletAmountUsed)))}</strong></div>
              )}
              {receipt.invoice && (
                <>
                  <div className="si-34ec0bf0">
                    <span className="si-23033f05">{t('paymentsPage.invoiceNumber')}</span>
                    <strong>{receipt.invoice.invoiceNumber}</strong>
                  </div>
                  {receipt.invoice.taxAmount > 0 && (
                    <>
                      <div className="si-34ec0bf0">
                        <span className="si-23033f05">{t('paymentsPage.taxableValue')}</span>
                        <strong>{formatCurrency(receipt.invoice.subtotal)}</strong>
                      </div>
                      <div className="si-34ec0bf0">
                        <span className="si-23033f05">GST ({receipt.invoice.taxRate}%)</span>
                        <strong>{formatCurrency(receipt.invoice.taxAmount)}</strong>
                      </div>
                    </>
                  )}
                  {receipt.invoice.taxAmount === 0 && (
                    <div className="si-a5de6cea">{t('paymentsPage.gstExempt')} · SAC {receipt.invoice.sacCode}</div>
                  )}
                </>
              )}
              <div className="si-42ea42ac">
                <strong>{t('paymentsPage.totalPaid')}</strong>
                <strong>{formatCurrency(parseFloat(String(receipt.amount)))}</strong>
              </div>
            </div>
            <div className="si-a4739118">
              <button className="btn btn-outline si-6acd75e8" onClick={() => setReceipt(null)}>{t('common.close')}</button>
              <button className="btn btn-primary si-6acd75e8" onClick={() => window.print()}>{t('paymentsPage.print')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
