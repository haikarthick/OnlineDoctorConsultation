import React, { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { useSettings } from '../../context/SettingsContext'
import { useMasterData } from '../../context/MasterDataContext'
import './clinicDesk.css'

interface Recheck { animalId: string; name: string; species?: string; due: string; late: boolean; ownerFirstName?: string; remindedAt?: string | null }
const SHOWN = 5
const REMIND_AGAIN_MS = 3 * 86400000

/** Animals the vet asked to see again and has not seen since (VPR-096). Nothing is shown when nobody is due. */
const RechecksPanel: React.FC = () => {
  const { t } = useTranslation()
  const { formatDate } = useSettings()
  const { speciesLabel } = useMasterData()
  const [rows, setRows] = useState<Recheck[]>([])
  const [all, setAll] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      const res = await apiService.getRechecks()
      setRows(res.data || [])
    } catch (err) { setError(userMessage(err, 'clinicDesk.loadFailed')) }
  }, [])
  useEffect(() => { load() }, [load])

  const remind = async (r: Recheck) => {
    setBusy(r.animalId); setError('')
    try { await apiService.remindRecheck(r.animalId); await load() }
    catch (err) { setError(userMessage(err, 'clinicDesk.actionFailed')) }
    finally { setBusy('') }
  }

  if (!rows.length && !error) return null
  return (
    <section className="cd-panel" aria-label={t('clinicDesk.recheckTitle')}>
      <h2 className="cd-title">{t('clinicDesk.recheckTitle')}</h2>
      <p className="cd-help">{t('clinicDesk.recheckHelp')}</p>
      {error && <p className="cd-note is-error" role="alert">{error}</p>}
      <ul className="cd-list">
        {(all ? rows : rows.slice(0, SHOWN)).map(r => (
          <li key={r.animalId} className="cd-row">
            <div className="cd-who">
              <strong>{r.name}</strong>{r.ownerFirstName ? ` · ${r.ownerFirstName}` : ''}
              {r.species && <span className="cd-line">{speciesLabel(r.species, t)}</span>}
              <span className={`cd-line${r.late ? ' is-late' : ''}`}>{t(r.late ? 'clinicDesk.recheckLate' : 'clinicDesk.recheckDue', { date: formatDate(r.due) })}</span>
              {r.remindedAt && <span className="cd-line">{t('clinicDesk.reminded', { date: formatDate(r.remindedAt) })}</span>}
            </div>
            {!(r.remindedAt && Date.now() - new Date(r.remindedAt).getTime() < REMIND_AGAIN_MS) && (
              <button type="button" className="cd-action" disabled={!!busy} onClick={() => remind(r)}>{busy === r.animalId ? '⏳' : t('clinicDesk.remind')}</button>
            )}
          </li>
        ))}
      </ul>
      {!all && rows.length > SHOWN && <button type="button" className="cd-more" onClick={() => setAll(true)}>{t('clinicDesk.showAll', { count: rows.length })}</button>}
    </section>
  )
}

export default RechecksPanel
