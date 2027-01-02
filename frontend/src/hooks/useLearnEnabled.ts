import { useEffect, useState } from 'react'
import apiService from '../services/api'

/**
 * Whether Learn (`blog.enabled`, on by default) is open, for the signed-in menu (BLG-001). Read once per page session from
 * `GET /learn/me`, which answers even while Learn is off. Unlike grooming this fails OPEN: Learn is on unless an admin switched it
 * off, so a failed probe (offline, a slow server) keeps the entry, and the Learn pages themselves explain if it is off.
 */
let cachedProbe: Promise<boolean> | null = null

export function probeLearnEnabled(): Promise<boolean> {
  if (!cachedProbe) {
    cachedProbe = Promise.resolve()
      .then(() => apiService.learnMe())
      .then((res: any) => res?.data?.enabled !== false)
      .catch(() => true)
  }
  return cachedProbe
}

/** Test/HMR escape hatch - drops the cached probe so the next call refetches. */
export function resetLearnEnabledCache(): void {
  cachedProbe = null
}

export function useLearnEnabled(signedIn: boolean): { enabled: boolean } {
  const [enabled, setEnabled] = useState(true)
  useEffect(() => {
    if (!signedIn) return
    let active = true
    probeLearnEnabled().then(v => { if (active) setEnabled(v) })
    return () => { active = false }
  }, [signedIn])
  return { enabled }
}

export default useLearnEnabled
