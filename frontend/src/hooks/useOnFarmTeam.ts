import { useEffect, useState } from 'react'
import apiService from '../services/api'

/**
 * Is the signed-in vet on any farm (owner or team member)? The farm, farm-analytics and innovation pages read only the
 * farms a person belongs to, so for a clinic vet with none they are empty; the menu leaves them out (VPR-105). The answer
 * is remembered per person (another person signing in on the same phone asks again); a failed check keeps the pages in
 * the menu, never hiding on doubt.
 */
const cache = new Map<string, Promise<boolean>>()

export function probeOnFarmTeam(userId: string): Promise<boolean> {
  let p = cache.get(userId)
  if (!p) {
    p = Promise.resolve().then(() => apiService.listEnterprises({ limit: 1 }))
      .then((res: any) => (res?.data?.items || []).length > 0 || Number(res?.data?.total) > 0)
      .catch(() => { cache.delete(userId); return true })
    cache.set(userId, p)
  }
  return p
}

/** Joining or leaving a farm: ask again. */
export function resetOnFarmTeamCache(): void {
  cache.clear()
}

/** `userId` empty (not a vet, or signed out): answers true at once and asks nothing. */
export function useOnFarmTeam(userId: string | null): boolean {
  const [onTeam, setOnTeam] = useState(true)
  useEffect(() => {
    if (!userId) { setOnTeam(true); return }
    let active = true
    probeOnFarmTeam(userId).then(v => { if (active) setOnTeam(v) })
    return () => { active = false }
  }, [userId])
  return onTeam
}
