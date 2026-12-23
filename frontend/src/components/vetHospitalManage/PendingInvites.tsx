import React from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import type { TFunction } from 'i18next'
import { appLocale } from '../../utils/appLocale'

interface Props {
  t: TFunction
  invites: any[]
  linkCopied: string
  onCopyInviteLink: (url: string, id: string) => void
  onResendInvite: (inviteId: string) => void
  onRevokeInvite: (inviteId: string) => void
}

/** Invitations still waiting for an answer: the same block on the Doctors tab (network hospital) and the Team tab (own clinic). */
const PendingInvites: React.FC<Props> = ({ t, invites, linkCopied, onCopyInviteLink, onResendInvite, onRevokeInvite }) => {
  const pendingInvites = invites.filter(i => i.status === 'pending')
  if (pendingInvites.length === 0) return null
  return (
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
          <button className="btn-danger si-fb053872" onClick={() => onRevokeInvite(inv.id)} {...viewOnlyLock()}>{t('vetHospitalManage.invite.revoke')}</button>
        </div>
      ))}
    </div>
  )
}

export default PendingInvites
