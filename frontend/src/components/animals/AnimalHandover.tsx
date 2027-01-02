import React, { useCallback, useEffect, useState } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { useAuth } from '../../context/AuthContext'
import { userMessage } from '../../utils/userMessage'
import { BottomSheet } from '../mobile/BottomSheet'
import { useFormErrors, FormField, FormErrorSummary, required, type FormSchema, type Rule } from '../../forms'
import { useMasterData } from '../../context/MasterDataContext'
import { useSettings } from '../../context/SettingsContext'
import type { AnimalData } from './animalsShared'
import './animalHandover.css'

/**
 * Handing an animal to its new owner (VPR-056). The owner makes a one-time code here and gives it to the new owner, who
 * types it on their own phone (ReceiveAnimalSheet). Before the tap the screen says why a handover cannot start yet
 * (an open appointment, a farm animal ...), never a dead button.
 */
interface HandoverStatus { open: { id: string; expiresAt: string } | null; blocked: { code: string; message: string } | null }

const blockedText = (t: (k: string, o?: Record<string, unknown>) => string, b: { code: string; message: string }) =>
  t(`serverMessages.${b.code}`, { defaultValue: b.message })

export const GiveAnimal: React.FC<{ animal: AnimalData }> = ({ animal }) => {
  const { t } = useTranslation()
  const { user } = useAuth()
  const { formatDate } = useSettings()
  // A farm animal's owner sees the server's reason (record the sale in Daily records) instead of a missing button.
  const mine = !!user?.id && animal.ownerId === user.id && animal.status !== 'deceased'
  const [status, setStatus] = useState<HandoverStatus | null>(null)
  const [explain, setExplain] = useState(false)
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)

  const load = useCallback(async () => {
    try { setStatus((await apiService.animalHandover(animal.id))?.data ?? null) }
    catch (err) { setError(userMessage(err, 'animals.handover.loadFailed')) }
  }, [animal.id])
  useEffect(() => { if (mine) void load() }, [mine, load])
  if (!mine) return null

  const start = async () => {
    setBusy(true); setError('')
    try {
      const r = (await apiService.startAnimalHandover(animal.id))?.data
      setCode({ code: r.code, expiresAt: r.expiresAt }); setExplain(false); void load()
    } catch (err) { setError(userMessage(err, 'animals.handover.startFailed')) }
    finally { setBusy(false) }
  }
  const cancel = async () => {
    if (!window.confirm(t('animals.handover.cancelConfirm', { name: animal.name }))) return
    setBusy(true); setError('')
    try { await apiService.cancelAnimalHandover(animal.id); setCode(null); void load() }
    catch (err) { setError(userMessage(err, 'animals.handover.cancelFailed')) }
    finally { setBusy(false) }
  }
  const shareText = code ? t('animals.handover.shareText', { name: animal.name, code: code.code }) : ''
  const copy = async () => {
    try { await navigator.clipboard.writeText(code?.code || ''); setCopied(true) } catch { setCopied(false) }
  }

  return (
    <div className="ah-root">
      {status?.open && !code && (
        <p className="ah-note" role="status">{t('animals.handover.waiting', { date: formatDate(status.open.expiresAt) })}</p>
      )}
      {status?.open
        ? <button type="button" className="ah-link" onClick={cancel} disabled={busy}>{t('animals.handover.cancel')}</button>
        : status?.blocked
          ? <p className="ah-note">{t('animals.handover.notNow')} {blockedText(t, status.blocked)}</p>
          : status && <button type="button" className="ah-link" onClick={() => setExplain(true)}>{t('animals.handover.give', { name: animal.name })}</button>}
      {error && <p className="ah-note is-error" role="alert">{error}</p>}

      <BottomSheet open={explain} title={t('animals.handover.giveTitle', { name: animal.name })} onClose={busy ? () => {} : () => setExplain(false)}>
        <div className="record-sheet">
          <p className="record-sheet-text">{t('animals.handover.moves')}</p>
          <p className="record-sheet-text">{t('animals.handover.stays')}</p>
          <p className="record-sheet-text record-sheet-warn">{t('animals.handover.lose', { name: animal.name })}</p>
          {error && <div className="record-sheet-error" role="alert">{error}</div>}
          <div className="record-sheet-buttons">
            <button type="button" className="btn-secondary" onClick={() => setExplain(false)} disabled={busy}>{t('animals.handover.notYet')}</button>
            <button type="button" className="btn-primary" onClick={start} disabled={busy}>{busy ? t('animals.handover.making') : t('animals.handover.makeCode')}</button>
          </div>
        </div>
      </BottomSheet>

      <BottomSheet open={!!code} title={t('animals.handover.codeTitle')} onClose={() => setCode(null)}>
        {code && (
          <div className="record-sheet">
            <p className="ah-code" aria-label={t('animals.handover.codeTitle')}>{code.code}</p>
            <p className="record-sheet-text">{t('animals.handover.codeHow', { date: formatDate(code.expiresAt) })}</p>
            <div className="record-sheet-buttons">
              <button type="button" className="btn-secondary" onClick={copy}>{copied ? t('animals.handover.copied') : t('animals.handover.copy')}</button>
              <a className="btn-primary ah-share" href={`https://wa.me/?text=${encodeURIComponent(shareText)}`} target="_blank" rel="noopener noreferrer">{t('animals.handover.share')}</a>
            </div>
          </div>
        )}
      </BottomSheet>
    </div>
  )
}

interface Preview { name: string; species: string; breed?: string | null; fromName?: string }
const eightChars = (label: string): Rule => v => (v.replace(/[^A-Za-z0-9]/g, '').length === 8 ? null : { key: 'animals.handover.codeLength', params: { field: label } })

/** The new owner types the code they were given, sees which animal it is, and accepts it into their animals. */
export const ReceiveAnimalSheet: React.FC<{ open: boolean; onClose: () => void; onReceived: (name: string) => void }> = ({ open, onClose, onReceived }) => {
  const { t } = useTranslation()
  const { speciesLabel } = useMasterData()
  const [value, setValue] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const label = t('animals.handover.codeLabel')
  const schema: FormSchema = { code: { label, rules: [required(label), eightChars(label)] } }
  const form = useFormErrors(schema, { code: value })
  useEffect(() => { if (open) { setValue(''); setPreview(null); setError('') } }, [open])

  const check = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.validate()) return
    setBusy(true); setError('')
    try { setPreview((await apiService.previewAnimalHandover(value))?.data ?? null) }
    catch (err) { setError(userMessage(err, 'animals.handover.checkFailed')) }
    finally { setBusy(false) }
  }
  const accept = async () => {
    setBusy(true); setError('')
    try {
      const r = (await apiService.acceptAnimalHandover(value))?.data
      onReceived(r?.name || preview?.name || ''); onClose()
    } catch (err) { setError(userMessage(err, 'animals.handover.acceptFailed')) }
    finally { setBusy(false) }
  }

  return (
    <BottomSheet open={open} title={t('animals.handover.receiveTitle')} onClose={busy ? () => {} : onClose}>
      {!preview ? (
        <form className="record-sheet" onSubmit={check} noValidate>
          <p className="record-sheet-text">{t('animals.handover.receiveHow')}</p>
          <FormField form={form} name="code" label={label} required hint={t('animals.handover.codeHint')}>
            {p => <input {...p} className="ah-input" autoComplete="off" autoCapitalize="characters" inputMode="text" maxLength={9} value={value} onChange={e => setValue(e.target.value.toUpperCase())} />}
          </FormField>
          <FormErrorSummary form={form} />
          {error && <div className="record-sheet-error" role="alert">{error}</div>}
          <div className="record-sheet-buttons">
            <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>{t('animals.handover.notYet')}</button>
            <button type="submit" className="btn-primary" disabled={busy} {...viewOnlyLock()}>{busy ? t('animals.handover.checking') : t('animals.handover.check')}</button>
          </div>
        </form>
      ) : (
        <div className="record-sheet">
          <p className="record-sheet-text"><strong>{preview.name}</strong> · {speciesLabel(preview.species, t)}{preview.breed ? ` · ${preview.breed}` : ''}</p>
          {preview.fromName && <p className="record-sheet-text">{t('animals.handover.from', { name: preview.fromName })}</p>}
          <p className="record-sheet-text">{t('animals.handover.receiveMoves')}</p>
          {error && <div className="record-sheet-error" role="alert">{error}</div>}
          <div className="record-sheet-buttons">
            <button type="button" className="btn-secondary" onClick={() => setPreview(null)} disabled={busy}>{t('animals.handover.back')}</button>
            <button type="button" className="btn-primary" onClick={accept} disabled={busy} {...viewOnlyLock()}>{busy ? t('animals.handover.accepting') : t('animals.handover.accept', { name: preview.name })}</button>
          </div>
        </div>
      )}
    </BottomSheet>
  )
}
