import { useState } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { formatEarTag } from '../../utils/animalTag'
import apiService from '../../services/api'
import type { TFunction } from 'i18next'
import { userMessage } from '../../utils/userMessage'
import { useMasterData } from '../../context/MasterDataContext'
import { calculateAge } from '../animals/animalsShared'
import { BarcodeField, canScanBarcodes } from '../places/BarcodeField'

interface Match { ticket: string; name: string; species: string; color?: string; earTagId?: string; avatarUrl?: string; uniqueId: string; ownerFirstName: string; ownerVillage?: string; dateOfBirth?: string }

/** Find an animal that is already on the platform by one exact number, then check it in (VPR-040..042). */
export default function DeskFindAnimal({ hospitalId, t, onCheckedIn }: { hospitalId: string; t: TFunction; onCheckedIn: (animal: any) => void }) {
  const { speciesLabel } = useMasterData()
  const [q, setQ] = useState('')
  const [matches, setMatches] = useState<Match[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function run(action: () => Promise<void>) {
    setBusy(true); setError('')
    try { await action() } catch (err) { setError(userMessage(err, 'hospitalWorkflow.desk.failed')) } finally { setBusy(false) }
  }
  const find = (typed: string = q) => run(async () => setMatches((await apiService.deskLookup(hospitalId, typed.trim())).data))
  const checkIn = (ticket: string) => run(async () => onCheckedIn((await apiService.deskCheckIn(hospitalId, ticket)).data))

  return (
    <div className="card">
      <strong>{t('hospitalWorkflow.desk.title')}</strong>
      <p className="module-hint">{t('hospitalWorkflow.desk.hint')}</p>
      <div className="form-group">
        <label className="form-label" htmlFor="desk-q">{t('hospitalWorkflow.desk.label')}</label>
        <input id="desk-q" className="form-input" value={q} onChange={e => { setQ(e.target.value); setMatches(null) }}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); find() } }} />
      </div>
      {canScanBarcodes() && (
        // VPR-046: the family QR on a receipt holds the family number; scanning it is the search
        <BarcodeField id="desk-scan" scanOnly label={t('hospitalWorkflow.desk.scan')} value="" onChange={() => {}} onCode={code => { setQ(code); setMatches(null); find(code) }} />
      )}
      <button type="button" className="btn btn-secondary" aria-busy={busy} onClick={() => find()}>{t('hospitalWorkflow.desk.search')}</button>
      {error && <p role="alert" className="module-hint">{error}</p>}
      {matches && matches.length === 0 && <p className="module-hint">{t('hospitalWorkflow.desk.none')}</p>}
      {matches?.map(m => (
        <div key={m.ticket} className="card">
          {m.avatarUrl && <img src={m.avatarUrl} alt="" width={64} height={64} />}
          <strong>{m.name}</strong> · {[speciesLabel(m.species, t), calculateAge(t, m.dateOfBirth), m.color, m.earTagId && formatEarTag(m.earTagId), m.uniqueId].filter(Boolean).join(' · ')}
          <p className="module-hint">{[t('hospitalWorkflow.desk.owner', { name: m.ownerFirstName }), m.ownerVillage].filter(Boolean).join(' · ')}</p>
          <button type="button" className="btn btn-primary" aria-busy={busy} onClick={() => checkIn(m.ticket)} {...viewOnlyLock()}>{t('hospitalWorkflow.desk.checkIn')}</button>
        </div>
      ))}
    </div>
  )
}
