import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { compressImage } from '../../utils/imageCompress'

const base64Of = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result).split(',')[1] || '')
  reader.onerror = () => reject(reader.error)
  reader.readAsDataURL(blob)
})
const MAX_SECONDS = 30

interface Props {
  enterpriseId: string
  /** Fills the entry. The person still checks it and taps Save. */
  onDraft: (draft: { feedId: string | null; quantityKg: number | null }) => void
}

/** "Scan label" and "Speak" above the feed entry (NUT-081). Shown only when an admin has switched it on. */
export const FeedAssist: React.FC<Props> = ({ enterpriseId, onDraft }) => {
  const { t, i18n } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const [available, setAvailable] = useState(false)
  const [agreed, setAgreed] = useState(false)
  const [state, setState] = useState<'idle' | 'listening' | 'reading'>('idle')
  const [note, setNote] = useState('')

  useEffect(() => {
    let active = true
    Promise.resolve(apiService.feedDraftAvailable?.())
      .then((res: any) => { if (active) setAvailable(!!res?.data?.available) })
      .catch(() => { /* optional helper: the entry works without it */ })
    return () => {
      active = false
      if (recorder.current?.state === 'recording') { recorder.current.onstop = null; recorder.current.stop() }
      recorder.current?.stream.getTracks().forEach(track => track.stop())
    }
  }, [])
  if (!available) return null

  const send = async (kind: 'label' | 'speech', blob: Blob) => {
    setState('reading'); setNote('')
    try {
      const res: any = await apiService.feedDraft({
        enterpriseId, kind, data: await base64Of(blob), mimeType: blob.type.split(';')[0], language: (i18n.language || 'en').slice(0, 2),
      })
      const d = res?.data
      if (d) onDraft(d)
      const got = d?.feedId || d?.quantityKg
      setNote([d?.heard ? t('farmRecords.assist.heard', { words: d.heard }) : '', t(got ? 'farmRecords.assist.check' : 'farmRecords.assist.nothing')].filter(Boolean).join(' '))
    } catch (err) {
      setNote(userMessage(err, 'farmRecords.assist.nothing'))
    } finally {
      setState('idle')
      if (input.current) input.current.value = ''
    }
  }

  const speak = async () => {
    if (state === 'listening') { recorder.current?.stop(); return }
    setNote('')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const rec = new MediaRecorder(stream)
      const parts: Blob[] = []
      rec.ondataavailable = e => parts.push(e.data)
      const limit = window.setTimeout(() => { if (rec.state === 'recording') rec.stop() }, MAX_SECONDS * 1000)
      rec.onstop = () => {
        window.clearTimeout(limit)
        stream.getTracks().forEach(track => track.stop())
        void send('speech', new Blob(parts, { type: rec.mimeType || 'audio/webm' }))
      }
      recorder.current = rec
      rec.start()
      setState('listening')
    } catch {
      setNote(t('farmRecords.assist.noMic'))
    }
  }

  return (
    <div className="record-sheet">
      <label className="newborn-toggle">
        <input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} />
        <span>{t('farmRecords.assist.consent')}</span>
      </label>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" hidden aria-label={t('farmRecords.assist.scan')}
        onChange={async e => {
          const file = e.target.files?.[0]
          if (file) await send('label', await compressImage(file, 1024, 0.8))
        }} />
      <div className="record-sheet-actions">
        <button type="button" className="btn btn-secondary" disabled={!agreed || state !== 'idle'} onClick={() => input.current?.click()}>📷 {t('farmRecords.assist.scan')}</button>
        <button type="button" className="btn btn-secondary" disabled={!agreed || state === 'reading'} onClick={() => { void speak() }}>
          🎤 {state === 'listening' ? t('farmRecords.assist.stop') : t('farmRecords.assist.speak')}
        </button>
      </div>
      {state === 'reading' && <p className="record-note" role="status">{t('farmRecords.assist.reading')}</p>}
      {note && <p className="record-note" role="status">{note}</p>}
    </div>
  )
}

export default FeedAssist
