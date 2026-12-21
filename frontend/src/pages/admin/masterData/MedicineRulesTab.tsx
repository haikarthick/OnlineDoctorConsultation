import React, { useCallback, useEffect, useState } from 'react'
import apiService from '../../../services/api'
import { userMessage } from '../../../utils/userMessage'
import { EditFieldsSheet, type SheetField } from '../../../components/mobile/RowActions'
import type { MedicineRule } from '../../../services/api/modules/farmData'
import '../../../components/places/farmData.css'

const WHO = { all: 'Every animal', food: 'Animals kept for milk, meat or eggs' }

/** Master Data > Medicines: what no vet may prescribe, bill or stock (VPR-070). An admin screen, so English only. */
const MedicineRulesTab: React.FC<{ onError: (m: string) => void; onSuccess: (m: string) => void; clearMessages: () => void }> = ({ onError, onSuccess, clearMessages }) => {
  const [rows, setRows] = useState<MedicineRule[]>([])
  const [editing, setEditing] = useState<MedicineRule | 'new' | null>(null)
  const load = useCallback(() => { apiService.adminListMedicineRules().then(setRows).catch(err => onError(userMessage(err, 'common.errorLoading'))) }, [onError])
  useEffect(() => { load() }, [load])

  const row = editing && editing !== 'new' ? editing : null
  const fields: SheetField[] = [
    ...(row ? [] : [{ key: 'name', label: 'Medicine (the substance, not a brand)', type: 'text', required: true } as SheetField]),
    { key: 'otherNames', label: 'Other names and brands', type: 'text', hint: 'Separate them with commas.' },
    { key: 'appliesTo', label: 'Banned for', type: 'select', required: true, options: [{ value: 'all', label: WHO.all }, { value: 'food', label: WHO.food }] },
    { key: 'basis', label: 'Basis (law, year, reason)', type: 'text' },
    ...(row ? [{ key: 'isActive', label: 'In use', type: 'select', required: true, options: [{ value: 'yes', label: 'Yes, refuse this medicine' }, { value: 'no', label: 'No, allow it' }] } as SheetField] : []),
  ]
  const save = async (v: Record<string, string>) => {
    clearMessages()
    const data = { otherNames: v.otherNames.split(',').map(x => x.trim()).filter(x => x.length > 1), appliesTo: v.appliesTo as 'all' | 'food', basis: v.basis.trim() || null }
    if (row) await apiService.adminUpdateMedicineRule(row.id, { ...data, isActive: v.isActive === 'yes' })
    else await apiService.adminAddMedicineRule({ name: v.name.trim(), ...data })
    onSuccess('Saved. It applies to the next prescription, receipt or stock entry.')
    load()
  }

  return (
    <div>
      <p className="fd-hint">A medicine on this list is refused when a vet prescribes it, when a clinic bills it as a medicine, and, if it is banned for every animal, when a pharmacy adds it. The starting list follows Indian law; have a vet check it before you change it.</p>
      <button type="button" className="module-btn primary" onClick={() => { clearMessages(); setEditing('new') }}>+ Add a medicine</button>
      <div className="data-table-container">
        <table className="data-table">
          <thead><tr><th>Medicine</th><th>Other names</th><th>Banned for</th><th>Basis</th><th /></tr></thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.id}>
                <td>{r.name}{!r.isActive && <span className="fd-tag">Not in use</span>}</td>
                <td>{r.otherNames.join(', ')}</td>
                <td>{WHO[r.appliesTo]}</td>
                <td>{r.basis}</td>
                <td><button type="button" className="module-btn" onClick={() => { clearMessages(); setEditing(r) }}>Edit</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <EditFieldsSheet open={!!editing} title={row ? `Edit ${row.name}` : 'Add a medicine'} fields={fields} onSave={save} onClose={() => setEditing(null)}
        initial={{ name: '', otherNames: row?.otherNames.join(', ') || '', appliesTo: row?.appliesTo || 'all', basis: row?.basis || '', isActive: row && !row.isActive ? 'no' : 'yes' }} />
    </div>
  )
}

export default MedicineRulesTab
