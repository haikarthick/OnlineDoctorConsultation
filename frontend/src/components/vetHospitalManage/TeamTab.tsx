import React, { useMemo, useState } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import type { TFunction } from 'i18next'
import type { HospitalDepartment, HospitalDoctor } from '../../types'
import { appLocale } from '../../utils/appLocale'
import PendingInvites from './PendingInvites'

interface Props {
  t: TFunction
  ownerId?: string
  doctors: HospitalDoctor[]
  departments: HospitalDepartment[]
  staff: any[]
  invites: any[]
  linkCopied: string
  onInviteNew: () => void
  onRevokeInvite: (inviteId: string) => void
  onResendInvite: (inviteId: string) => void
  onCopyInviteLink: (url: string, id: string) => void
  onEditDoctor: (doc: HospitalDoctor) => void
  onRemoveDoctor: (doc: HospitalDoctor) => void
  onRemoveStaff: (member: any) => void
  onChangeStaffPosition: (member: any, position: string) => void
}

// the positions a person can be moved between; a vet's own positions only for an account that is a veterinarian
const DESK_POSITIONS = ['nurse', 'technician', 'receptionist', 'intern', 'radiologist', 'lab_tech', 'anesthesiologist', 'pharmacist', 'admin_staff']
const SEARCH_FROM = 9

/** Everyone who works at a clinic that runs on its own, on one screen (VPR-216): vets and staff together, with one way to invite. */
const TeamTab: React.FC<Props> = ({ t, ownerId, doctors, departments, staff, invites, linkCopied, onInviteNew, onRevokeInvite, onResendInvite, onCopyInviteLink, onEditDoctor, onRemoveDoctor, onRemoveStaff, onChangeStaffPosition }) => {
  const [query, setQuery] = useState('')
  const people = useMemo(() => {
    const vets = doctors.map(d => ({ key: `d-${d.id}`, name: d.doctorName || d.doctorEmail || '', email: d.doctorEmail || '', since: d.joinedAt, doctor: d, member: null as any }))
    const vetIds = new Set(doctors.map(d => d.doctorId))
    // a vet who also has a staff row is one person, shown once
    const others = staff.filter(m => m.is_active && !vetIds.has(m.user_id))
      .map(m => ({ key: `s-${m.id}`, name: `${m.first_name || ''} ${m.last_name || ''}`.trim() || m.email || '', email: m.email || '', since: m.created_at, doctor: null as HospitalDoctor | null, member: m }))
    return [...vets, ...others]
  }, [doctors, staff])
  const q = query.trim().toLowerCase()
  const shown = q ? people.filter(p => `${p.name} ${p.email}`.toLowerCase().includes(q)) : people
  const position = (p: string) => t(`vetHospitalManage.team.positions.${p}`, { defaultValue: p.replace(/_/g, ' ') })

  return (
    <div>
      <div className="si-3a656330">
        <h3 className="si-44087c4b">{t('vetHospitalManage.tabs.team')} ({people.length})</h3>
        <button type="button" className="btn-primary" onClick={onInviteNew} {...viewOnlyLock()}>✉ {t('vetHospitalManage.doctors.inviteNew')}</button>
      </div>
      <p className="si-908660d1">{t('vetHospitalManage.team.staffNote')}</p>
      <PendingInvites t={t} invites={invites} linkCopied={linkCopied} onCopyInviteLink={onCopyInviteLink} onResendInvite={onResendInvite} onRevokeInvite={onRevokeInvite} />
      {people.length >= SEARCH_FROM && (
        <input type="search" className="form-input vh-team-search" value={query} onChange={e => setQuery(e.target.value)}
          aria-label={t('vetHospitalManage.team.search')} placeholder={t('vetHospitalManage.team.search')} />
      )}
      {people.length === 0 && <div className="empty-state"><p>{t('vetHospitalManage.team.noStaff')}</p></div>}
      {people.length > 0 && shown.length === 0 && <div className="empty-state"><p>{t('vetHospitalManage.team.noMatch', { text: query.trim() })}</p></div>}
      <ul className="vh-team-list">
        {shown.map(({ key, name, email, since, doctor, member }) => {
          const isOwner = !!doctor && (doctor.hospitalRole === 'owner' || doctor.doctorId === ownerId)
          const paused = member && (member.account_active === false || (member.account_status && member.account_status !== 'active'))
          const department = doctor?.departmentId && departments.find(d => d.id === doctor.departmentId)?.name
          return (
            <li key={key} className="vh-team-person">
              <div className="vh-team-who">
                <strong className="vh-team-name">{name}</strong>
                <span className="vh-team-meta">{[doctor?.title, department, email].filter(Boolean).join(' · ')}</span>
                <span className="vh-team-meta">
                  {doctor ? position('veterinarian') : position(String(member.position))}
                  {isOwner && ` · ${t('vetHospitalManage.team.owner')}`}
                  {since && ` · ${t('vetHospitalManage.team.since', { date: new Date(since).toLocaleDateString(appLocale()) })}`}
                </span>
                {doctor && (
                  <span className={`vh-accepting-text${doctor.isAcceptingPatients ? ' is-accepting' : ' is-not-accepting'}`}>
                    ● {t(doctor.isAcceptingPatients ? 'vetHospitalManage.doctors.accepting' : 'vetHospitalManage.doctors.notAccepting')}
                  </span>
                )}
                {paused && <span className="badge badge-pending" role="status">{t('vetHospitalManage.team.accountPaused')}</span>}
                {/* HP-043: say why families cannot book this vet yet and what the vet does about it */}
                {doctor && doctor.registrationChecked === false && (
                  <span className="vh-team-meta" role="note" data-testid="vet-not-checked">
                    <span className="badge badge-pending">{t('vetHospitalManage.doctors.notCheckedBadge')}</span>{' '}
                    {t('vetHospitalManage.doctors.notCheckedHelp')}
                  </span>
                )}
              </div>
              <div className="vh-team-actions">
                {doctor && <button type="button" className="btn-secondary" onClick={() => onEditDoctor(doctor)}>{t('common.edit')}</button>}
                {doctor && !isOwner && <button type="button" className="btn-danger" onClick={() => onRemoveDoctor(doctor)} {...viewOnlyLock()}>{t('common.remove')}</button>}
                {member && (
                  <>
                    <select aria-label={`${t('vetHospitalManage.team.changePosition')}: ${name}`} className="form-input" value={member.position} onChange={e => onChangeStaffPosition(member, e.target.value)}>
                      {(member.role === 'veterinarian' ? ['veterinarian', 'surgeon', ...DESK_POSITIONS] : DESK_POSITIONS).map(p => <option key={p} value={p}>{position(p)}</option>)}
                    </select>
                    <button type="button" className="btn-danger" onClick={() => onRemoveStaff(member)} {...viewOnlyLock()}>{t('common.remove')}</button>
                  </>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

export default TeamTab
