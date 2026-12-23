import React, { useCallback, useEffect, useState } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import './PublicPageSettings.css'

/**
 * The vet's own public page switch (VPR-121): on by default, off in one tap; the address to share; the districts a vet with no
 * clinic consults for (VPR-126); and, if waytovet support took the page down, the reason in plain words (VPR-128).
 */
interface Mine { slug: string; on: boolean; districts: string[]; verified: boolean; downReason?: string | null; downAt?: string | null }

const VetPublicPageSettings: React.FC = () => {
  const { t } = useTranslation()
  const [mine, setMine] = useState<Mine | null>(null)
  const [districts, setDistricts] = useState('')
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [loadError, setLoadError] = useState('')

  const load = useCallback(async () => {
    setLoadError('')
    try {
      const res = await apiService.getMyPublicPage()
      setMine(res.data)
      setDistricts((res.data?.districts || []).join(', '))
    } catch (err) {
      setLoadError(userMessage(err, 'publicPages.settings.loadFailed'))
    }
  }, [])
  useEffect(() => { load() }, [load])

  const save = async (patch: { on?: boolean; districts?: string[] }) => {
    setBusy(true); setNote(null)
    try {
      const res = await apiService.setMyPublicPage(patch)
      setMine(res.data)
      setNote({ kind: 'ok', text: t('publicPages.settings.saved') })
    } catch (err) {
      setNote({ kind: 'error', text: userMessage(err, 'publicPages.settings.failed') })
    } finally { setBusy(false) }
  }

  if (loadError) return <div className="module-card pps-root"><p className="pps-note is-error" role="alert">{loadError}</p><button type="button" className="module-btn" onClick={load}>{t('publicPages.retry')}</button></div>
  if (!mine) return null
  const url = `${window.location.origin}/vet/${mine.slug}`
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setNote({ kind: 'ok', text: t('publicPages.settings.copied') }) } catch { /* the address is shown to copy by hand */ }
  }

  return (
    <section className="module-card pps-root" aria-labelledby="pps-vet-title">
      <h3 id="pps-vet-title">{t('publicPages.settings.title')}</h3>
      <p className="pps-help">{t('publicPages.settings.hint')}</p>
      {mine.downAt && <p className="pps-note is-warning" role="status">{t('publicPages.settings.takenDown', { reason: mine.downReason || '' })}</p>}
      {!mine.verified && <p className="pps-note" role="status">{t('publicPages.settings.notVerified')}</p>}
      <label className="pps-toggle">
        <input type="checkbox" checked={mine.on} disabled={busy} onChange={e => save({ on: e.target.checked })} />
        {t('publicPages.settings.on')}
      </label>
      <p className="pps-help">{mine.on && mine.verified && !mine.downAt ? t('publicPages.settings.live') : !mine.on ? t('publicPages.settings.off') : ''}</p>
      <div className="pps-link">
        <span className="pps-label">{t('publicPages.settings.link')}</span>
        <code className="pps-url">{url}</code>
        <span className="pps-actions">
          <button type="button" className="module-btn" onClick={copy}>{t('publicPages.settings.copy')}</button>
          <a className="module-btn" href={`/vet/${mine.slug}`} target="_blank" rel="noopener noreferrer">{t('publicPages.settings.open')}</a>
        </span>
      </div>
      <div className="module-form-group">
        <label className="module-label" htmlFor="pps-districts">{t('publicPages.settings.districts')}</label>
        <input id="pps-districts" className="module-input" value={districts} maxLength={600} onChange={e => setDistricts(e.target.value)} />
        <p className="pps-help">{t('publicPages.settings.districtsHint')}</p>
        <button type="button" className="module-btn primary" disabled={busy}
          onClick={() => save({ districts: districts.split(',').map(d => d.trim()).filter(Boolean) })} {...viewOnlyLock()}>{t('publicPages.settings.save')}</button>
      </div>
      {note && <p className={`pps-note${note.kind === 'error' ? ' is-error' : ''}`} role={note.kind === 'error' ? 'alert' : 'status'}>{note.text}</p>}
    </section>
  )
}

export default VetPublicPageSettings
