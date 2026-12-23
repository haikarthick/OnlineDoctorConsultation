import { Link } from 'react-router-dom'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { VetFormState } from './settingsShared'

interface ClinicAvailabilitySectionProps {
  vetForm: VetFormState
  onVetChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => void
  onSave: () => void
  saving: boolean
  saved: boolean
}

const ClinicAvailabilitySection: React.FC<ClinicAvailabilitySectionProps> = ({
  vetForm, onVetChange, onSave, saving, saved,
}) => {
  const { t } = useTranslation()
  return (
    <div className="settings-section">
      <h2>{t('settings.clinic.title')}</h2>
      <div className="settings-form">
        <div className="form-group">
          <label>{t('settings.clinic.name')}</label>
          <input type="text" name="clinicName" value={vetForm.clinicName} onChange={onVetChange}
            placeholder={t('settings.clinic.namePlaceholder')} />
        </div>
        <div className="form-group">
          <label>{t('settings.clinic.address')}</label>
          <input type="text" name="clinicAddress" value={vetForm.clinicAddress} onChange={onVetChange}
            placeholder={t('settings.clinic.addressPlaceholder')} />
        </div>
        {/* Hours live in one place: the schedule that booking uses. */}
        <p><Link to="/doctor/manage-schedule">{t('settings.clinic.hoursInSchedule')}</Link></p>
        <div className="si-be731a69">
          <label className="si-0c7e7279">
            <input type="checkbox" name="isAvailable" checked={vetForm.isAvailable} onChange={onVetChange} />
            <span>{t('settings.clinic.availableForConsultations')}</span>
          </label>
          <label className="si-0c7e7279">
            <input type="checkbox" name="acceptsEmergency" checked={vetForm.acceptsEmergency} onChange={onVetChange} />
            <span>{t('settings.clinic.acceptEmergency')}</span>
          </label>
        </div>
        <button className="btn-primary" onClick={onSave} disabled={saving} {...viewOnlyLock()}>
          {saving ? t('settings.saving') : t('settings.professional.saveProfile')}
        </button>
        {saved && <span className="si-cff10492">{t('settings.professional.profileSaved')}</span>}
      </div>
    </div>
  )
}

export default ClinicAvailabilitySection
