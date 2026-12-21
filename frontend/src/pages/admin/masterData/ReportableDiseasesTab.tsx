import React, { useCallback, useEffect, useState } from 'react'
import apiService from '../../../services/api'
import { userMessage } from '../../../utils/userMessage'
import { EditFieldsSheet, type SheetField } from '../../../components/mobile/RowActions'
import type { ReportableDisease } from '../../../services/api/modules/farmData'
import '../../../components/places/farmData.css'

const YES_NO = [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]

/** Master Data > Reportable diseases: a vet who types one of these as a diagnosis is told to report it (VPR-134). An admin screen, so English only. */
const ReportableDiseasesTab: React.FC<{ onError: (m: string) => void; onSuccess: (m: string) => void; clearMessages: () => void }> = ({ onError, onSuccess, clearMessages }) => {
  const [rows, setRows] = useState<ReportableDisease[]>([])
  const [editing, setEditing] = useState<ReportableDisease | 'new' | null>(null)
  const load = useCallback(() => { apiService.adminListReportableDiseases().then(setRows).catch(err => onError(userMessage(err, 'common.errorLoading'))) }, [onError])
  useEffect(() => { load() }, [load])

  const row = editing && editing !== 'new' ? editing : null
  const fields: SheetField[] = [
    ...(row ? [] : [{ key: 'name', label: 'Disease', type: 'text', required: true } as SheetField]),
    { key: 'otherNames', label: 'Other names and short forms', type: 'text', hint: 'Separate them with commas.' },
    { key: 'spreadsToPeople', label: 'Can spread to people', type: 'select', required: true, options: YES_NO },
    ...(row ? [{ key: 'isActive', label: 'In use', type: 'select', required: true, options: YES_NO } as SheetField] : []),
  ]
  const save = async (v: Record<string, string>) => {
    clearMessages()
    const data = { otherNames: v.otherNames.split(',').map(x => x.trim()).filter(x => x.length > 1), spreadsToPeople: v.spreadsToPeople === 'yes' }
    if (row) await apiService.adminUpdateReportableDisease(row.id, { ...data, isActive: v.isActive === 'yes' })
    else await apiService.adminAddReportableDisease({ name: v.name.trim(), ...data })
    onSuccess('Saved.')
    load()
  }

  return (
    <div>
      <p className="fd-hint">When a vet types one of these as a diagnosis, the screen tells them to report it to the Block or District Veterinary Officer and offers a report to copy. Nothing is sent by the app.</p>
      <button type="button" className="module-btn primary" onClick={() => { clearMessages(); setEditing('new') }}>+ Add a disease</button>
      <div className="data-table-container">
        <table className="data-table">
          <thead><tr><th>Disease</th><th>Other names</th><th>Can spread to people</th><th /></tr></thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.id}>
                <td>{r.name}{!r.isActive && <span className="fd-tag">Not in use</span>}</td>
                <td>{r.otherNames.join(', ')}</td>
                <td>{r.spreadsToPeople ? 'Yes' : 'No'}</td>
                <td><button type="button" className="module-btn" onClick={() => { clearMessages(); setEditing(r) }}>Edit</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <EditFieldsSheet open={!!editing} title={row ? `Edit ${row.name}` : 'Add a disease'} fields={fields} onSave={save} onClose={() => setEditing(null)}
        initial={{ name: '', otherNames: row?.otherNames.join(', ') || '', spreadsToPeople: row?.spreadsToPeople ? 'yes' : 'no', isActive: row && !row.isActive ? 'no' : 'yes' }} />
    </div>
  )
}

export default ReportableDiseasesTab
