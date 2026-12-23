import React, { useCallback, useEffect, useState } from 'react'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'

interface Row {
  id: string; mode: 'view' | 'act'; reasonCategory: string; reason: string; informedByPhone: boolean; startedAt: string; expiresAt: string; endedAt: string | null
  endedReason: string | null; adminName: string; personName: string; personEmail: string; personRole: string; requests: number; writes: number
}
interface Filter { mode: '' | 'view' | 'act'; from: string; to: string }

const fmt = (d: string | null) => (d ? new Date(d).toLocaleString() : '')
const PAGE = 50

/**
 * Admin screen (English only): who opened whose account, why, for how long, and what they did. The record cannot be changed
 * or deleted. Filter by kind and by day (India day), page through any number of rows, and download the filtered list as CSV.
 */
const AccessLogTab: React.FC = () => {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [total, setTotal] = useState(0)
  const [filter, setFilter] = useState<Filter>({ mode: '', from: '', to: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const params = useCallback((f: Filter) => ({ mode: f.mode || undefined, from: f.from || undefined, to: f.to || undefined }), [])

  const load = useCallback(() => {
    setError('')
    apiService.adminAccessSessions({ ...params(filter), limit: PAGE, offset: 0 })
      .then((r: any) => { setRows(r?.data?.items || []); setTotal(Number(r?.data?.total || 0)) })
      .catch((err: unknown) => { setError(userMessage(err, 'accountArchive.downloadFailed')); setRows([]) })
  }, [filter, params])
  useEffect(() => { load() }, [load])

  const more = async () => {
    if (!rows) return
    setBusy(true)
    try {
      const r: any = await apiService.adminAccessSessions({ ...params(filter), limit: PAGE, offset: rows.length })
      const next: Row[] = r?.data?.items || []
      setRows(prev => [...(prev || []), ...next.filter(n => !(prev || []).some(p => p.id === n.id))])
    } catch (err) { setError(userMessage(err, 'accountArchive.downloadFailed')) }
    finally { setBusy(false) }
  }
  const download = async () => {
    setBusy(true)
    try {
      const blob: Blob = await apiService.adminAccessSessionsCsv(params(filter))
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url; a.download = `access-log-${new Date().toISOString().slice(0, 10)}.csv`
      document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url)
    } catch (err) { setError(userMessage(err, 'accountArchive.downloadFailed')) }
    finally { setBusy(false) }
  }
  const end = async (id: string) => {
    try { await apiService.adminEndAccessSession(id); load() } catch (err) { setError(userMessage(err, 'accountArchive.downloadFailed')) }
  }

  const filtered = !!(filter.mode || filter.from || filter.to)
  return (
    <>
      <div className="inline-form-row">
        <label className="module-label">Kind
          <select className="module-input" value={filter.mode} onChange={e => setFilter({ ...filter, mode: e.target.value as Filter['mode'] })}>
            <option value="">All</option><option value="view">View as</option><option value="act">Act as</option>
          </select>
        </label>
        <label className="module-label">From
          <input type="date" className="module-input" value={filter.from} onChange={e => setFilter({ ...filter, from: e.target.value })} />
        </label>
        <label className="module-label">To
          <input type="date" className="module-input" value={filter.to} min={filter.from || undefined} onChange={e => setFilter({ ...filter, to: e.target.value })} />
        </label>
        <button type="button" className="btn btn-outline" disabled={busy || !rows?.length} onClick={download}>Download CSV</button>
      </div>
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      {rows === null ? <div className="loading-container"><div className="loading-spinner" /></div>
        : rows.length === 0 ? (
          <div className="empty-state"><p>{filtered ? 'No session matches these filters. Clear a filter to see more.' : 'No admin has opened a person\'s account yet. Use "View as" or "Act as" on the Users tab.'}</p></div>
        ) : (
          <>
            <p className="page-subtitle">{rows.length} of {total} sessions</p>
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
            {rows.length < total && (
              <div className="chip-row">
                <button type="button" className="btn btn-outline" disabled={busy} onClick={more}>{busy ? 'Loading...' : `Show more (${rows.length} of ${total})`}</button>
              </div>
            )}
          </>
        )}
    </>
  )
}

export default AccessLogTab
