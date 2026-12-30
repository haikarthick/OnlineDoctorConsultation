import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BottomSheet } from '../mobile/BottomSheet'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { userMessage, serverErrorCode } from '../../utils/userMessage'

export interface ClearHoldTarget {
  medicine: string
  name: string
  produce?: 'milk' | 'eggs' | 'both'
}

/**
 * HP-041 / HP-049 / HP-050: clearing a milk / egg hold that has no end date ("not for milking or laying animals"), on the vet's
 * word - the ONE sheet the farm's Daily records and the vet's Prescriptions list both use. It asks first, keeps the vet's name
 * and a note (a milk test result) as the evidence a dairy or an inspector asks for, and says a refusal in words.
 */
export const ClearHoldSheet: React.FC<{
  target: ClearHoldTarget | null
  /** The vet clearing from their own list: their name is filled in (they may change it), and the words are the vet's. */
  defaultVetName?: string
  asVet?: boolean
  onClose: () => void
  onConfirm: (evidence: { vetName?: string; note?: string }) => Promise<void>
}> = ({ target, defaultVetName, asVet = false, onClose, onConfirm }) => {
  const { t } = useTranslation()
  const [vetName, setVetName] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { if (target) { setVetName(defaultVetName || ''); setNote(''); setError('') } }, [target, defaultVetName])
  const what = t(`withdrawal.produce.${target?.produce === 'milk' || target?.produce === 'eggs' ? target.produce : 'both'}`)

  const confirm = async () => {
    setBusy(true); setError('')
    try {
      await onConfirm({ vetName: vetName.trim() || undefined, note: note.trim() || undefined })
    } catch (err) {
      setError(asVet && serverErrorCode(err) === 'RECORD_ACCESS_DENIED' ? t('withdrawal.clearVetNoAccess') : userMessage(err, 'withdrawal.clearFailed'))
    } finally { setBusy(false) }
  }

  return (
    <BottomSheet open={!!target} title={t(asVet ? 'withdrawal.clearTitleVet' : 'withdrawal.clearTitle', { what })} onClose={onClose}>
      <p>{t('withdrawal.clearHint', { medicine: target?.medicine || '', name: target?.name || '', what })}</p>
      <label className="wd-field"><span>{t('withdrawal.clearVetName')}</span>
        <input className="form-input" value={vetName} maxLength={120} onChange={e => setVetName(e.target.value)} />
      </label>
      <label className="wd-field"><span>{t('withdrawal.clearNote')}</span>
        <input className="form-input" value={note} maxLength={500} onChange={e => setNote(e.target.value)} />
      </label>
      <p className="wd-hint">{t('withdrawal.clearKept')}</p>
      {error && <p className="wd-error" role="alert">{error}</p>}
      <button type="button" className="btn btn-primary nutri-wide-btn" onClick={onClose}>{t('withdrawal.goBack')}</button>
      <button type="button" className="btn btn-outline nutri-wide-btn" data-testid="clear-milk-hold-confirm" disabled={busy} onClick={() => void confirm()} {...viewOnlyLock()}>{t(asVet ? 'withdrawal.clearConfirmVet' : 'withdrawal.clearConfirm')}</button>
    </BottomSheet>
  )
}

export default ClearHoldSheet
