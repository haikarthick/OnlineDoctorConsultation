import React, { useEffect, useState } from 'react'
import { useViewOnly } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import { vetHospitalApi } from '../../services/api/vetHospitalApi'
import { useAuth } from '../../context/AuthContext'
import { userMessage } from '../../utils/userMessage'

/**
 * "Clinics I work at" (VPR-211): a person on the team of a clinic that runs on its own can leave it from here. The owner
 * of a clinic and the people of a network hospital do not see a Leave button (their team is changed elsewhere).
 */
const MyClinicsSection: React.FC = () => {
  const { t } = useTranslation()
  const lock = useViewOnly()
  const { user } = useAuth()
  const [clinics, setClinics] = useState<any[]>([])
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)

  const load = () => { vetHospitalApi.listMyHospitals().then(list => setClinics(Array.isArray(list) ? list : [])).catch(() => setClinics([])) }
  useEffect(load, [])

  const mine = clinics.filter(c => c.ownerId !== user?.id && !c.isNetworkBranch && !c.branchNetworkId)
  if (mine.length === 0) return null

  const leave = async (c: any) => {
    if (!window.confirm(t('vetHospitalManage.team.leaveConfirm', { name: c.name }))) return
    try {
      await vetHospitalApi.leaveClinic(c.id)
      setMsg({ text: t('vetHospitalManage.team.left', { name: c.name }), error: false })
      load()
    } catch (err: any) {
      setMsg({ text: userMessage(err, 'vetHospitalManage.team.leaveFailed'), error: true })
    }
  }

  return (
    <section className="settings-section">
      <h3>{t('vetHospitalManage.team.myClinicsTitle')}</h3>
      <p>{t('vetHospitalManage.team.myClinicsNote')}</p>
      {msg && <div className={`modal-alert ${msg.error ? 'error' : 'success'}`}>{msg.text}</div>}
      {mine.map(c => (
        <div key={c.id} className="settings-row">
          <span><strong>{c.name}</strong></span>
          <button type="button" className="btn-secondary" onClick={() => leave(c)} {...lock}>{t('vetHospitalManage.team.leave')}</button>
        </div>
      ))}
    </section>
  )
}

export default MyClinicsSection
