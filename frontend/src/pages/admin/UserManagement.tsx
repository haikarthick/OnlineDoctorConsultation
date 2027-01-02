import { PASSWORD_RULES } from '../../forms'
import React, { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useSettings } from '../../context/SettingsContext'
import apiService from '../../services/api'
import '../../styles/modules.css'
import { useAutoRefresh } from '../../hooks/useAutoRefresh'
import type { User, PendingUser, VetProfileData } from '../../components/userManagement/userManagementShared'
import { EMPTY_VET_FORM } from '../../components/userManagement/userManagementShared'
import PendingApprovalsTab from '../../components/userManagement/PendingApprovalsTab'
import RejectRegistrationModal from '../../components/userManagement/RejectRegistrationModal'
import RoleChangeRequestsTab from '../../components/userManagement/RoleChangeRequestsTab'
import UsersSearchAndTable from '../../components/userManagement/UsersSearchAndTable'
import RoleChangeModal from '../../components/userManagement/RoleChangeModal'
import VetProfileModal from '../../components/userManagement/VetProfileModal'
import SecondaryRolesModal from '../../components/userManagement/SecondaryRolesModal'
import FreezeAccountModal from '../../components/userManagement/FreezeAccountModal'
import SuspendAccountModal from '../../components/userManagement/SuspendAccountModal'
import ArchiveAccountModal from '../../components/userManagement/ArchiveAccountModal'
import AccessStartModal from '../../components/userManagement/AccessStartModal'
import AccessLogTab from '../../components/userManagement/AccessLogTab'
import MergeAccountsTab from '../../components/userManagement/MergeAccountsTab'
import ErasureRequestsTab from '../../components/userManagement/ErasureRequestsTab'
import ResetPasswordModal from '../../components/userManagement/ResetPasswordModal'
import { SignOutEverywhereSheet } from '../../components/userManagement/SignOutEverywhereSheet'
import { PolicyAcceptancesSheet } from '../../components/userManagement/PolicyAcceptancesSheet'

import { userMessage } from '../../utils/userMessage'
interface UserManagementProps {
  onNavigate: (path: string) => void
}

const OPEN_WORDS: Record<string, string> = {
  wallet_balance: 'money in the wallet', payout_pending: 'a payout waiting', earnings_unsettled: 'earnings not yet settled',
  payments_open: 'payments in progress', bookings_upcoming: 'upcoming appointments', marketplace_orders: 'open Buy & Sell orders',
  marketplace_bids: 'open Buy & Sell bids', grooming_orders: 'open grooming bookings', clinic_doctors: 'clinic doctors',
  clinic_team: 'clinic staff', farm_team: 'a farm team',
}
/** Plain lines for the admin: what the close left open (the person's own list) and what it paused. */
function closeSummary(u: { firstName?: string; lastName?: string; email?: string }, a?: { open?: { kind: string; count: number }[]; clinics?: { name: string; staffCount: number }[]; farms?: { name: string; teamCount: number }[] }): string[] {
  const who = [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email || 'The account'
  const lines = [`${who}'s account is closed.`]
  for (const o of a?.open || []) lines.push(`Still open: ${OPEN_WORDS[o.kind] || o.kind.replace(/_/g, ' ')} (${o.count}). Settle it before the money or the booking is lost.`)
  for (const c of a?.clinics || []) lines.push(`Clinic "${c.name}" is paused with ${c.staffCount} staff; they get back in if the account is restored.`)
  for (const f of a?.farms || []) lines.push(`Farm "${f.name}" is paused with ${f.teamCount} team member${f.teamCount === 1 ? '' : 's'}; they get back in if the account is restored.`)
  return lines
}

const UserManagement: React.FC<UserManagementProps> = ({ onNavigate }) => {
  const { t } = useTranslation()
  const { formatDate, formatCurrency } = useSettings()
  const [users, setUsers] = useState<User[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [accessTarget, setAccessTarget] = useState<{ user: User; mode: 'view' | 'act' } | null>(null)
  const [archiveTarget, setArchiveTarget] = useState<{ user: User; mode: 'archive' | 'restore' } | null>(null)
  const [processing, setProcessing] = useState<string | null>(null)
  const [showRoleModal, setShowRoleModal] = useState<User | null>(null)
  const [newRole, setNewRole] = useState('')
  // Vet details when an admin assigns the veterinarian role directly - supplying a license
  // marks the provisioned vet_profiles row verified; leaving it blank still makes the vet
  // visible/bookable (unverified) so they never silently disappear from Find Doctor.
  const [roleVetLicense, setRoleVetLicense] = useState('')
  const [roleVetFee, setRoleVetFee] = useState('')

  // Vet Profile Modal
  const [showVetModal, setShowVetModal] = useState<User | null>(null)
  const [vetForm, setVetForm] = useState<VetProfileData>(EMPTY_VET_FORM)
  const [vetLoading, setVetLoading] = useState(false)
  const [vetSaving, setVetSaving] = useState(false)
  const [vetSaved, setVetSaved] = useState(false)

  // Pending approvals tab
  const [pendingUsers, setPendingUsers] = useState<PendingUser[]>([])
  const [pendingLoading, setPendingLoading] = useState(false)
  const [pendingMsg, setPendingMsg] = useState('')

  // Freeze / suspend modals
  const [showFreezeModal, setShowFreezeModal] = useState<User | null>(null)
  const [showSuspendModal, setShowSuspendModal] = useState<User | null>(null)
  const [actionReason, setActionReason] = useState('')
  const [showRejectRegistrationModal, setShowRejectRegistrationModal] = useState<PendingUser | null>(null)
  const [rejectRegistrationReason, setRejectRegistrationReason] = useState('')

  // Role Change Requests tab
  const [activeTab, setActiveTab] = useState<'users' | 'pending' | 'requests' | 'access' | 'merge' | 'erasure'>('users')
  const [roleRequests, setRoleRequests] = useState<any[]>([])
  const [requestsFilter, setRequestsFilter] = useState<'pending' | 'approved' | 'rejected'>('pending')
  const [requestsLoading, setRequestsLoading] = useState(false)
  const [showRejectModal, setShowRejectModal] = useState<string | null>(null)
  const [rejectionReason, setRejectionReason] = useState('')
  const [requestProcessing, setRequestProcessing] = useState<string | null>(null)
  const [requestMsg, setRequestMsg] = useState('')
  const [actionError, setActionError] = useState('')
  // What a close left open or paused, shown to the admin right after it (design 2.6; admin screen, English only)
  const [closeNotice, setCloseNotice] = useState<string[]>([])
  const [usersTotal, setUsersTotal] = useState(0)
  const [loadingMore, setLoadingMore] = useState(false)

  // Secondary roles modal (P4-HIGH1)
  const [showSecondaryRolesModal, setShowSecondaryRolesModal] = useState<User | null>(null)
  const [secondaryRoles, setSecondaryRoles] = useState<any[]>([])
  const [secondaryRolesLoading, setSecondaryRolesLoading] = useState(false)
  const [addRoleValue, setAddRoleValue] = useState('')

  // Reset password modal (C7)
  const [showResetPasswordModal, setShowResetPasswordModal] = useState<User | null>(null)
  const [resetPasswordError, setResetPasswordError] = useState('')
  const [signOutUser, setSignOutUser] = useState<User | null>(null)
  const [policyUser, setPolicyUser] = useState<User | null>(null)
  const [resetPasswordValue, setResetPasswordValue] = useState('')
  const [resetPasswordSaving, setResetPasswordSaving] = useState(false)
  const [resetPasswordMsg, setResetPasswordMsg] = useState('')
  const [addRoleNotes, setAddRoleNotes] = useState('')
  const [rolesActionMsg, setRolesActionMsg] = useState('')
  const [rolesActionErr, setRolesActionErr] = useState('')

  useEffect(() => {
    loadUsers()
  }, [search, roleFilter, statusFilter])

  useEffect(() => {
    if (activeTab === 'requests') loadRoleRequests()
    if (activeTab === 'pending') loadPendingUsers()
  }, [activeTab, requestsFilter])

  const loadPendingUsers = async () => {
    try {
      setPendingLoading(true)
      setPendingMsg('')
      const result = await apiService.adminListPendingUsers()
      setPendingUsers(result.data || [])
    } catch (err: any) {
      setActionError(userMessage(err))
    } finally {
      setPendingLoading(false)
    }
  }

  // A vet is approved with the register the admin checked the number on (VPR-009).
  const [vetCheck, setVetCheck] = useState<{ id: string; kind: 'user' | 'role' } | null>(null)
  const [council, setCouncil] = useState('')
  const [councilError, setCouncilError] = useState('')
  const askCouncil = (id: string, kind: 'user' | 'role') => { setCouncil(''); setCouncilError(''); setVetCheck({ id, kind }) }
  const confirmVetCheck = () => {
    if (council.trim().length < 3) { setCouncilError('Name the council register you checked the number on.'); return }
    const target = vetCheck!
    setVetCheck(null)
    if (target.kind === 'user') approveRegistration(target.id, council.trim())
    else approveRequest(target.id, council.trim())
  }
  const handleApproveRegistration = (userId: string) => {
    const u = [...pendingUsers, ...users].find((x: any) => x.id === userId)
    if (u?.role === 'veterinarian') askCouncil(userId, 'user')
    else approveRegistration(userId)
  }

  const approveRegistration = async (userId: string, registerCouncil?: string) => {
    try {
      setProcessing(userId)
      await apiService.adminApproveUser(userId, registerCouncil)
      setPendingMsg('Account approved and user notified.')
      loadPendingUsers()
      loadUsers()
    } catch (err: any) {
      setActionError(userMessage(err))
    } finally {
      setProcessing(null)
    }
  }

  const handleRejectRegistration = async () => {
    if (!showRejectRegistrationModal || !rejectRegistrationReason.trim()) return
    try {
      setProcessing(showRejectRegistrationModal.id)
      await apiService.adminRejectUser(showRejectRegistrationModal.id, rejectRegistrationReason)
      setPendingMsg('Registration rejected and user notified.')
      setShowRejectRegistrationModal(null)
      setRejectRegistrationReason('')
      loadPendingUsers()
    } catch (err: any) {
      setActionError(userMessage(err))
    } finally {
      setProcessing(null)
    }
  }

  const handleFreezeUser = async () => {
    if (!showFreezeModal || !actionReason.trim()) return
    try {
      setProcessing(showFreezeModal.id)
      await apiService.adminFreezeUser(showFreezeModal.id, actionReason)
      setUsers(prev => prev.map(u => u.id === showFreezeModal.id ? { ...u, accountStatus: 'frozen', isActive: false, freezeReason: actionReason } : u))
      setShowFreezeModal(null)
      setActionReason('')
    } catch (err: any) {
      setActionError(userMessage(err))
    } finally {
      setProcessing(null)
    }
  }

  const handleArchiveConfirm = async () => {
    if (!archiveTarget || !actionReason.trim()) return
    const { user: target, mode } = archiveTarget
    try {
      setProcessing(target.id)
      setCloseNotice([])
      if (mode === 'archive') {
        const res = await apiService.adminArchiveUser(target.id, actionReason)
        setCloseNotice(closeSummary(target, res?.data?.affects))
      } else await apiService.adminRestoreUser(target.id, actionReason)
      setArchiveTarget(null)
      setActionReason('')
      loadUsers()
    } catch (err: any) {
      setActionError(userMessage(err))
    } finally {
      setProcessing(null)
    }
  }

  const handleUnfreezeUser = async (u: User) => {
    try {
      setProcessing(u.id)
      await apiService.adminUnfreezeUser(u.id)
      setUsers(prev => prev.map(x => x.id === u.id ? { ...x, accountStatus: 'active', isActive: true, freezeReason: undefined } : x))
    } catch (err: any) {
      setActionError(userMessage(err))
    } finally {
      setProcessing(null)
    }
  }

  const handleSuspendUser = async () => {
    if (!showSuspendModal || !actionReason.trim()) return
    try {
      setProcessing(showSuspendModal.id)
      await apiService.adminSuspendUser(showSuspendModal.id, actionReason)
      setUsers(prev => prev.map(u => u.id === showSuspendModal.id ? { ...u, accountStatus: 'suspended', isActive: false } : u))
      setShowSuspendModal(null)
      setActionReason('')
    } catch (err: any) {
      setActionError(userMessage(err))
    } finally {
      setProcessing(null)
    }
  }

  const handleReactivateUser = async (u: User) => {
    try {
      setProcessing(u.id)
      await apiService.adminReactivateUser(u.id)
      setUsers(prev => prev.map(x => x.id === u.id ? { ...x, accountStatus: 'active', isActive: true } : x))
    } catch (err: any) {
      setActionError(userMessage(err))
    } finally {
      setProcessing(null)
    }
  }

  const loadRoleRequests = async () => {
    try {
      setRequestsLoading(true)
      setRequestMsg('')
      setActionError('')
      const result = await apiService.adminListRoleChangeRequests(requestsFilter)
      setRoleRequests(result.data || [])
    } catch (err: any) {
      console.error('Failed to load role requests:', err?.message)
      setActionError(userMessage(err))
    } finally {
      setRequestsLoading(false)
    }
  }

  const handleApproveRequest = (id: string) => {
    if (roleRequests.find((r: any) => r.id === id)?.requestedRole === 'veterinarian' || roleRequests.find((r: any) => r.id === id)?.requested_role === 'veterinarian') askCouncil(id, 'role')
    else approveRequest(id)
  }

  const approveRequest = async (id: string, registerCouncil?: string) => {
    try {
      setRequestProcessing(id)
      await apiService.adminApproveRoleChangeRequest(id, registerCouncil)
      setRequestMsg(t('adminRoleRequests.approveSuccess'))
      loadRoleRequests()
    } catch (err: any) {
      console.error('Failed to approve request:', err?.message)
      setActionError(userMessage(err))
    } finally {
      setRequestProcessing(null)
    }
  }

  const handleRejectRequest = async () => {
    if (!showRejectModal || !rejectionReason.trim()) return
    try {
      setRequestProcessing(showRejectModal)
      await apiService.adminRejectRoleChangeRequest(showRejectModal, rejectionReason)
      setRequestMsg(t('adminRoleRequests.rejectSuccess'))
      setShowRejectModal(null)
      setRejectionReason('')
      loadRoleRequests()
    } catch (err: any) {
      console.error('Failed to reject request:', err?.message)
      setActionError(userMessage(err))
    } finally {
      setRequestProcessing(null)
    }
  }

  // One page of 50 at a time; the subtitle says how many match in all, and "Show more" reaches the rest (section 8 case 3).
  const PAGE = 50
  const loadUsers = async () => {
    try {
      setLoading(true)
      const result = await apiService.adminListUsers({ search, role: roleFilter || undefined, accountStatus: statusFilter || undefined, limit: PAGE, offset: 0 })
      const items = result.data?.items || (Array.isArray(result.data) ? result.data : [])
      setUsers(items)
      setUsersTotal(Number(result.data?.total ?? items.length))
    } catch (err: any) {
      setActionError(userMessage(err))
    } finally {
      setLoading(false)
    }
  }
  const loadMoreUsers = async () => {
    try {
      setLoadingMore(true)
      const result = await apiService.adminListUsers({ search, role: roleFilter || undefined, accountStatus: statusFilter || undefined, limit: PAGE, offset: users.length })
      const more = result.data?.items || []
      setUsers(prev => [...prev, ...more.filter((m: User) => !prev.some(p => p.id === m.id))])
      setUsersTotal(Number(result.data?.total ?? usersTotal))
    } catch (err: any) {
      setActionError(userMessage(err))
    } finally {
      setLoadingMore(false)
    }
  }
  useAutoRefresh('users', loadUsers)

  const handleChangeRole = async () => {
    if (!showRoleModal || !newRole) return
    try {
      setProcessing(showRoleModal.id)
      const vetProfile = newRole === 'veterinarian'
        ? {
            licenseNumber: roleVetLicense.trim() || undefined,
            consultationFee: roleVetFee ? Number(roleVetFee) : undefined,
          }
        : undefined
      await apiService.adminChangeUserRole(showRoleModal.id, newRole, vetProfile)
      setUsers(users.map(u => u.id === showRoleModal.id ? { ...u, role: newRole } : u))
      setShowRoleModal(null)
      setRoleVetLicense(''); setRoleVetFee('')
    } catch (err: any) {
      console.error('Failed to change role:', err?.message)
      setActionError(userMessage(err))
    } finally {
      setProcessing(null)
    }
  }

  // P4-HIGH1: Secondary roles management
  const openSecondaryRoles = async (u: User) => {
    setShowSecondaryRolesModal(u)
    setSecondaryRoles([])
    setRolesActionMsg('')
    setRolesActionErr('')
    setAddRoleValue('')
    setAddRoleNotes('')
    setSecondaryRolesLoading(true)
    try {
      const result = await apiService.getUserRoles(u.id)
      setSecondaryRoles(result.data || [])
    } catch (err: any) {
      setRolesActionErr(userMessage(err))
    } finally {
      setSecondaryRolesLoading(false)
    }
  }

  const handleAddSecondaryRole = async () => {
    if (!showSecondaryRolesModal || !addRoleValue) return
    try {
      await apiService.addUserRole(showSecondaryRolesModal.id, addRoleValue, addRoleNotes || undefined)
      setRolesActionMsg(t('userManagement.roleGranted'))
      setAddRoleValue('')
      setAddRoleNotes('')
      const result = await apiService.getUserRoles(showSecondaryRolesModal.id)
      setSecondaryRoles(result.data || [])
    } catch (err: any) {
      setRolesActionErr(userMessage(err))
    }
  }

  const handleRemoveSecondaryRole = async (role: string) => {
    if (!showSecondaryRolesModal) return
    try {
      await apiService.removeUserRole(showSecondaryRolesModal.id, role)
      setRolesActionMsg(t('userManagement.roleRemoved'))
      const result = await apiService.getUserRoles(showSecondaryRolesModal.id)
      setSecondaryRoles(result.data || [])
    } catch (err: any) {
      setRolesActionErr(userMessage(err))
    }
  }

  const handleResetPassword = async () => {
    if (!showResetPasswordModal) return
    // The one password rule, the same as the server's (CPW-005). Admin screen: English only. Refusals show inside the window.
    if (!PASSWORD_RULES.every(r => r.test(resetPasswordValue))) {
      setResetPasswordError('The new password needs at least 8 characters, with a capital letter, a small letter and a number. Nothing was changed.')
      return
    }
    try {
      setResetPasswordSaving(true)
      setResetPasswordError('')
      await apiService.adminResetUserPassword(showResetPasswordModal.id, resetPasswordValue)
      setResetPasswordMsg(t('userManagement.resetPasswordSuccess'))
      setResetPasswordValue('')
      setTimeout(() => {
        setShowResetPasswordModal(null)
        setResetPasswordMsg('')
      }, 2000)
    } catch (err: any) {
      setResetPasswordError(userMessage(err))
    } finally {
      setResetPasswordSaving(false)
    }
  }

  const openVetProfile = async (user: User) => {
    setShowVetModal(user)
    setVetForm(EMPTY_VET_FORM)
    setVetSaved(false)
    setVetLoading(true)
    try {
      const result = await apiService.adminGetVetProfile(user.id)
      const p = result.data
      setVetForm({
        consultationFee: p.consultationFee?.toString() || '',
        bio: p.bio || '',
        specializations: (p.specializations || []).join(', '),
        qualifications: (p.qualifications || []).join(', '),
        languages: (p.languages || []).join(', '),
        clinicName: p.clinicName || '',
        clinicAddress: p.clinicAddress || '',
        licenseNumber: p.licenseNumber || '',
        yearsOfExperience: p.yearsOfExperience?.toString() || '',
        isAvailable: p.isAvailable ?? true,
        acceptsEmergency: p.acceptsEmergency ?? false,
        profileImage: p.profileImage || '',
        registerCouncil: '',
        checkedOn: p.isVerified && p.licenseCouncil ? p.licenseCouncil : '',
      })
    } catch {
      // No vet profile - form stays empty
    } finally {
      setVetLoading(false)
    }
  }

  const handleVetFormChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value, type } = e.target
    if (type === 'checkbox') {
      setVetForm(prev => ({ ...prev, [name]: (e.target as HTMLInputElement).checked }))
    } else {
      setVetForm(prev => ({ ...prev, [name]: value }))
    }
  }

  const handleSaveVetProfile = async () => {
    if (!showVetModal) return
    try {
      setVetSaving(true)
      const payload: Record<string, unknown> = {
        consultationFee: parseFloat(vetForm.consultationFee) || 0,
        bio: vetForm.bio,
        specializations: vetForm.specializations.split(',').map(s => s.trim()).filter(Boolean),
        qualifications: vetForm.qualifications.split(',').map(s => s.trim()).filter(Boolean),
        languages: vetForm.languages.split(',').map(s => s.trim()).filter(Boolean),
        clinicName: vetForm.clinicName,
        clinicAddress: vetForm.clinicAddress,
        ...(vetForm.registerCouncil?.trim() ? { registerCouncil: vetForm.registerCouncil.trim() } : {}),
        licenseNumber: vetForm.licenseNumber,
        yearsOfExperience: parseInt(vetForm.yearsOfExperience) || 0,
        isAvailable: vetForm.isAvailable,
        acceptsEmergency: vetForm.acceptsEmergency,
        profileImage: vetForm.profileImage,
      }
      await apiService.adminUpdateVetProfile(showVetModal.id, payload)
      setVetSaved(true)
      setTimeout(() => setVetSaved(false), 3000)
    } catch {
      alert(t('userManagement.failedUpdateVet'))
    } finally {
      setVetSaving(false)
    }
  }

  return (
    <div className="module-page">
      <div className="page-header">
        <div>
          <h1>{t('userManagement.title')}</h1>
          <p className="page-subtitle">{t('userManagement.subtitle', { count: Math.max(usersTotal, users.length) })}</p>
        </div>
        <div className="page-header-actions">
          <button className="btn btn-outline" onClick={() => onNavigate('/admin/dashboard')}>← {t('userManagement.dashboard')}</button>
        </div>
      </div>

      {closeNotice.length > 0 && (
        <div className="module-alert success" role="status">
          <div>{closeNotice.map(line => <div key={line}>{line}</div>)}</div>
          <button type="button" onClick={() => setCloseNotice([])} className="si-2188ebb7" aria-label="Dismiss">✕</button>
        </div>
      )}
      {actionError && (
        <div className="module-alert error si-101fd1d0">
          <span>⚠️ {actionError}</span>
          <button type="button" onClick={() => setActionError('')} className="si-2188ebb7">✕</button>
        </div>
      )}

      {/* Tabs */}
      <div className="module-tabs si-af65fe13">
        <button className={`module-tab${activeTab === 'users' ? ' active' : ''}`} onClick={() => setActiveTab('users')}>
          👥 Users
        </button>
        <button className={`module-tab${activeTab === 'pending' ? ' active' : ''}`} onClick={() => setActiveTab('pending')}>
          ⏳ Pending Approvals
        </button>
        <button className={`module-tab${activeTab === 'requests' ? ' active' : ''}`} onClick={() => setActiveTab('requests')}>
          🔄 {t('adminRoleRequests.title')}
        </button>
        <button className={`module-tab${activeTab === 'access' ? ' active' : ''}`} onClick={() => setActiveTab('access')}>
          🔐 Access log
        </button>
        <button className={`module-tab${activeTab === 'merge' ? ' active' : ''}`} onClick={() => setActiveTab('merge')}>
          🔗 Join accounts
        </button>
        <button className={`module-tab${activeTab === 'erasure' ? ' active' : ''}`} onClick={() => setActiveTab('erasure')}>
          🧹 Erasure requests
        </button>
      </div>

      {/* ── Pending Approvals Tab ── */}
      {activeTab === 'pending' && (
        <PendingApprovalsTab
          pendingUsers={pendingUsers}
          pendingLoading={pendingLoading}
          pendingMsg={pendingMsg}
          processing={processing}
          onApprove={handleApproveRegistration}
          setShowRejectRegistrationModal={setShowRejectRegistrationModal}
          setRejectRegistrationReason={setRejectRegistrationReason}
        />
      )}

      <RejectRegistrationModal
        showRejectRegistrationModal={showRejectRegistrationModal}
        setShowRejectRegistrationModal={setShowRejectRegistrationModal}
        rejectRegistrationReason={rejectRegistrationReason}
        setRejectRegistrationReason={setRejectRegistrationReason}
        onRejectConfirm={handleRejectRegistration}
        processing={processing}
      />

      {/* ── Role Change Requests Tab ── */}
      {activeTab === 'requests' && (
        <RoleChangeRequestsTab
          roleRequests={roleRequests}
          requestsLoading={requestsLoading}
          requestMsg={requestMsg}
          requestsFilter={requestsFilter}
          setRequestsFilter={setRequestsFilter}
          requestProcessing={requestProcessing}
          onApprove={handleApproveRequest}
          showRejectModal={showRejectModal}
          setShowRejectModal={setShowRejectModal}
          rejectionReason={rejectionReason}
          setRejectionReason={setRejectionReason}
          onRejectConfirm={handleRejectRequest}
        />
      )}

      {activeTab === 'access' && <AccessLogTab />}
      {activeTab === 'merge' && <MergeAccountsTab />}
      {activeTab === 'erasure' && <ErasureRequestsTab />}

      {/* ── Users Tab ── */}
      {activeTab === 'users' && (<>
        <UsersSearchAndTable
          search={search}
          setSearch={setSearch}
          roleFilter={roleFilter}
          setRoleFilter={setRoleFilter}
          statusFilter={statusFilter}
          setStatusFilter={setStatusFilter}
          loading={loading}
          users={users}
          processing={processing}
          formatDate={formatDate}
          onOpenRoleModal={(u) => { setShowRoleModal(u); setNewRole(''); setRoleVetLicense(''); setRoleVetFee('') }}
          onOpenVetProfile={openVetProfile}
          onOpenSecondaryRoles={openSecondaryRoles}
          onOpenResetPassword={(u) => { setShowResetPasswordModal(u); setResetPasswordValue(''); setResetPasswordMsg(''); setResetPasswordError('') }}
          onOpenSignOut={setSignOutUser}
          onOpenPolicies={setPolicyUser}
          onApproveRegistration={handleApproveRegistration}
          onOpenRejectRegistration={(u) => { setShowRejectRegistrationModal(u as any); setRejectRegistrationReason('') }}
          onUnfreeze={handleUnfreezeUser}
          onReactivate={handleReactivateUser}
          onOpenFreeze={(u) => { setShowFreezeModal(u); setActionReason('') }}
          onOpenSuspend={(u) => { setShowSuspendModal(u); setActionReason('') }}
          onOpenArchive={(u) => { setArchiveTarget({ user: u, mode: 'archive' }); setActionReason('') }}
          onOpenRestore={(u) => { setArchiveTarget({ user: u, mode: 'restore' }); setActionReason('') }}
          onOpenAccess={(u, mode) => setAccessTarget({ user: u, mode })}
        />
        {!loading && users.length < usersTotal && (
          <div className="chip-row">
            <button type="button" className="btn btn-outline" disabled={loadingMore} onClick={loadMoreUsers}>
              {loadingMore ? 'Loading...' : `Show more (${users.length} of ${usersTotal})`}
            </button>
          </div>
        )}

        <SignOutEverywhereSheet user={signOutUser} onClose={() => setSignOutUser(null)} />
        <PolicyAcceptancesSheet user={policyUser} onClose={() => setPolicyUser(null)} />

        {vetCheck && (
          <div className="modal-overlay" onClick={() => setVetCheck(null)}>
            <div className="modal-content" onClick={e => e.stopPropagation()}>
              <h2>Approve vet</h2>
              <p>Check the registration number on the council's register, then name that register.</p>
              <div className="module-form-group">
                <label className="module-label" htmlFor="vet-council">Council register checked *</label>
                <input id="vet-council" className="module-input" required maxLength={150} aria-invalid={!!councilError} placeholder="e.g. Karnataka Veterinary Council"
                  value={council} onChange={e => { setCouncil(e.target.value); setCouncilError('') }} />
                {councilError && <p className="module-hint" role="alert">{councilError}</p>}
              </div>
              <button className="btn-secondary" onClick={() => setVetCheck(null)}>Cancel</button>{' '}
              <button className="btn-primary" onClick={confirmVetCheck}>Checked - approve</button>
            </div>
          </div>
        )}

        <RoleChangeModal
          showRoleModal={showRoleModal}
          setShowRoleModal={setShowRoleModal}
          newRole={newRole}
          setNewRole={setNewRole}
          roleVetLicense={roleVetLicense}
          setRoleVetLicense={setRoleVetLicense}
          roleVetFee={roleVetFee}
          setRoleVetFee={setRoleVetFee}
          processing={processing}
          onConfirm={handleChangeRole}
        />

        <VetProfileModal
          showVetModal={showVetModal}
          setShowVetModal={setShowVetModal}
          vetLoading={vetLoading}
          vetForm={vetForm}
          onFormChange={handleVetFormChange}
          vetSaving={vetSaving}
          vetSaved={vetSaved}
          onSave={handleSaveVetProfile}
          formatCurrency={formatCurrency}
        />

        <SecondaryRolesModal
          showSecondaryRolesModal={showSecondaryRolesModal}
          setShowSecondaryRolesModal={setShowSecondaryRolesModal}
          rolesActionMsg={rolesActionMsg}
          rolesActionErr={rolesActionErr}
          setRolesActionErr={setRolesActionErr}
          secondaryRolesLoading={secondaryRolesLoading}
          secondaryRoles={secondaryRoles}
          addRoleValue={addRoleValue}
          setAddRoleValue={setAddRoleValue}
          addRoleNotes={addRoleNotes}
          setAddRoleNotes={setAddRoleNotes}
          onAddRole={handleAddSecondaryRole}
          onRemoveRole={handleRemoveSecondaryRole}
        />

        <FreezeAccountModal
          showFreezeModal={showFreezeModal}
          setShowFreezeModal={setShowFreezeModal}
          actionReason={actionReason}
          setActionReason={setActionReason}
          processing={processing}
          onConfirm={handleFreezeUser}
        />

        <SuspendAccountModal
          showSuspendModal={showSuspendModal}
          setShowSuspendModal={setShowSuspendModal}
          actionReason={actionReason}
          setActionReason={setActionReason}
          processing={processing}
          onConfirm={handleSuspendUser}
        />

        <AccessStartModal user={accessTarget?.user || null} mode={accessTarget?.mode || 'view'} onClose={() => setAccessTarget(null)} />

        <ArchiveAccountModal
          mode={archiveTarget?.mode || 'archive'}
          user={archiveTarget?.user || null}
          onClose={() => setArchiveTarget(null)}
          actionReason={actionReason}
          setActionReason={setActionReason}
          processing={processing}
          onConfirm={handleArchiveConfirm}
        />

        <ResetPasswordModal
          showResetPasswordModal={showResetPasswordModal}
          setShowResetPasswordModal={setShowResetPasswordModal}
          resetPasswordMsg={resetPasswordMsg}
          resetPasswordValue={resetPasswordValue}
          setResetPasswordValue={setResetPasswordValue}
          resetPasswordSaving={resetPasswordSaving}
          resetPasswordError={resetPasswordError}
          onConfirm={handleResetPassword}
        />
      </>)}
    </div>
  )
}

export default UserManagement
