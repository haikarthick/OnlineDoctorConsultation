import { useEffect, useState } from 'react'
import apiService from '../services/api'
import { userMessage } from '../utils/userMessage'

export interface VetGroup {
  id: string; name: string; species?: string; breed?: string; groupType: string; managementMode?: string
  currentCount: number; targetCount?: number; colorCode?: string; enterpriseId: string; enterpriseName: string
  farmRole?: string | null; hasAppointment: boolean; mayPrescribe: boolean
}

/** The herds and flocks the signed-in vet is connected to. The server decides the list; for anyone else this does nothing. */
export function useVetGroups(isVet: boolean) {
  const [groups, setGroups] = useState<VetGroup[]>([])
  const [managesFarm, setManagesFarm] = useState(false)
  const [loading, setLoading] = useState(isVet)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!isVet) { setLoading(false); return }
    let live = true
    setLoading(true); setError('')
    apiService.listVetGroups()
      .then((res: any) => { if (live) { setGroups(Array.isArray(res?.data?.groups) ? res.data.groups : []); setManagesFarm(!!res?.data?.managesFarm) } })
      .catch((e: unknown) => { if (live) setError(userMessage(e, 'vetGroups.loadFailed')) })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [isVet])

  return { isVet, groups, managesFarm, loading, error }
}
