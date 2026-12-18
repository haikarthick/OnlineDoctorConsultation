import React from 'react'
import type { TFunction } from 'i18next'
import type { HospitalDepartment, HospitalDoctor } from '../../types'
import { appLocale } from '../../utils/appLocale'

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
  staff?: any[]
  onRemoveStaff?: (member: any) => void
  onChangeStaffPosition?: (member: any, position: string) => void
}

// the positions a person can be moved between; a vet's own positions only for an account that is a veterinarian
const DESK_POSITIONS = ['nurse', 'technician', 'receptionist', 'intern', 'radiologist', 'lab_tech', 'anesthesiologist', 'pharmacist', 'admin_staff']

const DoctorsTab: React.FC<Props> = ({ t, doctors, departments, invites, linkCopied, onInviteNew, onAddExisting, onRevokeInvite, onResendInvite, onCopyInviteLink, onEditDoctor, onRemoveDoctor, staff, onRemoveStaff, onChangeStaffPosition }) => {
  const pendingInvites = invites.filter(i => i.status === 'pending')
  return (
    <div>
      <div className="si-3a656330">
        <h3 className="si-44087c4b">{t('vetHospitalManage.doctors.staff')} ({doctors.length})</h3>
        <div className="si-52c0cb1e">
          <button className="btn-secondary" onClick={onInviteNew}>✉ {t('vetHospitalManage.doctors.inviteNew')}</button>
          <button className="btn-primary" onClick={onAddExisting}>+ {t('vetHospitalManage.doctors.addExisting')}</button>
        </div>
      </div>

      {pendingInvites.length > 0 && (
        <div className="si-e4efb72b">
          <div className="si-a32532b1">📨 {t('vetHospitalManage.team.pendingInvites')} ({pendingInvites.length})</div>
          {pendingInvites.map(inv => (
            <div key={inv.id} className="si-633e4b1e">
              <span className="si-6acd75e8">
                <strong>{inv.first_name || ''} {inv.last_name || ''}</strong> · {inv.email} · <span className="si-ecf1d5e5">{(['veterinarian', 'surgeon', undefined].includes(inv.staff_position) ? (inv.hospital_role || 'staff') : t(`vetHospitalManage.team.positions.${inv.staff_position}`, { defaultValue: String(inv.staff_position).replace(/_/g, ' ') })).replace(/_/g, ' ')}</span>
              </span>
              {inv.email_status === 'failed' && <span role="alert" className="si-908660d1">⚠ {t('vetHospitalManage.team.emailFailed')}</span>}
              <span className="si-908660d1">{t('vetHospitalManage.team.expires', { date: new Date(inv.expires_at).toLocaleDateString(appLocale()) })}</span>
              {inv.inviteUrl && <button type="button" className="btn-secondary si-a792b2c1" onClick={() => onCopyInviteLink(inv.inviteUrl, inv.id)}>{linkCopied === inv.id ? `✓ ${t('vetHospitalManage.team.copied')}` : `📋 ${t('vetHospitalManage.team.copyLink')}`}</button>}
              <button type="button" className="btn-secondary si-a792b2c1" onClick={() => onResendInvite(inv.id)}>{t('vetHospitalManage.team.resend')}</button>
              <button className="btn-danger si-fb053872" onClick={() => onRevokeInvite(inv.id)}>{t('vetHospitalManage.invite.revoke')}</button>
            </div>
          ))}
        </div>
      )}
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
                  <button className="btn-danger si-aa7179fc" onClick={() => onRemoveDoctor(doc)}>{t('common.remove')}</button>
                </div>
              </div>
            ))}
          </div>}
      {staff && onRemoveStaff && (
        <div className="si-e4efb72b">
          <h3 className="si-44087c4b">{t('vetHospitalManage.team.staffTitle')} ({staff.filter(m => m.is_active).length})</h3>
          <p className="si-908660d1">{t('vetHospitalManage.team.staffNote')}</p>
          {staff.filter(m => m.is_active).length === 0
            ? <p>{t('vetHospitalManage.team.noStaff')}</p>
            : staff.filter(m => m.is_active).map(m => (
              <div key={m.id} className="si-633e4b1e">
                <span className="si-6acd75e8">
                  <strong>{m.first_name || ''} {m.last_name || ''}</strong> · {m.email} · <span className="si-ecf1d5e5">{t(`vetHospitalManage.team.positions.${m.position}`, { defaultValue: String(m.position).replace(/_/g, ' ') })}</span>
                  {m.created_at && <> · {t('vetHospitalManage.team.since', { date: new Date(m.created_at).toLocaleDateString(appLocale()) })}</>}
                  {(m.account_active === false || (m.account_status && m.account_status !== 'active')) && <> · <span role="status">{t('vetHospitalManage.team.accountPaused')}</span></>}
                </span>
                {onChangeStaffPosition && (
                  <select aria-label={t('vetHospitalManage.team.changePosition')} className="form-input si-fb053872" value={m.position} onChange={e => onChangeStaffPosition(m, e.target.value)}>
                    {(m.role === 'veterinarian' ? ['veterinarian', 'surgeon', ...DESK_POSITIONS] : DESK_POSITIONS).map(p => (
                      <option key={p} value={p}>{t(`vetHospitalManage.team.positions.${p}`, { defaultValue: p.replace(/_/g, ' ') })}</option>
                    ))}
                  </select>
                )}
                <button className="btn-danger si-fb053872" onClick={() => onRemoveStaff(m)}>{t('common.remove')}</button>
              </div>
            ))}
        </div>
      )}
    </div>
  )
}

export default DoctorsTab
