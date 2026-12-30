import { useTranslation } from 'react-i18next'
import { useMasterData } from '../../context/MasterDataContext'

/**
 * HP-037 (domain review A4): CITES-listed exotic pets (African grey, macaws, Asian arowana, ball python, sulcata ...)
 * are legal to keep, but India's Living Animal Species (Reporting and Registration) Rules 2024 ask the holder to
 * register them on PARIVESH and report births and transfers. One line under the breed says so; a sale listing of one
 * asks for the registration number (the server refuses one without it, MP_WILDLIFE_REGISTRATION).
 */
export function RegistrationHint({ species, breed }: { species?: string; breed?: string }) {
  const { t } = useTranslation()
  const { breedNeedsRegistration } = useMasterData()
  if (!breedNeedsRegistration?.(species, breed)) return null
  return <span className="an-field-hint" data-testid="registration-hint">{t('animals.registrationHint')}</span>
}

export default RegistrationHint
