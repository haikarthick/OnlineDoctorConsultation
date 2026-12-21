import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { vetHospitalApi } from '../../services/api/vetHospitalApi'
import { businessToday } from '../../utils/businessDate'
import { useSettings } from '../../context/SettingsContext'
import '../clinicDesk/clinicDesk.css'
import './clinicVisits.css'

interface Today { clinic: string; waiting: number; visits: number; taken: number; due: number }

/** The clinic's day on the vet's home page (VPR-180). A quiet day shows nothing, and the desk itself says why when it cannot load. */
const ClinicTodayPanel: React.FC = () => {
  const { t } = useTranslation()
  const { formatCurrency } = useSettings()
  const [d, setD] = useState<Today | null>(null)

  useEffect(() => {
    let live = true
    const read = async () => {
      const clinic = (await vetHospitalApi.listMyHospitals()).find(h => !h.isNetworkBranch && !h.branchNetworkId)
      if (!clinic) return
      const [day, dues] = await Promise.all([apiService.getClinicDay(clinic.id, businessToday()), apiService.getClinicDues(clinic.id)])
      const s = day.data.summary
      if (live) setD({ clinic: clinic.name, waiting: s.waiting, visits: s.visits, taken: s.taken, due: (dues.data || []).reduce((n: number, x: { due: number }) => n + x.due, 0) })
    }
    read().catch(() => undefined)
    return () => { live = false }
  }, [])

  if (!d || !(d.waiting || d.visits || d.due)) return null
  return (
    <section className="cd-panel">
      <h2 className="cd-title">{t('clinicVisits.todayAt', { clinic: d.clinic })}</h2>
      <dl className="cv-sums">
        <div className="cv-sum"><dt>{t('clinicVisits.waiting')}</dt><dd>{d.waiting}</dd></div>
        <div className="cv-sum"><dt>{t('clinicVisits.receipts')}</dt><dd>{d.visits}</dd></div>
        <div className="cv-sum"><dt>{t('clinicVisits.taken')}</dt><dd>{formatCurrency(d.taken)}</dd></div>
        <div className="cv-sum"><dt>{t('clinicVisits.due')}</dt><dd>{formatCurrency(d.due)}</dd></div>
      </dl>
      <Link className="cd-action" to="/hospital-workflow">{t('clinicVisits.openDesk')}</Link>
    </section>
  )
}

export default ClinicTodayPanel
