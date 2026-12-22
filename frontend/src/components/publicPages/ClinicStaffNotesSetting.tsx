import React, { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import './PublicPageSettings.css'

/**
 * VPR-035: the clinic's owner-vet decides whether the receptionist and other front-desk staff may READ what the vets and the
 * nurse wrote on the queue. Off by default; writing clinical notes stays with the vets whatever this says. Owner-only: for
 * anyone else, and for a network branch, the section is not shown.
 */
const ClinicStaffNotesSetting: React.FC<{ hospitalId: string }> = ({ hospitalId }) => {
  const { t } = useTranslation()
  const [allow, setAllow] = useState<boolean | null>(null)
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try { setAllow(!!(await apiService.getClinicStaffNotes(hospitalId)).data?.allow) } catch { setAllow(null) }
  }, [hospitalId])
  useEffect(() => { load() }, [load])
  if (allow === null) return null

  const change = async (next: boolean) => {
    setBusy(true); setNote(null)
    try {
      setAllow(!!(await apiService.setClinicStaffNotes(hospitalId, next)).data?.allow)
      setNote({ kind: 'ok', text: t('clinicDesk.staffNotes.saved') })
    } catch (err) {
      setNote({ kind: 'error', text: userMessage(err, 'clinicDesk.staffNotes.failed') })
    } finally { setBusy(false) }
  }

  return (
    <section className="module-card pps-root" aria-labelledby="pps-notes-title">
      <h3 id="pps-notes-title">{t('clinicDesk.staffNotes.title')}</h3>
      <p className="pps-help">{t('clinicDesk.staffNotes.hint')}</p>
      <label className="pps-toggle">
        <input type="checkbox" checked={allow} disabled={busy} onChange={e => change(e.target.checked)} />
        {t('clinicDesk.staffNotes.allow')}
      </label>
      {note && <p className={`pps-note${note.kind === 'error' ? ' is-error' : ''}`} role={note.kind === 'error' ? 'alert' : 'status'}>{note.text}</p>}
    </section>
  )
}

export default ClinicStaffNotesSetting
