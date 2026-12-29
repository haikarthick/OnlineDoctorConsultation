import React, { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { usePermission } from '../../context/PermissionContext'
import { userMessage } from '../../utils/userMessage'
import useGroomingEnabled from '../../hooks/useGroomingEnabled'

interface Mine { id: string; providerName: string; role: string; inviterName: string | null }

/**
 * "Happy Paws invited you to join their grooming team as staff" - at the top of every signed-in screen while the
 * person has a grooming team invitation waiting, with Accept and Decline (launch audit S9: nobody is put on a
 * groomer's team without agreeing). Same look and behaviour as the farm team banner (PendingFarmInvitations).
 */
export const PendingGroomingInvitations: React.FC = () => {
  const { t } = useTranslation()
  const { reloadPermissions } = usePermission()
  const { enabled } = useGroomingEnabled()
  const [items, setItems] = useState<Mine[]>([])
  const [busyId, setBusyId] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      const res = await apiService.myGroomingStaffInvites()
      setItems(Array.isArray(res?.data) ? res.data : [])
    } catch {
      setItems([]) // a banner is a nicety: if it cannot load, the rest of the app still works
    }
  }, [])

  useEffect(() => { if (enabled) void load() }, [enabled, load])

  const answer = async (inv: Mine, accept: boolean) => {
    setBusyId(inv.id); setError(''); setMessage('')
    try {
      if (accept) {
        await apiService.acceptGroomingStaffInvite(inv.id)
        setMessage(t('grooming.inviteBanner.joined', { provider: inv.providerName }))
        await reloadPermissions()
      } else {
        await apiService.declineGroomingStaffInvite(inv.id)
        setMessage(t('grooming.inviteBanner.declined'))
      }
      await load()
    } catch (err) {
      setError(userMessage(err, 'common.failedToLoad'))
    } finally { setBusyId(null) }
  }

  if (!enabled || (items.length === 0 && !message && !error)) return null

  return (
    <div className="pending-invitations" aria-live="polite">
      {message && <div className="alert alert-success" role="status">{message}</div>}
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      {items.map(inv => {
        const role = t(`grooming.role${inv.role === 'manager' ? 'Manager' : 'Staff'}`)
        return (
          <div key={inv.id} className="pending-invitation">
            <span className="pending-invitation-text">
              ✂️ {inv.inviterName
                ? t('grooming.inviteBanner.text', { inviter: inv.inviterName, provider: inv.providerName, role })
                : t('grooming.inviteBanner.textNoName', { provider: inv.providerName, role })}
            </span>
            <span className="pending-invitation-actions">
              <button type="button" className="btn btn-sm btn-primary" disabled={busyId === inv.id} onClick={() => answer(inv, true)}>{t('grooming.inviteBanner.accept')}</button>
              <button type="button" className="btn btn-sm btn-secondary" disabled={busyId === inv.id} onClick={() => answer(inv, false)}>{t('grooming.inviteBanner.decline')}</button>
            </span>
          </div>
        )
      })}
    </div>
  )
}

export default PendingGroomingInvitations
