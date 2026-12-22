import { useEffect, useState } from 'react'
import type { TFunction } from 'i18next'
import { vetHospitalApi } from '../services/api/vetHospitalApi'
import type { PracticeType } from '../types'

/**
 * The practice types master list (VPR-021), fetched once per page load and shared by every screen that names or picks a
 * practice type. Screens ask the type what it needs (address, documents); none of them keeps its own list.
 */
let cache: PracticeType[] | null = null
let pending: Promise<PracticeType[]> | null = null

export const loadPracticeTypes = (): Promise<PracticeType[]> => {
  if (cache) return Promise.resolve(cache)
  if (!pending) {
    pending = vetHospitalApi.listPracticeTypes()
      .then((list) => { cache = list; return list })
      .catch(() => [] as PracticeType[])
      .finally(() => { pending = null })
  }
  return pending
}

/** after an admin edit: the next screen reads the list again */
export const forgetPracticeTypes = () => { cache = null }

export const usePracticeTypes = (): PracticeType[] => {
  const [list, setList] = useState<PracticeType[]>(cache || [])
  useEffect(() => {
    let live = true
    loadPracticeTypes().then((l) => { if (live) setList(l) })
    return () => { live = false }
  }, [])
  return list
}

/** The type's name in the reader's language; the master list's own (English) name when no translation exists. */
export const practiceTypeLabel = (key: string | null | undefined, t: TFunction, list: PracticeType[] = cache || []): string => {
  if (!key) return ''
  const own = list.find((p) => p.key === key)?.label
  return t(`practiceTypes.${key}`, { defaultValue: own || key.replace(/_/g, ' ') })
}
