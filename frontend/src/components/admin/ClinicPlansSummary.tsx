import React, { useEffect, useState } from 'react'
import apiService from '../../services/api'

interface Clinic { plan?: string | null; status: string; endsAt?: string | null; whatsappUsed?: number; requestedPlan?: string | null }

const WEEK = 7 * 86400000

/**
 * Clinics outside a network at a glance on the admin dashboard (VPR-160): how many on each plan, trials ending this week,
 * plans that ended, plan requests waiting, WhatsApp messages this month and plan money this month. English: admin only.
 */
export const ClinicPlansSummary: React.FC<{ onNavigate: (path: string) => void }> = ({ onNavigate }) => {
  const [data, setData] = useState<{ clinics: Clinic[]; revenue: { month: number } } | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    apiService.adminListClinicPlans().then((r: any) => setData(r?.data || null)).catch(() => setFailed(true))
  }, [])
  if (failed) return <p className="module-hint" role="status">Clinic plan figures could not be loaded. Open Subscriptions to see them.</p>
  if (!data) return null
  const now = Date.now()
  const byPlan = new Map<string, number>()
  for (const c of data.clinics) {
    const key = c.status === 'free' || c.status === 'ended' || !c.plan ? 'Free' : c.plan
    byPlan.set(key, (byPlan.get(key) || 0) + 1)
  }
  const trialsEnding = data.clinics.filter(c => c.status === 'trial' && c.endsAt && new Date(c.endsAt).getTime() - now <= WEEK).length
  const ended = data.clinics.filter(c => c.status === 'ended').length
  const requests = data.clinics.filter(c => c.requestedPlan).length
  const whatsapp = data.clinics.reduce((n, c) => n + (c.whatsappUsed || 0), 0)
  const open = () => onNavigate('/admin/network-subscriptions?tab=clinics')
  const tiles: Array<[string, string, string | number]> = [
    ...[...byPlan.entries()].map(([plan, n]) => ['🩺', `Clinics on ${plan}`, n] as [string, string, number]),
    ['⏳', 'Trials ending in 7 days', trialsEnding],
    ['⌛', 'Plans ended (now on Free)', ended],
    ['📨', 'Plan requests waiting', requests],
    ['💬', 'WhatsApp messages this month', whatsapp],
    ['₹', 'Clinic plan payments this month', `₹${Math.round(data.revenue?.month || 0).toLocaleString('en-IN')}`],
  ]
  return (
    <div className="stats-grid si-54b5c5e0" aria-label="Clinic plans">
      {tiles.map(([icon, label, value]) => (
        <div key={label} className="stat-card si-3c1f81b9" role="button" tabIndex={0} onClick={open} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open() } }} title="Open Subscriptions > Clinics">
          <div className="stat-icon">{icon}</div>
          <div className="stat-value">{value}</div>
          <div className="stat-label">{label}</div>
        </div>
      ))}
    </div>
  )
}

export default ClinicPlansSummary
