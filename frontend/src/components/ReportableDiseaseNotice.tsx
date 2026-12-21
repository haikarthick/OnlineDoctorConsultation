import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../services/api'
import { useAuth } from '../context/AuthContext'
import { useSettings } from '../context/SettingsContext'
import { businessToday } from '../utils/businessDate'
import { findReportable } from '../utils/reportableDisease'
import type { ReportableDisease } from '../services/api/modules/farmData'
import './clinicDesk/clinicDesk.css'

let loading: Promise<ReportableDisease[]> | null = null
// kept for the visit; a failed load is tried again the next time a diagnosis is opened
const diseases = () => (loading ??= apiService.listReportableDiseases().catch(() => { loading = null; return [] }))

/** Under a diagnosis: this disease must be reported by law, to whom, and how to keep people safe (VPR-134). It never blocks saving. */
const ReportableDiseaseNotice: React.FC<{ text: string; animal?: string }> = ({ text, animal }) => {
  const { t } = useTranslation()
  const { user } = useAuth()
  const { formatDate } = useSettings()
  const [list, setList] = useState<ReportableDisease[]>([])
  const [copied, setCopied] = useState(false)
  const isVet = user?.role === 'veterinarian' // the family reads the same diagnosis; reporting is the vet's duty
  useEffect(() => { if (!isVet) return; let live = true; diseases().then(d => { if (live) setList(d) }); return () => { live = false } }, [isVet])

  const hit = isVet ? findReportable(text, list) : undefined
  useEffect(() => { setCopied(false) }, [hit?.id])
  if (!hit) return null
  const report = [
    t('reportable.reportTitle', { disease: hit.name }), `${t('reportable.date')}: ${formatDate(businessToday())}`,
    `${t('reportable.animal')}: ${animal || ''}`, `${t('reportable.findings')}: ${text.trim()}`, `${t('reportable.place')}: `, `${t('reportable.count')}: `,
    `${t('reportable.vet')}: ${[user?.firstName, user?.lastName].filter(Boolean).join(' ')}`,
  ].join('\n')
  const copy = async () => { try { await navigator.clipboard.writeText(report); setCopied(true) } catch { setCopied(false) } }
  return (
    <div className="cd-panel" role="status">
      <strong>{t('reportable.title', { disease: hit.name })}</strong>
      <p>{t('reportable.what')}</p>
      {hit.spreadsToPeople && <p>{t('reportable.people')}</p>}
      <button type="button" className="cd-action" onClick={copy}>{copied ? t('reportable.copied') : t('reportable.copy')}</button>
    </div>
  )
}

export default ReportableDiseaseNotice
