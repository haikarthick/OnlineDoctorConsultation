import React, { useCallback, useEffect, useState } from 'react'
import apiService from '../../../services/api'
import { userMessage } from '../../../utils/userMessage'
import { EditFieldsSheet, type SheetField } from '../../../components/mobile/RowActions'
import type { Antimicrobial } from '../../../services/api/modules/farmData'
import '../../../components/places/farmData.css'

/** Master Data > Antibiotics: the class of each antibiotic, and which ones matter most for people (VPR-072). An admin screen, so English only. */
const AntimicrobialsTab: React.FC<{ onError: (m: string) => void; onSuccess: (m: string) => void; clearMessages: () => void }> = ({ onError, onSuccess, clearMessages }) => {
  const [rows, setRows] = useState<Antimicrobial[]>([])
  const [editing, setEditing] = useState<Antimicrobial | 'new' | null>(null)
  const load = useCallback(() => { apiService.adminListAntimicrobials().then(setRows).catch(err => onError(userMessage(err, 'common.errorLoading'))) }, [onError])
  useEffect(() => { load() }, [load])

  const row = editing && editing !== 'new' ? editing : null
  const yesNo = [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]
  const fields: SheetField[] = [
    ...(row ? [] : [{ key: 'name', label: 'Antibiotic (the substance, not a brand)', type: 'text', required: true } as SheetField]),
    { key: 'otherNames', label: 'Other names and brands', type: 'text', hint: 'Separate them with commas.' },
    { key: 'drugClass', label: 'Class', type: 'text', required: true, hint: 'For example Fluoroquinolone, Penicillin.' },
    { key: 'highestPriority', label: 'Highest priority for people (WHO list)', type: 'select', required: true, options: yesNo },
    ...(row ? [{ key: 'isActive', label: 'In use', type: 'select', required: true, options: yesNo } as SheetField] : []),
  ]
  const save = async (v: Record<string, string>) => {
    clearMessages()
    const data = { otherNames: v.otherNames.split(',').map(x => x.trim()).filter(x => x.length > 1), drugClass: v.drugClass.trim(), highestPriority: v.highestPriority === 'yes' }
    if (row) await apiService.adminUpdateAntimicrobial(row.id, { ...data, isActive: v.isActive === 'yes' })
    else await apiService.adminAddAntimicrobial({ name: v.name.trim(), ...data })
    onSuccess('Saved. Vets see it on the next prescription, and clinics count it in their monthly antibiotic use.')
    load()
  }

  return (
    <div>
      <p className="fd-hint">Nothing on this list is refused. A vet sees the class while writing a prescription and a warning for a highest-priority antibiotic in an animal kept for milk, meat or eggs; each clinic sees its antibiotic use per month. The starting list follows the WHO list of medically important antimicrobials; have a vet check it before you change it. Banned medicines are on the Medicines tab.</p>
      <button type="button" className="module-btn primary" onClick={() => { clearMessages(); setEditing('new') }}>+ Add an antibiotic</button>
      <div className="data-table-container">
        <table className="data-table">
          <thead><tr><th>Antibiotic</th><th>Other names</th><th>Class</th><th>Highest priority</th><th /></tr></thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.id}>
                <td>{r.name}{!r.isActive && <span className="fd-tag">Not in use</span>}</td>
                <td>{r.otherNames.join(', ')}</td>
                <td>{r.drugClass}</td>
                <td>{r.highestPriority ? 'Yes' : 'No'}</td>
                <td><button type="button" className="module-btn" onClick={() => { clearMessages(); setEditing(r) }}>Edit</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <EditFieldsSheet open={!!editing} title={row ? `Edit ${row.name}` : 'Add an antibiotic'} fields={fields} onSave={save} onClose={() => setEditing(null)}
        initial={{ name: '', otherNames: row?.otherNames.join(', ') || '', drugClass: row?.drugClass || '', highestPriority: row?.highestPriority ? 'yes' : 'no', isActive: row && !row.isActive ? 'no' : 'yes' }} />
    </div>
  )
}

export default AntimicrobialsTab
