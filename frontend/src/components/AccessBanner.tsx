import React, { useEffect, useRef, useState } from 'react'
import apiService from '../services/api'
import { ACCESS_ENDED, ACCESS_REFUSED, accessInfo, backToAdmin, startLeaving } from '../utils/accessSession'
import { VIEW_ONLY_REASON_ID } from '../hooks/useViewOnly'
import './AccessBanner.css'

const pad = (n: number) => String(n).padStart(2, '0')

/**
 * The red band on EVERY screen while an admin has a person's account open (view as is blue). Mounted once in the shared Layout, so no role gets a
 * special version. Only an admin ever sees it, so it is English. "End now" closes the session and returns to the admin Users screen.
 */
export const AccessBanner: React.FC = () => {
  const info = accessInfo()
  const bar = useRef<HTMLDivElement>(null)
  const [left, setLeft] = useState(() => (info ? new Date(info.expiresAt).getTime() - Date.now() : 0))

  // Ask the server whether the session is still live; its real end time wins over the stored one.
  useEffect(() => {
    if (!info) return
    apiService.accessSession().then((r: any) => {
      const end = r?.data?.expiresAt
      if (end) setLeft(new Date(end).getTime() - Date.now())
    }).catch(() => { /* the request layer marks an ended session, and the banner below says so */ })
  }, [info?.sessionId])

  useEffect(() => {
    if (!info) return
    document.title = `${info.mode === 'act' ? 'ACTING AS' : 'VIEWING'} ${info.person.firstName} - waytovet`
    document.documentElement.classList.add('has-access-banner')
    const fit = () => document.documentElement.style.setProperty('--access-banner-h', `${bar.current?.offsetHeight || 56}px`)
    fit()
    window.addEventListener('resize', fit)
    const t = window.setInterval(() => { setLeft(new Date(info.expiresAt).getTime() - Date.now()); fit() }, 1000)
    return () => { window.clearInterval(t); window.removeEventListener('resize', fit); document.documentElement.classList.remove('has-access-banner') }
  }, [info?.sessionId])

  // Any change this session may not make is explained here, on every screen, so no button is ever silent.
  const [refused, setRefused] = useState('')
  const [endedNow, setEndedNow] = useState(() => !!info?.endedAt)
  useEffect(() => {
    const say = (e: Event) => setRefused(String((e as CustomEvent).detail || ''))
    const over = () => { setEndedNow(true); setRefused('') }
    window.addEventListener(ACCESS_REFUSED, say)
    window.addEventListener(ACCESS_ENDED, over)
    return () => { window.removeEventListener(ACCESS_REFUSED, say); window.removeEventListener(ACCESS_ENDED, over) }
  }, [])

  if (!info) return null
  const end = async () => {
    if (!startLeaving()) return
    try { await apiService.accessEnd() } catch { /* the session may already be over */ }
    backToAdmin()
  }
  const expired = left <= 0 || endedNow
  const mins = Math.max(0, Math.floor(left / 60000)); const secs = Math.max(0, Math.floor((left % 60000) / 1000))
  const name = `${info.person.firstName} ${info.person.lastName}`.trim()
  return (
    <div ref={bar} className={`access-banner${info.mode === 'view' ? ' access-banner--view' : ''}`} role="status" aria-live="polite">
      <span className="access-banner__text" id={info.mode === 'view' ? VIEW_ONLY_REASON_ID : undefined}>
        {info.mode === 'act'
          ? `Admin ${info.adminFirstName} is acting as ${name}.`
          : `Admin ${info.adminFirstName} is viewing ${name}'s account, read only.`}
        {' '}
        {expired ? (endedNow ? 'This session has ended, so nothing more is saved. What you typed stays on screen: copy anything you need, then go back to admin.' : 'This session has ended.') : <>Ends in <span className="access-banner__time">{pad(mins)}:{pad(secs)}</span>.</>}
      </span>
      <button type="button" className="access-banner__end" onClick={end}>{expired ? 'Back to admin' : 'End now'}</button>
      {refused && <span className="access-banner__refused" role="alert">{refused}</span>}
    </div>
  )
}

export default AccessBanner
