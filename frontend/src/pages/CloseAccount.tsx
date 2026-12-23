import React, { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import apiService from '../services/api'
import { useAuth } from '../context/AuthContext'
import { userMessage } from '../utils/userMessage'
import { useFormErrors, FormField, required, type FormSchema } from '../forms'
import ErasureRequestSection from '../components/account/ErasureRequestSection'
import './ModulePage.css'

interface Blocker { kind: string; count: number; link: string }

/**
 * "Close my account" (VPR-221). One task, one screen: what will happen, anything still open (each with the screen that clears it),
 * then password and confirm. Closing only archives the account: nothing is deleted. Every role except admin uses this one screen.
 */
const CloseAccount: React.FC = () => {
  const { t } = useTranslation()
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const [blockers, setBlockers] = useState<Blocker[] | null>(null)
  const [error, setError] = useState('')
  const [password, setPassword] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [downloading, setDownloading] = useState(false)

  const schema: FormSchema = { password: { label: t('accountArchive.password'), rules: [required(t('accountArchive.password'))] } }
  const form = useFormErrors(schema, { password })

  useEffect(() => {
    if (user?.role === 'admin') { navigate('/settings', { replace: true }); return }
    apiService.accountCloseCheck()
      .then((r: any) => setBlockers(Array.isArray(r?.data?.blockers) ? r.data.blockers : []))
      .catch((err: unknown) => { setError(userMessage(err, 'accountArchive.downloadFailed')); setBlockers([]) })
  }, [user?.role, navigate])

  const close = async () => {
    if (busy || !form.validate()) return
    setBusy(true); setError('')
    try {
      await apiService.accountClose(password, reason.trim() || undefined)
      setDone(true)
    } catch (err) {
      setError(userMessage(err, 'accountArchive.downloadFailed'))
      apiService.accountCloseCheck().then((r: any) => setBlockers(Array.isArray(r?.data?.blockers) ? r.data.blockers : [])).catch(() => undefined)
    } finally { setBusy(false) }
  }

  const download = async () => {
    if (downloading) return
    setDownloading(true); setError('')
    try {
      const r: any = await apiService.accountExport()
      const blob = new Blob([JSON.stringify(r?.data ?? r, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url; a.download = 'my-waytovet-data.json'; a.click()
      URL.revokeObjectURL(url)
    } catch (err) { setError(userMessage(err, 'accountArchive.downloadFailed')) }
    finally { setDownloading(false) }
  }

  if (done) {
    return (
      <div className="module-page">
        <div className="module-content">
          <div className="settings-section" role="status">
            <h1>{t('accountArchive.doneTitle')}</h1>
            <p>{t('accountArchive.doneBody')}</p>
            <button type="button" className="btn btn-primary" onClick={() => { void logout() }}>{t('accountArchive.doneButton')}</button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="module-page">
      <div className="module-header"><h1>{t('accountArchive.title')}</h1></div>
      <div className="module-content">
        <div className="settings-section">
          <h2>{t('accountArchive.whatTitle')}</h2>
          <p>{t('accountArchive.what')}</p>
          <p>{t('accountArchive.why')}</p>
          <p>{t('accountArchive.next')}</p>
          <p>{t('accountArchive.downloadHelp')}</p>
          <button type="button" className="btn btn-outline" disabled={downloading} onClick={download}>
            {downloading ? t('accountArchive.downloading') : t('accountArchive.download')}
          </button>
        </div>

        {error && <div className="alert alert-error" role="alert">{error}</div>}

        {blockers === null ? (
          <div className="settings-section" role="status">{t('accountArchive.checking')}</div>
        ) : blockers.length > 0 ? (
          <div className="settings-section">
            <h2>{t('accountArchive.blockedTitle')}</h2>
            <p>{t('accountArchive.blockedIntro')}</p>
            <ul>
              {blockers.map(b => (
                <li key={b.kind}>
                  {t(`accountArchive.blockers.${b.kind}`, { count: b.count })}{' '}
                  <Link to={b.link}>{t('accountArchive.fix')}</Link>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="settings-section">
            <FormField form={form} name="password" label={t('accountArchive.password')} required>
              {p => <input {...p} className="form-input" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} />}
            </FormField>
            <p className="si-9a3b1c05">{t('accountArchive.passwordHelp')}</p>
            <div className="form-group">
              <label htmlFor="close-reason">{t('accountArchive.reason')}</label>
              <textarea id="close-reason" className="form-input" rows={2} maxLength={500} value={reason} placeholder={t('accountArchive.reasonPlaceholder')} onChange={e => setReason(e.target.value)} />
            </div>
            <div className="module-actions">
              <button type="button" className="btn btn-outline" onClick={() => navigate('/settings')}>{t('accountArchive.cancel')}</button>
              <button type="button" className="btn btn-danger" disabled={busy} onClick={close}>{busy ? t('accountArchive.closing') : t('accountArchive.confirm')}</button>
            </div>
          </div>
        )}

        <ErasureRequestSection />
      </div>
    </div>
  )
}

export default CloseAccount
