import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../services/api'
import { accessToken } from '../utils/accessSession'

/**
 * Remember on the account which language this person reads, so what is emailed to them is in it too.
 * Never in an admin access tab: there the account is the person's and the language is the admin's browser, so saving it would change
 * the language of the person's emails without anyone asking (and in view-as it would be refused, showing "Not saved" for nothing).
 */
export function useSaveLanguage(userId?: string) {
  const { i18n } = useTranslation()
  useEffect(() => {
    if (!userId || accessToken()) return
    const language = (i18n.resolvedLanguage || i18n.language || 'en').slice(0, 2)
    apiService.updateProfile({ language }).catch((err: any) => console.error('Language could not be saved:', err?.message))
  }, [userId, i18n.language, i18n.resolvedLanguage])
}
