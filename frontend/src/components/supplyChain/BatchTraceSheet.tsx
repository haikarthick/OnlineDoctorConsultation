import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { BottomSheet } from '../mobile/BottomSheet'
import { userMessage } from '../../utils/userMessage'
import { appLocale } from '../../utils/appLocale'
import { pickField } from '../../utils/recordForm'

interface Props {
  open: boolean
  batchId: string | null
  onClose: () => void
  enterpriseId?: string
  /** May this person add a step? */
  mayRecord?: boolean
  onRecorded?: () => void
}

/** The steps a buyer can be shown; each is one tap, dated now. */
const STEPS = ['collected', 'chilled', 'processed', 'packed', 'dispatched', 'delivered']

/**
 * "Where has this batch been?" - the chain of custody of one product batch: every recorded step, who recorded it,
 * and whether someone verified it. Read-only; opened from the batch list on the Supply Chain screen.
 */
export const BatchTraceSheet: React.FC<Props> = ({ open, batchId, onClose, enterpriseId, mayRecord, onRecorded }) => {
  const { t } = useTranslation()
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [added, setAdded] = useState(0)
  const [adding, setAdding] = useState(false)
  const [place, setPlace] = useState('')
  const [stepNote, setStepNote] = useState('')

  const addStep = async (type: string) => {
    setAdding(true); setError('')
    try {
      await apiService.createTraceabilityEvent(enterpriseId!, { enterpriseId, batchId, eventType: type, title: t(`supplyChain.steps.${type}`), location: place.trim() || undefined, description: stepNote.trim() || undefined })
      setPlace(''); setStepNote('')
      setAdded(n => n + 1)
      onRecorded?.()
    } catch (err) { setError(userMessage(err, 'common.failedToSave')) } finally { setAdding(false) }
  }

  useEffect(() => {
    setPlace(''); setStepNote('')
  }, [open, batchId])

  useEffect(() => {
    if (!open || !batchId) return
    let active = true
    setLoading(true); setError(''); setData(null)
    apiService.getBatchTraceability(batchId)
      .then((res: any) => { if (active) setData(res?.data || null) })
      .catch((err: unknown) => { if (active) setError(userMessage(err, 'recordActions.supplyChain.traceFailed')) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [open, batchId, added])

  const steps: any[] = data?.chainOfCustody || []
  return (
    <BottomSheet open={open} title={t('recordActions.supplyChain.traceTitle', { batch: pickField(data?.batch, 'batchNumber') || '' })} onClose={onClose}>
      <div className="record-sheet">
        {loading && <p className="record-sheet-text" role="status">{t('recordActions.loading')}</p>}
        {error && <div className="record-sheet-error" role="alert">{error}</div>}
        {data && mayRecord && enterpriseId && (
          <>
            <label className="record-text-field">
              <span>{t('supplyChain.stepPlace')}</span>
              <input className="form-input" maxLength={500} value={place} onChange={e => setPlace(e.target.value)} />
            </label>
            <label className="record-text-field">
              <span>{t('supplyChain.stepNote')}</span>
              <input className="form-input" maxLength={2000} value={stepNote} onChange={e => setStepNote(e.target.value)} />
            </label>
            <div className="chip-select-chips">
              {STEPS.map(s => <button key={s} type="button" className="choice-chip" disabled={adding} onClick={() => { void addStep(s) }}>+ {t(`supplyChain.steps.${s}`)}</button>)}
            </div>
          </>
        )}
        {data && !error && (
          <>
            <p className="record-sheet-text">
              {t('recordActions.supplyChain.traceSummary', { steps: data.totalEvents ?? steps.length, verified: data.verificationCount ?? 0 })}
            </p>
            {steps.length === 0 ? (
              <p className="record-sheet-text">{t('recordActions.supplyChain.traceEmpty')}</p>
            ) : (
              <ol className="trace-list">
                {steps.map((ev, i) => (
                  <li key={ev.id || i} className="trace-step">
                    <strong>{ev.title}</strong>
                    <span className="trace-meta">
                      {t(`supplyChain.eventTypeNames.${pickField(ev, 'eventType')}`, { defaultValue: String(pickField(ev, 'eventType') || '') })}
                      {pickField(ev, 'eventDate') ? ` · ${new Date(pickField(ev, 'eventDate')).toLocaleDateString(appLocale())}` : ''}
                      {ev.location ? ` · ${ev.location}` : ''}
                    </span>
                    {ev.description && <span className="trace-meta">{ev.description}</span>}
                    <span className="trace-meta">
                      {pickField(ev, 'recordedByName') ? t('recordActions.supplyChain.recordedBy', { name: pickField(ev, 'recordedByName') }) : ''}
                      {' '}
                      {pickField(ev, 'verifiedBy') ? t('recordActions.supplyChain.verified') : t('recordActions.supplyChain.unverified')}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </>
        )}
        <div className="record-sheet-buttons">
          <button type="button" className="btn-secondary" onClick={onClose}>{t('recordActions.close')}</button>
        </div>
      </div>
    </BottomSheet>
  )
}
