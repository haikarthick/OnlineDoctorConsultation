import React from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { Animal } from './herdMedicalShared'
import type { FieldInputProps } from '../../forms'

interface AnimalSelectProps {
  animals: Animal[]
  value: string
  onChange: (v: string) => void
  /** id, blur and aria attributes from a FormField (shared forms pattern). */
  fieldProps?: Partial<FieldInputProps>
  speciesLabel: (species: string, t: TFunction) => string
}

const AnimalSelect: React.FC<AnimalSelectProps> = ({ animals, value, onChange, fieldProps, speciesLabel }) => {
  const { t } = useTranslation()
  return (
    <select {...fieldProps} value={value} onChange={e => onChange(e.target.value)} className="search-input si-7d984748">
      <option value="">{t('herdMedical.selectAnimal')}</option>
      {animals.map(a => (
        <option key={a.id} value={a.id}>
          {a.name} ({speciesLabel(a.species, t)}{a.breed ? ' - ' + a.breed : ''}{a.groupName ? ' | ' + a.groupName : ''})
        </option>
      ))}
    </select>
  )
}

export default AnimalSelect
