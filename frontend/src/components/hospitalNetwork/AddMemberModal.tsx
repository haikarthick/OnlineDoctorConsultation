import React, { useState, useEffect } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import apiService from '../../services/api'
import { MEMBER_ROLES, NetworkHospital } from './hospitalNetworksShared'

import { userMessage } from '../../utils/userMessage'
import { useFormErrors, FormField, type FormSchema, type Rule } from '../../forms'
export interface AddMemberModalProps {
  networkId: string
  networkHospitals: NetworkHospital[]
  onClose: () => void
  onAdded: () => void
  onInviteInstead: () => void
  t: (key: string, options?: Record<string, unknown>) => string
}

const AddMemberModal: React.FC<AddMemberModalProps> = ({ networkId, networkHospitals, onClose, onAdded, onInviteInstead, t }) => {
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<Array<{ id: string; firstName: string; lastName: string; email: string; role: string }>>([])
  const [selectedUser, setSelectedUser] = useState<{ id: string; firstName: string; lastName: string; email: string; role: string } | null>(null)
  const [searching, setSearching] = useState(false)
  const [networkRole, setNetworkRole] = useState('hospital_staff')
  const [hospitalId, setHospitalId] = useState('')
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  // The candidate list is bounded by this network's own hospitals, so it is small enough to
  // load up front - an empty query returns every eligible person. That is why there is no
  // minimum length here any more: typing filters an already-visible list rather than being
  // the only way to see one.
  useEffect(() => {
    if (selectedUser) return
    const timer = setTimeout(async () => {
      setSearching(true)
      try {
        const res = await apiService.searchNetworkUsers(networkId, searchQuery)
        setSearchResults(res.data?.data || [])
      } catch { setSearchResults([]) }
      finally { setSearching(false) }
    }, searchQuery ? 350 : 0)
    return () => clearTimeout(timer)
  }, [searchQuery, selectedUser, networkId])

  const pickRule: Rule = (_v, all) => (all.picked === 'true' ? null : { key: 'forms.choose', params: { field: t('hospitalNetworks.mf.personFromList') } })
  const pickSchema: FormSchema = { user: { label: t('hospitalNetworks.mf.searchUser'), rules: [pickRule] } }
  const pickForm = useFormErrors(pickSchema, { user: searchQuery, picked: String(!!selectedUser) })
  const handleAdd = async () => {
    if (!pickForm.validate() || !selectedUser) return
    setSaving(true); setError('')
    try {
      await apiService.addNetworkMember(networkId, {
        userId: selectedUser.id,
        networkRole,
        hospitalId: hospitalId || undefined,
        notes: notes || undefined,
      })
      onAdded()
    } catch (err: any) {
      setError(userMessage(err))
    } finally { setSaving(false) }
  }

  return (
    <div className="hn-modal-overlay" onClick={onClose}>
      <div className="hn-modal hn-modal-sm" onClick={e => e.stopPropagation()}>
        <div className="hn-modal-header">
          <h2>➕ {t('hospitalNetworks.detail.addMember')}</h2>
          <button type="button" className="hn-modal-close" onClick={onClose} aria-label={t('common.close')}>✕</button>
        </div>
        <div className="hn-modal-body">
          {error && <div className="module-alert error">{error}</div>}

          <div className="module-form-group">
            <FormField form={pickForm} name="user" groupClass="module-form-group-bare" labelClassName="module-label" label={t('hospitalNetworks.mf.searchUser')} required>
              {p => (
                <input
                  {...p}
                  className="module-input"
                  value={searchQuery}
                  onChange={e => { setSearchQuery(e.target.value); setSelectedUser(null) }}
                  placeholder={t('hospitalNetworks.mf.filterPh')}
                  autoFocus
                />
              )}
            </FormField>
            <p className="hn-field-hint">
              {t('hospitalNetworks.mf.staffHint')}
            </p>
            {searching && <p className="si-acff8193">🔍 {t('hospitalNetworks.mf.searching')}</p>}

            {searchResults.length > 0 && !selectedUser && (
              <div className="si-22cbcd6a">
                {searchResults.map(u => (
                  <div
                    key={u.id}
                    onClick={() => { setSelectedUser(u); setSearchQuery(`${u.firstName} ${u.lastName} (${u.email})`) }}
                    className="si-632b9cb5"
                    onMouseEnter={e => (e.currentTarget.style.background = '#f9fafb')}
                    onMouseLeave={e => (e.currentTarget.style.background = '#fff')}
                  >
                    <span className="si-a9b7f385">{u.firstName} {u.lastName}</span>
                    <span className="si-48a0b045">{u.email} • {u.role}</span>
                  </div>
                ))}
              </div>
            )}
            {searchResults.length === 0 && !searching && !selectedUser && (
              <div className="si-fa4fc649">
                <p className="si-519a52ea">
                  {searchQuery
                    ? t('hospitalNetworks.mf.noMatch', { query: searchQuery })
                    : t('hospitalNetworks.mf.allMembers')}
                </p>
                <p className="si-79d4f0fa">
                  {t('hospitalNetworks.mf.inviteHint')}
                </p>
                <button
                  type="button"
                  onClick={onInviteInstead}
                  className="si-20f10f40"
                 {...viewOnlyLock()}>
                  ✉️ {t('hospitalNetworks.mf.inviteInstead')} →
                </button>
              </div>
            )}

            {selectedUser && (
              <div className="si-b6f52d6c">
                <div>
                  <span className="si-b2cfcbec">✅ {selectedUser.firstName} {selectedUser.lastName}</span>
                  <span className="si-824a7a1e">{selectedUser.email}</span>
                </div>
                <button type="button" className="si-4b47cdf7" onClick={() => { setSelectedUser(null); setSearchQuery('') }}>✕</button>
              </div>
            )}
          </div>

          <div className="module-form-group">
            <label className="module-label">{t('hospitalNetworks.mf.networkRole')}</label>
            <select className="module-input" value={networkRole} onChange={e => setNetworkRole(e.target.value)}>
              {MEMBER_ROLES.map(r => <option key={r.value} value={r.value}>{t(`networkRoleMatrix.roles.${r.value}`, { defaultValue: r.label })}</option>)}
            </select>
          </div>

          {networkHospitals.length > 0 && (
            <div className="module-form-group">
              <label className="module-label">{t('hospitalNetworks.mf.assignBranch')} <span className="si-f7764c70">({t('common.optional')})</span></label>
              <select className="module-input" value={hospitalId} onChange={e => setHospitalId(e.target.value)}>
                <option value="">{t('hospitalNetworks.mf.notAssigned')}</option>
                {networkHospitals.map(h => <option key={h.id} value={h.id}>{h.name}</option>)}
              </select>
            </div>
          )}

          <div className="module-form-group">
            <label className="module-label">{t('hospitalNetworks.mf.notes')} <span className="si-f7764c70">({t('common.optional')})</span></label>
            <input className="module-input" value={notes} onChange={e => setNotes(e.target.value)} placeholder={t('hospitalNetworks.mf.notesPh')} />
          </div>

          <p className="si-2c2a1863">{t('hospitalNetworks.mf.memberRequiredNote')}</p>
        </div>

        <div className="hn-modal-actions si-70412b08">
          <button type="button" className="module-btn" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="module-btn primary" disabled={saving} onClick={handleAdd}>
            {saving ? `⏳ ${t('hospitalNetworks.mf.adding')}` : `➕ ${t('hospitalNetworks.detail.addMember')}`}
          </button>
        </div>
      </div>
    </div>
  )
}

export default AddMemberModal
