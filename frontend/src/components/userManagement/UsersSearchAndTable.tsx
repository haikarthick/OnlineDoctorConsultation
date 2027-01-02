import React from 'react'
import { useTranslation } from 'react-i18next'
import type { User } from './userManagementShared'
import { getRoleBadge } from './userManagementShared'
import { Link } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'

interface UsersSearchAndTableProps {
  search: string
  setSearch: (v: string) => void
  roleFilter: string
  setRoleFilter: (v: string) => void
  statusFilter: string
  setStatusFilter: (v: string) => void
  loading: boolean
  users: User[]
  processing: string | null
  formatDate: (d: string) => string
  onOpenRoleModal: (u: User) => void
  onOpenVetProfile: (u: User) => void
  onOpenSecondaryRoles: (u: User) => void
  onOpenResetPassword: (u: User) => void
  onOpenSignOut: (u: User) => void
  onOpenPolicies: (u: User) => void
  onApproveRegistration: (id: string) => void
  onOpenRejectRegistration: (u: User) => void
  onUnfreeze: (u: User) => void
  onReactivate: (u: User) => void
  onOpenFreeze: (u: User) => void
  onOpenSuspend: (u: User) => void
  onOpenArchive: (u: User) => void
  onOpenRestore: (u: User) => void
  onOpenAccess: (u: User, mode: 'view' | 'act') => void
}

const UsersSearchAndTable: React.FC<UsersSearchAndTableProps> = ({
  search, setSearch, roleFilter, setRoleFilter, statusFilter, setStatusFilter, loading, users, processing, formatDate,
  onOpenRoleModal, onOpenVetProfile, onOpenSecondaryRoles, onOpenResetPassword, onOpenSignOut, onOpenPolicies,
  onApproveRegistration, onOpenRejectRegistration, onUnfreeze, onReactivate, onOpenFreeze, onOpenSuspend, onOpenArchive, onOpenRestore, onOpenAccess,
}) => {
  const { t } = useTranslation()
  const { user: me } = useAuth()
  return (
    <>
      <div className="search-filter-bar si-af65fe13">
        <input
          className="form-input si-6acd75e8"
          placeholder={t('userManagement.searchPlaceholder')}
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        <select className="form-input si-549dd079" value={roleFilter} onChange={e => setRoleFilter(e.target.value)}>
          <option value="">{t('userManagement.allRoles')}</option>
          <option value="pet_owner">{t('userManagement.petOwners')}</option>
          <option value="veterinarian">{t('userManagement.veterinarians')}</option>
          <option value="farmer">Farmers</option>
          <option value="corporate_admin">Hospital Network</option>
          <option value="admin">{t('userManagement.admins')}</option>
        </select>
        <select className="form-input si-549dd079" value={statusFilter} onChange={e => setStatusFilter(e.target.value)} aria-label="Account status">
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="frozen">Frozen</option>
          <option value="suspended">Suspended</option>
          <option value="archived">Archived (closed)</option>
        </select>
      </div>

      {loading ? (
        <div className="loading-container"><div className="loading-spinner" /></div>
      ) : users.length === 0 ? (
        <div className="empty-state">
          <div className="si-353e617d">👥</div>
          <h3>{t('userManagement.noUsers')}</h3>
          <p>{t('userManagement.adjustSearch')}</p>
        </div>
      ) : (
        <div className="data-table-container">
          <table className="data-table">
            <thead>
              <tr>
                <th>{t('userManagement.user')}</th>
                <th>{t('userManagement.email')}</th>
                <th>{t('userManagement.role')}</th>
                <th>{t('userManagement.status')}</th>
                <th>{t('userManagement.joined')}</th>
                <th>{t('userManagement.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {users.map(u => (
                <tr key={u.id}>
                  <td>
                    <div className="si-98d3a741">
                      <div className="si-92c7add1">
                        {u.firstName?.charAt(0)}{u.lastName?.charAt(0)}
                      </div>
                      <span>{u.firstName} {u.lastName}</span>
                    </div>
                  </td>
                  <td>{u.email}</td>
                  <td>{getRoleBadge(u.role)}</td>
                  <td>
                    {(() => {
                      const s = u.accountStatus || (u.isActive ? 'active' : 'suspended')
                      const map: Record<string, string> = { active: 'active', pending_approval: 'pending', frozen: 'warning', suspended: 'danger', archived: 'inactive' }
                      const label: Record<string, string> = { active: 'Active', pending_approval: 'Pending', frozen: 'Frozen', suspended: 'Suspended', archived: 'Archived' }
                      return <span className={`badge badge-${map[s] || 'inactive'}`}>{label[s] || s}</span>
                    })()}
                    {u.accountStatus === 'archived' && u.archiveReason && <div className="si-ba379b86" title={u.archiveReason}>🗄 {u.archiveReason.substring(0, 40)}</div>}
                    {u.accountStatus === 'archived' && u.archivedAt && <div className="si-ba379b86">Closed {formatDate(u.archivedAt)} by {u.archivedByName || 'the person'}</div>}
                    {u.freezeReason && <div className="si-ba379b86" title={u.freezeReason}>⚠ {u.freezeReason.substring(0, 40)}</div>}
                  </td>
                  <td>{formatDate(u.createdAt)}</td>
                  <td>
                    <div className="si-50c82988">
                      {/* Role button */}
                      <button className="btn btn-sm btn-outline" onClick={() => onOpenRoleModal(u)}>
                        {t('userManagement.role')}
                      </button>
                      {/* Vet profile button */}
                      {u.role === 'veterinarian' && (
                        <button className="btn btn-sm btn-primary" onClick={() => onOpenVetProfile(u)}>🩺 Profile</button>
                      )}
                      {/* Secondary roles */}
                      <button className="btn btn-sm btn-outline" onClick={() => onOpenSecondaryRoles(u)}>🔑 {t('userManagement.roles')}</button>
                      {/* Reset password: never on the admin's own row - their own password is changed in Settings, with the current one (CPW-012) */}
                      {u.id === me?.id
                        ? <Link className="btn btn-sm btn-outline" to="/settings#security" title="Your own password is changed in Settings, where your current password is asked for.">🔒 Change my password</Link>
                        : (
                          <button className="btn btn-sm btn-outline" onClick={() => onOpenResetPassword(u)}>
                            🔒 {t('userManagement.resetPasswordBtn')}
                          </button>
                        )}
                      <button className="btn btn-sm btn-outline" onClick={() => onOpenSignOut(u)}>🚪 {t('signOutEverywhere.button')}</button>
                      <button className="btn btn-sm btn-outline" onClick={() => onOpenPolicies(u)}>📜 {t('accountTools.policiesButton')}</button>
                      {u.role !== 'admin' && u.role !== 'corporate_admin' && (
                        <>
                          <button className="btn btn-sm btn-outline" onClick={() => onOpenAccess(u, 'view')}>👁 View as</button>
                          {u.accountStatus === 'active' && <button className="btn btn-sm btn-outline" onClick={() => onOpenAccess(u, 'act')}>🎭 Act as</button>}
                        </>
                      )}
                      {/* Account status actions - context-sensitive */}
                      {u.accountStatus === 'pending_approval' ? (
                        <>
                          <button className="btn btn-sm btn-success" disabled={processing === u.id} onClick={() => onApproveRegistration(u.id)}>
                            {processing === u.id ? '...' : '✓ Approve'}
                          </button>
                          <button className="btn btn-sm btn-outline" disabled={processing === u.id} onClick={() => onOpenRejectRegistration(u)}>
                            ✕ Reject
                          </button>
                        </>
                      ) : (u.accountStatus === 'frozen') ? (
                        <button className="btn btn-sm btn-success" disabled={processing === u.id} onClick={() => onUnfreeze(u)}>
                          {processing === u.id ? '...' : '❄ Unfreeze'}
                        </button>
                      ) : (u.accountStatus === 'suspended') ? (
                        <button className="btn btn-sm btn-success" disabled={processing === u.id} onClick={() => onReactivate(u)}>
                          {processing === u.id ? '...' : '↩ Reactivate'}
                        </button>
                      ) : u.accountStatus === 'archived' ? (
                        <button className="btn btn-sm btn-success" disabled={processing === u.id} onClick={() => onOpenRestore(u)}>↩ Restore</button>
                      ) : u.accountStatus === 'active' ? (
                        <>
                          <button className="btn btn-sm btn-warning" disabled={processing === u.id} onClick={() => onOpenFreeze(u)}>❄ Freeze</button>
                          <button className="btn btn-sm btn-danger" disabled={processing === u.id} onClick={() => onOpenSuspend(u)}>⛔ Suspend</button>
                          {u.role !== 'admin' && <button className="btn btn-sm btn-outline" disabled={processing === u.id} onClick={() => onOpenArchive(u)}>🗄 Archive</button>}
                        </>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}

export default UsersSearchAndTable
