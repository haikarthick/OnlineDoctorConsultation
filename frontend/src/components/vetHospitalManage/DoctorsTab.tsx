import React from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import type { TFunction } from 'i18next'
import type { HospitalDepartment, HospitalDoctor } from '../../types'
import PendingInvites from './PendingInvites'

interface Props {
  t: TFunction
  doctors: HospitalDoctor[]
  departments: HospitalDepartment[]
  invites: any[]
  linkCopied: string
  onInviteNew: () => void
  onAddExisting: () => void
  onRevokeInvite: (inviteId: string) => void
  onResendInvite: (inviteId: string) => void
  onCopyInviteLink: (url: string, id: string) => void
  onEditDoctor: (doc: HospitalDoctor) => void
  onRemoveDoctor: (doc: HospitalDoctor) => void
}

/** Doctors of a hospital in a network. A clinic that runs on its own uses TeamTab. */
const DoctorsTab: React.FC<Props> = ({ t, doctors, departments, invites, linkCopied, onInviteNew, onAddExisting, onRevokeInvite, onResendInvite, onCopyInviteLink, onEditDoctor, onRemoveDoctor }) => {
  return (
    <div>
      <div className="si-3a656330">
        <h3 className="si-44087c4b">{t('vetHospitalManage.doctors.staff')} ({doctors.length})</h3>
        <div className="si-52c0cb1e">
          <button className="btn-secondary" onClick={onInviteNew} {...viewOnlyLock()}>✉ {t('vetHospitalManage.doctors.inviteNew')}</button>
          <button className="btn-primary" onClick={onAddExisting}>+ {t('vetHospitalManage.doctors.addExisting')}</button>
        </div>
      </div>

      <PendingInvites t={t} invites={invites} linkCopied={linkCopied} onCopyInviteLink={onCopyInviteLink} onResendInvite={onResendInvite} onRevokeInvite={onRevokeInvite} />
      {doctors.length === 0
        ? <div className="empty-state"><div className="empty-state-icon">👨‍⚕️</div><p>{t('vetHospitalManage.doctors.emptyState')}</p></div>
        : <div className="vh-doctor-grid">
            {doctors.map(doc => (
              <div key={doc.id} className="vh-doctor-card">
                <div className="vh-doctor-name">{doc.doctorName || `Doctor ${doc.doctorId.slice(0,6)}`}</div>
                <div className="vh-doctor-role">{doc.hospitalRole?.replace(/_/g,' ')}</div>
                {doc.title && <div className="si-de1781c0">{doc.title}</div>}
                {doc.departmentId && <div className="vh-doctor-dept">{departments.find(d => d.id === doc.departmentId)?.name || 'Dept'}</div>}
                <div className="si-12530887">
                  <span className={`vh-accepting-text${doc.isAcceptingPatients ? ' is-accepting' : ' is-not-accepting'}`}>
                    {doc.isAcceptingPatients ? `● ${t('vetHospitalManage.doctors.accepting')}` : `● ${t('vetHospitalManage.doctors.notAccepting')}`}
                  </span>
                </div>
                <div className="vh-doctor-actions">
                  <button className="btn-secondary si-aa7179fc" onClick={() => onEditDoctor(doc)}>{t('common.edit')}</button>
                  <button className="btn-danger si-aa7179fc" onClick={() => onRemoveDoctor(doc)} {...viewOnlyLock()}>{t('common.remove')}</button>
                </div>
              </div>
            ))}
          </div>}
    </div>
  )
}

export default DoctorsTab
