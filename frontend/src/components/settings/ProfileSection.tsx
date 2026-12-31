import React from 'react'
import { useViewOnly } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'

interface ProfileSectionProps {
  formData: { firstName: string; lastName: string; email: string; phone: string; village: string }
  onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => void
  onSave: () => void
  saving: boolean
  saved: boolean
}

const ProfileSection: React.FC<ProfileSectionProps> = ({ formData, onChange, onSave, saving, saved }) => {
  const { t } = useTranslation()
  const lock = useViewOnly()
  return (
    <div className="settings-section">
      <h2>{t('settings.profile.title')}</h2>
      <div className="settings-form">
        <div className="form-group">
          <label htmlFor="profile-first-name">{t('settings.profile.firstName')}</label>
          <input id="profile-first-name" type="text" name="firstName" value={formData.firstName} onChange={onChange} />
        </div>
        <div className="form-group">
          <label htmlFor="profile-last-name">{t('settings.profile.lastName')}</label>
          <input id="profile-last-name" type="text" name="lastName" value={formData.lastName} onChange={onChange} />
        </div>
        <div className="form-group">
          <label htmlFor="profile-email">{t('settings.profile.email')}</label>
          <input id="profile-email" type="email" name="email" value={formData.email} disabled />
        </div>
        <div className="form-group">
          <label htmlFor="profile-phone">{t('settings.profile.phone')}</label>
          <input id="profile-phone" type="tel" name="phone" value={formData.phone} onChange={onChange} />
        </div>
        <div className="form-group">
          <label htmlFor="profile-village">{t('settings.village')}</label>
          <input id="profile-village" name="village" maxLength={120} value={formData.village} onChange={onChange} />
          <p className="module-hint">{t('settings.villageHint')}</p>
        </div>
        <button className="btn-primary" onClick={onSave} disabled={saving} {...lock}>
          {saving ? t('settings.saving') : t('settings.profile.saveChanges')}
        </button>
        {saved && <span className="si-cff10492">{t('settings.saved')}</span>}
      </div>
    </div>
  )
}

export default ProfileSection
