import React, { useEffect, useState } from 'react'
import type { TFunction } from 'i18next'
import apiService from '../../services/api'

export interface NetworkPatient {
  animalId: string; animalName: string; networkPatientId?: string; ownerName?: string
  branchHospitalId?: string | null; branchHospitalName?: string | null; enrollmentStatus?: string
}

export interface NetworkPatientPickerProps {
  /** id, blur and aria attributes from a FormField, put on the search box (shared forms pattern). */
  fieldProps?: Partial<import('../../forms').FieldInputProps>
  networkId: string
  patient: NetworkPatient | null
  /** null = the person pressed "change". */
  onPick: (p: NetworkPatient | null) => void
  t: TFunction
}

/**
 * Choose one of the network's own patients by the pet's or owner's name. The ONE patient field for a transfer and for a
 * referral between the network's hospitals.
 */
const NetworkPatientPicker: React.FC<NetworkPatientPickerProps> = ({ networkId, patient, onPick, t, fieldProps }) => {
  const [q, setQ] = useState('')
  const [results, setResults] = useState<NetworkPatient[]>([])

  useEffect(() => {
    if (patient || q.trim().length < 2) { setResults([]); return }
    const timer = setTimeout(() => {
      apiService.searchNetworkPatients(networkId, q.trim())
        .then((r: any) => setResults((Array.isArray(r) ? r : r?.data || []).filter((p: NetworkPatient) => !p.enrollmentStatus || p.enrollmentStatus === 'active')))
        .catch(() => setResults([]))
    }, 300)
    return () => clearTimeout(timer)
  }, [q, patient, networkId])

  return (
    <div className="module-form-group">
      <label className="module-label">{t('hospitalNetworks.transfers.patient')} <span className="hn-required">*</span></label>
      {patient ? (
        <div className="hn-picked">
          <strong>{patient.animalName}</strong>{patient.networkPatientId ? ` (${patient.networkPatientId})` : ''}{patient.branchHospitalName ? ` - ${patient.branchHospitalName}` : ''}
          <button type="button" className="module-btn small" onClick={() => { setQ(''); onPick(null) }}>{t('hospitalNetworks.transfers.change')}</button>
        </div>
      ) : (
        <>
          <input {...fieldProps} className="module-input" value={q} onChange={e => setQ(e.target.value)} placeholder={t('hospitalNetworks.transfers.searchPlaceholder')} autoComplete="off" />
          {q.trim().length >= 2 && results.length === 0 && <p className="hn-hint">{t('hospitalNetworks.transfers.noMatches')}</p>}
          {results.length > 0 && (
            <ul className="hn-pick-list">
              {results.slice(0, 8).map(p => (
                <li key={p.animalId}>
                  <button type="button" className="module-btn" onClick={() => { setResults([]); onPick(p) }}>
                    {p.animalName}{p.ownerName ? ` - ${p.ownerName}` : ''}{p.branchHospitalName ? ` (${p.branchHospitalName})` : ''}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}

export default NetworkPatientPicker
