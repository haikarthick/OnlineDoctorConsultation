import { useState, useEffect, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import client from '../../services/api/client'
import PrescriptionReviewModal from './PrescriptionReviewModal'
import DispensingModal from './DispensingModal'
import { useAutoRefresh } from '../../hooks/useAutoRefresh'

import { userMessage } from '../../utils/userMessage'
import { appLocale } from '../../utils/appLocale'
import { usePharmacistLock, PHARMACIST_ONLY_ID } from './usePharmacistLock'
interface Prescription {
  id: string
  pet_name: string
  owner_name: string
  vet_name: string
  medication_names: string
  created_at: string
  review_status: string
  target_pharmacy_id: string
}

interface Props {
  pharmacyId: string
  mode: 'review' | 'dispense'
  onRefresh?: () => void
}

export default function DispensingWorkflow({ pharmacyId, mode, onRefresh }: Props) {
  const { t } = useTranslation()
  const [items, setItems] = useState<Prescription[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [target, setTarget] = useState<Prescription | null>(null)

  const [sentBack, setSentBack] = useState(false)

  const load = useCallback(async () => {
    const path = mode === 'review'
      ? `/pharmacies/${pharmacyId}/pending-prescriptions${sentBack ? '?view=sent_back' : ''}`
      : `/pharmacies/${pharmacyId}/ready-for-dispensing`
    try {
      const res = await client.get(path)
      setItems(res.data || [])
      setError('')
    } catch (err: any) {
      setError(userMessage(err, 'common.error'))
    } finally {
      setLoading(false)
    }
  }, [pharmacyId, mode, sentBack])

  useEffect(() => { load() }, [load])
  useAutoRefresh('pharmacy-dispense', load, 30000)

  const handleDone = () => {
    setTarget(null)
    load()
    onRefresh?.()
  }

  const title = mode === 'review' ? t('pharmacy.review.queueTitle') : t('pharmacy.dispense.queueTitle')
  const actionLabel = mode === 'review' ? t('pharmacy.actions.review') : t('pharmacy.actions.dispense')
  const emptyMsg = mode !== 'review' ? t('pharmacy.noReadyDispense') : t(sentBack ? 'pharmacy.review.noSentBack' : 'pharmacy.noPendingReviews')
  const statusText = (s: string) => s === 'rejected' ? t('prescriptions.pharmacy.decisionRejected')
    : s === 'needs_clarification' ? t('prescriptions.pharmacy.decisionClarify')
      : s === 'approved_for_dispensing' ? t('prescriptions.pharmacy.decisionApproved') : t('pharmacy.pendingReview')
  const { lock, isPharmacist, reason } = usePharmacistLock()
  const show = (back: boolean) => { if (back !== sentBack) { setLoading(true); setItems([]); setSentBack(back) } }

  return (
    <div>
      <div className="pharmacy-card">
        <div className="pharmacy-card-header">
          <h3>{mode === 'review' ? '📋' : '✅'} {title}</h3>
        </div>
        {!isPharmacist && <p id={PHARMACIST_ONLY_ID} className="alert alert-info">{reason}</p>}
        {mode === 'review' && (
          <div className="module-tabs" role="group" aria-label={title}>
            <button type="button" className={`module-tab${sentBack ? '' : ' active'}`} aria-pressed={!sentBack} onClick={() => show(false)}>{t('pharmacy.review.viewWaiting')}</button>
            <button type="button" className={`module-tab${sentBack ? ' active' : ''}`} aria-pressed={sentBack} onClick={() => show(true)}>{t('pharmacy.review.viewSentBack')}</button>
          </div>
        )}
        {error && <div className="pharm-error">⚠️ {error}</div>}
        {loading ? (
          <p className="si-40d2db53">{t('common.loading')}</p>
        ) : items.length === 0 ? (
          <div className="pharmacy-empty"><div className="empty-icon">{mode === 'review' ? '📋' : '✅'}</div><p>{emptyMsg}</p></div>
        ) : (
          <div className="pharmacy-table-wrap">
            <table className="pharmacy-table">
              <thead>
                <tr>
                  <th>{t('pharmacy.table.patient')}</th>
                  <th>{t('pharmacy.table.owner')}</th>
                  <th>{t('pharmacy.table.vet')}</th>
                  <th>{t('pharmacy.table.medications')}</th>
                  <th>{t('pharmacy.table.date')}</th>
                  <th>{t('pharmacy.table.status')}</th>
                  <th>{t('common.action')}</th>
                </tr>
              </thead>
              <tbody>
                {items.map(rx => (
                  <tr key={rx.id}>
                    <td>{rx.pet_name || '-'}</td>
                    <td>{rx.owner_name || '-'}</td>
                    <td>{rx.vet_name || '-'}</td>
                    <td className="si-d83d7d70">{rx.medication_names || '-'}</td>
                    <td>{rx.created_at ? new Date(rx.created_at).toLocaleDateString(appLocale()) : '-'}</td>
                    <td><span className={`pharm-badge ${rx.review_status === 'pending_review' ? 'pending' : 'approved'}`}>{statusText(rx.review_status)}</span></td>
                    <td>
                      <button type="button" className="module-btn small primary" onClick={() => setTarget(rx)} {...lock}>
                        {actionLabel}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {target && mode === 'review' && (
        <PrescriptionReviewModal
          prescription={target}
          pharmacyId={pharmacyId}
          onClose={() => setTarget(null)}
          onDone={handleDone}
        />
      )}
      {target && mode === 'dispense' && (
        <DispensingModal
          prescription={target}
          pharmacyId={pharmacyId}
          onClose={() => setTarget(null)}
          onDone={handleDone}
        />
      )}
    </div>
  )
}
