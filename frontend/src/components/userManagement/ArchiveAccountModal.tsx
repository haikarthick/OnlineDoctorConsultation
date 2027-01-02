import React, { useEffect, useState } from 'react'
import type { User } from './userManagementShared'
import { useFormErrors, FormField, required, minLength, type FormSchema } from '../../forms'
import apiService from '../../services/api'

interface HistoryRow { id: string; fromStatus: string | null; toStatus: string; reason: string | null; createdAt: string; changedByName: string | null }

interface ArchiveAccountModalProps {
  mode: 'archive' | 'restore'
  user: User | null
  onClose: () => void
  actionReason: string
  setActionReason: (v: string) => void
  processing: string | null
  onConfirm: () => void
}

/** Admin screen (English only). Closing an account only archives it; restoring puts the person back where they were. */
const ArchiveAccountModal: React.FC<ArchiveAccountModalProps> = ({ mode, user, onClose, actionReason, setActionReason, processing, onConfirm }) => {
  const schema: FormSchema = { reason: { label: 'Reason', rules: [required('Reason'), minLength('Reason', 5)] } }
  const form = useFormErrors(schema, { reason: actionReason })
  const [history, setHistory] = useState<HistoryRow[]>([])
  useEffect(() => {
    setHistory([])
    if (!user) return
    apiService.adminUserStatusHistory(user.id).then(r => setHistory(Array.isArray(r?.data) ? r.data : [])).catch(() => setHistory([]))
  }, [user])
  if (!user) return null
  const restoring = mode === 'restore'
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal si-3196bd33" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{restoring ? '↩ Restore account' : '🗄 Close (archive) account'}</h2>
          <button className="modal-close" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="modal-body">
          {restoring ? (
            <>
              <p>Open <strong>{user.firstName} {user.lastName}</strong>'s account again. They return to the status they had before it was closed.</p>
              {user.archiveReason && <p className="si-c3b93ebb">Closed because: {user.archiveReason}</p>}
            </>
          ) : (
            <>
              <p>Close <strong>{user.firstName} {user.lastName}</strong>'s account. They are signed out everywhere and cannot sign in.</p>
              <p className="si-c3b93ebb">Nothing is deleted: animals, health records, prescriptions, payments and invoices are kept. Their listings and animals are hidden from other people. You can restore the account at any time.</p>
            </>
          )}
          <FormField form={form} name="reason" groupClass="form-group si-66faea9d" label="Reason (kept in the status history)" required>
            {p => <textarea {...p} className="form-input" rows={3} value={actionReason} onChange={e => setActionReason(e.target.value)} placeholder={restoring ? 'e.g. Closed by mistake, person asked support to reopen' : 'e.g. Person asked support to close the account'} />}
          </FormField>
          {history.length > 0 && (
            <div className="si-c3b93ebb">
              <strong>Status history</strong>
              {history.slice(0, 5).map(h => (
                <div key={h.id}>{new Date(h.createdAt).toLocaleDateString()} · {h.fromStatus || 'unknown'} → {h.toStatus}{h.changedByName ? ` · ${h.changedByName}` : ''}{h.reason ? ` · ${h.reason}` : ''}</div>
              ))}
            </div>
          )}
          <div className="si-f5f9f5f6">
            <button className="btn btn-outline" onClick={onClose}>Cancel</button>
            <button className={`btn ${restoring ? 'btn-success' : 'btn-danger'}`} disabled={processing === user.id} onClick={() => { if (form.validate()) onConfirm() }}>
              {processing === user.id ? 'Saving...' : restoring ? '↩ Restore account' : '🗄 Close account'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

export default ArchiveAccountModal
