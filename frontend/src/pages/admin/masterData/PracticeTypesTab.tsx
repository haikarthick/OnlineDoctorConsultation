import React, { useCallback, useEffect, useState } from 'react'
import { vetHospitalApi } from '../../../services/api/vetHospitalApi'
import { userMessage } from '../../../utils/userMessage'
import { EditFieldsSheet, type SheetField } from '../../../components/mobile/RowActions'
import { forgetPracticeTypes } from '../../../hooks/usePracticeTypes'
import type { PracticeType } from '../../../types'
import '../../../components/places/farmData.css'

const YES_NO = [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]
/** the document kinds a practice can upload (hospital_documents.doc_type) */
const DOCS: Record<string, string> = {
  vet_council: 'Vet council registration', trade_license: 'Trade licence', drug_license: 'Drug licence',
  gst: 'GST certificate', pan: 'PAN card', aadhaar: 'Aadhaar', bank_account: 'Bank account proof',
}

/**
 * Master Data > Practice types (VPR-021, VPR-158): the one list that decides, per kind of practice, whether it has a fixed
 * address and which documents its verification asks for. Every screen reads this list. An admin screen, so English only.
 */
const PracticeTypesTab: React.FC<{ onError: (m: string) => void; onSuccess: (m: string) => void; clearMessages: () => void }> = ({ onError, onSuccess, clearMessages }) => {
  const [rows, setRows] = useState<PracticeType[]>([])
  const [editing, setEditing] = useState<PracticeType | null>(null)
  const load = useCallback(() => { vetHospitalApi.listPracticeTypes().then(setRows).catch(err => onError(userMessage(err, 'common.errorLoading'))) }, [onError])
  useEffect(() => { load() }, [load])

  const fields: SheetField[] = [
    { key: 'label', label: 'Name', type: 'text', required: true },
    { key: 'needsAddress', label: 'Has a fixed address', type: 'select', required: true, options: YES_NO, hint: 'No for online-only and mobile practices: they are asked for the town only.' },
    { key: 'requiredDocuments', label: 'Documents asked for', type: 'text', hint: `Separate with commas. One of: ${Object.keys(DOCS).join(', ')}.` },
    { key: 'isActive', label: 'Offered for new practices', type: 'select', required: true, options: YES_NO },
  ]
  const save = async (v: Record<string, string>) => {
    if (!editing) return
    clearMessages()
    await vetHospitalApi.updatePracticeType(editing.key, {
      label: v.label.trim(), needsAddress: v.needsAddress === 'yes', isActive: v.isActive === 'yes',
      requiredDocuments: v.requiredDocuments.split(',').map(x => x.trim()).filter(Boolean),
    })
    forgetPracticeTypes()
    onSuccess('Saved.')
    load()
  }

  return (
    <div>
      <p className="fd-hint">Each kind of practice says whether it has a fixed address and which documents its verification asks for. The vet's clinic settings and the admin document review follow these answers.</p>
      <div className="data-table-container">
        <table className="data-table">
          <thead><tr><th>Practice type</th><th>Fixed address</th><th>Documents asked for</th><th /></tr></thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.key}>
                <td>{r.label}{!r.isActive && <span className="fd-tag">Not offered</span>}</td>
                <td>{r.needsAddress ? 'Yes' : 'No'}</td>
                <td>{r.requiredDocuments.map(d => DOCS[d] || d).join(', ') || 'None'}</td>
                <td><button type="button" className="module-btn" onClick={() => { clearMessages(); setEditing(r) }}>Edit</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <EditFieldsSheet open={!!editing} title={editing ? `Edit ${editing.label}` : ''} fields={fields} onSave={save} onClose={() => setEditing(null)}
        initial={{ label: editing?.label || '', needsAddress: editing?.needsAddress === false ? 'no' : 'yes', isActive: editing && !editing.isActive ? 'no' : 'yes', requiredDocuments: editing?.requiredDocuments.join(', ') || '' }} />
    </div>
  )
}

export default PracticeTypesTab
