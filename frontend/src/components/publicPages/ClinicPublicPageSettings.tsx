import React, { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { escapeHtml } from '../../utils/escapeHtml'
import './PublicPageSettings.css'

/**
 * The clinic's public page switch for its owner-vet (VPR-122) and the counter poster (VPR-124): a QR that opens the clinic page,
 * where a family calls or picks a vet and books. Shown only for a clinic outside a hospital network.
 */
interface ClinicPage { slug: string; on: boolean; verified: boolean; downReason?: string | null; downAt?: string | null; name: string }

const ClinicPublicPageSettings: React.FC<{ hospitalId: string }> = ({ hospitalId }) => {
  const { t } = useTranslation()
  const [page, setPage] = useState<ClinicPage | null>(null)
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [hidden, setHidden] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await apiService.getClinicPublicPage(hospitalId)
      setPage(res.data)
    } catch {
      // a network branch, or someone who is not the clinic's owner-vet: the section is simply not theirs to show
      setHidden(true)
    }
  }, [hospitalId])
  useEffect(() => { load() }, [load])

  if (hidden || !page) return null
  const url = `${window.location.origin}/clinic/${page.slug}`

  const toggle = async (on: boolean) => {
    setBusy(true); setNote(null)
    try {
      const res = await apiService.setClinicPublicPage(hospitalId, on)
      setPage(res.data)
      setNote({ kind: 'ok', text: t('publicPages.settings.saved') })
    } catch (err) {
      setNote({ kind: 'error', text: userMessage(err, 'publicPages.settings.failed') })
    } finally { setBusy(false) }
  }

  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setNote({ kind: 'ok', text: t('publicPages.settings.copied') }) } catch { /* shown to copy by hand */ }
  }

  const poster = async () => {
    try {
      const qr = await import('qrcode').then(m => m.toDataURL(url, { width: 600, margin: 2 }))
      const w = window.open('', '_blank')
      if (!w) { setNote({ kind: 'error', text: t('publicPages.settings.failed') }); return }
      w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(page.name)}</title>
        <style>body{font-family:system-ui,sans-serif;text-align:center;margin:40px}h1{font-size:40px;margin:0 0 8px}h2{font-size:28px;font-weight:500;margin:0 0 24px}
        img{width:70%;max-width:420px}p{font-size:22px;margin:16px 0 0}small{display:block;margin-top:24px;font-size:16px;color:#555;word-break:break-all}</style></head>
        <body><h1>${escapeHtml(page.name)}</h1><h2>${escapeHtml(t('publicPages.clinicSettings.posterTitle'))}</h2>
        <img src="${qr}" alt=""><p>${escapeHtml(t('publicPages.clinicSettings.posterHint'))}</p><small>${escapeHtml(url)}</small>
        <script>window.onload=function(){window.print()}</script></body></html>`)
      w.document.close()
    } catch (err) {
      setNote({ kind: 'error', text: userMessage(err, 'publicPages.settings.failed') })
    }
  }

  return (
    <section className="module-card pps-root" aria-labelledby="pps-clinic-title">
      <h3 id="pps-clinic-title">{t('publicPages.clinicSettings.title')}</h3>
      <p className="pps-help">{t('publicPages.clinicSettings.hint')}</p>
      {page.downAt && <p className="pps-note is-warning" role="status">{t('publicPages.clinicSettings.takenDown', { reason: page.downReason || '' })}</p>}
      {!page.verified && <p className="pps-note" role="status">{t('publicPages.clinicSettings.notVerified')}</p>}
      <label className="pps-toggle">
        <input type="checkbox" checked={page.on} disabled={busy} onChange={e => toggle(e.target.checked)} />
        {t('publicPages.clinicSettings.on')}
      </label>
      <div className="pps-link">
        <span className="pps-label">{t('publicPages.settings.link')}</span>
        <code className="pps-url">{url}</code>
        <span className="pps-actions">
          <button type="button" className="module-btn" onClick={copy}>{t('publicPages.settings.copy')}</button>
          <a className="module-btn" href={`/clinic/${page.slug}`} target="_blank" rel="noopener noreferrer">{t('publicPages.settings.open')}</a>
          <button type="button" className="module-btn" onClick={poster}>🖨️ {t('publicPages.clinicSettings.poster')}</button>
        </span>
      </div>
      {note && <p className={`pps-note${note.kind === 'error' ? ' is-error' : ''}`} role={note.kind === 'error' ? 'alert' : 'status'}>{note.text}</p>}
    </section>
  )
}

export default ClinicPublicPageSettings
