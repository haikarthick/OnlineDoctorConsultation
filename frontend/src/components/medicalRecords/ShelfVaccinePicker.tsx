import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { useSettings } from '../../context/SettingsContext'

interface ShelfVaccine { batchId: string; name: string; manufacturer?: string | null; batch?: string | null; expiry?: string | null; left: number; clinic: string }
interface Props { onPick: (v: { vaccineName: string; batchNumber: string; batchExpiry: string; manufacturer: string }) => void }

/** A vet who keeps vaccines at their clinic picks the vial: name, batch and expiry are filled, nothing is typed twice (VPR-088). Hidden when there are none. */
const ShelfVaccinePicker: React.FC<Props> = ({ onPick }) => {
  const { t } = useTranslation()
  const { formatDate } = useSettings()
  const [list, setList] = useState<ShelfVaccine[]>([])
  useEffect(() => { apiService.getMyClinicVaccines().then(r => setList(r.data || [])).catch(() => setList([])) }, [])
  if (!list.length) return null
  return (
    <label className="mr-shelf">
      <span>{t('clinicStock.batchFromShelf')}</span>
      <select className="mr-field" defaultValue="" onChange={e => {
        const v = list.find(x => x.batchId === e.target.value)
        if (v) onPick({ vaccineName: v.name, batchNumber: v.batch || '', batchExpiry: v.expiry || '', manufacturer: v.manufacturer || '' })
      }}>
        <option value="" />
        {list.map(v => <option key={v.batchId} value={v.batchId}>{[v.name, v.batch, v.expiry ? formatDate(v.expiry) : '', v.clinic].filter(Boolean).join(' · ')}</option>)}
      </select>
    </label>
  )
}

export default ShelfVaccinePicker
