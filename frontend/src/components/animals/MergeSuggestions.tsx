import React, { useCallback, useEffect, useState } from 'react'
import { useViewOnly } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { useMasterData } from '../../context/MasterDataContext'
import { ChipSelect } from '../mobile/ChipSelect'
import { formatEarTag } from '../../utils/animalTag'

interface Side { id: string; name: string; species: string; breed?: string | null; dateOfBirth?: string | null; earTagId?: string | null; microchipId?: string | null; uniqueId: string; networks?: string[] }
interface Pair { first: Side; second: Side; why: 'tag' | 'chip' | 'name' | 'clinic'; clinic?: string; reason?: string | null }

/**
 * "These may be the same animal" (VPR-049): two of the owner's own records with the same ear tag, microchip, or kind and
 * name. One tap says which record to keep and puts them together, every record of both in one place; or "not the same",
 * and the pair is not asked about again. Shows nothing when there is nothing to ask. When either is in a hospital network,
 * the networks that will see both are named right above the button that confirms it.
 */
const MergeSuggestions: React.FC<{ onMerged: () => void }> = ({ onMerged }) => {
  const { t } = useTranslation()
  const lock = useViewOnly()
  const { speciesLabel } = useMasterData()
  const [pairs, setPairs] = useState<Pair[]>([])
  const [open, setOpen] = useState<string>('')
  const [keep, setKeep] = useState<string>('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [done, setDone] = useState('')

  const load = useCallback(() => {
    apiService.getMergeSuggestions().then(r => setPairs(Array.isArray(r) ? r : [])).catch(() => setPairs([])) // a suggestion is extra: the list works without it
  }, [])
  useEffect(load, [load])

  if (!pairs.length && !done) return null
  const key = (p: Pair) => `${p.first.id}:${p.second.id}`
  const networksOf = (p: Pair) => Array.from(new Set([...(p.first.networks || []), ...(p.second.networks || [])]))
  const describe = (s: Side) => [speciesLabel(s.species, t), s.breed, s.dateOfBirth?.slice(0, 10), s.earTagId && formatEarTag(s.earTagId), s.uniqueId].filter(Boolean).join(' · ')

  const run = async (action: () => Promise<unknown>, after: string) => {
    if (busy) return
    setBusy(true); setMessage('')
    try { await action(); setOpen(''); setDone(after); load(); onMerged() } catch (err) { setMessage(userMessage(err, 'animals.merge.failed')) } finally { setBusy(false) }
  }

  return (
    <section className="card" aria-label={t('animals.merge.title')}>
      {done && <p role="status">{done}</p>}
      {pairs.map(p => (
        <div key={key(p)}>
          <strong>{t('animals.merge.title')}</strong>
          <p className="module-hint">{t(`animals.merge.why.${p.why}`, { clinic: p.clinic || '' })}</p>
          {p.why === 'clinic' && p.reason && <p className="module-hint">{t('animals.merge.clinicReason', { reason: p.reason })}</p>}
          <p>{p.first.name}: {describe(p.first)}</p>
          <p>{p.second.name}: {describe(p.second)}</p>
          {open === key(p) ? (
            <>
              <ChipSelect label={t('animals.merge.keepWhich')} value={keep} onChange={setKeep}
                options={[p.first, p.second].map(s => ({ value: s.id, label: `${s.name} (${s.uniqueId})` }))} />
              <p className="module-hint">{t('animals.merge.explain')}</p>
              {networksOf(p).length > 0 && <p className="module-hint">{t('animals.merge.networks', { networks: networksOf(p).join(', ') })}</p>}
              {message && <p role="alert" className="module-hint">{message}</p>}
              <button type="button" className="btn btn-primary" aria-busy={busy} {...lock}
                onClick={() => run(() => apiService.mergeAnimals(keep, keep === p.first.id ? p.second.id : p.first.id, networksOf(p).length > 0), t('animals.merge.done'))}>{t('animals.merge.confirm')}</button>
              <button type="button" className="btn btn-secondary" onClick={() => { setOpen(''); setMessage('') }}>{t('animals.actions.cancel')}</button>
            </>
          ) : (
            <>
              <button type="button" className="btn btn-primary" onClick={() => { setOpen(key(p)); setKeep(p.first.id); setMessage(''); setDone('') }} {...lock}>{t('animals.merge.same')}</button>
              <button type="button" className="btn btn-secondary" aria-busy={busy} {...lock}
                onClick={() => run(() => apiService.dismissMerge(p.first.id, p.second.id), t('animals.merge.dismissed'))}>{t('animals.merge.notSame')}</button>
            </>
          )}
        </div>
      ))}
    </section>
  )
}

export default MergeSuggestions
