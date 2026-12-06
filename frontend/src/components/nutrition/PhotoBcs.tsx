import React, { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { compressImage } from '../../utils/imageCompress'

const base64Of = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result).split(',')[1] || '')
  reader.onerror = () => reject(reader.error)
  reader.readAsDataURL(file)
})

interface Suggestion { score: number | null; scale: number; confidence: 'low' | 'medium' | 'high' | null }

/**
 * "Take photo" for body condition (NUT-079). The person agrees before anything is sent; the answer only fills the
 * score chips, and nothing is saved until they tap Save themselves.
 */
export const PhotoBcs: React.FC<{ animalId: string; onUse: (score: number) => void }> = ({ animalId, onUse }) => {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const [agreed, setAgreed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Suggestion | null>(null)
  const [error, setError] = useState('')

  const send = async (file: File | undefined) => {
    if (!file) return
    setBusy(true); setError(''); setResult(null)
    try {
      const small = await compressImage(file, 1024, 0.8)
      const res: any = await apiService.suggestBcsFromPhoto(animalId, await base64Of(small), small.type || 'image/jpeg')
      setResult(res?.data || null)
    } catch (err) {
      setError(userMessage(err, 'nutrition.photo.failed'))
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }

  return (
    <div className="nutri-form">
      <label className="nutri-check">
        <input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} />
        <span>{t('nutrition.photo.consent')}</span>
      </label>
      {/* The whole animal, side on, inside the frame. */}
      <svg className="nutri-photo-guide" viewBox="0 0 120 70" role="img" aria-label={t('nutrition.photo.how')}>
        <rect x="2" y="2" width="116" height="66" rx="6" fill="none" stroke="currentColor" strokeDasharray="5 4" />
        <path fill="currentColor" opacity="0.5" d="M18 30c4-6 12-8 24-8h30c8 0 12-3 17-9l8-3 7 7-3 6-7 1c-3 7-6 12-10 14l1 20h-5l-3-17H48l-4 17h-5V41c-7-1-12-3-15-6l-4 12h-3z" />
      </svg>
      <p className="nutri-hint">{t('nutrition.photo.how')}</p>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" hidden aria-label={t('nutrition.photo.take')}
        onChange={e => { void send(e.target.files?.[0]) }} />
      <button type="button" className="btn btn-secondary nutri-wide-btn" disabled={!agreed || busy} onClick={() => input.current?.click()}>
        📷 {busy ? t('nutrition.photo.checking') : t('nutrition.photo.take')}
      </button>
      {error && <p className="nutri-note is-warning" role="status">{error}</p>}
      {result && (result.score === null
        ? <p className="nutri-note is-warning" role="status">{t('nutrition.photo.unclear')}</p>
        : (
          <div className="nutri-preview" role="status">
            <p>{t('nutrition.photo.looks', { score: result.score, scale: result.scale, sure: t(`nutrition.photo.sure.${result.confidence}`) })}</p>
            <button type="button" className="btn btn-primary" onClick={() => { onUse(result.score as number); setResult(null) }}>{t('nutrition.photo.use')}</button>
          </div>
        ))}
    </div>
  )
}

export default PhotoBcs
