import React, { useCallback, useEffect, useState } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { useFormErrors, FormField, FormErrorSummary, required, mobile, type FormSchema } from '../../forms'
import { BottomSheet } from '../mobile/BottomSheet'
import { MAX_OTHER_NUMBERS } from './FamilyNumbersPanel'
import './FamilyNumbers.css'

/**
 * The desk keeps the numbers of a family IT registered that has not set up the app yet (VPR-045, 047): the other numbers
 * that find the family, and a new family number when theirs changed. Every record stays with the family. Once the family
 * signs in, they manage the numbers themselves and the server refuses the desk in plain words.
 */
interface Props { hospitalId: string; ownerId: string; ownerName: string; onClose: () => void }
interface Contact { id: string; phone: string; label: string | null }

const DeskFamilyNumbersSheet: React.FC<Props> = ({ hospitalId, ownerId, ownerName, onClose }) => {
  const { t } = useTranslation()
  const [rows, setRows] = useState<Contact[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [phone, setPhone] = useState('')
  const [label, setLabel] = useState('')
  const [main, setMain] = useState('')
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoadError('')
    try { setRows((await apiService.getDeskContactPhones(hospitalId, ownerId)).data || []) }
    catch (err) { setLoadError(userMessage(err, 'familyNumbers.loadFailed')) }
  }, [hospitalId, ownerId])
  useEffect(() => { load() }, [load])

  const addForm = useFormErrors({ phone: { label: t('familyNumbers.phone'), rules: [required(t('familyNumbers.phone')), mobile] } } as FormSchema, { phone })
  const mainForm = useFormErrors({ main: { label: t('familyNumbers.desk.newMain'), rules: [required(t('familyNumbers.desk.newMain')), mobile] } } as FormSchema, { main })

  const add = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!addForm.validate()) return
    setBusy(true); setNote(null)
    try {
      await apiService.addDeskContactPhone(hospitalId, ownerId, { phone: phone.trim(), label: label.trim() || undefined })
      setPhone(''); setLabel('')
      setNote({ kind: 'ok', text: t('familyNumbers.added') })
      await load()
    } catch (err) { setNote({ kind: 'error', text: userMessage(err, 'familyNumbers.failed') }) }
    finally { setBusy(false) }
  }
  const changeMain = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!mainForm.validate()) return
    setBusy(true); setNote(null)
    try {
      await apiService.setDeskMainNumber(hospitalId, ownerId, main.trim())
      setMain('')
      setNote({ kind: 'ok', text: t('familyNumbers.desk.mainSaved') })
      await load()
    } catch (err) { setNote({ kind: 'error', text: userMessage(err, 'familyNumbers.failed') }) }
    finally { setBusy(false) }
  }

  return (
    <BottomSheet open title={t('familyNumbers.desk.title', { name: ownerName })} onClose={onClose}>
      <div className="fn-root">
        <p className="fn-help">{t('familyNumbers.desk.hint')}</p>
        {loadError ? (
          <div><p className="fn-note is-error" role="alert">{loadError}</p><button type="button" className="module-btn" onClick={load}>{t('familyNumbers.retry')}</button></div>
        ) : !rows ? <p className="fn-help">{t('familyNumbers.loading')}</p> : (
          <>
            <h4>{t('familyNumbers.others')}</h4>
            {rows.length === 0 ? <p className="fn-help">{t('familyNumbers.none')}</p> : (
              <ul className="fn-list">
                {rows.map(r => <li key={r.id} className="fn-row"><span className="fn-phone">{r.phone}</span>{r.label && <span className="fn-tag">{r.label}</span>}</li>)}
              </ul>
            )}
            {rows.length < MAX_OTHER_NUMBERS ? (
              <form className="fn-form" onSubmit={add} noValidate>
                <FormField form={addForm} name="phone" groupClass="module-form-group" labelClassName="module-label" label={t('familyNumbers.phone')} required>
                  {p => <input {...p} className="module-input" type="tel" inputMode="tel" maxLength={20} value={phone} onChange={e => setPhone(e.target.value)} />}
                </FormField>
                <div className="module-form-group">
                  <label className="module-label" htmlFor="fn-desk-label">{t('familyNumbers.label')}</label>
                  <input id="fn-desk-label" className="module-input" maxLength={40} value={label} placeholder={t('familyNumbers.labelPlaceholder')} onChange={e => setLabel(e.target.value)} />
                </div>
                <FormErrorSummary form={addForm} />
                <button type="submit" className="module-btn primary" disabled={busy} {...viewOnlyLock()}>{t('familyNumbers.add')}</button>
              </form>
            ) : <p className="fn-help">{t('familyNumbers.full', { max: MAX_OTHER_NUMBERS })}</p>}
            <form className="fn-form fn-merge" onSubmit={changeMain} noValidate>
              <FormField form={mainForm} name="main" groupClass="module-form-group" labelClassName="module-label" label={t('familyNumbers.desk.newMain')} required
                hint={t('familyNumbers.desk.newMainHint')}>
                {p => <input {...p} className="module-input" type="tel" inputMode="tel" maxLength={20} value={main} onChange={e => setMain(e.target.value)} />}
              </FormField>
              <FormErrorSummary form={mainForm} />
              <button type="submit" className="module-btn" disabled={busy} {...viewOnlyLock()}>{t('familyNumbers.desk.setMain')}</button>
            </form>
          </>
        )}
        {note && <p className={`fn-note${note.kind === 'error' ? ' is-error' : ''}`} role={note.kind === 'error' ? 'alert' : 'status'}>{note.text}</p>}
      </div>
    </BottomSheet>
  )
}

export default DeskFamilyNumbersSheet
