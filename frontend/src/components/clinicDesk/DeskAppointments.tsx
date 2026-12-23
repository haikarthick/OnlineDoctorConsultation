import React, { useCallback, useEffect, useState } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { useMasterData } from '../../context/MasterDataContext'
import { businessToday } from '../../utils/businessDate'
import { useFarmOutbox } from '../../hooks/useFarmOutbox'
import { FarmOutboxBanner } from '../farmRecords/FarmOutboxBanner'
import './clinicDesk.css'

interface DeskAppointment {
  id: string; time: string; status: string; priority?: string; reason?: string; coming: boolean; checkedIn: boolean; herd: boolean
  animalId?: string; ownerId?: string; name?: string; species?: string; ownerName?: string; vetName?: string
}
const SHOWN = 8

/** Who is expected today and tomorrow, for whoever runs the desk of a clinic outside a network (VPR-095). */
const DeskAppointments: React.FC<{ hospitalId: string; onCheckedIn: () => void }> = ({ hospitalId, onCheckedIn }) => {
  const { t } = useTranslation()
  const { speciesLabel } = useMasterData()
  const [day, setDay] = useState<'today' | 'tomorrow'>('today')
  const [rows, setRows] = useState<DeskAppointment[] | null>(null)
  const [all, setAll] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [note, setNote] = useState('')

  const load = useCallback(async () => {
    try {
      const res = await apiService.getDeskAppointments(hospitalId, day)
      setRows(res.data || [])
      setError('')
    } catch (err) {
      setRows(null)
      setError(userMessage(err, 'clinicDesk.loadFailed'))
    }
  }, [hospitalId, day])
  useEffect(() => { setRows(null); load() }, [load])
  // VPR-106: a check-in made without signal waits on this phone and is sent when the signal is back
  const outbox = useFarmOutbox(() => { setNote(t('farmRecords.outbox.sent')); void load(); onCheckedIn() })
  const waiting = outbox.items.filter(i => i.kind === 'checkIn' && (i.payload as { hospitalId?: string }).hospitalId === hospitalId)
  const isWaiting = (a: DeskAppointment) => waiting.some(i => !i.error && ((i.payload as { body?: { bookingId?: string } }).body?.bookingId === a.id))

  const checkIn = async (a: DeskAppointment) => {
    setBusy(a.id); setNote('')
    const body = {
      bookingId: a.id, animalId: a.animalId || undefined, ownerId: a.animalId ? a.ownerId : undefined,
      priority: a.priority || 'normal', reason: [a.herd ? a.name : '', a.reason].filter(Boolean).join(' - '),
    }
    try {
      await apiService.checkInToQueue(hospitalId, body)
      await load()
      onCheckedIn()
    } catch (err) {
      // No answer at all (no signal) for one animal: keep it on the phone. A herd visit has no animal to tell a repeat apart, so it waits for signal.
      if (!(err as { response?: unknown })?.response && a.animalId) {
        outbox.add({ kind: 'checkIn', payload: { hospitalId, body, day: businessToday() }, label: `${a.name || a.ownerName || ''} - ${t('clinicDesk.checkIn')}` })
        setNote(t('clinicDesk.checkInSaved'))
      } else setError(userMessage(err, 'clinicDesk.actionFailed'))
    } finally {
      setBusy('')
    }
  }

  const shown = all ? rows || [] : (rows || []).slice(0, SHOWN)
  return (
    <section className="cd-panel" aria-label={t('clinicDesk.appointments')}>
      <div className="cd-head">
        <h2 className="cd-title">{t('clinicDesk.appointments')}</h2>
        <div className="cd-days" role="group">
          {(['today', 'tomorrow'] as const).map(d => (
            <button key={d} type="button" aria-pressed={day === d} className={`cd-day${day === d ? ' is-active' : ''}`} onClick={() => { setDay(d); setAll(false) }}>
              {t(`clinicDesk.${d}`)}
            </button>
          ))}
        </div>
      </div>
      {error && <p className="cd-note is-error" role="alert">{error}</p>}
      {note && <p className="cd-note" role="status">{note}</p>}
      <FarmOutboxBanner items={waiting} waiting={waiting.filter(i => !i.error).length} onSendNow={() => { void outbox.flush() }} onDiscard={outbox.discard} onRetry={outbox.retry} />
      {rows && rows.length === 0 && <p className="cd-note">{t('clinicDesk.none')}</p>}
      {shown.length > 0 && (
        <ul className="cd-list">
          {shown.map(a => (
            <li key={a.id} className="cd-row">
              <span className="cd-time">{String(a.time || '').slice(0, 5)}</span>
              <div className="cd-who">
                <strong>{a.name || a.ownerName}</strong>{a.name && a.ownerName ? ` · ${a.ownerName}` : ''}
                <span className="cd-line">
                  {[a.herd ? t('clinicDesk.herd') : a.species ? speciesLabel(a.species, t) : '', a.vetName ? `Dr ${a.vetName}` : '', a.reason].filter(Boolean).join(' · ')}
                </span>
                {a.coming
                  ? <span className="cd-coming">✓ {t('clinicDesk.coming')}</span>
                  : <span className="cd-line">{t(a.status === 'pending' ? 'clinicDesk.waitingVet' : 'clinicDesk.notAnswered')}</span>}
              </div>
              {day === 'today' && (a.checkedIn
                ? <span className="cd-coming">{t('clinicDesk.checkedIn')}</span>
                : isWaiting(a) ? <span className="cd-line">{t('clinicDesk.checkInWaiting')}</span>
                : a.status === 'confirmed' && (
                  <button type="button" className="cd-action" disabled={!!busy} onClick={() => checkIn(a)} {...viewOnlyLock()}>
                    {busy === a.id ? '⏳' : t('clinicDesk.checkIn')}
                  </button>
                ))}
            </li>
          ))}
        </ul>
      )}
      {!all && rows && rows.length > SHOWN && <button type="button" className="cd-more" onClick={() => setAll(true)}>{t('clinicDesk.showAll', { count: rows.length })}</button>}
    </section>
  )
}

export default DeskAppointments
