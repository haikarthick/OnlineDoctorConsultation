import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { useAuth } from '../../context/AuthContext'
import { businessToday } from '../../utils/businessDate'
import { userMessage } from '../../utils/userMessage'
import { EditFieldsSheet, type SheetField } from '../mobile/RowActions'
import type { AnimalData } from './animalsShared'
import '../clinicDesk/clinicDesk.css'

/** The owner records that the animal has died, or corrects a mistake (VPR-057). A farm animal's death is recorded in Daily records, so only the correction shows. */
const LifeStatus: React.FC<{ animal: AnimalData; onChanged: () => void }> = ({ animal, onChanged }) => {
  const { t } = useTranslation()
  const { user } = useAuth()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const dead = animal.status === 'deceased'
  const mine = !!user?.id && animal.ownerId === user.id

  const correct = async () => {
    if (!window.confirm(t('clinicDesk.diedMistakeConfirm', { name: animal.name }))) return
    setError('')
    try { await apiService.setAnimalDied(animal.id, { died: false }); onChanged() }
    catch (err) { setError(userMessage(err, 'clinicDesk.actionFailed')) }
  }

  if (!dead && (!mine || animal.enterpriseId)) return null
  return (
    <div>
      {dead && <p className="cd-note" role="status"><strong>{t('animals.deceasedBadge')}.</strong> {t('clinicDesk.deceasedNote')}</p>}
      {mine && (dead
        ? <button type="button" className="cd-more" onClick={correct}>{t('clinicDesk.diedMistake')}</button>
        : <button type="button" className="cd-more" onClick={() => setOpen(true)}>{t('clinicDesk.died', { name: animal.name })}</button>)}
      {error && <p className="cd-note is-error" role="alert">{error}</p>}
      <EditFieldsSheet
        open={open}
        title={t('clinicDesk.diedTitle', { name: animal.name })}
        fields={[{ key: 'date', label: t('clinicDesk.diedDate'), type: 'date', required: true }] as SheetField[]}
        initial={{ date: businessToday() }}
        onSave={values => apiService.setAnimalDied(animal.id, { died: true, date: values.date })}
        onClose={() => setOpen(false)}
        onDone={onChanged}
      />
    </div>
  )
}

export default LifeStatus
