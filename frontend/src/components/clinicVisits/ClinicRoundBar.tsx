import React, { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { businessToday } from '../../utils/businessDate'
import { useSettings } from '../../context/SettingsContext'
import { EditFieldsSheet } from '../mobile/RowActions'

export interface OpenRound { id: string; kind: 'round' | 'camp'; village: string; visitCharge: number }
interface Round extends OpenRound { roundDate: string; closedAt: string | null; households: number; receipts: number; billed: number; collected: number }

interface Props {
  hospitalId: string
  /** Bumped by the Money tab after a receipt is saved, so the round's counts stay current. */
  version: number
  /** The round now open (or none): new receipts carry it and start with its visit charge. */
  onOpenRound: (round: OpenRound | null) => void
}

/**
 * VPR-138: a village round or vaccination camp for smallholder families without a farm account. Start it before
 * leaving (it needs signal once); every receipt written while it is open is tagged to it, one receipt per household.
 * The bar shows the households seen and the money billed and collected; ending it stops tagging.
 */
const ClinicRoundBar: React.FC<Props> = ({ hospitalId, version, onOpenRound }) => {
  const { t } = useTranslation()
  const { formatCurrency, formatDate } = useSettings()
  const [rounds, setRounds] = useState<Round[]>([])
  const [starting, setStarting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      const list: Round[] = (await apiService.listClinicRounds(hospitalId)).data || []
      setRounds(list)
      const open = list.find(r => !r.closedAt) || null
      onOpenRound(open ? { id: open.id, kind: open.kind, village: open.village, visitCharge: open.visitCharge } : null)
    } catch { /* the Money tab works without rounds */ }
  }, [hospitalId, onOpenRound])
  useEffect(() => { void load() }, [load, version])

  const open = rounds.find(r => !r.closedAt) || null
  const past = rounds.filter(r => r.closedAt).slice(0, 5)

  const start = async (v: Record<string, string>) => {
    setError('')
    try {
      await apiService.startClinicRound(hospitalId, { kind: v.kind || 'round', village: v.village, roundDate: v.roundDate || undefined, visitCharge: v.visitCharge === '' ? 0 : Number(v.visitCharge), notes: v.notes || undefined })
      setStarting(false)
      await load()
    } catch (err) { setError(userMessage(err, 'clinicDesk.actionFailed')) }
  }
  const end = async () => {
    if (!open) return
    setBusy(true); setError('')
    try { await apiService.closeClinicRound(hospitalId, open.id); await load() } catch (err) { setError(userMessage(err, 'clinicDesk.actionFailed')) } finally { setBusy(false) }
  }

  const sums = (r: Round) => t('clinicVisits.round.sums', { households: r.households, billed: formatCurrency(r.billed), collected: formatCurrency(r.collected) })

  return (
    <section className="cv-round" aria-label={t('clinicVisits.round.title')}>
      <div className="cv-round-head">
        {open ? (
          <>
            <p className="cv-round-title">
              <strong>{t(open.kind === 'camp' ? 'clinicVisits.round.campAt' : 'clinicVisits.round.roundAt', { village: open.village })}</strong>{' '}
              · {formatDate(open.roundDate)} · {sums(open)}
            </p>
            <button type="button" className="cd-action" disabled={busy} onClick={end}>{busy ? '⏳' : t('clinicVisits.round.end')}</button>
          </>
        ) : (
          <>
            <p className="cv-round-title">{t('clinicVisits.round.none')}</p>
            <button type="button" className="cd-action" onClick={() => setStarting(true)}>{t('clinicVisits.round.start')}</button>
          </>
        )}
      </div>
      {error && <p className="cd-note is-error" role="alert">{error}</p>}
      {past.length > 0 && (
        <details>
          <summary>{t('clinicVisits.round.past')}</summary>
          <ul className="cv-round-past">
            {past.map(r => (
              <li key={r.id}>
                {t(r.kind === 'camp' ? 'clinicVisits.round.campAt' : 'clinicVisits.round.roundAt', { village: r.village })} · {formatDate(r.roundDate)} · {sums(r)}
              </li>
            ))}
          </ul>
        </details>
      )}
      <EditFieldsSheet open={starting} title={t('clinicVisits.round.start')} onClose={() => setStarting(false)} onSave={start}
        fields={[
          { key: 'kind', label: t('clinicVisits.round.kind'), type: 'select', required: true, options: [{ value: 'round', label: t('clinicVisits.round.kindRound') }, { value: 'camp', label: t('clinicVisits.round.kindCamp') }] },
          { key: 'village', label: t('clinicVisits.round.village'), type: 'text', required: true },
          { key: 'roundDate', label: t('clinicVisits.date'), type: 'date', required: true },
          { key: 'visitCharge', label: t('clinicVisits.round.chargeLabel'), type: 'number', step: '1', hint: t('clinicVisits.round.chargeHint') },
          { key: 'notes', label: t('clinicVisits.round.notes'), type: 'textarea' },
        ]}
        initial={{ kind: 'round', village: '', roundDate: businessToday(), visitCharge: '', notes: '' }} />
    </section>
  )
}

export default ClinicRoundBar
