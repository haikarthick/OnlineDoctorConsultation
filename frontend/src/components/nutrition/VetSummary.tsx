import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'

/** The vet's AI-written feeding summary (NUT-082). Asked for by a tap, shown beside the records, never saved. */
export const VetSummary: React.FC<{ animalId: string }> = ({ animalId }) => {
  const { t, i18n } = useTranslation()
  const [text, setText] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  const ask = async () => {
    setBusy(true); setNote('')
    try {
      const res: any = await apiService.nutritionVetSummary(animalId, (i18n.language || 'en').slice(0, 2))
      if (res?.data?.text) setText(res.data.text)
      else setNote(t('nutrition.vetSummary.none'))
    } catch (err) {
      setNote(userMessage(err, 'nutrition.vetSummary.none'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="nutri-preview">
      {text ? (
        <>
          <p role="status">{text}</p>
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
