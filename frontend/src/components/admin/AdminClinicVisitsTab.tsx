import React, { useCallback, useEffect, useState } from 'react'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { useSettings } from '../../context/SettingsContext'

interface Visit {
  id: string; receiptNo: number; visitDate: string; total: number; paid: number; due: number; cancelledAt: string | null
  animalName: string | null; species: string | null; ownerName: string; practiceName: string; writtenBy: string; items: string | null
}

/**
 * Admin, Medical records, Clinic visits (VPR-161): what each clinic outside a network recorded at its desk, across every
 * practice, read-only. These are the clinics' own records, never platform payments. An admin screen, so English only.
 */
const AdminClinicVisitsTab: React.FC = () => {
  const { formatCurrency } = useSettings()
  const [visits, setVisits] = useState<Visit[]>([])
  const [total, setTotal] = useState(0)
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const load = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const res = await apiService.adminListClinicVisits({ search: search.trim() || undefined, limit: 100 })
      setVisits(res?.visits || []); setTotal(res?.total || 0)
    } catch (err) { setError(userMessage(err, 'common.errorLoading')) }
    finally { setLoading(false) }
  }, [search])
  useEffect(() => { const h = setTimeout(load, 300); return () => clearTimeout(h) }, [load])

  return (
    <div>
      <p className="module-hint">What clinics outside a network recorded at their desk: the clinic's own records, never platform payments. {total} visits.</p>
      <input className="module-input" type="search" placeholder="Search by animal, family, clinic or ID card" value={search} onChange={e => setSearch(e.target.value)} />
      {error && <div className="module-alert error" role="alert">{error}</div>}
      {loading ? <div className="loading-container"><div className="loading-spinner" /></div> : visits.length === 0 ? (
        <div className="empty-state"><p>No clinic visits match.</p></div>
      ) : (
        <div className="data-table-container">
          <table className="data-table">
            <thead><tr><th>Clinic</th><th>Receipt</th><th>Date</th><th>Animal</th><th>Family</th><th>Lines</th><th>Total</th><th>Written by</th></tr></thead>
            <tbody>
              {visits.map(v => (
                <tr key={v.id}>
                  <td>{v.practiceName}</td>
                  <td>#{v.receiptNo}{v.cancelledAt && <span className="badge badge-cancelled"> Cancelled</span>}</td>
                  <td>{v.visitDate}</td>
                  <td>{v.animalName || '-'}{v.species ? ` (${v.species})` : ''}</td>
                  <td>{v.ownerName || '-'}</td>
                  <td>{v.items || '-'}</td>
                  <td>{formatCurrency(v.total)}{v.due > 0 ? `, ${formatCurrency(v.due)} due` : ''}</td>
                  <td>{v.writtenBy || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

export default AdminClinicVisitsTab
