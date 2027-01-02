import { useTranslation } from 'react-i18next'
import { useMasterData } from '../../context/MasterDataContext'

/**
 * HP-037: a sale listing of a CITES-listed exotic pet carries its PARIVESH registration number (Living Animal Species
 * (Reporting and Registration) Rules 2024: no transfer without the certificate). Shown only for such a breed; the
 * server refuses the listing without it (MP_WILDLIFE_REGISTRATION). Buyers see it on the listing.
 */
export function WildlifeRegistrationField({ species, breed, value, onChange }: { species: string; breed: string; value: string; onChange: (v: string) => void }) {
  const { t } = useTranslation()
  const { breedNeedsRegistration } = useMasterData()
  if (!breedNeedsRegistration?.(species, breed)) return null
  return (
    <div className="module-form-group" data-testid="wildlife-registration-field">
      <label className="module-label" htmlFor="mp-wildlife-reg">{t('marketplace.wildlifeRegistration.label')}</label>
      <input id="mp-wildlife-reg" className="module-input" value={value} maxLength={100} onChange={e => onChange(e.target.value)}
        placeholder={t('marketplace.wildlifeRegistration.placeholder')} />
      <span className="an-field-hint">{t('marketplace.wildlifeRegistration.hint')}</span>
    </div>
  )
}

export default WildlifeRegistrationField
