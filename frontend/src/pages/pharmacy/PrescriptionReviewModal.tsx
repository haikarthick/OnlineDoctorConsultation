import React, { useState, useEffect } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, isBlank, type FormSchema, type Rule } from '../../forms'
import client from '../../services/api/client'
import { useSettings } from '../../context/SettingsContext'
import { useMasterData } from '../../context/MasterDataContext'

import { userMessage } from '../../utils/userMessage'
import { RxLineWithdrawal, type RxLineWithdrawalData } from '../../components/prescription/RxLineWithdrawal'
import PrescriptionLineMatch, { type ReviewLine } from './PrescriptionLineMatch'
import PharmacyReviewPanel from '../../components/prescription/PharmacyReviewPanel'
interface Medication extends ReviewLine {
  dosage: string
  frequency: string
  duration: string
  route?: string
  instructions?: string
}

interface Prescription {
  id: string
  pet_name: string
  owner_name: string
  vet_name: string
  medication_names: string
  medications?: Medication[] | string
  animal_species?: string
  /** A herd or flock prescription: one prescription for the whole group, not one per animal. */
  is_group?: boolean
  head_count_treated?: number | null
  created_at: string
  review_status: string
}

interface Props {
  prescription: Prescription
  pharmacyId?: string
  onClose: () => void
  onDone: () => void
}

function parseMeds(raw: Medication[] | string | undefined): Medication[] {
  if (!raw) return []
  if (Array.isArray(raw)) return raw
  try { return JSON.parse(raw) } catch { return [] }
}

type Decision = 'approved' | 'rejected' | 'needs_clarification'

export default function PrescriptionReviewModal({ prescription, pharmacyId, onClose, onDone }: Props) {
  const { t } = useTranslation()
  const { formatDate } = useSettings()
  const { speciesLabel } = useMasterData()
  const [checks, setChecks] = useState({ dosage_ok: false, allergy_ok: false, interaction_ok: false, stock_ok: false })
  const [decision, setDecision] = useState<Decision>('approved')
  const [rejectionReason, setRejectionReason] = useState('')
  const [suggestions, setSuggestions] = useState('')
  const [findings, setFindings] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  // Treatment days and withdrawal dates come from the server's one sum (WDR-071); a pet or an unreadable answer shows nothing
  const [wLines, setWLines] = useState<RxLineWithdrawalData[] | undefined>((prescription as any).withdrawalLines)
  useEffect(() => {
    if (wLines || !(prescription as any).id) return
    let on = true
    client.get(`/prescriptions/${(prescription as any).id}`).then((r: any) => { if (on) setWLines(r?.data?.data?.withdrawalLines) }).catch(() => undefined)
    return () => { on = false }
  }, [prescription, wLines])

  const meds = parseMeds(prescription.medications)
  const allChecked = checks.dosage_ok && checks.allergy_ok && checks.interaction_ok && checks.stock_ok
  // each field is needed only for the decision that shows it
  const whenDecision = (d: Decision, key: string): Rule => (v, vals) => (vals.decision !== d || !isBlank(v) ? null : { key })
  const schema: FormSchema = {
    allChecks: { label: t('pharmacy.review.validationChecks'), rules: [whenDecision('approved', 'pharmacy.review.completeChecksFirst')] },
    rejectionReason: { label: t('pharmacy.review.rejectionReason'), rules: [whenDecision('rejected', 'pharmacy.review.provideReason')] },
    suggestions: { label: t('pharmacy.review.suggestedModifications'), rules: [whenDecision('needs_clarification', 'pharmacy.review.provideReason')] },
  }
  const rv = useFormErrors(schema, { decision, allChecks: allChecked ? 'true' : '', rejectionReason, suggestions })

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!rv.validate()) return
    setSaving(true)
    setError('')
    try {
      await client.post(`/prescriptions/${prescription.id}/review`, {
        review_status: decision,
        validation_checks: checks,
        findings: findings || null,
        rejection_reason: decision === 'rejected' ? rejectionReason : null,
        suggested_modifications: decision === 'needs_clarification' ? suggestions : null,
      })
      onDone()
    } catch (err: any) {
      setError(userMessage(err, 'common.error'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="pharm-modal-overlay" onClick={onClose}>
      <div className="pharm-modal si-74e802cf" onClick={e => e.stopPropagation()}>
        <div className="pharm-modal-header">
          <h2>🔍 {t('pharmacy.review.title')}</h2>
          <button type="button" className="pharm-modal-close" onClick={onClose} aria-label={t('common.close')}>✕</button>
        </div>

        {/* Patient summary */}
        <div className="si-acd46076">
          <div className="si-9d036184">
            <div>
              <strong>{prescription.is_group ? '🐄' : '🐾'} {prescription.pet_name}</strong>
              {prescription.is_group && <span className="pharm-badge">{prescription.head_count_treated ? t('pharmacy.review.herdBadgeCount', { count: prescription.head_count_treated }) : t('pharmacy.review.herdBadge')}</span>}
              {prescription.animal_species && <span className="si-4cb713cc">({speciesLabel(prescription.animal_species, t)})</span>}
              <br />
              <span className="si-c8a87bc3">👤 {prescription.owner_name}</span>
              {prescription.vet_name && (
                <span className="si-4a4067fd">👨‍⚕️ {prescription.vet_name}</span>
              )}
            </div>
            <div className="si-66f87a99">
              {prescription.created_at && formatDate(prescription.created_at)}
            </div>
          </div>
        </div>

        {/* Medications detail */}
        {meds.length > 0 ? (
          <div className="si-7e63ec4f">
            <p className="si-76642629">💊 {t('pharmacy.review.prescribedMedications')}</p>
            <div className="si-977f8af1">
              {meds.map((med, i) => (
                <div key={i} className="si-057eacc7">
                  <div className="si-c340846a">
                    <strong className="si-e28b1afb">{med.name}</strong>
                    <span className="si-35232631">
                      {med.dosage}
                    </span>
                  </div>
                  <div className="si-7a67cd5f">
                    {[med.frequency, med.duration, med.route].filter(Boolean).join(' · ')}
                  </div>
                  {med.instructions && (
                    <div className="si-cc217c18">
                      {med.instructions}
                    </div>
                  )}
                  <RxLineWithdrawal w={wLines?.[i]} />
                  <PrescriptionLineMatch line={med} pharmacyId={pharmacyId || undefined} />
                </div>
              ))}
            </div>
          </div>
        ) : prescription.medication_names ? (
          <div className="si-06b9a537">
            <strong>💊 </strong>{prescription.medication_names}
          </div>
        ) : null}

        <PharmacyReviewPanel prescriptionId={prescription.id} forPharmacy />

        {error && <div className="pharm-error">⚠️ {error}</div>}

        <form onSubmit={handleSubmit} noValidate>
          <RequiredLegend />
          {/* Validation checklist */}
          <FormField form={rv} name="allChecks" groupClass="pharm-form-group" label={t('pharmacy.review.validationChecks')} required>
            {p => (
            <div id={p.id} aria-invalid={p['aria-invalid']} aria-describedby={p['aria-describedby']} tabIndex={-1} className="validation-checks">
              {(['dosage_ok', 'allergy_ok', 'interaction_ok', 'stock_ok'] as const).map(key => (
                <label key={key} className="check-item si-d1a45dca">
                  <input
                    type="checkbox"
                    checked={checks[key]}
                    onChange={e => setChecks(c => ({ ...c, [key]: e.target.checked }))}
                    className="si-ceb5ec59"
                  />
                  <span className={`check-icon ${checks[key] ? 'check-ok' : 'check-fail'}`}>
                    {checks[key] ? '✅' : '⬜'}
                  </span>
                  <div>
                    <strong>{t(`pharmacy.review.checks.${key}`)}</strong>
                    <small className="si-1eb9b2b0">
                      {t(`pharmacy.review.checksNote.${key}`)}
                    </small>
                  </div>
                </label>
              ))}
            </div>
            )}
          </FormField>

          {/* Decision */}
          <div className="pharm-form-group">
            <label>{t('pharmacy.review.decision')}</label>
            <div className="si-84129df0">
              {(['approved', 'rejected', 'needs_clarification'] as Decision[]).map(d => (
                <label key={d} style={{
                  display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', flex: 1, minWidth: 140,
                  border: `2px solid ${decision === d
                    ? d === 'approved' ? '#4caf50' : d === 'rejected' ? '#f44336' : '#ff9800'
                    : '#e0e0e0'}`,
                  borderRadius: 8, padding: '10px 14px',
                  background: decision === d
                    ? d === 'approved' ? '#f1f8e9' : d === 'rejected' ? '#ffebee' : '#fff8e1'
                    : '#fff',
                  fontWeight: decision === d ? 700 : 400,
                  userSelect: 'none',
                }}>
                  <input type="radio" name="decision" value={d} checked={decision === d}
                    onChange={() => setDecision(d)} className="si-7f2e0347" />
                  {d === 'approved' ? '✅' : d === 'rejected' ? '❌' : '❓'}
                  {' '}{t(`pharmacy.review.${d}`)}
                </label>
              ))}
            </div>
          </div>

          {/* Conditional fields */}
          {decision === 'rejected' && (
            <FormField form={rv} name="rejectionReason" groupClass="pharm-form-group" label={t('pharmacy.review.rejectionReason')} required>
              {p => <textarea {...p} rows={2} value={rejectionReason} onChange={e => setRejectionReason(e.target.value)}
                placeholder={t('pharmacy.review.rejectionReasonPlaceholder')} />}
            </FormField>
          )}
          {decision === 'needs_clarification' && (
            <FormField form={rv} name="suggestions" groupClass="pharm-form-group" label={t('pharmacy.review.suggestedModifications')} required>
              {p => <textarea {...p} rows={2} value={suggestions} onChange={e => setSuggestions(e.target.value)}
                placeholder={t('pharmacy.review.suggestionsPlaceholder')} />}
            </FormField>
          )}
          {decision === 'approved' && (
            <div className="pharm-form-group">
              <label>{t('pharmacy.review.findings')}</label>
              <textarea rows={2} value={findings} onChange={e => setFindings(e.target.value)}
                placeholder={t('pharmacy.review.findingsPlaceholder')} />
            </div>
          )}

          <FormErrorSummary form={rv} />
          <div className="pharm-modal-actions">
            <button type="button" className="module-btn" onClick={onClose}>{t('common.cancel')}</button>
            <button type="submit" className="module-btn primary" disabled={saving} {...viewOnlyLock()}>
              {saving ? `⏳ ${t('common.saving')}` : t('pharmacy.review.submit')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
