import React, { useCallback, useEffect, useState } from 'react'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'

interface Row {
  id: string; mode: 'view' | 'act'; reasonCategory: string; reason: string; informedByPhone: boolean; startedAt: string; expiresAt: string; endedAt: string | null
  endedReason: string | null; adminName: string; personName: string; personEmail: string; personRole: string; requests: number; writes: number
}

const fmt = (d: string | null) => (d ? new Date(d).toLocaleString() : '')

/** Admin screen (English only): who opened whose account, why, for how long, and what they did. The record cannot be changed or deleted. */
const AccessLogTab: React.FC = () => {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState('')
  const load = useCallback(() => {
    apiService.adminAccessSessions({ limit: 100 })
      .then((r: any) => setRows(r?.data?.items || []))
      .catch((err: unknown) => { setError(userMessage(err, 'accountArchive.downloadFailed')); setRows([]) })
  }, [])
  useEffect(() => { load() }, [load])

  const end = async (id: string) => {
    try { await apiService.adminEndAccessSession(id); load() } catch (err) { setError(userMessage(err, 'accountArchive.downloadFailed')) }
  }

  if (rows === null) return <div className="loading-container"><div className="loading-spinner" /></div>
  return (
    <>
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      {rows.length === 0 ? (
        <div className="empty-state"><p>No admin has opened a person's account yet. Use "View as" or "Act as" on the Users tab.</p></div>
      ) : (
        <div className="data-table-container">
          <table className="data-table">
            <thead><tr><th>When</th><th>Admin</th><th>Person</th><th>Kind</th><th>Reason</th><th>Requests</th><th>Records changed</th><th>Status</th></tr></thead>
            <tbody>
              {rows.map(r => {
                const live = !r.endedAt && new Date(r.expiresAt).getTime() > Date.now()
                return (
                  <tr key={r.id}>
                    <td>{fmt(r.startedAt)}</td>
                    <td>{r.adminName}</td>
                    <td>{r.personName}<div className="si-ba379b86">{r.personEmail}</div></td>
                    <td><span className={`badge ${r.mode === 'act' ? 'badge-danger' : 'badge-pending'}`}>{r.mode === 'act' ? 'Act as' : 'View as'}</span></td>
                    <td title={r.reason}>{r.reasonCategory.replace(/_/g, ' ')}: {r.reason.slice(0, 60)}{r.informedByPhone ? ' (informed by phone)' : ''}</td>
                    <td>{r.requests}</td>
                    <td>{r.writes}</td>
                    <td>{live ? <button className="btn btn-sm btn-outline" onClick={() => end(r.id)}>End now</button> : `Ended ${fmt(r.endedAt || r.expiresAt)}${r.endedReason ? ` (${r.endedReason.replace(/_/g, ' ')})` : ''}`}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}

export default AccessLogTab
