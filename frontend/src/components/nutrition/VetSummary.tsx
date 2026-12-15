import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'

export type SummaryArea = 'body' | 'plan' | 'fed' | 'alerts'
interface Line { area: SummaryArea | null; text: string }

/** The vet's AI-written feeding summary (NUT-082). Asked for by a tap, each line links to its records, never saved. */
export const VetSummary: React.FC<{ animalId: string; onOpen: (area: SummaryArea) => void }> = ({ animalId, onOpen }) => {
  const { t, i18n } = useTranslation()
  const [lines, setLines] = useState<Line[]>([])
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  const ask = async () => {
    setBusy(true); setNote('')
    try {
      const res: any = await apiService.nutritionVetSummary(animalId, (i18n.language || 'en').slice(0, 2))
      if (res?.data?.lines?.length) setLines(res.data.lines)
      else setNote(t('nutrition.vetSummary.none'))
    } catch (err) {
      setNote(userMessage(err, 'nutrition.vetSummary.none'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="nutri-preview">
      {lines.length ? (
        <>
          <ul className="nutri-list" role="status">
            {lines.map((l, i) => (
              <li key={i} className="nutri-list-row">
                <span className="nutri-list-main">{l.text}</span>
                {l.area && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpen(l.area as SummaryArea)}>
                    {t(`nutrition.vetSummary.see.${l.area}`)}
                  </button>
                )}
              </li>
            ))}
          </ul>
          <p className="nutri-list-meta">{t('nutrition.vetSummary.label')}</p>
        </>
      ) : (
        <>
          <p className="nutri-list-meta">{t('nutrition.vetSummary.sends')}</p>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => { void ask() }}>
            {busy ? t('nutrition.vetSummary.working') : t('nutrition.vetSummary.button')}
          </button>
          {note && <p className="nutri-note is-warning" role="status">{note}</p>}
        </>
      )}
    </div>
  )
}

export default VetSummary
