import React from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { useFormErrors, FormErrorSummary, RequiredLegend, required, type FormSchema } from '../../forms'
import HmField from './HmField'
import SubjectPicker from './SubjectPicker'
import type { Animal, AnimalGroup, VaccFormState } from './herdMedicalShared'

interface AddVaccinationModalProps {
  vaccForm: VaccFormState
  setVaccForm: React.Dispatch<React.SetStateAction<VaccFormState>>
  onSubmit: (e: React.FormEvent) => void
  onClose: () => void
  saving: boolean
  animals: Animal[]
  groups: AnimalGroup[]
  speciesLabel: (species: string, t: TFunction) => string
  vaccineProtocols: any[]
  onVaccineProtocolSelect: (name: string) => void
}

const AddVaccinationModal: React.FC<AddVaccinationModalProps> = ({
  vaccForm, setVaccForm, onSubmit, onClose, saving, animals, groups, speciesLabel, vaccineProtocols, onVaccineProtocolSelect,
}) => {
  const { t } = useTranslation()
  const isGroup = vaccForm.subjectType === 'group'
  const schema: FormSchema = {
    ...(isGroup
      ? { groupId: { label: t('herdMedical.modal.subjectGroup'), rules: [required(t('herdMedical.modal.subjectGroup'))] } }
      : { animalId: { label: t('herdMedical.modal.animal'), rules: [required(t('herdMedical.modal.animal'))] } }),
    vaccineName: { label: t('herdMedical.modal.vaccineName'), rules: [required(t('herdMedical.modal.vaccineName'))] },
    dateAdministered: { label: t('herdMedical.modal.dateAdministered'), rules: [required(t('herdMedical.modal.dateAdministered'))] },
  }
  const form = useFormErrors(schema, vaccForm as unknown as Record<string, unknown>)
  const submit = (e: React.FormEvent) => { e.preventDefault(); if (form.validate()) onSubmit(e) }
  return (
    <div className="hm-modal-overlay" onClick={onClose}>
      <div className="hm-modal" onClick={e => e.stopPropagation()}>
        <h2 className="si-d4411fdc">{t('herdMedical.modal.recordVaccination')}</h2>
        <p className="si-a43648b0">{t('herdMedical.modal.vaccDescription')}</p>
        <form onSubmit={submit} noValidate>
          <RequiredLegend />
          <SubjectPicker
            subjectType={vaccForm.subjectType} animalId={vaccForm.animalId} groupId={vaccForm.groupId}
            onChange={patch => setVaccForm(f => ({ ...f, ...patch, vaccineName: '', vaccineType: '', dosage: '', nextDueDate: '' }))}
            animals={animals} groups={groups} speciesLabel={speciesLabel} form={form}
          />
          {vaccForm.subjectType === 'group' && (
            <div className="hm-field"><label className="hm-field-label">{t('herdMedical.modal.headCountTreated')}</label>
              <input type="number" inputMode="decimal" min="0" className="search-input si-7d984748" value={vaccForm.headCountTreated}
                onChange={e => setVaccForm(f => ({ ...f, headCountTreated: e.target.value }))} /></div>
          )}
          {vaccineProtocols.length > 0 && (
            <div className="hm-protocol-hint">
              💉 {t('herdMedical.modal.protocolsAvailable', { count: vaccineProtocols.length })}
            </div>
          )}
          <div className="hm-field-row">
            <HmField form={form} name="vaccineName" rowClass="si-6acd75e8" label={t('herdMedical.modal.vaccineName')} required>
              {p => (
                <>
                  <input
                    {...p}
                    type="text"
                    list="vaccine-protocol-datalist"
                    className="search-input si-7d984748"
                    value={vaccForm.vaccineName}
                    onChange={e => onVaccineProtocolSelect(e.target.value)}
                    placeholder={vaccineProtocols.length > 0 ? t('herdMedical.modal.vaccineNameSuggestPlaceholder') : t('herdMedical.modal.vaccineNamePlaceholder')}
                  />
                  <datalist id="vaccine-protocol-datalist">
                    {vaccineProtocols.map((pr: any) => (
                      <option key={pr.id} value={pr.name}>{pr.disease} ({pr.vaccineCategory})</option>
                    ))}
                  </datalist>
                </>
              )}
            </HmField>
            <div className="si-6acd75e8"><label className="hm-field-label">{t('herdMedical.modal.vaccineType')}</label><input type="text" className="search-input si-7d984748" value={vaccForm.vaccineType} onChange={e => setVaccForm(f => ({ ...f, vaccineType: e.target.value }))} placeholder={t('herdMedical.modal.vaccineTypePlaceholder')} /></div>
          </div>
          <div className="hm-field-row">
            <HmField form={form} name="dateAdministered" rowClass="si-6acd75e8" label={t('herdMedical.modal.dateAdministered')} required>
              {p => <input {...p} type="date" className="search-input si-7d984748" value={vaccForm.dateAdministered} onChange={e => setVaccForm(f => ({ ...f, dateAdministered: e.target.value }))} />}
            </HmField>
            <div className="si-6acd75e8"><label className="hm-field-label">{t('herdMedical.modal.nextDueDate')}</label><input type="date" className="search-input si-7d984748" value={vaccForm.nextDueDate} onChange={e => setVaccForm(f => ({ ...f, nextDueDate: e.target.value }))} /></div>
          </div>
          <div className="hm-field-row">
            <div className="si-6acd75e8"><label className="hm-field-label">{t('herdMedical.modal.batchNumber')}</label><input type="text" className="search-input si-7d984748" value={vaccForm.batchNumber} onChange={e => setVaccForm(f => ({ ...f, batchNumber: e.target.value }))} /></div>
            <div className="si-6acd75e8"><label className="hm-field-label">{t('herdMedical.modal.manufacturer')}</label><input type="text" className="search-input si-7d984748" value={vaccForm.manufacturer} onChange={e => setVaccForm(f => ({ ...f, manufacturer: e.target.value }))} /></div>
          </div>
          <div className="hm-field-row">
            <div className="si-6acd75e8"><label className="hm-field-label">{t('herdMedical.modal.dosage')}</label><input type="text" className="search-input si-7d984748" value={vaccForm.dosage} onChange={e => setVaccForm(f => ({ ...f, dosage: e.target.value }))} placeholder={t('herdMedical.modal.dosagePlaceholder')} /></div>
            <div className="si-6acd75e8"><label className="hm-field-label">{t('herdMedical.modal.certificateNumber')}</label><input type="text" className="search-input si-7d984748" value={vaccForm.certificateNumber} onChange={e => setVaccForm(f => ({ ...f, certificateNumber: e.target.value }))} /></div>
          </div>
          <FormErrorSummary form={form} />
          <div className="si-66181d73">
            <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
            <button type="submit" className="btn btn-primary" disabled={saving} {...viewOnlyLock()}>{saving ? t('herdMedical.modal.saving') : t('herdMedical.modal.recordVaccination')}</button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default AddVaccinationModal
