import React from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { useFormErrors, FormErrorSummary, RequiredLegend, required, type FormSchema } from '../../forms'
import HmField from './HmField'
import AnimalSelect from './AnimalSelect'
import type { Animal, AllergyFormState } from './herdMedicalShared'

interface AddAllergyModalProps {
  allergyForm: AllergyFormState
  setAllergyForm: React.Dispatch<React.SetStateAction<AllergyFormState>>
  onSubmit: (e: React.FormEvent) => void
  onClose: () => void
  saving: boolean
  animals: Animal[]
  speciesLabel: (species: string, t: TFunction) => string
}

const AddAllergyModal: React.FC<AddAllergyModalProps> = ({ allergyForm, setAllergyForm, onSubmit, onClose, saving, animals, speciesLabel }) => {
  const { t } = useTranslation()
  const schema: FormSchema = {
    animalId: { label: t('herdMedical.modal.animal'), rules: [required(t('herdMedical.modal.animal'))] },
    allergen: { label: t('herdMedical.table.allergen'), rules: [required(t('herdMedical.table.allergen'))] },
  }
  const form = useFormErrors(schema, allergyForm as unknown as Record<string, unknown>)
  // Pressing save with something missing marks and explains each field inside the modal (the page's own message sits behind it).
  const submit = (e: React.FormEvent) => { e.preventDefault(); if (form.validate()) onSubmit(e) }
  return (
    <div className="hm-modal-overlay" onClick={onClose}>
      <div className="hm-modal" onClick={e => e.stopPropagation()}>
        <h2 className="si-d4411fdc">{t('herdMedical.modal.recordAllergy')}</h2>
        <form onSubmit={submit} noValidate>
          <RequiredLegend />
          <HmField form={form} name="animalId" label={t('herdMedical.modal.animal')} required>
            {p => <AnimalSelect fieldProps={p} animals={animals} value={allergyForm.animalId} onChange={v => setAllergyForm(f => ({ ...f, animalId: v }))} speciesLabel={speciesLabel} />}
          </HmField>
          <div className="hm-field-row">
            <HmField form={form} name="allergen" rowClass="si-6acd75e8" label={t('herdMedical.table.allergen')} required>
              {p => <input {...p} type="text" className="search-input si-7d984748" value={allergyForm.allergen} onChange={e => setAllergyForm(f => ({ ...f, allergen: e.target.value }))} placeholder={t('herdMedical.modal.allergenPlaceholder')} />}
            </HmField>
            <div className="si-6acd75e8"><label className="hm-field-label">{t('herdMedical.table.severity')}</label>
              <select value={allergyForm.severity} onChange={e => setAllergyForm(f => ({ ...f, severity: e.target.value }))} className="search-input si-7d984748">
                <option value="low">{t('herdMedical.severity.low')}</option><option value="normal">{t('herdMedical.severity.normal')}</option><option value="high">{t('herdMedical.severity.high')}</option><option value="critical">{t('herdMedical.severity.critical')}</option>
              </select>
            </div>
          </div>
          <div className="hm-field"><label className="hm-field-label">{t('herdMedical.table.reaction')}</label><input type="text" className="search-input si-7d984748" value={allergyForm.reaction} onChange={e => setAllergyForm(f => ({ ...f, reaction: e.target.value }))} placeholder={t('herdMedical.modal.reactionPlaceholder')} /></div>
          <div className="hm-field"><label className="hm-field-label">{t('common.notes')}</label><textarea className="search-input si-51f96471" value={allergyForm.notes} onChange={e => setAllergyForm(f => ({ ...f, notes: e.target.value }))} placeholder={t('herdMedical.modal.notesPlaceholder')} /></div>
          <FormErrorSummary form={form} />
          <div className="si-66181d73">
            <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
            <button type="submit" className="btn btn-primary" disabled={saving} {...viewOnlyLock()}>{saving ? t('herdMedical.modal.saving') : t('herdMedical.modal.recordAllergy')}</button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default AddAllergyModal
