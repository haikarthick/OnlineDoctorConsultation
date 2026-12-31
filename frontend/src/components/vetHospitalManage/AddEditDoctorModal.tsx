import React from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import type { TFunction } from 'i18next'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, chosen, numberBetween, type FormSchema } from '../../forms'
import type { HospitalDepartment, HospitalDoctor } from '../../types'
import { EMPLOYMENT_TYPES } from './vetHospitalManageShared'
import '../places/farmData.css'

interface DoctorForm { doctorId: string; hospitalRole: string; employmentType: string; departmentId: string; title: string; consultationFee: string; isPrimaryHospital: boolean }

interface Props {
  roles: string[]
  t: TFunction
  show: boolean
  editDoctor: HospitalDoctor | null
  doctorForm: DoctorForm
  setDoctorForm: React.Dispatch<React.SetStateAction<DoctorForm>>
  modalMsg: { text: string; isError: boolean } | null
  vetSearch: string
  setVetSearch: (v: string) => void
  allVets: any[]
  vetSearchLoading: boolean
  /** HP-044: the vet list could not be loaded - said in words, not shown as an empty list */
  vetLoadFailed?: boolean
  selectedVetName: string
  setSelectedVetName: (v: string) => void
  specFilter: string
  setSpecFilter: (v: string) => void
  filteredVets: any[]
  allSpecializations: string[]
  existingDoctorIdsCount: number
  departments: HospitalDepartment[]
  currency: string
  onClose: () => void
  onSubmit: (e: React.FormEvent) => void
}

const AddEditDoctorModal: React.FC<Props> = ({ roles,
  t, show, editDoctor, doctorForm, setDoctorForm, modalMsg, vetSearch, setVetSearch, allVets,
  vetSearchLoading, vetLoadFailed = false, selectedVetName, setSelectedVetName, specFilter, setSpecFilter, filteredVets,
  allSpecializations, existingDoctorIdsCount, departments, currency, onClose, onSubmit,
}) => {
  const schema: FormSchema = {
    doctorId: { label: t('vetHospitalManage.modal.selectVet'), rules: editDoctor ? [] : [chosen(t('vetHospitalManage.modal.selectVet'))] },
    consultationFee: { label: t('vetHospitalManage.modal.consultationFee', { currency }), rules: [numberBetween(t('vetHospitalManage.modal.consultationFee', { currency }), 0, 10000000)] },
  }
  const form = useFormErrors(schema, doctorForm as unknown as Record<string, unknown>)
  const submit = (e: React.FormEvent) => { e.preventDefault(); if (form.validate()) onSubmit(e) }
  if (!show) return null
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content si-197ba518" onClick={e => e.stopPropagation()}>
        <button type="button" className="modal-close" onClick={onClose} aria-label={t('common.close')}>✕</button>
        <h2>{editDoctor ? t('vetHospitalManage.modal.editDoctor') : t('vetHospitalManage.modal.addDoctor')}</h2>
        <form onSubmit={submit} noValidate className="vh-form">
          <RequiredLegend />
          {modalMsg && <div className={`modal-alert ${modalMsg.isError ? 'error' : 'success'}`}>{modalMsg.text}</div>}
          {!editDoctor && (
            <FormField form={form} name="doctorId" label={t('vetHospitalManage.modal.selectVet')} required>
              {p => (
              <div id={p.id} aria-invalid={p['aria-invalid']} aria-describedby={p['aria-describedby']} tabIndex={-1}>
              {selectedVetName ? (
                <div className="vet-selected-chip">
                  <span>👨‍⚕️ {selectedVetName}</span>
                  <button type="button" className="vet-chip-clear" onClick={() => {
                    setSelectedVetName(''); setDoctorForm(f => ({ ...f, doctorId: '' }))
                  }}>✕</button>
                </div>
              ) : (
                <>
                  {/* HP-044 (owner 2026-12-30): every restriction says why and what to do - only checked vets are listed */}
                  <p className="fd-hint" data-testid="add-vet-checked-only">{t('vetHospitalManage.modal.checkedOnlyNote')}</p>
                  <input
                    value={vetSearch}
                    onChange={e => setVetSearch(e.target.value)}
                    placeholder={t('vetHospitalManage.modal.vetSearchHint')}
                    autoComplete="off"
                    className="si-3c64c436"
                  />
                  {allSpecializations.length > 0 && (
                    <div className="si-8d41d654">
                      <button type="button" onClick={() => setSpecFilter('')} className={`vh-spec-filter-btn${specFilter === '' ? ' is-active' : ''}`}>{t('common.all')}</button>
                      {allSpecializations.slice(0, 8).map(s => (
                        <button type="button" key={s} onClick={() => setSpecFilter(specFilter === s ? '' : s)} className={`vh-spec-filter-btn${specFilter === s ? ' is-active' : ''}`}>{s}</button>
                      ))}
                    </div>
                  )}
                  <div className="si-d252a329">
                    {vetSearchLoading && <div className="si-61ce8c47">{t('vetHospitalManage.modal.vetSearchLoading')}</div>}
                    {!vetSearchLoading && filteredVets.length === 0 && (
                      <div className="si-61ce8c47" data-testid="add-vet-empty" role={vetLoadFailed ? 'alert' : undefined}>
                        {vetLoadFailed ? t('vetHospitalManage.modal.loadFailed')
                          : allVets.length === 0 ? t('vetHospitalManage.modal.noVetsYet') : t('vetHospitalManage.modal.noMatch')}
                      </div>
                    )}
                    {!vetSearchLoading && filteredVets.map((v: any) => (
                      <div key={v.userId}
                        onClick={() => {
                          setDoctorForm(f => ({ ...f, doctorId: v.userId }))
                          setSelectedVetName(`${v.firstName || ''} ${v.lastName || ''}`.trim() + (v.email ? ` (${v.email})` : ''))
                        }}
                        className="si-42884720 vh-vet-result-row"
                      >
                        <div className="si-26d7edc3">
                          <div className="si-a9b7f385">👨‍⚕️ {v.firstName} {v.lastName}</div>
                          <div className="si-7f4ca63a">{v.email}</div>
                          {v.specializations?.length > 0 && (
                            <div className="si-f49f847e">
                              {v.specializations.slice(0, 3).map((s: string) => (
                                <span key={s} className="si-03983371">{s}</span>
                              ))}
                            </div>
                          )}
                        </div>
                        <div className="si-d052cd20">
                          {v.rating > 0 && <div className="si-7c2973e6">⭐ {Number(v.rating).toFixed(1)}</div>}
                          {v.yearsOfExperience > 0 && <div className="si-26b03e6b">{t('vetHospitalManage.modal.yearsExp', { count: v.yearsOfExperience })}</div>}
                          <div className={`vh-availability-text${v.isAvailable ? ' is-available' : ' is-unavailable'}`}>{v.isAvailable ? `● ${t('vetHospitalManage.modal.available')}` : `○ ${t('vetHospitalManage.modal.unavailable')}`}</div>
                          {/* only the admin is shown unchecked vets; the list says which ones (isVerified is the check, VET_CHECKED_SQL) */}
                          {!v.isVerified && <div className="fd-tag" data-testid="add-vet-not-checked">{t('vetHospitalManage.modal.notChecked')}</div>}
                        </div>
                      </div>
                    ))}
                  </div>
                  {!vetSearchLoading && allVets.length > 0 && (
                    <div className="si-0610a7ce">{t('vetHospitalManage.modal.showing', { shown: filteredVets.length, total: allVets.length })}{existingDoctorIdsCount > 0 ? ` ${t('vetHospitalManage.modal.alreadyAdded', { count: existingDoctorIdsCount })}` : ''}</div>
                  )}
                </>
              )}
              </div>
              )}
            </FormField>
          )}
          <div className="form-row">
            <div className="form-group">
              <label>{t('vetHospitalManage.modal.hospitalRole')}</label>
              <select value={doctorForm.hospitalRole} onChange={e => setDoctorForm(f => ({ ...f, hospitalRole: e.target.value }))}>
                {roles.map(r => <option key={r} value={r}>{r.replace(/_/g,' ')}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label>{t('vetHospitalManage.modal.employmentType')}</label>
              <select value={doctorForm.employmentType} onChange={e => setDoctorForm(f => ({ ...f, employmentType: e.target.value }))}>
                {EMPLOYMENT_TYPES.map(et => <option key={et} value={et}>{et.replace(/_/g,' ')}</option>)}
              </select>
            </div>
          </div>
          <div className="form-row">
            <div className="form-group">
              <label>{t('vetHospitalManage.modal.titleDesignation')}</label>
              <input value={doctorForm.title} onChange={e => setDoctorForm(f => ({ ...f, title: e.target.value }))} placeholder={t('vetHospitalManage.modal.titleHint')} />
            </div>
            <div className="form-group">
              <label>{t('vetHospitalManage.invite.department')}</label>
              <select value={doctorForm.departmentId} onChange={e => setDoctorForm(f => ({ ...f, departmentId: e.target.value }))}>
                <option value="">- None -</option>
                {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </div>
          </div>
          <FormField form={form} name="consultationFee" label={t('vetHospitalManage.modal.consultationFee', { currency })}>
            {p => <input {...p} type="number" inputMode="decimal" value={doctorForm.consultationFee} onChange={e => setDoctorForm(f => ({ ...f, consultationFee: e.target.value }))} placeholder="e.g. 500" min="0" />}
          </FormField>
          <label className="vh-toggle si-5afcd5fa">
            <input type="checkbox" checked={doctorForm.isPrimaryHospital} onChange={e => setDoctorForm(f => ({ ...f, isPrimaryHospital: e.target.checked }))} />
            {t('vetHospitalManage.modal.primaryHospital')}
          </label>
          <FormErrorSummary form={form} />
          <div className="form-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
            <button type="submit" className="btn-primary" {...viewOnlyLock()}>{editDoctor ? t('vetHospitalManage.settings.saveBtn') : t('vetHospitalManage.modal.addDoctor')}</button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default AddEditDoctorModal
