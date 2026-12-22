import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import './Practice.css'

/**
 * VPR-024: a vet who works at more than one practice says where they are working; what they write is stamped with it. A booked
 * appointment at a clinic always counts for that clinic. Shown only when there is a choice to make.
 */
interface Practice { id: string; name: string; city?: string | null; own: boolean }

const WorkingPracticePicker: React.FC = () => {
  const { t } = useTranslation()
  const [list, setList] = useState<Practice[]>([])
  const [chosen, setChosen] = useState<string>('')
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    apiService.getMyPractices().then(r => { if (!live) return; setList(r.data?.practices || []); setChosen(r.data?.workingPracticeId || '') })
      .catch(() => { /* no choice is shown; records keep the usual practice */ })
    return () => { live = false }
  }, [])
  if (list.length < 2) return null

  const change = async (id: string) => {
    setBusy(true); setNote(null)
    try {
      const r = await apiService.setWorkingPractice(id || null)
      setChosen(r.data?.workingPracticeId || '')
      const name = list.find(p => p.id === id)?.name
      setNote({ kind: 'ok', text: name ? t('clinicDesk.practice.saved', { name }) : t('clinicDesk.practice.savedAuto') })
    } catch (err) {
      setNote({ kind: 'error', text: userMessage(err, 'clinicDesk.practice.failed') })
    } finally { setBusy(false) }
  }

  return (
    <div className="pl-root pl-picker">
      <label htmlFor="pl-working">{t('clinicDesk.practice.label')}</label>
      <select id="pl-working" value={chosen} disabled={busy} onChange={e => change(e.target.value)}>
        <option value="">{t('clinicDesk.practice.auto')}</option>
        {list.map(p => <option key={p.id} value={p.id}>{p.name}{p.city ? `, ${p.city}` : ''}</option>)}
      </select>
      <p className="pl-help">{t('clinicDesk.practice.hint')}</p>
      {note && <p className={`pl-note${note.kind === 'error' ? ' is-error' : ''}`} role={note.kind === 'error' ? 'alert' : 'status'}>{note.text}</p>}
    </div>
  )
}

export default WorkingPracticePicker
