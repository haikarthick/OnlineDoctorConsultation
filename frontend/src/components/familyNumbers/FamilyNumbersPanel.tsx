import React, { useCallback, useEffect, useState } from 'react'
import { useViewOnly } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { useFormErrors, FormField, FormErrorSummary, required, mobile, ticked, type FormSchema } from '../../forms'
import './FamilyNumbers.css'

/**
 * Settings, for a pet owner or farmer: the family number (VPR-045, 047) and joining the family's other account (VPR-050).
 * The sign-in number is the family's waytovet number; up to two other numbers find the same family at a clinic desk but
 * never sign in. Joining needs the other account's own sign-in details, so nobody can take an account by knowing a number.
 */
interface Contact { id: string; phone: string; label: string | null }
export const MAX_OTHER_NUMBERS = 2

const FamilyNumbersPanel: React.FC<{ mainPhone?: string | null }> = ({ mainPhone }) => {
  const { t } = useTranslation()
  const lock = useViewOnly()
  const [rows, setRows] = useState<Contact[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [phone, setPhone] = useState('')
  const [label, setLabel] = useState('')
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [agree, setAgree] = useState(false)
  const [mergeNote, setMergeNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [merging, setMerging] = useState(false)

  const load = useCallback(async () => {
    setLoadError('')
    try { setRows((await apiService.getContactPhones()).data || []) }
    catch (err) { setLoadError(userMessage(err, 'familyNumbers.loadFailed')) }
  }, [])
  useEffect(() => { load() }, [load])

  const addSchema: FormSchema = { phone: { label: t('familyNumbers.phone'), rules: [required(t('familyNumbers.phone')), mobile] } }
  const addForm = useFormErrors(addSchema, { phone })
  const mergeSchema: FormSchema = {
    identifier: { label: t('familyNumbers.merge.identifier'), rules: [required(t('familyNumbers.merge.identifier'))] },
    password: { label: t('familyNumbers.merge.password'), rules: [required(t('familyNumbers.merge.password'))] },
    agree: { label: t('familyNumbers.merge.confirm'), rules: [ticked('familyNumbers.merge.confirmNeeded')] },
  }
  const mergeForm = useFormErrors(mergeSchema, { identifier, password, agree: String(agree) })

  const add = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!addForm.validate()) return
    setBusy(true); setNote(null)
    try {
      await apiService.addContactPhone({ phone: phone.trim(), label: label.trim() || undefined })
      setPhone(''); setLabel('')
      setNote({ kind: 'ok', text: t('familyNumbers.added') })
      await load()
    } catch (err) {
      setNote({ kind: 'error', text: userMessage(err, 'familyNumbers.failed') })
    } finally { setBusy(false) }
  }
  const remove = async (id: string) => {
    setBusy(true); setNote(null)
    try { await apiService.removeContactPhone(id); setNote({ kind: 'ok', text: t('familyNumbers.removed') }); await load() }
    catch (err) { setNote({ kind: 'error', text: userMessage(err, 'familyNumbers.failed') }) }
    finally { setBusy(false) }
  }
  const merge = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!mergeForm.validate()) return
    setMerging(true); setMergeNote(null)
    try {
      const res = await apiService.mergeMyAccount({ identifier: identifier.trim(), password })
      setIdentifier(''); setPassword(''); setAgree(false)
      setMergeNote({ kind: 'ok', text: t('familyNumbers.merge.done', { moved: res.data?.moved ?? 0 }) })
      await load()
    } catch (err) {
      setMergeNote({ kind: 'error', text: userMessage(err, 'familyNumbers.merge.failed') })
    } finally { setMerging(false) }
  }

  return (
    <section className="module-card fn-root" aria-labelledby="fn-title">
      <h3 id="fn-title">{t('familyNumbers.title')}</h3>
      <p className="fn-help">{t('familyNumbers.hint')}</p>
      <div className="fn-main">
        <span className="fn-label">{t('familyNumbers.main')}</span>
        <strong>{mainPhone || t('familyNumbers.noMain')}</strong>
      </div>
      <p className="fn-help">{t('familyNumbers.changeMain')}</p>

      <h4>{t('familyNumbers.others')}</h4>
      {loadError ? (
        <div><p className="fn-note is-error" role="alert">{loadError}</p><button type="button" className="module-btn" onClick={load}>{t('familyNumbers.retry')}</button></div>
      ) : !rows ? <p className="fn-help">{t('familyNumbers.loading')}</p> : rows.length === 0 ? <p className="fn-help">{t('familyNumbers.none')}</p> : (
        <ul className="fn-list">
          {rows.map(r => (
            <li key={r.id} className="fn-row">
              <span className="fn-phone">{r.phone}</span>
              {r.label && <span className="fn-tag">{r.label}</span>}
              <button type="button" className="module-btn" disabled={busy} onClick={() => remove(r.id)}
                aria-label={t('familyNumbers.removeOne', { phone: r.phone })} {...lock}>{t('familyNumbers.remove')}</button>
            </li>
          ))}
        </ul>
      )}
      {rows && rows.length < MAX_OTHER_NUMBERS ? (
        <form className="fn-form" onSubmit={add} noValidate>
          <FormField form={addForm} name="phone" groupClass="module-form-group" labelClassName="module-label" label={t('familyNumbers.phone')} required>
            {p => <input {...p} className="module-input" type="tel" inputMode="tel" autoComplete="tel" maxLength={20} value={phone} onChange={e => setPhone(e.target.value)} />}
          </FormField>
          <div className="module-form-group">
            <label className="module-label" htmlFor="fn-label-input">{t('familyNumbers.label')}</label>
            <input id="fn-label-input" className="module-input" maxLength={40} value={label} placeholder={t('familyNumbers.labelPlaceholder')} onChange={e => setLabel(e.target.value)} />
          </div>
          <FormErrorSummary form={addForm} />
          <button type="submit" className="module-btn primary" disabled={busy} {...lock}>{busy ? t('familyNumbers.adding') : t('familyNumbers.add')}</button>
        </form>
      ) : rows ? <p className="fn-help">{t('familyNumbers.full', { max: MAX_OTHER_NUMBERS })}</p> : null}
      {note && <p className={`fn-note${note.kind === 'error' ? ' is-error' : ''}`} role={note.kind === 'error' ? 'alert' : 'status'}>{note.text}</p>}

      <form className="fn-form fn-merge" onSubmit={merge} noValidate aria-labelledby="fn-merge-title">
        <h4 id="fn-merge-title">{t('familyNumbers.merge.title')}</h4>
        <p className="fn-help">{t('familyNumbers.merge.hint')}</p>
        <FormField form={mergeForm} name="identifier" groupClass="module-form-group" labelClassName="module-label" label={t('familyNumbers.merge.identifier')} required>
          {p => <input {...p} className="module-input" autoComplete="off" maxLength={255} value={identifier} onChange={e => setIdentifier(e.target.value)} />}
        </FormField>
        <FormField form={mergeForm} name="password" groupClass="module-form-group" labelClassName="module-label" label={t('familyNumbers.merge.password')} required>
          {p => <input {...p} className="module-input" type="password" autoComplete="off" maxLength={200} value={password} onChange={e => setPassword(e.target.value)} />}
        </FormField>
        <FormField form={mergeForm} name="agree" variant="check" label={t('familyNumbers.merge.confirm')} required>
          {p => <input {...p} type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} />}
        </FormField>
        <p className="fn-help">{t('familyNumbers.merge.forgot')}</p>
        <FormErrorSummary form={mergeForm} />
        <button type="submit" className="module-btn primary" disabled={merging} {...lock}>{merging ? t('familyNumbers.merge.working') : t('familyNumbers.merge.submit')}</button>
        {mergeNote && <p className={`fn-note${mergeNote.kind === 'error' ? ' is-error' : ''}`} role={mergeNote.kind === 'error' ? 'alert' : 'status'}>{mergeNote.text}</p>}
      </form>
    </section>
  )
}

export default FamilyNumbersPanel
